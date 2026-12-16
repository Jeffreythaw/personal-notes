import { basicSetup } from "codemirror";
import { copyLineDown, indentWithTab, moveLineDown, moveLineUp, redo, selectLine, toggleComment, undo } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { findNext, findPrevious, gotoLine, openSearchPanel, selectNextOccurrence, selectSelectionMatches } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { languages } from "@codemirror/language-data";
import MarkdownIt from "markdown-it";
import { Minimap } from "./minimap";
import { contactHighlights, convertCase, highlightStyle, titleCase, wrapParagraph } from "./editor-tools";

type TextEncoding = "utf8" | "utf8-bom" | "utf16-le" | "utf16-be";
type Notebook = { name: string; files: string[] };
type SearchMatch = { path: string; snippet: string };
type OpenedFile = { path: string; text: string };
type Note = {
  id: string;
  label: string;
  path: string | null;
  state: EditorState;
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
type PickerMode = "files" | "commands" | "contents" | "reload";

declare global {
  interface Window {
    webkit: { messageHandlers: { notes: { postMessage(body: object): Promise<unknown> } } };
    flushNotes: () => Promise<boolean>;
    diskChanged: () => void;
    runMenuCommand: (command: string) => void;
    testDiagnostics?: string[];
    smokeEditor?: { moveToLine: (line: number) => void; setText: (text: string) => void; selectAll: () => void };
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
const renderer = new MarkdownIt({ html: false });
renderer.renderer.rules.image = (tokens, index) => renderer.utils.escapeHtml(tokens[index].content || "Image");

let notebook: Notebook | null = null;
const tabs = new Map<string, Note>();
let active: Note | undefined;
let previewVisible = false;
let minimapVisible = false;
let wrapLines = true;
const syntax = new Compartment();
const wrapping = new Compartment();
let switching = true;
let opening = 0;
let untitledCount = 0;
const collapsedFolders = new Set<string>();
let previewTimer: number | undefined;

const view = new EditorView({ parent: element("editor") });
const minimap = new Minimap(element("minimap"), element<HTMLCanvasElement>("minimap-canvas"), element("minimap-viewport"), view);
if (window.testDiagnostics) {
  window.smokeEditor = {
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
      wrapping.of(wrapLines ? EditorView.lineWrapping : []),
      EditorView.theme({
        "&": { color: "#e9ebf2", backgroundColor: "#191b22" },
        ".cm-content": { caretColor: "#b6f0d3" },
        ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#b6f0d3" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { background: "#455b66" },
      }, { dark: true }),
      syntaxHighlighting(highlightStyle),
      contactHighlights,
      syntax.of([]),
      EditorView.contentAttributes.of({ "aria-label": "Markdown source", spellcheck: "false" }),
      EditorView.updateListener.of(update => {
        if (!active) return;
        active.state = update.state;
        showPosition();
        if (update.docChanged || update.geometryChanged || update.viewportChanged) minimap.refresh();
        if (!update.docChanged) return;
        schedulePreview();
        scheduleSave(active);
      }),
    ],
  });
}

function isMarkdown(path: string | null) {
  return path === null || /\.(md|markdown|mkd|mdx)$/i.test(path);
}

function languageFor(path: string | null) {
  if (isMarkdown(path)) return undefined;
  return LanguageDescription.matchFilename(languages, path!.split("/").at(-1)!);
}

function configureSyntax(note: Note) {
  const path = note.path;
  const apply = (extension: ReturnType<typeof markdown> | []) => {
    if (path !== note.path) return;
    const effects = syntax.reconfigure(extension);
    if (note === active) view.dispatch({ effects });
    else note.state = note.state.update({ effects }).state;
  };
  if (isMarkdown(path)) {
    apply(markdown({ codeLanguages: languages }));
  } else {
    apply([]);
    void languageFor(path)?.load().then(apply).catch(() => {});
  }
}

function supportsPreview() {
  return active === undefined || isMarkdown(active.path);
}

function updatePreview() {
  const visible = previewVisible && supportsPreview();
  previewPane.hidden = !visible;
  panes.classList.toggle("editor-only", !visible);
  previewButton.disabled = !supportsPreview();
  previewButton.setAttribute("aria-pressed", String(visible));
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
    if (note === active) view.dispatch({ effects });
    else note.state = note.state.update({ effects }).state;
  }
}

function showPosition() {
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

function schedulePreview(immediate = false) {
  window.clearTimeout(previewTimer);
  if (!active || previewPane.hidden) return;
  const render = () => { preview.innerHTML = renderer.render(view.state.doc.toString()); };
  if (immediate) render();
  else previewTimer = window.setTimeout(render, 100);
}

function toggleSidebar() {
  const show = notebookSidebar.hidden;
  if (!show && notebookSidebar.contains(document.activeElement)) {
    if (active) view.focus();
    else sidebarButton.focus();
  }
  notebookSidebar.hidden = !show;
  workspace.classList.toggle("sidebar-hidden", !show);
  sidebarButton.setAttribute("aria-expanded", String(show));
}

function togglePreview() {
  if (!supportsPreview()) {
    report("Preview is available for Markdown notes.");
    return;
  }
  previewVisible = !previewVisible;
  updatePreview();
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
  const note = active;
  if (!note || switching || picker.open) return;
  if (note.path !== null && !saveAs) {
    await save(note, encoding).catch(problem);
    return;
  }

  switching = true;
  workspace.inert = true;
  const text = noteText(note);
  try {
    await note.saving?.catch(() => {});
    const name = note.path?.split("/").at(-1) ?? note.label + ".md";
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
    tabs.set(note.id, note);
    renderNotebook();
    showNote(note);
    configureSyntax(note);
    report("Saved to disk");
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

window.flushNotes = async () => {
  if (switching) return false;
  switching = true;
  workspace.inert = true;
  try {
    const saved = await flush();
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
  active = note;
  empty.hidden = Boolean(note);
  panes.hidden = !note;
  if (note) {
    view.setState(note.state);
    report(note.path === null
      ? "Untitled note · ⌘S to save"
      : noteText(note) === note.savedEditorText ? note.path : `Unsaved changes · ${note.path}`);
    preview.scrollTop = 0;
    view.focus();
  }
  format.textContent = note
    ? isMarkdown(note.path) ? "Markdown" : languageFor(note.path)?.name ?? "Plain Text"
    : "";
  updatePreview();
  updateMinimap();
  showPosition();
  renderTabs();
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

  for (const path of notebook?.files ?? []) {
    const parts = path.split("/").slice(0, -1);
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
      details.append(summary, children);
      parent.append(details);
      folders.set(folder, children);
      parent = children;
    }
    const entry = button(fileName(path), () => { void openNote(path); }, "note");
    entry.dataset.path = path;
    entry.title = path;
    if (path === active?.path) entry.setAttribute("aria-current", "page");
    parent.append(entry);
  }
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
  if (!active && selected.files[0]) await openNote(selected.files[0]);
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
    if (listed && (listed.name !== notebook.name || listed.files.join("\n") !== notebook.files.join("\n"))) {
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
  { label: "Toggle Preview", hint: "⌘⇧V", run: togglePreview },
  { label: "Save Note", hint: "⌘S", run: () => { void saveActiveNote(); } },
  { label: "Save As", hint: "⌘⇧S", run: () => { void saveActiveNote(true); } },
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
  const options = mode === "commands" ? commands : (notebook?.files ?? []).map(path => ({
    label: path, run: () => { void openNote(path); },
  }));
  const results = options.map(option => ({ option, score: fuzzyScore(option.label, input) }))
    .filter(result => Number.isFinite(result.score))
    .sort((left, right) => left.score - right.score)
    .slice(0, 80)
    .map(result => result.option);
  renderChoices(results);
  pickerHelp.textContent = results.length ? "↑ ↓ to move · Return to select" : "No matches";
}

function showPicker(nextMode: PickerMode) {
  if (switching || (!notebook && nextMode !== "commands")) return;
  mode = nextMode;
  pickerLabel.textContent = {
    files: "Quick Open", commands: "Command Palette", contents: "Search All Notes",
    reload: "Reload Note from Disk",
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
  if (active?.path && languageFor(active.path)) {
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

const menuCommands: Record<string, () => void> = {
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
  close: () => { if (picker.open) picker.close(); else void closeNote(); },
  reload: () => { if (active?.path) showPicker("reload"); },
  sidebar: toggleSidebar,
  preview: togglePreview,
  minimap: toggleMinimap,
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
  if (switching) return;
  if (picker.open && name !== "close") {
    if (name === "undo" || name === "redo") document.execCommand(name);
    return;
  }
  if (Object.hasOwn(menuCommands, name)) menuCommands[name]();
  else if (active && Object.hasOwn(editorCommands, name)) {
    view.focus();
    editorCommands[name](view);
  }
};

document.addEventListener("keydown", event => {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
  const key = `${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`;
  const shortcuts: Record<string, string> = {
    n: "new", o: "openFiles", "shift+o": "openNotebook", p: "quickOpen",
    "shift+p": "palette", "shift+f": "findFiles", "\\": "sidebar",
    "shift+v": "preview", s: "save", "shift+s": "saveAs", w: "close",
  };
  const command = shortcuts[key];
  if (!command) return;
  event.preventDefault();
  window.runMenuCommand(command);
}, { capture: true });

async function start() {
  try {
    notebook = await native<Notebook | null>("startup");
  } catch (error) {
    problem(error);
  } finally {
    renderNotebook();
    switching = false;
  }
  if (notebook?.files[0]) await openNote(notebook.files[0]);
}

renderNotebook();
void start();
