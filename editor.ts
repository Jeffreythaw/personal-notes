import { MergeView } from "@codemirror/merge";
import { foldAll, unfoldAll } from "@codemirror/language";
import type { StateEffect } from "@codemirror/state";
import { exportRows } from "./export-table";
import { basicSetup } from "codemirror";
import { copyLineDown, indentWithTab, moveLineDown, moveLineUp, redo, selectLine, toggleComment, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { findNext, findPrevious, gotoLine, openSearchPanel, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { languages } from "@codemirror/language-data";
import MarkdownIt from "markdown-it";
import { headings, TASK_MARK, taskListPlugin } from "./markdown-notes";
import { jsonPreview, sourcePreview } from "./code-preview";
import { explainSessionStart } from "./hook-explanation";
import { Minimap } from "./minimap";
import {
  newNotePath, noteStem, parseWikiLinks, resolveWikiLink, retargetWikiLinks, wikiLinkAt, wikiLinkCompletions, wikiLinkHighlights, wikiLinkPlugin,
} from "./wiki-links";
import { contactHighlights, convertCase, highlightStyle, titleCase, wrapParagraph } from "./editor-tools";

type TextEncoding = "utf8" | "utf8-bom" | "utf16-le" | "utf16-be";
type Notebook = { name: string; files: string[]; folders: string[]; sidebar: { pins?: string[]; recent?: string[] }; open?: string };
type SearchMatch = { path: string; snippet: string };
type OpenedFile = { path: string; text: string };
type SyntaxMode = "Markdown" | "Plain Text" | LanguageDescription;
type Explanation = { doc: EditorState["doc"]; status: string; text?: string; failed?: boolean };
type Note = {
  id: string;
  label: string;
  path: string | null;
  state: EditorState;
  syntaxOverride?: SyntaxMode;
  appliedSyntax?: SyntaxMode;
  previewSource?: boolean;
  explanation?: Explanation;
  saved: string;
  savedEditorText: string;
  timer?: number;
  saving?: Promise<void>;
  /** Disk text already reported as conflicting with unsaved edits. */
  diskConflict?: string;
  /** True once the file was reported as moved or deleted on disk. */
  missing?: boolean;
};
type Choice = { label: string; hint?: string; run: () => void };
type PickerMode = "backlinks" | "history" | "files" | "commands" | "contents" | "reload" | "syntax" | "outline";

declare global {
  interface Window {
    webkit: { messageHandlers: { notes: { postMessage(body: object): Promise<unknown> } } };
    keepDrafts: () => Promise<void>;
    flushNotes: () => Promise<boolean>;
    chatChunk: (id: string, text: string) => void;
    diskChanged: () => void;
    runMenuCommand: (command: string) => void;
    testDiagnostics?: string[];
    smokeEditor?: { restart: () => Promise<void>; moveToLine: (line: number) => void; setText: (text: string) => void; selectAll: () => void; linkCompletions: () => string[] };
  }
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element: ${id}`);
  return found as T;
}

function native<T>(action: string, fields: object = {}): Promise<T> {
  return window.webkit.messageHandlers.notes.postMessage({ action, ...fields }) as Promise<T>;
}

const workspace = element("workspace");
const folderName = element("folder-name");
const fileNav = element("notes");
const tabBar = element("tabs");
const empty = element("empty");
const panes = element("panes");
const notebookSidebar = element("notebook-sidebar");
const sidebarButton = element<HTMLButtonElement>("sidebar-toggle");
const previewPane = element("preview-pane");
const previewButton = element<HTMLButtonElement>("preview-toggle");
const preview = element("preview");
const previewScroll = element("preview-scroll");
const previewLabel = element("preview-label");
const previewSource = element<HTMLButtonElement>("preview-source");
const explainButton = element<HTMLButtonElement>("explain-code");
const explanationPanel = element("local-explanation");
const explanationStatus = element("explain-status");
const explanationContent = element("explain-content");
const position = element("position");
const format = element("file-format");
const status = element("status");
const newButton = element<HTMLButtonElement>("new-note");
const folderButton = element<HTMLButtonElement>("open-folder");
const quickButton = element<HTMLButtonElement>("quick-open");
const picker = element<HTMLDialogElement>("picker");
const pickerLabel = element("picker-label");
const query = element<HTMLInputElement>("query");
const matches = element("matches");
const pickerHelp = element("picker-help");
const createButton = element<HTMLButtonElement>("create-note");
const markdownSyntax = markdown({ codeLanguages: languages });
const csharpSyntax = LanguageDescription.matchLanguageName(languages, "C#", false);
const cppSyntax = LanguageDescription.matchLanguageName(languages, "C++", false);
const swiftSyntax = LanguageDescription.matchLanguageName(languages, "Swift", false);
const pythonSyntax = LanguageDescription.matchLanguageName(languages, "Python", false);
const jsonSyntax = LanguageDescription.matchLanguageName(languages, "JSON", false);
const javascriptSyntax = LanguageDescription.matchLanguageName(languages, "JavaScript", false);
const typescriptSyntax = LanguageDescription.matchLanguageName(languages, "TypeScript", false);
const renderer = new MarkdownIt({ html: false });
renderer.use(wikiLinkPlugin, (target: string) => notebook ? resolveWikiLink(target, notebook.files, active?.path) : undefined);
renderer.use(taskListPlugin);
renderer.renderer.rules.image = (tokens, index) => {
  const escape = renderer.utils.escapeHtml;
  const alt = tokens[index].content;
  return `<img class="note-image" alt="${escape(alt)}" data-src="${escape(tokens[index].attrGet("src") ?? "")}">`;
};

let notebook: Notebook | null = null;
const tabs = new Map<string, Note>();
let active: Note | undefined;
let previewVisible = false;
let minimapVisible = false;
let wrapLines = true;
const syntax = new Compartment();
const indentation = new Compartment();
let tabSize = 4;
function reconfigure(note: Note, effects: StateEffect<unknown>) {
  if (note === active) view.dispatch({ effects });
  else if (note === side && second) second.dispatch({ effects });
  else note.state = note.state.update({ effects }).state;
}
const wrapping = new Compartment();
let switching = true;
let opening = 0;
let untitledCount = 0;
const collapsedFolders = new Set<string>();
let previewTimer: number | undefined;
let explaining = false;

const view = new EditorView({ parent: element("editor") });
const minimap = new Minimap(element("minimap"), element<HTMLCanvasElement>("minimap-canvas"), element("minimap-viewport"), view);
if (window.testDiagnostics) {
  window.smokeEditor = {
    async restart() {
      restoring = true;
      for (const note of tabs.values()) window.clearTimeout(note.timer);
      tabs.clear();
      active = undefined;
      await start();
    },
    moveToLine(line) {
      view.focus();
      view.dispatch({ selection: { anchor: view.state.doc.line(line).from } });
    },
    setText(text) {
      view.focus();
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: view.state.toText(text) } });
    },
    selectAll() {
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    },
    // The test window never has focus, so CodeMirror will not open its completion list; ask the editor's sources directly.
    linkCompletions() {
      const position = view.state.selection.main.head;
      const context = {
        state: view.state, pos: position, explicit: true, aborted: false,
        tokenBefore: () => null, addEventListener: () => {},
        matchBefore(pattern: RegExp) {
          const line = view.state.doc.lineAt(position);
          const text = line.text.slice(0, position - line.from);
          const found = new RegExp(pattern.source + (pattern.source.endsWith("$") ? "" : "$")).exec(text);
          return found ? { from: line.from + found.index, to: position, text: found[0] } : null;
        },
      };
      type Source = (input: { matchBefore(pattern: RegExp): { from: number; to: number; text: string } | null }) => { options: { label: string }[] } | null;
      return view.state.languageDataAt<Source>("autocomplete", position)
        .flatMap(source => typeof source === "function" ? source(context)?.options.map(option => option.label) ?? [] : []);
    },
  };
}

function report(message: string, error = false) {
  status.textContent = message;
  status.title = message;
  status.dataset.error = String(error);
}

function problem(error: unknown) {
  report(error instanceof Error ? error.message : String(error), true);
}

function createState(text: string) {
  const lineBreak = text.includes("\r\n") && !/(^|[^\r])\n/.test(text) ? "\r\n" : "\n";
  return EditorState.create({
    doc: text,
    extensions: [
      EditorState.lineSeparator.of(lineBreak),
      Prec.highest(keymap.of([
        { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
        { key: "Mod-Shift-l", run: selectSelectionMatches, preventDefault: true },
        { key: "Mod-l", run: selectLine, preventDefault: true },
        { key: "Mod-f", run: openSearchPanel, preventDefault: true },
        { key: "Mod-g", run: gotoLine, preventDefault: true },
        indentWithTab,
      ])),
      basicSetup,
      indentation.of(EditorState.tabSize.of(tabSize)),
      wrapping.of(wrapLines ? EditorView.lineWrapping : []),
      EditorView.theme({
        "&": { color: "#e9ebf2", backgroundColor: "#191b22" },
        ".cm-content": { caretColor: "#b6f0d3" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#b6f0d3" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { background: "#455b66" },
      }, { dark: true }),
      syntaxHighlighting(highlightStyle),
      contactHighlights,
      wikiLinkHighlights,
      EditorState.languageData.of(() => [{
        autocomplete: wikiLinkCompletions(() => isMarkdown(active?.path ?? null) ? notebook?.files ?? [] : []),
      }]),
      EditorView.domEventHandlers({
        paste(event, editor) {
          const images = imageFiles(event.clipboardData);
          if (!images.length) return false;
          event.preventDefault();
          void addImages(images, editor).catch(problem);
          return true;
        },
        drop(event, editor) {
          const images = imageFiles(event.dataTransfer);
          if (!images.length) return false;
          event.preventDefault();
          const position = editor.posAtCoords({ x: event.clientX, y: event.clientY }) ?? undefined;
          void addImages(images, editor, position).catch(problem);
          return true;
        },
        mousedown(event, editor) {
          if (!event.metaKey || event.button !== 0) return false;
          const position = editor.posAtCoords({ x: event.clientX, y: event.clientY });
          const link = position === null ? undefined : wikiLinkAt(editor, position);
          if (!link) return false;
          event.preventDefault();
          void followWikiLink(link.target, link.heading);
          return true;
        },
      }),
      syntax.of([]),
      EditorView.contentAttributes.of({ "aria-label": "Note editor", spellcheck: "false" }),
      EditorView.updateListener.of(update => {
        if (update.view === second && side) {
          side.state = update.state;
          aiScope();
          if (update.docChanged) scheduleSave(side);
          if (update.docChanged || update.selectionSet) scheduleSnapshot();
          return;
        }
        if (!active) return;
        active.state = update.state;
        aiScope();
        if (update.docChanged || update.selectionSet) scheduleSnapshot();
        showPosition();
        if (update.docChanged || update.geometryChanged || update.viewportChanged) minimap.refresh();
        if (!update.docChanged) return;
        const note = active;
        showExplanation();
        if (note.path === null && note.syntaxOverride === undefined) {
          // Reconfigure outside the current CodeMirror update.
          queueMicrotask(() => configureSyntax(note));
        }
        schedulePreview();
        scheduleSave(note);
      }),
    ],
  });
}

function syntaxFor(note: Note): SyntaxMode {
  if (note.syntaxOverride !== undefined) return note.syntaxOverride;
  if (note.path !== null) {
    if (/\.(md|markdown|mkd|mdx)$/i.test(note.path)) return "Markdown";
    return LanguageDescription.matchFilename(languages, note.path.split("/").at(-1)!) ?? "Plain Text";
  }

  const { doc } = note.state;
  const prefix = doc.sliceString(0, Math.min(2048, doc.length));
  const start = prefix.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");
  const pythonSource = start.replace(/^(?:#[^\n]*(?:\n|$)|\s)+/, "");
  if (swiftSyntax && (/^(?:import\s+[A-Z][\w.]*(?:\s*,\s*[A-Z][\w.]*)*|@main\b|@objc\b)/.test(start) ||
      /^(?:import\s+[A-Z][\w.]*|@main\b)/m.test(prefix))) {
    return swiftSyntax;
  }
  if (pythonSyntax && (/^#![^\r\n]*\bpython(?:[23](?:\.\d+)?)?(?=\s|$)/.test(start) ||
      /^(?:from\s+[\w.]+\s+import\s+|import\s+[a-z_][\w.]*(?:\s*,\s*[a-z_][\w.]*)*|(?:async\s+)?def\s+\w+\s*\([^)]*\)\s*(?:->[^:\n]+)?:|class\s+\w+(?:\([^)]*\))?:)/.test(pythonSource))) {
    return pythonSyntax;
  }
  if (csharpSyntax && /^(?:(?:global\s+)?using\s+[\w.]+\s*;|namespace\s+[\w.]+\s*;|\[(?:assembly|module):|(?:public|internal|private|protected|static|partial|sealed|abstract|readonly|required|async|unsafe|file)\s+(?:(?:public|internal|private|protected|static|partial|sealed|abstract|readonly|required|async|unsafe|file|new|virtual|override|extern)\s+)*(?:class|struct|interface|enum|record|void|int|string|bool|byte|char|decimal|double|float|long|object|short|Task(?:<[^>\n]+>)?|[A-Z][\w.]*)\b)/.test(start)) {
    return csharpSyntax;
  }
  if (cppSyntax && /^(?:#\s*include\s*<(?:iostream|vector|string|algorithm|memory|optional|map|array|cstdint)>\s|using\s+namespace\s+std\s*;|std::\w+)/.test(start)) {
    return cppSyntax;
  }
  if (jsonSyntax && /^(?:\{\s*(?:"|\})|\[\s*(?:\{|\[|"|\]|-?\d|true\b|false\b|null\b))/.test(start)) return jsonSyntax;
  if (/^(?:(?:export|default|async)\s+)*(?:(?:const|let|var)\s+[$\w]+\s*(?:=|:\s*[$\w])|function\s+[$\w]+\s*\(|class\s+[$\w]+[^{\n]*\{|interface\s+[$\w]+[^{\n]*\{|type\s+[$\w]+\s*=)/.test(start)) {
    const typed = /^(?:(?:export|default)\s+)*(?:interface|type)\s/.test(start) ||
      /(?:\(|,|\b(?:const|let|var)\s)\s*[$\w]+\s*\??:\s*(?:string|number|boolean|unknown|never|void|any|[A-Z][$\w]*)\b/.test(start);
    return (typed ? typescriptSyntax : javascriptSyntax) ?? "Markdown";
  }
  return "Markdown";
}

function showSyntax() {
  const mode = active?.appliedSyntax;
  format.textContent = typeof mode === "string" ? mode : mode?.name ?? "";
}

function configureSyntax(note: Note) {
  const mode = syntaxFor(note);
  if (note.appliedSyntax === mode) return;
  note.appliedSyntax = mode;
  const apply = (extension: ReturnType<typeof markdown> | []) => {
    if (note.appliedSyntax !== mode) return;
    const effects = syntax.reconfigure(extension);
    reconfigure(note, effects);
    if (note === active) schedulePreview();
  };
  apply(mode === "Markdown" ? markdownSyntax : mode === "Plain Text" ? [] : mode.support ?? []);
  if (typeof mode !== "string" && !mode.support) {
    void mode.load().then(apply).catch(error => {
      if (note === active && note.appliedSyntax === mode) problem(error);
    });
  }
  if (note === active) {
    showSyntax();
    updatePreview();
  }
}

function updatePreview() {
  const visible = !side && previewVisible && active !== undefined;
  previewPane.hidden = !visible;
  panes.classList.toggle("editor-only", !visible && !side);
  previewButton.disabled = !active;
  previewButton.setAttribute("aria-pressed", String(visible));
  showExplanation();
  schedulePreview(true);
}

function updateMinimap() {
  const visible = minimapVisible && active !== undefined;
  panes.classList.toggle("with-minimap", visible);
  minimap.setVisible(visible);
}

function toggleMinimap() {
  minimapVisible = !minimapVisible;
  updateMinimap();
  void native<void>("minimapState", { visible: minimapVisible }).catch(problem);
}

function toggleWrap() {
  wrapLines = !wrapLines;
  for (const note of tabs.values()) {
    const effects = wrapping.reconfigure(wrapLines ? EditorView.lineWrapping : []);
    reconfigure(note, effects);
  }
}

const segmenter = new Intl.Segmenter("my", { granularity: "word" });
let counted: EditorState["doc"] | undefined;
let countedNote: Note | undefined;
let countTimer: number | undefined;
function showCounts() {
  if (!counted) {
    element("counts").textContent = "";
    return;
  }
  const text = counted.toString();
  let words = 0;
  for (const part of segmenter.segment(text)) if (part.isWordLike) words++;
  element("counts").textContent = words + " words · " + [...text].length + " chars";
}

function showPosition() {
  if (counted !== active?.state.doc) {
    counted = active?.state.doc;
    window.clearTimeout(countTimer);
    if (countedNote === active) countTimer = window.setTimeout(showCounts, 300);
    else showCounts();
    countedNote = active;
  }
  if (!active) {
    position.textContent = "";
    return;
  }
  const selection = view.state.selection;
  const offset = selection.main.head;
  const line = view.state.doc.lineAt(offset);
  const column = offset - line.from + 1;
  position.textContent = selection.ranges.length > 1
    ? `${selection.ranges.length} selections`
    : `Ln ${line.number}, Col ${column}`;
}

let previewedDoc: EditorState["doc"] | undefined;

/** Flips the `[ ]` marker behind a preview checkbox. */
function toggleTask(number: number) {
  // A preview that lags behind the editor could point at the wrong line, so redraw it instead.
  if (!active || view.state.doc !== previewedDoc) return schedulePreview(true);
  const line = view.state.doc.line(number);
  const match = TASK_MARK.exec(line.text);
  if (!match) return;
  const from = line.from + match[1].length;
  view.dispatch({ changes: { from, to: from + 1, insert: match[2] === " " ? "x" : " " }, userEvent: "input" });
  schedulePreview(true);
}

function schedulePreview(immediate = false) {
  window.clearTimeout(previewTimer);
  if (!active || previewPane.hidden) return;
  const render = () => {
    const note = active;
    if (!note || previewPane.hidden) return;
    const mode = note.appliedSyntax;
    const isJSON = mode === jsonSyntax && mode !== undefined;
    previewSource.hidden = !isJSON;
    previewSource.setAttribute("aria-pressed", String(isJSON && Boolean(note.previewSource)));
    previewLabel.textContent = isJSON ? "JSON Preview" : typeof mode === "object" ? mode.name + " Preview" : "Preview";
    if (mode === undefined || mode === "Markdown") {
      previewedDoc = note.state.doc;
      preview.innerHTML = renderer.render(note.state.doc.toString());
      loadImages(note);
    } else if (isJSON && !note.previewSource && note.state.doc.length <= 150_000) {
      preview.replaceChildren(jsonPreview(note.state.doc.toString()));
    } else {
      preview.replaceChildren(sourcePreview(note.state));
    }
  };
  if (immediate) render();
  else previewTimer = window.setTimeout(render, 100);
}

function toggleSidebar() {
  const show = notebookSidebar.hidden;
  if (!show && notebookSidebar.contains(document.activeElement)) {
    if (active) view.focus();
    else sidebarButton.focus();
  }
  scheduleSnapshot();
  notebookSidebar.hidden = !show;
  workspace.classList.toggle("sidebar-hidden", !show);
  sidebarButton.setAttribute("aria-expanded", String(show));
}

function togglePreview() {
  if (!active) return;
  scheduleSnapshot();
  if (side) { syncSplit(undefined); previewVisible = true; } else previewVisible = !previewVisible;
  updatePreview();
}

function showExplanation() {
  const result = active?.explanation;
  const visible = result !== undefined && result.doc === active?.state.doc;
  explanationPanel.hidden = !visible;
  explainButton.disabled = explaining || !active?.state.doc.length;
  explanationStatus.textContent = visible ? result.status : "";
  explanationStatus.dataset.error = String(visible && Boolean(result.failed));
  explanationContent.textContent = visible ? result.text ?? "" : "";
}

async function explainCode() {
  const note = active;
  if (!note || explaining) return;
  const { doc, selection } = note.state;
  const { from, to, empty } = selection.main;
  const first = empty ? 0 : from;
  const last = empty ? doc.length : to;
  const source = last - first <= 12_000 ? doc.sliceString(first, last) : "";
  if (!source.trim() || new TextEncoder().encode(source).length > 12_000) {
    note.explanation = { doc, status: "Select a code excerpt of up to 12 KB to explain.", failed: true };
    previewVisible = true;
    updatePreview();
    return;
  }
  const scope = empty ? "Whole note" : "Selection";
  const walkthrough = explainSessionStart(source);
  if (walkthrough) {
    note.explanation = { doc, text: walkthrough, status: "Codex hook walkthrough · မြန်မာ · " + scope };
    previewVisible = true;
    updatePreview();
    explanationPanel.scrollIntoView({ block: "nearest" });
    return;
  }
  explaining = true;
  note.explanation = { doc, status: "Ollama is explaining " + (empty ? "this note…" : "the selection…") };
  previewVisible = true;
  updatePreview();
  explanationPanel.scrollIntoView({ block: "nearest" });
  try {
    const result = await native<{ text: string; model: string }>("explainCode", {
      source,
      syntax: format.textContent,
      firstLine: doc.lineAt(first).number,
    });
    note.explanation = { doc, text: result.text, status: "Ollama · " + result.model + " · မြန်မာ · " + scope };
  } catch (error) {
    note.explanation = { doc, status: error instanceof Error ? error.message : String(error), failed: true };
  } finally {
    explaining = false;
    showExplanation();
    if (note === active && !explanationPanel.hidden && !previewPane.hidden) {
      explanationPanel.scrollIntoView({ block: "nearest" });
    }
  }
}

function noteText(note: Note) {
  return note.state.sliceDoc();
}

async function save(note: Note, encoding?: TextEncoding): Promise<void> {
  if (note.path === null) return;
  window.clearTimeout(note.timer);
  while (note.saving) await note.saving;
  const text = noteText(note);
  if (text === note.savedEditorText && !encoding) return;
  const job = native<void>("save", { path: note.path, text, expected: note.saved, ...(encoding ? { encoding } : {}) });
  note.saving = job.then(() => {
    note.saved = text;
    note.savedEditorText = text;
    scheduleSnapshot();
    note.diskConflict = undefined;
    note.missing = false;
  });
  try {
    await note.saving;
    if (note === active) report(noteText(note) === note.savedEditorText ? "Saved to disk" : "Unsaved changes");
  } finally {
    note.saving = undefined;
  }
}

function scheduleSave(note: Note) {
  if (note.path === null) {
    report("Untitled note · ⌘S to save");
    return;
  }
  report("Unsaved changes");
  window.clearTimeout(note.timer);
  note.timer = window.setTimeout(() => { void save(note).catch(problem); }, 550);
}

async function saveActiveNote(saveAs = false, encoding?: TextEncoding) {
  const note = second?.hasFocus ? side : active;
  if (!note || switching || picker.open) return;
  if (note.path !== null && !saveAs) {
    await save(note, encoding).catch(problem);
    return;
  }

  switching = true;
  workspace.inert = true;
  const text = noteText(note);
  const oldBase = notebook ? note.path ?? UNSAVED_BASE : undefined;
  try {
    await note.saving?.catch(() => {});
    const mode = syntaxFor(note);
    const extension = typeof mode === "string" ? mode === "Plain Text" ? "txt" : "md" : mode.extensions[0] ?? "txt";
    const name = note.path?.split("/").at(-1) ?? note.label + "." + extension;
    const result = await native<{ path: string; notebook: Notebook } | null>(
      "saveNew", { name, text, ...(encoding ? { encoding } : {}) },
    );
    if (!result) return;
    notebook = result.notebook;
    tabs.delete(note.id);
    note.id = result.path;
    note.label = fileName(result.path);
    note.path = result.path;
    note.saved = text;
    note.savedEditorText = text;
    scheduleSnapshot();
    tabs.set(note.id, note);
    renderNotebook();
    showNote(note);
    configureSyntax(note);
    report("Saved to disk");
    if (oldBase && !oldBase.startsWith("file:") && !result.path.startsWith("file:") && isMarkdown(result.path)
        && parentOf(oldBase) !== parentOf(result.path)) {
      const fixed = await rebaseMovedNote(oldBase, result.path);
      if (fixed) report("Saved to disk · Fixed " + fixed + (fixed === 1 ? " relative link" : " relative links"));
    }
  } catch (error) {
    problem(error);
  } finally {
    workspace.inert = false;
    switching = false;
    view.focus();
  }
}

async function flush(): Promise<boolean> {
  try {
    for (const note of tabs.values()) await save(note);
    return true;
  } catch (error) {
    problem(error);
    return false;
  }
}

window.keepDrafts = async () => {
  if (switching || restoring) throw new Error("Wait for the current operation to finish.");
  workspace.inert = true;
  try { await snapshot(); }
  finally { workspace.inert = false; }
};

window.flushNotes = async () => {
  if (switching || restoring) return false;
  switching = true;
  workspace.inert = true;
  try {
    const saved = await flush();
    await snapshot().catch(problem);
    const draft = Array.from(tabs.values()).find(note => note.path === null && noteText(note) !== "");
    if (draft) {
      showNote(draft);
      report("Press ⌘S to save the untitled note, or close its tab to discard it.", true);
      return false;
    }
    return saved;
  } finally {
    workspace.inert = false;
    switching = false;
    if (active) view.focus();
  }
};

function showNote(note?: Note) {
  const previous = active;
  active = note;
  changeTarget(note);
  if (side) syncSplit(side === note ? previous : side);
  scheduleSnapshot();
  empty.hidden = Boolean(note);
  panes.hidden = !note;
  if (note) {
    view.setState(note.state);
    report(note.path === null
      ? "Untitled note · ⌘S to save"
      : noteText(note) === note.savedEditorText ? note.path : `Unsaved changes · ${note.path}`);
    previewScroll.scrollTop = 0;
    view.focus();
  }
  showSyntax();
  updatePreview();
  updateMinimap();
  showPosition();
  renderTabs();
  void refreshBacklinks();
  for (const button of fileNav.querySelectorAll<HTMLButtonElement>(".note")) {
    if (button.dataset.path === note?.path) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function openDocument({ path, text }: OpenedFile) {
  const open = tabs.get(path);
  if (open) {
    showNote(open);
    return;
  }
  const state = createState(text);
  const note = { id: path, label: fileName(path), path, state, saved: text, savedEditorText: state.sliceDoc() };
  tabs.set(path, note);
  showNote(note);
  configureSyntax(note);
}

async function openFiles() {
  if (switching || picker.open) return;
  switching = true;
  ++opening;
  try {
    const { documents, errors } = await native<{ documents: OpenedFile[]; errors: string[] }>("openFiles");
    for (const document of documents) openDocument(document);
    if (errors.length) report(errors.join(" · "), true);
  } catch (error) {
    problem(error);
  } finally {
    switching = false;
    if (active) view.focus();
  }
}

async function openNote(path: string) {
  if (switching) return;
  if (notebook?.files.includes(path)) {
    void native("manage", { operation: "recent", path, target: "" }).then(() => window.diskChanged()).catch(problem);
  }
  const request = ++opening;
  const open = tabs.get(path);
  if (open) {
    showNote(open);
    return;
  }
  try {
    const text = await native<string>("read", { path });
    if (request !== opening) return;
    openDocument({ path, text });
  } catch (error) {
    problem(error);
  }
}

async function closeNote(note = active) {
  if (!note || switching) return;
  try {
    if (note.path === null) {
      if (noteText(note) !== "") {
        switching = true;
        workspace.inert = true;
        try {
          if (!await native<boolean>("discardDraft", { name: note.label })) return;
        } finally {
          workspace.inert = false;
          switching = false;
          if (active === note) view.focus();
        }
      }
    } else {
      await save(note);
      if (noteText(note) !== note.savedEditorText) return;
    }
    tabs.delete(note.id);
    if (active === note) showNote(Array.from(tabs.values()).at(-1));
    else renderTabs();
    await snapshot();
  } catch (error) {
    problem(error);
  }
}

function button(label: string, action: () => void, className?: string) {
  const control = document.createElement("button");
  control.textContent = label;
  control.className = className ?? "";
  control.addEventListener("click", action);
  return control;
}

function fileName(path: string) {
  return path.split("/").at(-1)!.replace(/\.md$/i, "");
}

function renderTabs() {
  if (side) syncSplit(side);
  tabBar.replaceChildren();
  for (const note of tabs.values()) {
    const tab = document.createElement("div");
    tab.className = note === active ? "tab active" : "tab";
    const open = button(note.label, () => {
      if (switching) return;
      ++opening;
      showNote(note);
    }, "tab-title");
    open.title = note.path ?? note.label;
    if (note === active) open.setAttribute("aria-current", "page");
    const close = button("×", () => { void closeNote(note); }, "close");
    close.setAttribute("aria-label", `Close ${note.label}`);
    tab.append(open, close);
    tabBar.append(tab);
  }
  tabBar.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

const manager = element<HTMLDialogElement>("manage");
const actions = element("manage-actions");
const filename = element<HTMLInputElement>("manage-name");
const destination = element<HTMLSelectElement>("manage-folder");
const confirmAction = element<HTMLButtonElement>("manage-confirm");
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const basename = (path: string) => path.split("/").at(-1)!;
const joinPath = (folder: string, name: string) => folder ? folder + "/" + name : name;
let dragged = "";

async function manage(operation: string, path: string, target = "") {
  if (!notebook || switching) return;
  const note = tabs.get(path);
  const modifying = ["move", "copy", "trash"].includes(operation);
  if (modifying && tabs.has(target)) throw new Error("Destination already open.");
  switching = true;
  ++opening;
  workspace.inert = true;
  try {
    if (note && modifying) await save(note);
    const relink = operation === "move" && isMarkdown(path) && isMarkdown(target) ? await linksTo(path) : [];
    const oldFiles = notebook.files;
    await native("manage", { operation, path, target, ...(note && modifying ? { expected: note.saved } : {}) });
    if (note && operation === "move") {
      tabs.delete(path);
      note.id = note.path = target;
      note.label = fileName(target);
      tabs.set(target, note);
      configureSyntax(note);
    }
    if (note && operation === "trash") {
      tabs.delete(path);
      if (note === active) showNote([...tabs.values()].at(-1));
    }
    manager.close();
    renderTabs();
    await snapshot();
    notebook = await native<Notebook>("list");
    renderNotebook();
    const rebased = operation === "move" && isMarkdown(target) && parentOf(path) !== parentOf(target)
      ? await rebaseMovedNote(path, target) : 0;
    const updated = (relink.length ? await updateLinks(relink, path, target, oldFiles) : "")
      + (rebased ? " · Fixed " + rebased + (rebased === 1 ? " relative link" : " relative links") : "");
    report((operation === "trash" ? "Moved to Trash" : operation === "forgetRecent" ? "Removed from Recent" : target || path) + updated);
  } finally {
    switching = false;
    workspace.inert = false;
  }
}

/** Rewrites `![](…)` and `[](…)` paths in `text` so they still reach the same files after the note moves. Code blocks are left alone. */
function rebaseRelativeLinks(text: string, oldPath: string, newPath: string): { text: string; count: number } {
  let count = 0, fence = "";
  const link = /(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\s]+)((?:\s+"[^"\n]*")?\))/g;
  const lines = text.split("\n").map(line => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (marker && (!fence || marker.startsWith(fence))) { fence = fence ? "" : marker; return line; }
    if (fence) return line;
    return line.replace(link, (whole: string, open: string, raw: string, close: string) => {
      const bracketed = raw.startsWith("<");
      const source = bracketed ? raw.slice(1, -1) : raw;
      if (source.startsWith("/") || source.startsWith("#")) return whole;
      const target = resolveAsset(bracketed ? encodeURI(source) : source, oldPath);
      if (!target) return whole;
      const moved = relativeTo(newPath, target);
      if (moved === relativeTo(oldPath, target)) return whole;
      const suffix = source.match(/[?#].*$/)?.[0] ?? "";
      count++;
      return open + (bracketed ? "<" + moved + suffix + ">" : encodeURI(moved) + suffix) + close;
    });
  });
  return { text: lines.join("\n"), count };
}

async function rebaseMovedNote(oldPath: string, newPath: string): Promise<number> {
  const note = tabs.get(newPath);
  try {
    const before = await native<string>("read", { path: newPath });
    const { text, count } = rebaseRelativeLinks(before, oldPath, newPath);
    if (!count) return 0;
    await native("save", { path: newPath, expected: before, text });
    if (note) replaceFromDisk(note, text);
    return count;
  } catch (error) {
    problem(error);
    return 0;
  }
}

/** Notes whose links point to `path`, saving open tabs first so the disk scan is current. */
async function linksTo(path: string): Promise<string[]> {
  for (const open of tabs.values()) {
    if (open.path !== null && isMarkdown(open.path) && noteText(open) !== open.savedEditorText) await save(open);
  }
  linkIndex = undefined;
  const files = notebook?.files ?? [];
  const lines = await native<LinkLine[]>("wikiLinks");
  return [...new Set(lines
    .filter(line => parseWikiLinks(line.text).some(link => resolveWikiLink(link.target, files, line.path) === path))
    .map(line => line.path))];
}

/** Points links in `sources` at the note's new path; returns a status suffix. */
async function updateLinks(sources: string[], oldPath: string, newPath: string, oldFiles: string[]): Promise<string> {
  const newFiles = notebook?.files ?? [];
  let links = 0, notes = 0;
  const failed: string[] = [];
  for (const from of sources) {
    const newFrom = from === oldPath ? newPath : from;
    const note = tabs.get(newFrom);
    try {
      if (note && (note.saving || noteText(note) !== note.savedEditorText)) throw new Error("unsaved");
      const before = await native<string>("read", { path: newFrom });
      const { text, count } = retargetWikiLinks(before, { from, newFrom, oldPath, newPath, oldFiles, newFiles });
      if (!count) continue;
      await native("save", { path: newFrom, expected: before, text });
      if (note) replaceFromDisk(note, text);
      links += count;
      notes++;
    } catch { failed.push(newFrom); }
  }
  linkIndex = undefined;
  refreshBacklinks();
  if (!links && !failed.length) return "";
  return " · Updated " + links + (links === 1 ? " link" : " links") + " in " + notes + (notes === 1 ? " note" : " notes")
    + (failed.length ? " · Skipped: " + failed.join(", ") : "");
}

function fileActions(path: string, initial = "", folder = "") {
  if (!notebook || switching || manager.open) return;
  const label = element("manage-title"), error = element("manage-error");
  const names: Record<string, string> = { rename: "Rename", move: "Move", copy: "Duplicate",
    pin: notebook.sidebar.pins?.includes(path) ? "Unpin" : "Pin", trash: "Move to Trash", folder: "New Folder" };
  error.textContent = "";
  label.textContent = path;
  actions.hidden = false;
  confirmAction.hidden = filename.hidden = destination.hidden = true;
  function choose(op: string) {
    actions.hidden = true;
    label.textContent = names[op] + (path ? " · " + path : "");
    confirmAction.hidden = false;
    confirmAction.textContent = names[op];
    confirmAction.classList.toggle("danger", op === "trash");
    filename.hidden = !["rename", "copy", "folder"].includes(op);
    filename.value = op === "copy" ? basename(path).replace(/(\.[^.]+)$/, " copy$1") : basename(path);
    destination.hidden = !["move", "folder", "copy"].includes(op);
    destination.replaceChildren(new Option("Notebook root", ""), ...notebook!.folders.map(f => new Option(f, f)));
    destination.value = initial ? folder : parentOf(path);
    if (!filename.hidden) { filename.focus(); filename.select(); }
    confirmAction.onclick = async () => {
      const name = filename.value.trim();
      if (!filename.hidden && (!name || name.includes("/"))) { error.textContent = "Enter a single name."; return; }
      const target = op === "move" ? joinPath(destination.value, basename(path)) :
        filename.hidden ? "" : joinPath(op === "rename" ? parentOf(path) : destination.value, name);
      confirmAction.disabled = true;
      try { await manage(op === "rename" ? "move" : op, path, target); }
      catch (e) { if (manager.open) error.textContent = String(e); else problem(e); }
      finally { confirmAction.disabled = false; }
    };
  }
  actions.replaceChildren(...["rename","move","copy","pin","trash"].map(op => button(names[op], () => choose(op))));
  manager.showModal();
  if (initial) choose(initial);
}

element("manage-cancel").onclick = () => manager.close();
element("new-folder").onclick = () => fileActions("", "folder");
element("expand-folders").onclick = () => {
  const groups = [...fileNav.querySelectorAll("details")];
  const expand = groups.some(group => !group.open);
  for (const group of groups) group.open = expand;
};

function dropTarget(node: HTMLElement, folder: string) {
  node.ondragover = event => { if (dragged) { event.preventDefault(); event.stopPropagation(); } };
  node.ondrop = event => {
    if (!dragged) return;
    event.preventDefault(); event.stopPropagation();
    if (parentOf(dragged) !== folder) fileActions(dragged, "move", folder);
    dragged = "";
  };
}

function noteRow(path: string, shortcut?: "pins" | "recent") {
  const row = document.createElement("div");
  row.className = "note-row";
  const entry = button(fileName(path), () => { void openNote(path); }, "note");
  entry.dataset.path = path;
  entry.title = path;
  entry.draggable = shortcut !== "recent";
  entry.ondragstart = e => { dragged = path; e.dataTransfer?.setData("text/plain", path); };
  entry.ondragend = () => { dragged = ""; };
  const actions = () => {
    if (shortcut === "recent") void manage("forgetRecent", path).catch(problem);
    else fileActions(path);
  };
  row.oncontextmenu = e => {
    if (shortcut === "recent") return;
    e.preventDefault();
    actions();
  };
  if (path === active?.path) entry.setAttribute("aria-current", "page");
  const more = button(shortcut === "recent" ? "×" : "…", actions);
  const label = shortcut === "recent" ? "Remove from Recent: " + path : "Actions for " + path;
  more.setAttribute("aria-label", label);
  more.title = label;
  row.append(entry, more);
  if (!shortcut) dropTarget(row, parentOf(path));
  return row;
}

function renderNotebook() {
  const folders = new Map<string, HTMLElement>([["", fileNav]]);
  fileNav.replaceChildren();
  folderName.textContent = notebook?.name ?? "Notebook";
  folderName.title = folderName.textContent;
  quickButton.disabled = !notebook;
  element("empty-title").textContent = "No note open";
  element("empty-detail").textContent = notebook
    ? "Create a note or choose one from the sidebar."
    : "Write a note now, then choose where to save it.";
  element("empty-action").textContent = "New Note";

  element("folder-tools").hidden = !notebook;
  if (!notebook) return;
  dropTarget(folderName, "");
  for (const key of ["pins", "recent"] as const) {
    const paths = notebook.sidebar[key]?.filter(path => notebook!.files.includes(path));
    if (!paths?.length) continue;
    const group = document.createElement("details");
    const title = document.createElement("summary");
    title.textContent = key === "pins" ? "Pinned" : "Recent";
    group.open = !collapsedFolders.has(":" + key) && (key === "pins" || collapsedFolders.has(":recent-open"));
    group.ontoggle = () => {
      if (group.open) collapsedFolders.delete(":" + key); else collapsedFolders.add(":" + key);
      if (key === "recent" && group.open) collapsedFolders.add(":recent-open");
    };
    group.append(title, ...paths.map(path => noteRow(path, key)));
    fileNav.append(group);
  }
  for (const directory of notebook.folders) {
    const parts = directory.split("/");
    let parent = fileNav;
    let folder = "";
    for (const part of parts) {
      folder = folder ? `${folder}/${part}` : part;
      const existing = folders.get(folder);
      if (existing) {
        parent = existing;
        continue;
      }
      const identifier = folder;
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const children = document.createElement("div");
      details.open = !collapsedFolders.has(identifier);
      details.addEventListener("toggle", () => {
        if (details.open) collapsedFolders.delete(identifier);
        else collapsedFolders.add(identifier);
      });
      summary.textContent = part;
      dropTarget(summary, identifier);
      details.append(summary, children);
      parent.append(details);
      folders.set(folder, children);
      parent = children;
    }
  }
  for (const path of notebook.files) (folders.get(parentOf(path)) ?? fileNav).append(noteRow(path));
}

async function chooseNotebook() {
  if (switching) return false;
  switching = true;
  ++opening;
  workspace.inert = true;
  let selected: Notebook | null;
  try {
    if (!await flush()) return false;
    selected = await native<Notebook | null>("choose");
    if (!selected) return false;
    notebook = selected;
    collapsedFolders.clear();
    for (const [id, note] of tabs) {
      if (note.path !== null && !note.path.startsWith("file:")) tabs.delete(id);
    }
    showNote(active && tabs.has(active.id) ? active : Array.from(tabs.values()).at(-1));
    renderNotebook();
    if (!active) report(`Opened ${selected.name}`);
  } catch (error) {
    problem(error);
    return false;
  } finally {
    switching = false;
    workspace.inert = false;
  }
  const first = selected.open ?? (!active ? selected.files[0] : undefined);
  if (first) await openNote(first);
  return true;
}

function requestNewNote() {
  if (switching) return;
  ++opening;
  const number = ++untitledCount;
  const note: Note = {
    id: `draft:${number}`,
    label: number === 1 ? "Untitled" : `Untitled ${number}`,
    path: null,
    state: createState(""),
    saved: "",
    savedEditorText: "",
  };
  tabs.set(note.id, note);
  showNote(note);
  configureSyntax(note);
}

async function reloadNote() {
  const note = active;
  if (!note || switching || note.path === null) return;
  switching = true;
  query.readOnly = true;
  createButton.disabled = true;
  window.clearTimeout(note.timer);
  try {
    await note.saving?.catch(() => {});
    const text = await native<string>("read", { path: note.path });
    note.state = createState(text);
    note.appliedSyntax = undefined;
    note.saved = text;
    note.savedEditorText = note.state.sliceDoc();
    note.diskConflict = undefined;
    note.missing = false;
    picker.close();
    showNote(note);
    configureSyntax(note);
    report("Reloaded from disk");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (picker.open) pickerHelp.textContent = message;
    else problem(error);
  } finally {
    switching = false;
    query.readOnly = false;
    createButton.disabled = false;
  }
}

async function refreshNotebook() {
  if (switching || !notebook) return;
  try {
    notebook = await native<Notebook>("list");
    renderNotebook();
    report("Notebook refreshed");
  } catch (error) {
    problem(error);
  }
}

/** Replaces a tab that has no unsaved edits with the text now on disk, keeping the cursor and scroll position. */
function replaceFromDisk(note: Note, text: string) {
  const head = note.state.selection.main.head;
  const scroll = note === active ? view.scrollDOM.scrollTop : 0;
  const fresh = createState(text);
  note.state = fresh.update({ selection: { anchor: Math.min(head, fresh.doc.length) } }).state;
  note.saved = text;
  note.savedEditorText = note.state.sliceDoc();
  note.diskConflict = undefined;
  if (note === side) second?.setState(note.state);
  if (note === active) {
    view.setState(note.state);
    view.scrollDOM.scrollTop = scroll;
    updatePreview();
    updateMinimap();
    showPosition();
  }
  configureSyntax(note);
}

/** Brings the sidebar and open tabs up to date after files change outside the app. */
async function checkDisk() {
  if (switching) {
    window.setTimeout(() => window.diskChanged(), 400);
    return;
  }
  if (notebook) {
    const listed = await native<Notebook | null>("list").catch(() => null);
    if (listed && !switching && JSON.stringify(listed) !== JSON.stringify(notebook)) {
      notebook = listed;
      renderNotebook();
    }
  }
  const updated: string[] = [];
  const warnings: string[] = [];
  for (const note of Array.from(tabs.values())) {
    const path = note.path;
    if (path === null || note.saving) continue;
    let text: string;
    try {
      text = await native<string>("read", { path });
    } catch {
      if (tabs.has(note.id) && note.path === path && !note.missing) {
        note.missing = true;
        warnings.push(`${note.label} was moved or deleted on disk. Use Save As to keep it.`);
      }
      continue;
    }
    // The tab may have changed while the file was being read.
    if (!tabs.has(note.id) || note.path !== path || note.saving) continue;
    note.missing = false;
    if (text === note.saved) continue;
    if (noteText(note) === note.savedEditorText) {
      replaceFromDisk(note, text);
      updated.push(note.label);
    } else if (note.diskConflict !== text) {
      note.diskConflict = text;
      warnings.push(`${note.label} changed on disk. Your edits are kept here: use Save As to keep both, or Reload from Disk.`);
    }
  }
  if (warnings.length) report(warnings.join(" · "), true);
  else if (updated.length) report(`Updated from disk: ${updated.join(", ")}`);
}

let diskCheck: Promise<void> | undefined;
let diskCheckAgain = false;

window.diskChanged = () => {
  linkIndex = undefined;
  imageCache.clear();
  void refreshBacklinks();
  if (diskCheck) {
    diskCheckAgain = true;
    return;
  }
  diskCheck = (async () => {
    do {
      diskCheckAgain = false;
      await checkDisk().catch(problem);
    } while (diskCheckAgain);
  })().finally(() => { diskCheck = undefined; });
};

function isMarkdown(path: string | null) {
  return path === null || /\.(md|markdown|mkd|mdx)$/i.test(path);
}

const imageCache = new Map<string, Promise<string>>();
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/bmp", "image/tiff"];

/** Notebook path of a Markdown image source, relative to the note, or undefined for online or invalid sources. */
function resolveAsset(source: string, notePath: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(source) || source.startsWith("//")) return undefined;
  let decoded: string;
  try { decoded = decodeURI(source.replace(/[?#].*$/, "")); } catch { return undefined; }
  const parts = decoded.startsWith("/") ? [] : notePath.split("/").slice(0, -1);
  for (const part of decoded.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return undefined; parts.pop(); }
    else parts.push(part);
  }
  return parts.length ? parts.join("/") : undefined;
}

function relativeTo(notePath: string, target: string) {
  const from = notePath.split("/").slice(0, -1), to = target.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
}

function loadImages(note: Note) {
  for (const image of preview.querySelectorAll<HTMLImageElement>("img[data-src]")) {
    const source = image.dataset.src!;
    const missing = (why: string) => {
      const label = document.createElement("span");
      label.className = "image-missing";
      label.textContent = (image.alt || source || "Image") + " · " + why;
      image.replaceWith(label);
    };
    if (/^data:image\//i.test(source)) { image.src = source; continue; }
    const base = imageBase(note);
    const path = base ? resolveAsset(source, base) : undefined;
    if (!path) { missing(/^[a-z]+:|^\/\//i.test(source) ? "online images are not loaded" : "image not found"); continue; }
    let job = imageCache.get(path);
    if (!job) {
      job = native<string>("image", { path });
      imageCache.set(path, job);
    }
    job.then(url => { image.src = url; }, () => missing("image not found"));
  }
}

/** Where a note's relative image paths start from; an unsaved note counts as being at the notebook root. */
function imageBase(note: Note): string | undefined {
  if (!notebook) return undefined;
  if (note.path === null) return UNSAVED_BASE;
  return note.path.startsWith("file:") ? undefined : note.path;
}
const UNSAVED_BASE = "Untitled.md";

function imageFiles(data: DataTransfer | null): File[] {
  return [...(data?.files ?? [])].filter(file => IMAGE_TYPES.includes(file.type));
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Saves images into the notebook's attachments folder and inserts Markdown image links. */
async function addImages(images: File[], editor: EditorView, position?: number) {
  const note = editor === view ? active : side;
  if (!note) return;
  if (!notebook) { report("Open a notebook folder first to add images"); return; }
  if (!isMarkdown(note.path) || (note.path !== null && !notebook.files.includes(note.path)) || (note.path === null && syntaxFor(note) !== "Markdown")) {
    report("Images can be added to Markdown notes in the notebook");
    return;
  }
  const base = imageBase(note)!;
  const links: string[] = [];
  for (const image of images) {
    if (image.size > 20_000_000) { report("Images over 20 MB are not added"); continue; }
    const path = await native<string>("saveImage", { data: await base64(image), type: image.type });
    links.push(`![](${encodeURI(relativeTo(base, path))})`);
  }
  if (!links.length) return;
  if ((editor === view ? active : side) !== note) { report("Image saved in attachments"); return; }
  const text = links.join("\n");
  if (position === undefined) editor.dispatch(editor.state.replaceSelection(text));
  else editor.dispatch({ changes: { from: position, insert: text }, selection: { anchor: position + text.length } });
  report(links.length === 1 ? "Image added to attachments" : links.length + " images added to attachments");
}

type LinkLine = { path: string; line: number; text: string };
let linkIndex: Promise<LinkLine[]> | undefined;
let backlinks: LinkLine[] = [];
let backlinkGeneration = 0;
const backlinkButton = element<HTMLButtonElement>("backlinks");
const backlinkPanel = element("backlinks-panel");
const backlinkList = element("backlinks-list");

/** Lines in other notes whose wiki links point to `path`, using unsaved text for open tabs. */
async function findBacklinks(path: string): Promise<LinkLine[]> {
  const files = notebook?.files ?? [];
  linkIndex ??= native<LinkLine[]>("wikiLinks").catch(error => { linkIndex = undefined; throw error; });
  const lines = (await linkIndex).filter(line => !tabs.has(line.path));
  for (const note of tabs.values()) {
    if (note.path === null || !files.includes(note.path) || !isMarkdown(note.path)) continue;
    noteText(note).split(/\r?\n/).forEach((text, index) => {
      if (text.includes("[[")) lines.push({ path: note.path!, line: index + 1, text });
    });
  }
  return lines
    .filter(line => line.path !== path && parseWikiLinks(line.text).some(link => resolveWikiLink(link.target, files, line.path) === path))
    .sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line);
}

async function refreshBacklinks() {
  const generation = ++backlinkGeneration;
  const path = active?.path;
  if (!notebook || !path || !isMarkdown(path) || !notebook.files.includes(path)) {
    backlinks = [];
  } else {
    try {
      const found = await findBacklinks(path);
      if (generation !== backlinkGeneration) return;
      backlinks = found;
    } catch {
      if (generation !== backlinkGeneration) return;
      backlinks = [];
    }
  }
  const notes = new Set(backlinks.map(line => line.path)).size;
  backlinkButton.hidden = notes === 0;
  backlinkButton.textContent = `← ${notes} linked`;
  backlinkButton.title = `${notes} ${notes === 1 ? "note links" : "notes link"} here · ⌘⇧B`;
  backlinkPanel.hidden = notes === 0;
  backlinkList.replaceChildren(...backlinks.map(line => {
    const entry = button("", () => { void openAtLine(line.path, line.line); }, "backlink");
    const name = document.createElement("strong");
    name.textContent = noteStem(line.path);
    const snippet = document.createElement("span");
    snippet.textContent = line.text.trim().slice(0, 160);
    entry.append(name, snippet);
    return entry;
  }));
}

function goToLine(editor: EditorView, number: number) {
  const line = editor.state.doc.line(Math.max(1, Math.min(number, editor.state.doc.lines)));
  editor.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) });
  editor.focus();
}

async function openAtLine(path: string, line: number) {
  await openNote(path);
  if (active?.path === path) goToLine(view, line);
}

/** Opens the note a wiki link points to, creating it in the notebook when it does not exist yet. */
async function followWikiLink(target: string, heading?: string) {
  if (!notebook) {
    report("Open a notebook folder to follow links between notes.", true);
    return;
  }
  let path = resolveWikiLink(target, notebook.files, active?.path);
  if (!path) {
    const created = newNotePath(target);
    if (!created) {
      report(`"${target}" cannot be used as a note name.`, true);
      return;
    }
    try {
      await native<void>("createNote", { path: created, text: `# ${created.split("/").at(-1)!.replace(/\.md$/i, "")}\n\n` });
      notebook = await native<Notebook>("list");
      renderNotebook();
      path = created;
    } catch (error) {
      problem(error);
      return;
    }
  }
  await openNote(path);
  if (active?.path !== path) return;
  if (heading) {
    const wanted = heading.normalize("NFC").toLocaleLowerCase();
    for (let number = 1; number <= view.state.doc.lines; number++) {
      const match = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(view.state.doc.line(number).text);
      if (match && match[1].normalize("NFC").toLocaleLowerCase() === wanted) {
        goToLine(view, number);
        return;
      }
    }
    report(`Heading "${heading}" not found in ${noteStem(path)}`, true);
  }
}

preview.addEventListener("click", event => {
  const box = (event.target as Element).closest?.<HTMLInputElement>("input.task");
  if (box) {
    event.preventDefault();
    // The browser restores the old checked state after this handler, so redraw on the next turn.
    window.setTimeout(() => toggleTask(Number(box.dataset.line)));
    return;
  }
  const link = (event.target as Element).closest?.<HTMLAnchorElement>("a.wikilink");
  if (!link) return;
  event.preventDefault();
  void followWikiLink(link.dataset.target ?? "", link.dataset.heading);
});
backlinkButton.addEventListener("click", () => showPicker("backlinks"));

let mode: PickerMode = "files";
let choices: Choice[] = [];
let selectedChoice = 0;
let searchGeneration = 0;
let searchTimer: number | undefined;

const commands: Choice[] = [
  { label: "New Note", hint: "⌘N", run: requestNewNote },
  { label: "Open Files", hint: "⌘O", run: () => { void openFiles(); } },
  { label: "Open Notebook Folder", hint: "⌘⇧O", run: () => { void chooseNotebook(); } },
  { label: "Quick Open", hint: "⌘P", run: () => showPicker("files") },
  { label: "Search All Notes", hint: "⌘⇧F", run: () => showPicker("contents") },
  { label: "Find and Replace in Note", hint: "⌘F", run: () => { if (active) openSearchPanel(view); } },
  { label: "Go to Line", hint: "⌘G", run: () => { if (active) gotoLine(view); } },
  { label: "Toggle Notebook Sidebar", hint: "⌘\\", run: toggleSidebar },
  { label: "Toggle Minimap", run: toggleMinimap },
  { label: "Explain with Local AI", run: () => { void explainCode(); } },
  { label: "Toggle Preview", hint: "⌘⇧V", run: togglePreview },
  { label: "Save Note", hint: "⌘S", run: () => { void saveActiveNote(); } },
  { label: "Save As", hint: "⌘⇧S", run: () => { void saveActiveNote(true); } },
  { label: "Choose Syntax…", run: () => showPicker("syntax") },
  { label: "Go to Heading…", run: () => showPicker("outline") },
  { label: "Bigger Text", hint: "⌘+", run: () => zoom(1) },
  { label: "Smaller Text", hint: "⌘−", run: () => zoom(-1) },
  { label: "Actual Text Size", hint: "⌘0", run: () => zoom(0) },
  { label: "Show Backlinks", hint: "⌘⇧B", run: () => showPicker("backlinks") },
  { label: "Toggle Word Wrap", run: toggleWrap },
  { label: "Wrap Paragraph at 80 Columns", run: () => { if (active) wrapCurrentParagraph(); } },
  { label: "Convert to Uppercase", run: () => { if (active) changeCase(text => text.toUpperCase()); } },
  { label: "Convert to Lowercase", run: () => { if (active) changeCase(text => text.toLowerCase()); } },
  { label: "Convert to Title Case", run: () => { if (active) changeCase(titleCase); } },
  { label: "Save with Encoding: UTF-8", run: () => { void saveActiveNote(false, "utf8"); } },
  { label: "Save with Encoding: UTF-8 BOM", run: () => { void saveActiveNote(false, "utf8-bom"); } },
  { label: "Save with Encoding: UTF-16 LE", run: () => { void saveActiveNote(false, "utf16-le"); } },
  { label: "Save with Encoding: UTF-16 BE", run: () => { void saveActiveNote(false, "utf16-be"); } },
  { label: "Close Tab", hint: "⌘W", run: () => { void closeNote(); } },
  { label: "Reload Note from Disk…", run: () => { if (active?.path) showPicker("reload"); } },
  { label: "Refresh Notebook Files", run: () => { void refreshNotebook(); } },
];

const compact = (value: string) => value.normalize("NFC").toLocaleLowerCase();

function fuzzyScore(label: string, search: string): number {
  const haystack = compact(label);
  const needle = compact(search);
  const exact = haystack.indexOf(needle);
  if (exact >= 0) return exact;
  let cursor = 0;
  for (const character of needle) {
    const index = haystack.indexOf(character, cursor);
    if (index < 0) return Infinity;
    cursor = index + character.length;
  }
  return 1000 + cursor;
}

function renderChoices(items: Choice[]) {
  choices = items;
  selectedChoice = 0;
  matches.replaceChildren();
  for (const [index, item] of items.entries()) {
    const action = button("", () => runChoice(item), "match");
    const label = document.createElement("span");
    label.textContent = item.label;
    action.append(label);
    if (item.hint) {
      const hint = document.createElement("kbd");
      hint.textContent = item.hint;
      action.append(hint);
    }
    action.classList.toggle("selected", index === 0);
    matches.append(action);
  }
  matches.scrollTop = 0;
}

function updatePicker() {
  const input = query.value.trim();
  const generation = ++searchGeneration;
  window.clearTimeout(searchTimer);
  if (mode === "reload") return;
  if (mode === "contents") {
    renderChoices([]);
    pickerHelp.textContent = input ? "Searching…" : "Type to search note contents";
    if (!input) return;
    searchTimer = window.setTimeout(async () => {
      try {
        const results = await native<SearchMatch[]>("search", { query: input });
        if (generation !== searchGeneration || !picker.open) return;
        const local = new Map(results.map(result => [result.path, result.snippet]));
        for (const note of tabs.values()) {
          if (note.path === null) continue;
          const line = noteText(note).split("\n").find(text => compact(text).includes(compact(input)));
          if (line === undefined) local.delete(note.path);
          else local.set(note.path, line.trim().slice(0, 110));
        }
        pickerHelp.textContent = local.size ? "↑ ↓ to move · Return to open" : "No matches";
        renderChoices(Array.from(local, ([path, hint]) => ({
          label: path, hint, run: () => { void openNote(path); },
        })));
      } catch (error) {
        if (generation === searchGeneration && picker.open) pickerHelp.textContent = String(error);
      }
    }, 160);
    return;
  }
  const options = mode === "backlinks" ? backlinks.map(line => ({
    label: noteStem(line.path), hint: line.text.trim().slice(0, 90), run: () => { void openAtLine(line.path, line.line); },
  })) : mode === "history" ? historyChoices : mode === "commands" ? commands : mode === "syntax" ? syntaxChoices() : mode === "outline" ? outlineChoices() : (notebook?.files ?? []).map(path => ({
    label: path, run: () => { void openNote(path); },
  }));
  const results = options.map(option => ({ option, score: fuzzyScore(option.label, input) }))
    .filter(result => Number.isFinite(result.score))
    .sort((left, right) => left.score - right.score)
    .slice(0, mode === "outline" ? undefined : 80)
    .map(result => result.option);
  renderChoices(results);
  pickerHelp.textContent = results.length ? "↑ ↓ to move · Return to select" : "No matches";
}

function syntaxChoices(): Choice[] {
  const note = active;
  if (!note) return [];
  const modes = [undefined, "Markdown", "Plain Text", ...languages.filter(language => language.name !== "Markdown")] as const;
  return modes.map(mode => ({
    label: mode === undefined ? "Automatic" : typeof mode === "string" ? mode : mode.name,
    hint: mode === note.syntaxOverride ? "Current" : undefined,
    run: () => {
      note.syntaxOverride = mode;
      configureSyntax(note);
      view.focus();
    },
  }));
}

function outlineChoices(): Choice[] {
  if (!active || (active.appliedSyntax !== undefined && active.appliedSyntax !== "Markdown")) return [];
  return headings(renderer, view.state.doc.toString()).map(({ level, text, line }) => ({
    label: "\u2003".repeat(level - 1) + text, run: () => goToLine(view, line),
  }));
}

function showPicker(nextMode: PickerMode) {
  if (switching || (["syntax", "history", "outline"].includes(nextMode) ? !active : !notebook && nextMode !== "commands")) return;
  if (nextMode === "backlinks" && !backlinks.length) {
    report(active?.path ? `No notes link to ${noteStem(active.path)} yet` : "Open a note to see its backlinks");
    return;
  }
  if (nextMode === "outline" && !outlineChoices().length) {
    report("This note has no headings");
    return;
  }
  mode = nextMode;
  pickerLabel.textContent = {
    backlinks: "Backlinks · Notes that link here", history: "Version History · Open as a new draft", files: "Quick Open", commands: "Command Palette", contents: "Search All Notes",
    reload: "Reload Note from Disk", syntax: "Choose Syntax", outline: "Go to Heading",
  }[mode];
  createButton.hidden = mode !== "reload";
  createButton.disabled = false;
  query.hidden = mode === "reload";
  query.value = "";
  query.placeholder = "Type to search";
  renderChoices([]);
  pickerHelp.textContent = "";
  if (!picker.open) picker.showModal();
  if (mode === "reload") {
    pickerHelp.textContent = "Reloading discards unsaved edits in this tab.";
    element("picker-cancel").focus();
  } else {
    query.focus();
  }
  updatePicker();
}

function runChoice(choice?: Choice) {
  if (!choice) return;
  picker.close();
  choice.run();
}

query.addEventListener("input", updatePicker);
query.addEventListener("keydown", event => {
  if (event.isComposing) return;
  if (event.key === "Enter") {
    event.preventDefault();
    runChoice(choices[selectedChoice]);
  }
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && choices.length) {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    selectedChoice = (selectedChoice + direction + choices.length) % choices.length;
    for (const [index, node] of Array.from(matches.children).entries()) {
      node.classList.toggle("selected", index === selectedChoice);
    }
    matches.children[selectedChoice]?.scrollIntoView({ block: "nearest" });
  }
});

createButton.addEventListener("click", () => { void reloadNote(); });
element("picker-cancel").addEventListener("click", () => picker.close());
newButton.addEventListener("click", requestNewNote);
quickButton.addEventListener("click", () => showPicker("files"));
sidebarButton.addEventListener("click", toggleSidebar);
previewButton.addEventListener("click", togglePreview);
previewSource.addEventListener("click", () => {
  if (!active) return;
  active.previewSource = !active.previewSource;
  schedulePreview(true);
});
explainButton.addEventListener("click", () => { void explainCode(); });
folderButton.addEventListener("click", () => { void chooseNotebook(); });
element("empty-action").addEventListener("click", requestNewNote);

function cycleTab(direction: number) {
  const notes = Array.from(tabs.values());
  if (!active || notes.length < 2) return;
  ++opening;
  showNote(notes[(notes.indexOf(active) + direction + notes.length) % notes.length]);
}

function changeCase(transform: (text: string) => string) {
  if (!convertCase(view, transform)) report("Select the text you want to convert.");
  view.focus();
}

function wrapCurrentParagraph() {
  if (typeof active?.appliedSyntax === "object") {
    report("Wrap Paragraph is available for prose in Markdown and plain text.");
    return;
  }
  if (!wrapParagraph(view)) report("Place the cursor in a prose paragraph to wrap it.");
  view.focus();
}

const editorCommands: Record<string, (editor: EditorView) => boolean> = {
  undo, redo, moveLineUp, moveLineDown, toggleComment, selectLine, findNext, findPrevious,
  duplicateLine: copyLineDown,
  selectNext: selectNextOccurrence,
  selectMatches: selectSelectionMatches,
  find: openSearchPanel,
  goToLine: gotoLine,
};

async function exportNote(kind: "pdf" | "docx" | "xlsx" | "print") {
  const note = second?.hasFocus ? side : active;
  if (!note) return report("Open a note first.");
  const title = note.path?.split("/").at(-1) ?? note.label;
  const text = note.state.doc.toString();
  try {
    const rows = kind === "xlsx" ? exportRows(text, title, syntaxFor(note) === "Markdown") : [];
    const saved = await native<boolean>("export", { kind, title, text, rows });
    if (saved) report(kind === "print" ? "Print job submitted" : "Exported " + kind.toUpperCase());
  } catch (error) { problem(error); }
}

const sidePane = element("side-pane");
const sideFile = element<HTMLSelectElement>("side-file");
let side: Note | undefined;
let second: EditorView | undefined;
const focusedEditor = () => second?.hasFocus ? second : view;

function syncSplit(other: Note | undefined) {
  if (!other || other === active || !active || !tabs.has(other.id)) {
    second?.destroy();
    second = undefined;
    side = undefined;
    sidePane.hidden = true;
  } else {
    side = other;
    sidePane.hidden = false;
    sideFile.replaceChildren(...[...tabs.values()].filter(n => n !== active).map(n => new Option(n.path ?? n.label, n.id)));
    sideFile.value = other.id;
    if (!second) second = new EditorView({parent: element("side-editor"), state: other.state});
    else if (second.state !== other.state) second.setState(other.state);
  }
  if (targetNote !== active && targetNote !== side) changeTarget(active);
  element("split").setAttribute("aria-pressed", String(!!side));
  updatePreview();
}
function toggleSplit() {
  if (side) { syncSplit(undefined); return; }
  const other = [...tabs.values()].find(n => n !== active);
  if (!other) return report("Open two tabs to split the editor.");
  syncSplit(other);
}
sideFile.onchange = () => syncSplit(tabs.get(sideFile.value));
element("split").onclick = element("unsplit").onclick = toggleSplit;

const comparison = element<HTMLDialogElement>("comparison");
const otherTab = element<HTMLSelectElement>("other");
let merge: MergeView | undefined;
function drawDiff() {
  const other = tabs.get(otherTab.value);
  if (!active || !other) return;
  merge?.destroy();
  const extensions = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping];
  merge = new MergeView({
    parent: element("diff"), highlightChanges: true, gutter: true,
    a: {doc: active.state.doc, extensions}, b: {doc: other.state.doc, extensions},
  });
}
function compareTabs() {
  const options = [...tabs.values()].filter(n => n !== active);
  if (!active || !options.length) return report("Open two tabs to compare.");
  element("left-title").textContent = active.path ?? active.label;
  otherTab.replaceChildren(...options.map(n => new Option(n.path ?? n.label, n.id)));
  if (side) otherTab.value = side.id;
  comparison.showModal();
  drawDiff();
}
otherTab.onchange = drawDiff;
comparison.onclose = () => { merge?.destroy(); merge = undefined; };
element("compare").onclick = compareTabs;
for (const close of document.querySelectorAll<HTMLButtonElement>("[data-dismiss]")) {
  close.onclick = () => close.closest("dialog")?.close();
}

const prefs = ["theme","font","size","tab-width"];
const field = (id: string) => element<HTMLInputElement>(id);
const systemLight = matchMedia("(prefers-color-scheme: light)");
function applyTheme() {
  const choice = field("theme").value;
  document.documentElement.classList.toggle("light", choice === "Light" || choice === "System" && systemLight.matches);
}
systemLight.onchange = applyTheme;
function appearance(persist = false) {
  applyTheme();
  const root = document.documentElement.style;
  root.setProperty("--face", '"' + field("font").value + '"');
  field("size").value = String(Math.min(32,Math.max(10,Math.round(+field("size").value || 13))));
  root.setProperty("--size", field("size").value + "px");
  tabSize = Number(field("tab-width").value) || 4;
  for (const note of tabs.values()) reconfigure(note, indentation.reconfigure(EditorState.tabSize.of(tabSize)));
  view.requestMeasure();
  second?.requestMeasure();
  if (persist) void native("appearance", {options:Object.fromEntries(prefs.map(key => [key,field(key).value]))}).catch(problem);
}
for (const key of prefs) field(key).onchange = () => appearance(true);

function zoom(step: number) {
  field("size").value = String(step ? Number(field("size").value) + step : 13);
  appearance(true);
}

const batch = element<HTMLDialogElement>("batch");
const batchStatus = element("batch-status");
const applyButton = element<HTMLButtonElement>("apply");
const scanButton = element<HTMLButtonElement>("scan");
type Replacement = {path:string; before:string; after:string; checkbox:HTMLInputElement};
let plan: Replacement[] = [];
let scanID = 0;
function resetPlan() {
  ++scanID;
  plan = [];
  element("results").replaceChildren();
  applyButton.disabled = true;
  scanButton.disabled = false;
  batchStatus.textContent = "Case-sensitive · Review changes before applying";
}
batch.onclose = resetPlan;
field("needle").oninput = field("replacement").oninput = resetPlan;
scanButton.onclick = async () => {
  resetPlan();
  const id = scanID, find = field("needle").value, replacement = field("replacement").value;
  if (!find || find === replacement || !notebook) { batchStatus.textContent = "Choose different find and replacement text."; return; }
  scanButton.disabled = true;
  batchStatus.textContent = "Scanning notebook…";
  let skipped = 0, units = 0;
  for (const path of notebook.files) {
    let before: string;
    try { before = await native<string>("read", {path}); }
    catch { skipped++; continue; }
    if (id !== scanID || !batch.open) return;
    const at = before.indexOf(find);
    if (at < 0) continue;
    let matches = 0;
    for (let offset = at; offset >= 0; offset = before.indexOf(find, offset + find.length)) matches++;
    const cost = 2 * before.length + matches * (replacement.length - find.length);
    if (units + cost > 32_000_000) { skipped++; continue; }
    units += cost;
    const after = before.replaceAll(find, () => replacement);
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const label = document.createElement("label");
    const sample = before.slice(Math.max(0,at-24),at+find.length+24);
    label.append(checkbox, path + " · " + matches + " matches\n" + sample + " → " + sample.replaceAll(find, () => replacement));
    element("results").append(label);
    plan.push({path,before,after,checkbox});
  }
  if (id !== scanID) return;
  scanButton.disabled = false;
  applyButton.disabled = !plan.length;
  batchStatus.textContent = plan.length + " files · " + skipped + " unreadable or over preview limit · Select files to update all matches";
};
applyButton.onclick = async () => {
  if (switching) return;
  const selected = plan.filter(item => item.checkbox.checked);
  if (!selected.length) { batchStatus.textContent = "Select at least one file."; return; }
  switching = true;
  ++opening;
  batch.inert = workspace.inert = true;
  let saved = 0;
  const failed: string[] = [];
  try {
    for (const item of selected) {
      const note = tabs.get(item.path);
      if (note && (note.saving || note.saved !== item.before || noteText(note) !== note.savedEditorText)) {
        failed.push(item.path); continue;
      }
      try {
        await native("save", {path:item.path, expected:item.before, text:item.after});
        saved++;
        if (note) replaceFromDisk(note,item.after);
      } catch { failed.push(item.path); }
    }
  } finally {
    switching = false;
    batch.inert = workspace.inert = false;
    resetPlan();
    batchStatus.textContent = saved + " updated · " + (failed.length ? "Skipped: " + failed.join(", ") : "Previous text in Version History");
    window.diskChanged();
  }
};

type Turn = {role: "user" | "assistant"; content: string};
const provider = element<HTMLSelectElement>("ai-provider");
const google = () => provider.value === "google";
const cloud = () => google() || provider.value === "gemini";
let managingLogin = false;
let googleThreads = new WeakMap<Note, Turn[]>(), googlePrompts = new WeakMap<Note, string>();
const providerName = () => google() ? "Gemini · Google Login" : cloud() ? "Gemini · API Key" : "On this Mac · Ollama";
const keyButton = element<HTMLButtonElement>("ai-key");
const localThreads = new WeakMap<Note, Turn[]>(), cloudThreads = new WeakMap<Note, Turn[]>();
let threads = localThreads;
let loading = 0;
const assistant = element("assistant");
const model = element<HTMLSelectElement>("ai-model");
const question = element<HTMLTextAreaElement>("ai-question");
const log = element("ai-log");
const aiStatus = element("ai-status");
const send = element<HTMLButtonElement>("ai-send");
const stop = element("ai-stop");
const quickActions = element("ai-actions");
let running: {id: string; note: Note; answer: Turn} | undefined;
let sequence = 0;
let targetNote: Note | undefined;
const localPrompts = new WeakMap<Note, string>(), cloudPrompts = new WeakMap<Note, string>();
let pendingPrompts = localPrompts;
provider.onchange = () => {
  if (targetNote) pendingPrompts.set(targetNote, question.value);
  threads = google() ? googleThreads : cloud() ? cloudThreads : localThreads;
  pendingPrompts = google() ? googlePrompts : cloud() ? cloudPrompts : localPrompts;
  question.value = targetNote ? pendingPrompts.get(targetNote) ?? "" : "";
  keyButton.hidden = !cloud();
  keyButton.textContent = google() ? "Google Login" : "API Key";
  model.replaceChildren();
  renderChat();
  void refreshModels();
};
keyButton.onclick = async () => {
  if (managingLogin || running) return;
  managingLogin = true;
  ++loading;
  renderChat();
  aiStatus.textContent = google() ? "Complete Google Login in your browser…" : "Manage API key…";
  try {
    const changed = await native<boolean>(google() ? "googleLogin" : "geminiKey");
    if (changed && google()) {
      threads = googleThreads = new WeakMap();
      pendingPrompts = googlePrompts = new WeakMap();
      question.value = "";
    }
    if (changed) model.replaceChildren();
    await refreshModels();
  } catch (error) { aiStatus.textContent = String(error); }
  finally { managingLogin = false; renderChat(); }
};
function changeTarget(note?: Note) {
  if (targetNote === note) return;
  if (targetNote) pendingPrompts.set(targetNote, question.value);
  targetNote = note;
  question.value = note ? pendingPrompts.get(note) ?? "" : "";
  aiStatus.textContent = running ? "Request in progress" : providerName();
  if (!assistant.hidden) renderChat();
}
element("side-editor").addEventListener("focusin", () => changeTarget(side));
element("editor").addEventListener("focusin", () => changeTarget(active));
const prompts = {
  Explain: "Explain this in natural Burmese. Keep code identifiers and technical terms in English.",
  Summarize: "Summarize the key points briefly in the original language.",
  Rewrite: "Rewrite in clear professional English. Return only the rewritten text.",
  "To Burmese": "Translate into natural Burmese. Copy weekdays, dates, numbers, units and technical terms exactly in English, including diameter and radius. Return only the translation.",
  "To English": "Translate into English. Return only the translation.",
};
function aiScope() {
  if (assistant.hidden) return;
  const note = targetNote;
  element("ai-scope").textContent = note ? (note.state.selection.main.empty ? "Whole note · " : "Selection · ") + (note.path ?? note.label) : "Open a note first";
}
function renderChat() {
  aiScope();
  log.replaceChildren();
  const busy = !!running;
  provider.disabled = keyButton.disabled = model.disabled = busy || managingLogin;
  send.hidden = busy;
  stop.hidden = !busy;
  for (const control of assistant.querySelectorAll<HTMLButtonElement>("#ai-actions button,#ai-refresh,#ai-clear")) control.disabled = busy || managingLogin;
  send.disabled = managingLogin || !model.value || !targetNote;
  for (const turn of targetNote && threads.get(targetNote) || []) {
    const p = document.createElement("p");
    p.className = turn.role;
    p.textContent = turn.content;
    if (turn.role === "assistant" && turn !== running?.answer && turn.content) {
      const warning = document.createElement("small");
      warning.textContent = "Check dates, quantities and technical terms against the source.";
      p.append(warning);
      p.append(button("Open as draft", () => detached("AI draft", turn.content)));
    }
    log.append(p);
  }
  log.scrollTop = log.scrollHeight;
}
async function refreshModels() {
  const last = model.value;
  const ticket = ++loading;
  aiStatus.textContent = "Checking " + providerName() + "…";
  try {
    const names = await native<string[]>(cloud() ? "geminiModels" : "models", {provider:provider.value});
    if (ticket !== loading) return;
    model.replaceChildren(...names.map(name => new Option(name,name)));
    model.value = names.includes(last) ? last : names.find(n => cloud() ? /flash$/.test(n) : n.startsWith("qwen3:4b-instruct")) ?? names[0] ?? "";
    aiStatus.textContent = names.length ? providerName() : "No models found";
  } catch (error) { if (ticket !== loading) return; model.replaceChildren(); aiStatus.textContent = String(error); }
  renderChat();
}
function toggleAssistant() {
  assistant.hidden = !assistant.hidden;
  workspace.classList.toggle("has-ai", !assistant.hidden);
  element("ai-toggle").setAttribute("aria-pressed", String(!assistant.hidden));
  if (assistant.hidden) { view.focus(); return; }
  changeTarget(targetNote === side && side ? side : active);
  renderChat();
  if (!running && !model.value) void refreshModels();
  question.focus();
}
async function askAI(prompt = question.value.trim(), label = prompt) {
  const note = targetNote;
  if (managingLogin || running || !note || !prompt || !model.value) return;
  const {doc, selection} = note.state;
  const {from,to,empty} = selection.main;
  const source = empty ? doc.toString() : doc.sliceString(from,to);
  if (new TextEncoder().encode(source).length > 12000) {
    aiStatus.textContent = "Select a shorter excerpt (12 KB max)."; return;
  }
  const history = threads.get(note) ?? [];
  const context = history.slice(-4).map(t => ({role:t.role,content:[...t.content].slice(0,500).join("")}));
  const selected = model.value;
  if (cloud()) {
    const dialog = element<HTMLDialogElement>("cloud-confirm");
    if (dialog.open) return;
    element("cloud-text").textContent = [selected, ...context.map(t => t.role + ": " + t.content), "Note excerpt:", source, "Request:", prompt].join("\n\n");
    dialog.returnValue = "";
    const approved = await new Promise<boolean>(resolve => {
      element("cloud-cancel").onclick = () => dialog.close("cancel");
      element("cloud-send").onclick = () => dialog.close("send");
      dialog.onclose = () => resolve(dialog.returnValue === "send");
      dialog.showModal();
    });
    element("cloud-text").textContent = "";
    if (!approved || !cloud() || selected !== model.value || note !== targetNote || running) return;
  }
  const answer: Turn = {role:"assistant",content:""};
  const id = String(++sequence);
  running = {id,note,answer};
  threads.set(note,[...history.slice(-18),{role:"user",content:label},answer]);
  if (label === prompt) { question.value = ""; pendingPrompts.delete(note); }
  aiStatus.textContent = "Waiting for " + model.value + "…";
  renderChat();
  void native("chat",{id,provider:provider.value,model:selected,source,question:prompt,history:context}).then(() => {
    if (running?.id === id) aiStatus.textContent = cloud() ? "Completed · Gemini" : "Completed locally";
  }).catch(error => {
    if (running?.id === id) {
      aiStatus.textContent = String(error);
      if (!answer.content) {
        threads.set(note,history);
        if (label === prompt && targetNote === note && !question.value) question.value = prompt;
      }
    }
  }).finally(() => {
    if (running?.id === id) { running = undefined; renderChat(); }
  });
}
window.chatChunk = (id, text) => {
  if (!running || running.id !== id) return;
  running.answer.content += text;
  if (targetNote !== running.note) return;
  aiStatus.textContent = "Generating…";
  const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  log.lastElementChild?.append(document.createTextNode(text));
  if (follow) log.scrollTop = log.scrollHeight;
};
for (const [label,prompt] of Object.entries(prompts)) quickActions.append(button(label, () => askAI(prompt,label)));
element("ai-toggle").onclick = element("ai-close").onclick = toggleAssistant;
element("ai-refresh").onclick = refreshModels;
element("ai-clear").onclick = () => { if (targetNote) threads.delete(targetNote); renderChat(); };
stop.onclick = () => { void native("stopChat").catch(problem); };
send.onclick = () => askAI();
question.onkeydown = e => { if (e.metaKey && e.key === "Enter" && !e.isComposing) { e.preventDefault(); askAI(); } };

const menuCommands: Record<string, () => void> = {
  assistant: toggleAssistant,
  settings: () => element<HTMLDialogElement>("settings").showModal(),
  split: toggleSplit, compare: compareTabs,
  backlinks: () => showPicker("backlinks"),
  outline: () => showPicker("outline"),
  zoomIn: () => zoom(1), zoomOut: () => zoom(-1), zoomReset: () => zoom(0),
  fold: () => foldAll(focusedEditor()), unfold: () => unfoldAll(focusedEditor()),
  batch: () => { if (notebook) { resetPlan(); batch.showModal(); } else report("Open a notebook first."); },
  pdf: () => { void exportNote("pdf"); },
  docx: () => { void exportNote("docx"); },
  xlsx: () => { void exportNote("xlsx"); },
  print: () => { void exportNote("print"); },
  history: () => { void showHistory().catch(problem); },
  new: requestNewNote,
  openFiles: () => { void openFiles(); },
  openNotebook: () => { void chooseNotebook(); },
  save: () => { void saveActiveNote(); },
  saveAs: () => { void saveActiveNote(true); },
  "encoding-utf8": () => { void saveActiveNote(false, "utf8"); },
  "encoding-utf8-bom": () => { void saveActiveNote(false, "utf8-bom"); },
  "encoding-utf16-le": () => { void saveActiveNote(false, "utf16-le"); },
  "encoding-utf16-be": () => { void saveActiveNote(false, "utf16-be"); },
  saveAll: () => {
    void flush().then(saved => {
      if (!saved) return;
      if (Array.from(tabs.values()).some(note => note.path === null && noteText(note) !== "")) {
        report("Saved existing files. Name and save each untitled note with ⌘S.");
      }
    });
  },
  close: () => { if (picker.open) picker.close(); else void closeNote(second?.hasFocus ? side : active); },
  reload: () => { if (active?.path) showPicker("reload"); },
  sidebar: toggleSidebar,
  preview: togglePreview,
  minimap: toggleMinimap,
  explainCode: () => { void explainCode(); },
  syntax: () => showPicker("syntax"),
  wrap: toggleWrap,
  wrapParagraph: () => { if (active) wrapCurrentParagraph(); },
  uppercase: () => { if (active) changeCase(text => text.toUpperCase()); },
  lowercase: () => { if (active) changeCase(text => text.toLowerCase()); },
  titlecase: () => { if (active) changeCase(titleCase); },
  quickOpen: () => showPicker("files"),
  palette: () => showPicker("commands"),
  findFiles: () => showPicker("contents"),
  refresh: () => { void refreshNotebook(); },
  previousTab: () => cycleTab(-1),
  nextTab: () => cycleTab(1),
};

window.runMenuCommand = name => {
  if (document.activeElement === question && ["undo","redo","selectLine"].includes(name)) { document.execCommand(name); return; }
  if (manager.open || document.querySelector(".tool[open]")) return;
  if (switching) return;
  if (picker.open && name !== "close") {
    if (name === "undo" || name === "redo") document.execCommand(name);
    return;
  }
  if (second?.hasFocus && side && ["reload","history","syntax","explainCode","wrapParagraph","uppercase","lowercase","titlecase"].includes(name)) showNote(side);
  if (Object.hasOwn(menuCommands, name)) menuCommands[name]();
  else if (active && Object.hasOwn(editorCommands, name)) {
    const target = focusedEditor();
    target.focus();
    editorCommands[name](target);
  }
};

document.addEventListener("keydown", event => {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  const key = `${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`;
  const shortcuts: Record<string, string> = {
    n: "new", o: "openFiles", "shift+o": "openNotebook", p: "quickOpen",
    "shift+p": "palette", "shift+f": "findFiles", "\\": "sidebar",
    "shift+v": "preview", "shift+b": "backlinks", s: "save", "shift+s": "saveAs", w: "close",
  };
  const command = shortcuts[key];
  if (!command) return;
  event.preventDefault();
  window.runMenuCommand(command);
}, { capture: true });

type SessionTab = { path: string | null; label: string; cursor: number; draft?: string; document?: OpenedFile };
type Session = { tabs: SessionTab[]; selected: number; preview: boolean; sidebar: boolean };
let snapshotTimer: number | undefined;
let restoring = true;

function scheduleSnapshot() {
  if (restoring || snapshotTimer !== undefined) return;
  snapshotTimer = window.setTimeout(() => { void snapshot().catch(problem); }, 200);
}

async function snapshot() {
  window.clearTimeout(snapshotTimer);
  snapshotTimer = undefined;
  if (restoring) return;
  const notes = [...tabs.values()];
  const state: Session = {
    selected: active ? notes.indexOf(active) : -1, preview: previewVisible, sidebar: !notebookSidebar.hidden,
    tabs: notes.map(note => {
      const text = noteText(note);
      return { path: note.path, label: note.label, cursor: note.state.selection.main.head,
        ...(note.path === null || text !== note.savedEditorText ? { draft: text } : {}) };
    }),
  };
  await native<void>("snapshot", { state });
}

function detached(label: string, text: string) {
  const id = "draft:" + ++untitledCount;
  const note: Note = { id, label, path: null, state: createState(text), saved: "", savedEditorText: "" };
  tabs.set(id, note);
  showNote(note);
  configureSyntax(note);
  return note;
}

function restoreTabs(session: Session) {
  let selected: Note | undefined;
  let missing = 0, recovered = 0;
  previewVisible = session.preview;
  if (session.sidebar === notebookSidebar.hidden) toggleSidebar();
  session.tabs.forEach((item, index) => {
    let note: Note | undefined;
    if (item.document) {
      openDocument(item.document);
      note = tabs.get(item.document.path);
    } else if (item.path !== null) missing++;
    if (item.draft !== undefined && (!note || item.draft !== note.savedEditorText)) {
      note = detached(item.path ? "Recovered · " + item.label : item.label, item.draft);
      recovered++;
    }
    if (!note) return;
    const anchor = Math.min(item.cursor, note.state.doc.length);
    note.state = note.state.update({ selection: { anchor } }).state;
    if (index === session.selected) selected = note;
  });
  showNote(selected ?? active);
  if (active) view.dispatch({ scrollIntoView: true });
  if (missing || recovered) report(`Recovered drafts: ${recovered} · Unavailable files: ${missing}`, missing > 0);
}

let historyChoices: Choice[] = [];
async function showHistory() {
  const note = active;
  if (!note?.path) return report("Save this note first to start version history.");
  const path = note.path;
  const entries = await native<{time: number; text: string}[]>("history", { path });
  if (note !== active || note.path !== path || switching) return;
  if (!entries.length) return report("No earlier versions saved yet.");
  historyChoices = entries.map(({time, text}) => ({
    label: new Date(time).toLocaleString() + " · " + text.slice(0, 55).replace(/\s+/g, " "),
    hint: "Open copy",
    run: () => detached("Version · " + note.label, text),
  }));
  showPicker("history");
}

async function start() {
  let session: Session | null = null;
  workspace.inert = true;
  try {
    const options = await native<Record<string,string>>("appearance");
    for (const key of prefs) if (options[key]) field(key).value = options[key];
    appearance();
    notebook = await native<Notebook | null>("startup");
    session = await native<Session | null>("restore");
    if (session) restoreTabs(session);
  } catch (error) {
    problem(error);
  } finally {
    renderNotebook();
    switching = false;
    restoring = false;
    workspace.inert = false;
    if (active) view.focus();
  }
  if (!session && notebook?.files[0]) await openNote(notebook.files[0]);
}

renderNotebook();
void start();
