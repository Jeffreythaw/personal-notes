import type MarkdownIt from "markdown-it";
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

/** `[[Target]]`, `[[Folder/Target#Heading]]` and `[[Target|Shown text]]`. */
const LINK_SOURCE = String.raw`\[\[([^\[\]\n|#]+)(?:#([^\[\]\n|]*))?(?:\|([^\[\]\n]+))?\]\]`;
const NOTE_EXTENSION = /\.(md|markdown|mkd|mdx)$/i;

export type WikiLink = { target: string; heading?: string; label: string; from: number; to: number };

export function parseWikiLinks(text: string): WikiLink[] {
  const links: WikiLink[] = [];
  for (const match of text.matchAll(new RegExp(LINK_SOURCE, "g"))) {
    const target = match[1].trim();
    if (!target) continue;
    links.push({
      target,
      heading: match[2]?.trim() || undefined,
      label: (match[3] ?? match[0].slice(2, -2)).trim(),
      from: match.index!,
      to: match.index! + match[0].length,
    });
  }
  return links;
}

const isNote = (path: string) => NOTE_EXTENSION.test(path);
export const noteStem = (path: string) => path.replace(NOTE_EXTENSION, "");
const fold = (value: string) => value.normalize("NFC").toLocaleLowerCase().trim();
const folderOf = (path: string) => path.split("/").slice(0, -1).join("/");

/**
 * Finds the note a link points to. A full path wins; otherwise any note whose
 * path ends with the target, preferring the linking note's folder, then the
 * shallowest path.
 */
export function resolveWikiLink(target: string, files: string[], from?: string | null): string | undefined {
  const wanted = fold(noteStem(target.replace(/^\/+/, "")));
  if (!wanted) return undefined;
  const candidates = files.filter(path => {
    if (!isNote(path)) return false;
    const stem = fold(noteStem(path));
    return stem === wanted || stem.endsWith("/" + wanted);
  });
  const exact = candidates.find(path => fold(noteStem(path)) === wanted);
  if (exact) return exact;
  const home = from ? fold(folderOf(from)) : "";
  return candidates.sort((left, right) =>
    Number(fold(folderOf(right)) === home) - Number(fold(folderOf(left)) === home)
    || left.split("/").length - right.split("/").length
    || left.localeCompare(right),
  )[0];
}

/** The notebook path a missing link creates, or undefined when the name cannot be a file. */
export function newNotePath(target: string): string | undefined {
  const parts = noteStem(target.trim()).split("/").map(part => part.trim());
  if (parts.some(part => !part || part.startsWith(".") || /[\\:\u0000-\u001f]/.test(part))) return undefined;
  return parts.join("/") + ".md";
}

/** Renders wiki links in the Markdown preview as clickable anchors. */
export function wikiLinkPlugin(md: MarkdownIt, resolve: (target: string) => string | undefined) {
  const sticky = new RegExp(LINK_SOURCE, "y");
  md.inline.ruler.before("link", "wikilink", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x5b || state.src.charCodeAt(state.pos + 1) !== 0x5b) return false;
    sticky.lastIndex = state.pos;
    const match = sticky.exec(state.src);
    if (!match || !match[1].trim()) return false;
    if (!silent) {
      const token = state.push("wikilink", "", 0);
      token.meta = { target: match[1].trim(), heading: match[2]?.trim() || undefined, label: (match[3] ?? match[0].slice(2, -2)).trim() };
    }
    state.pos += match[0].length;
    return true;
  });
  md.renderer.rules.wikilink = (tokens, index) => {
    const { target, heading, label } = tokens[index].meta as { target: string; heading?: string; label: string };
    const path = resolve(target);
    const escape = md.utils.escapeHtml;
    return `<a href="#" class="wikilink${path ? "" : " missing"}" data-target="${escape(target)}"`
      + (heading ? ` data-heading="${escape(heading)}"` : "")
      + ` title="${escape(path ? noteStem(path) : `Create ${target}`)}">${escape(label)}</a>`;
  };
}

/** The link under a document position, if any. */
export function wikiLinkAt(view: EditorView, position: number): WikiLink | undefined {
  const line = view.state.doc.lineAt(position);
  const offset = position - line.from;
  return parseWikiLinks(line.text).find(link => offset >= link.from && offset <= link.to);
}

const linkMarks = new MatchDecorator({
  regexp: new RegExp(LINK_SOURCE, "g"),
  decoration: Decoration.mark({ class: "cm-wikilink", attributes: { title: "⌘-click to open" } }),
});

export const wikiLinkHighlights = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = linkMarks.createDeco(view); }
  update(update: ViewUpdate) { this.decorations = linkMarks.updateDeco(update, this.decorations); }
}, { decorations: plugin => plugin.decorations });

type CompletionContext = {
  matchBefore(pattern: RegExp): { from: number; to: number; text: string } | null;
};

/** Suggests notes after `[[`, inserting the shortest unambiguous name and closing brackets. */
export function wikiLinkCompletions(files: () => string[]) {
  return (context: CompletionContext) => {
    const typed = context.matchBefore(/\[\[[^\[\]\n|#]*$/);
    if (!typed) return null;
    const notes = files().filter(isNote);
    const names = new Map<string, number>();
    for (const path of notes) {
      const name = fold(noteStem(path).split("/").at(-1)!);
      names.set(name, (names.get(name) ?? 0) + 1);
    }
    return {
      from: typed.from + 2,
      validFor: /^[^\[\]\n|#]*$/,
      options: notes.map(path => {
        const stem = noteStem(path);
        const name = stem.split("/").at(-1)!;
        const insert = names.get(fold(name)) === 1 ? name : stem;
        return {
          label: stem,
          type: "text",
          apply: (view: EditorView, _completion: unknown, from: number, to: number) => {
            const closed = view.state.sliceDoc(to, to + 2) === "]]";
            const text = insert + (closed ? "" : "]]");
            view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + insert.length + 2 } });
          },
        };
      }),
    };
  };
}

/**
 * Rewrites links in `text` (a note at `from`, now at `newFrom`) that pointed to
 * `oldPath` so they point to `newPath`, keeping any `#heading` and `|label`.
 */
export function retargetWikiLinks(
  text: string,
  link: { from: string; newFrom: string; oldPath: string; newPath: string; oldFiles: string[]; newFiles: string[] },
): { text: string; count: number } {
  const stem = noteStem(link.newPath);
  const name = stem.split("/").at(-1)!;
  const target = resolveWikiLink(name, link.newFiles, link.newFrom) === link.newPath ? name : stem;
  let count = 0;
  const result = text.replace(new RegExp(LINK_SOURCE, "g"), (whole: string, raw: string) => {
    if (!raw.trim() || resolveWikiLink(raw.trim(), link.oldFiles, link.from) !== link.oldPath) return whole;
    if (resolveWikiLink(raw.trim(), link.newFiles, link.newFrom) === link.newPath) return whole;
    count++;
    return "[[" + target + whole.slice(2 + raw.length);
  });
  return { text: result, count };
}
