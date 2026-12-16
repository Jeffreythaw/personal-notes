import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import { highlightStyle } from "./editor-tools";

function token(className: string, text: string) {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = text;
  return span;
}

function message(text: string) {
  const paragraph = document.createElement("p");
  paragraph.className = "preview-caption";
  paragraph.textContent = text;
  return paragraph;
}

function jsonNode(label: string, value: unknown, depth: number, budget: { remaining: number }): HTMLElement {
  if (depth >= 40) return message(label + " · Open Source to inspect deeper levels.");
  if (value === null || typeof value !== "object") {
    const row = document.createElement("div");
    row.className = "json-value";
    const kind = typeof value === "string" ? "syntax-string" : "syntax-literal";
    row.append(token("syntax-name", label), document.createTextNode(" "), token(kind, JSON.stringify(value)));
    return row;
  }

  const array = Array.isArray(value);
  const entries = Object.entries(value);
  const branch = document.createElement("details");
  branch.open = depth < 3;
  const summary = document.createElement("summary");
  const unit = array ? "item" : "field";
  summary.append(token("syntax-name", label), token("json-count", entries.length + " " + unit + (entries.length === 1 ? "" : "s")));
  branch.append(summary);

  const children = document.createElement("div");
  children.className = "json-children";
  for (const [key, child] of entries) {
    if (budget.remaining <= 0) {
      children.append(message("More entries are available in Source."));
      break;
    }
    budget.remaining--;
    children.append(jsonNode(array ? "[" + key + "]" : key, child, depth + 1, budget));
  }
  branch.append(children);
  return branch;
}

export function jsonPreview(text: string) {
  const tree = document.createElement("section");
  tree.className = "json-preview";
  try {
    const value: unknown = JSON.parse(text);
    tree.append(jsonNode("Root", value, 0, { remaining: 700 }));
  } catch {
    tree.append(message("JSON is incomplete or invalid. Check for missing quotes, commas, or brackets in Source."));
  }
  return tree;
}

export function sourcePreview(state: EditorState) {
  const limit = Math.min(state.doc.length, 64_000);
  const text = state.doc.sliceString(0, limit);
  const pre = document.createElement("pre");
  const code = document.createElement("code");
  const tree = ensureSyntaxTree(state, limit, 30);
  let offset = 0;
  if (tree) {
    highlightTree(tree, highlightStyle, (from, to, classes) => {
      code.append(document.createTextNode(text.slice(offset, from)), token(classes, text.slice(from, to)));
      offset = to;
    }, 0, limit);
  }
  code.append(document.createTextNode(text.slice(offset)));
  pre.append(code);
  const content = document.createDocumentFragment();
  if (limit < state.doc.length) content.append(message("Preview shows the first 64,000 characters."));
  content.append(pre);
  return content;
}
