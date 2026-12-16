import type { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

const maxRowHeight = 3;
const gutter = 5;

export class Minimap {
  private frame = 0;
  private activeLine = 1;
  private painted?: { doc: Text; width: number; height: number; ratio: number };

  constructor(
    private panel: HTMLElement,
    private canvas: HTMLCanvasElement,
    private viewport: HTMLElement,
    private editor: EditorView,
  ) {
    new ResizeObserver(() => this.refresh()).observe(panel);
    editor.scrollDOM.addEventListener("scroll", () => this.refresh(), { passive: true });
    panel.addEventListener("click", event => {
      const bounds = this.canvas.getBoundingClientRect();
      const row = this.rowHeight(bounds.height);
      if (!row) return;
      panel.focus({ preventScroll: true });
      this.jump(Math.floor((event.clientY - bounds.top) / row) + 1);
    });
    panel.addEventListener("focus", () => { this.activeLine = this.visibleLines().first; });
    panel.addEventListener("keydown", event => this.onKeyDown(event));
  }

  setVisible(visible: boolean) {
    if (!visible && this.panel.contains(document.activeElement)) this.editor.focus();
    this.panel.hidden = !visible;
    if (visible) this.refresh();
    else if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  refresh() {
    if (this.panel.hidden || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.panel.hidden) this.render();
    });
  }

  private rowHeight(height: number) {
    return Math.min(maxRowHeight, height / this.editor.state.doc.lines);
  }

  private visibleLines() {
    const bounds = this.editor.scrollDOM.getBoundingClientRect();
    const start = Math.max(0, bounds.top - this.editor.documentTop);
    const end = Math.min(this.editor.contentHeight, start + this.editor.scrollDOM.clientHeight);
    const doc = this.editor.state.doc;
    const numberAt = (height: number) => doc.lineAt(this.editor.lineBlockAtHeight(height).from).number;
    return { first: numberAt(start), last: numberAt(Math.max(start, end - 1)) };
  }

  private jump(line: number) {
    const doc = this.editor.state.doc;
    this.activeLine = Math.max(1, Math.min(doc.lines, line));
    this.editor.dispatch({ effects: EditorView.scrollIntoView(doc.line(this.activeLine).from, { y: "center" }) });
    this.refresh();
  }

  private onKeyDown(event: KeyboardEvent) {
    const { first, last } = this.visibleLines();
    const page = Math.max(1, last - first);
    const targets: Record<string, number> = {
      ArrowUp: this.activeLine - 1,
      ArrowDown: this.activeLine + 1,
      PageUp: this.activeLine - page,
      PageDown: this.activeLine + page,
      Home: 1,
      End: this.editor.state.doc.lines,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    this.jump(targets[event.key]);
  }

  private render() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;

    const { doc } = this.editor.state;
    const ratio = window.devicePixelRatio || 1;
    const row = this.rowHeight(height);
    const previous = this.painted;
    if (previous?.doc !== doc || previous.width !== width || previous.height !== height || previous.ratio !== ratio) {
      this.paint(doc, width, height, ratio, row);
      this.painted = { doc, width, height, ratio };
    }

    const { first, last } = this.visibleLines();
    const mapHeight = row * doc.lines;
    const markerHeight = Math.min(mapHeight, Math.max(4, (last - first + 1) * row));
    const markerTop = Math.min((first - 1) * row, Math.max(0, mapHeight - markerHeight));
    this.viewport.style.top = `${markerTop}px`;
    this.viewport.style.height = `${markerHeight}px`;
    if (document.activeElement !== this.panel) this.activeLine = first;
    this.activeLine = Math.min(this.activeLine, doc.lines);
    this.panel.setAttribute("aria-valuemax", String(doc.lines));
    this.panel.setAttribute("aria-valuenow", String(this.activeLine));
    this.panel.setAttribute("aria-valuetext", `Line ${this.activeLine}. Visible lines ${first} to ${last}.`);
  }

  private paint(doc: Text, width: number, height: number, ratio: number, row: number) {
    this.canvas.width = Math.ceil(width * ratio);
    this.canvas.height = Math.ceil(height * ratio);
    const context = this.canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const mapHeight = Math.min(height, doc.lines * row);
    const samples = Math.min(doc.lines, Math.ceil(mapHeight));
    const step = mapHeight / samples;
    const scale = Math.max(0.5, (width - gutter * 2) / 100);
    const right = width - gutter;
    for (let index = 0; index < samples; index++) {
      const line = doc.line(Math.floor(index * doc.lines / samples) + 1).text.slice(0, 160);
      const y = index * step;
      context.fillStyle = /^\s*(?:#{1,6}\s|class\s|def\s|function\s)/.test(line) ? "#7ebbaa" : "#879bb6";
      for (const word of line.matchAll(/\S+/g)) {
        const x = gutter + word.index * scale;
        if (x >= right) break;
        const width = Math.min(right - x, Math.max(0.6, word[0].length * scale - 0.4));
        context.fillRect(x, y, width, Math.max(0.6, step * 0.55));
      }
    }
  }
}
