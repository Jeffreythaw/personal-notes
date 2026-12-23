import type MarkdownIt from "markdown-it";

/** The list marker and opening bracket in front of a task's state character. */
export const TASK_MARK = /^([\s>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)+\[)([ xX])\](?=[ \t]|$)/;

/** Renders `- [ ]` and `- [x]` list items as checkboxes that remember their source line. */
export function taskListPlugin(markdown: MarkdownIt) {
  markdown.core.ruler.after("inline", "task-list", state => {
    const { tokens } = state;
    for (let index = 2; index < tokens.length; index++) {
      const inline = tokens[index];
      if (inline.type !== "inline" || tokens[index - 1].type !== "paragraph_open" || tokens[index - 2].type !== "list_item_open") continue;
      const text = inline.children?.[0];
      const match = text?.type === "text" ? /^\[([ xX])\](?:[ \t]+|$)/.exec(text.content) : null;
      if (!text || !match || !inline.map) continue;
      text.content = text.content.slice(match[0].length);
      const box = new state.Token("task_box", "input", 0);
      box.meta = { line: inline.map[0] + 1, checked: match[1] !== " " };
      inline.children!.unshift(box);
    }
  });
  markdown.renderer.rules.task_box = (tokens, index) => {
    const { line, checked } = tokens[index].meta as { line: number; checked: boolean };
    return `<input type="checkbox" class="task" aria-label="Task" data-line="${line}"${checked ? " checked" : ""}> `;
  };
}

export type Heading = { level: number; text: string; line: number };

export function headings(markdown: MarkdownIt, source: string): Heading[] {
  // Blank out front matter, keeping line numbers, so its closing "---" is not read as a heading underline.
  const body = source.replace(/^---\n[\s\S]*?\n---(?=\n|$)/, block => block.replace(/[^\n]+/g, ""));
  const tokens = markdown.parse(body, {});
  return tokens.flatMap((token, index) => token.type === "heading_open" && token.map
    ? [{ level: Number(token.tag.slice(1)), text: tokens[index + 1].content, line: token.map[0] + 1 }]
    : []);
}
