import { HighlightStyle, syntaxTree } from "@codemirror/language";
import { countColumn, EditorSelection } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, MatchDecorator, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const highlightStyle = HighlightStyle.define([
  { tag: tags.comment, class: "syntax-comment" },
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword], class: "syntax-keyword" },
  { tag: [tags.string, tags.regexp, tags.monospace], class: "syntax-string" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], class: "syntax-literal" },
  { tag: [tags.typeName, tags.className, tags.tagName], class: "syntax-type" },
  { tag: [tags.propertyName, tags.attributeName], class: "syntax-name" },
  { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], class: "syntax-definition" },
  { tag: [tags.operator, tags.punctuation, tags.processingInstruction], class: "syntax-punctuation" },
  { tag: tags.heading, class: "syntax-heading" },
  { tag: tags.strong, class: "syntax-strong" },
  { tag: tags.emphasis, class: "syntax-emphasis" },
  { tag: [tags.link, tags.url], class: "syntax-link" },
  { tag: tags.invalid, class: "syntax-invalid" },
]);

const urlMark = Decoration.mark({ class: "contact-url", attributes: { title: "Website address" } });
const emailMark = Decoration.mark({ class: "contact-email", attributes: { title: "Email address" } });
const phoneMark = Decoration.mark({ class: "contact-phone", attributes: { title: "Phone number" } });

// Match a URL or email as a unit before considering phone numbers inside its text.
const contacts = new MatchDecorator({
  regexp: /(?<url>\b(?:https?:\/\/|www\.)[^\s<>"'()[\]{}]*[^\s<>"'()[\]{},.!?:;]|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|ai|sg|co)(?:\/[^\s<>"'()[\]{}]*[^\s<>"'()[\]{},.!?:;])?\b(?!@))|(?<email>\b[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\b)|(?<phone>(?<![\w.+@-])(?:\+\d{1,3}(?:[ .-]?\(?\d{2,5}\)?){2,4}|[689]\d{3}[ -]?\d{4}|\(\d{2,4}\)[ .-]\d{3,5}[ .-]\d{3,5})(?![\w.+@-]))/gi,
  decoration(match) {
    if (match.groups?.url) return urlMark;
    if (match.groups?.email) return emailMark;
    const digits = match[0].replace(/\D/g, "").length;
    return digits >= 8 && digits <= 15 ? phoneMark : null;
  },
});

export const contactHighlights = ViewPlugin.fromClass(class {
  decorations: DecorationSet;

  constructor(view: EditorView) {
    this.decorations = contacts.createDeco(view);
  }

  update(update: ViewUpdate) {
    this.decorations = contacts.updateDeco(update, this.decorations);
  }
}, { decorations: plugin => plugin.decorations });

export function convertCase(editor: EditorView, convert: (text: string) => string) {
  if (editor.state.selection.ranges.every(range => range.empty)) return false;

  editor.dispatch(editor.state.changeByRange(range => {
    if (range.empty) return { range };
    const insert = convert(editor.state.sliceDoc(range.from, range.to));
    return {
      changes: { from: range.from, to: range.to, insert },
      range: range.anchor <= range.head
        ? EditorSelection.range(range.from, range.from + insert.length)
        : EditorSelection.range(range.from + insert.length, range.from),
    };
  }));
  return true;
}

export function titleCase(text: string) {
  return text.toLowerCase().replace(/(\p{L})([\p{L}\p{M}'’]*)/gu, (_, head: string, rest: string) => head.toUpperCase() + rest);
}

export function wrapParagraph(editor: EditorView) {
  const { doc, selection, tabSize, lineBreak } = editor.state;
  const current = doc.lineAt(selection.main.head);
  const prose = (line: string) =>
    line.trim() !== "" && !/^(?: {4}|\t| {0,3}(?:#{1,6}\s|>|[-+*]\s|\d+[.)]\s|[~]{3,}|[\x60]{3,}|\||-{3,}\s*$|={2,}\s*$))/.test(line);
  if (!prose(current.text) || / {2}$|\\$/.test(current.text)) return false;
  for (let node = syntaxTree(editor.state).resolveInner(current.from, 1).parent; node; node = node.parent) {
    if (["FencedCode", "CodeBlock", "Table"].includes(node.name)) return false;
  }

  let first = current;
  let last = current;
  while (first.number > 1) {
    const previous = doc.line(first.number - 1);
    if (!prose(previous.text) || / {2}$|\\$/.test(previous.text)) break;
    first = previous;
  }
  while (last.number < doc.lines) {
    const next = doc.line(last.number + 1);
    if (!prose(next.text) || / {2}$|\\$/.test(next.text)) break;
    last = next;
  }

  const original = editor.state.sliceDoc(first.from, last.to);
  const lines: string[] = [];
  let line = "";
  for (const word of original.trim().split(/\s+/u)) {
    const joined = line ? line + " " + word : word;
    if (line && countColumn(joined, tabSize) > 80) {
      lines.push(line);
      line = word;
    } else {
      line = joined;
    }
  }
  lines.push(line);
  const insert = lines.join(lineBreak);
  if (insert === original) return true;
  editor.dispatch({
    changes: { from: first.from, to: last.to, insert },
    selection: { anchor: first.from },
    userEvent: "input",
  });
  return true;
}
