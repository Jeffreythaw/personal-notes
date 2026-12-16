// CSV and TSV support escaped quotes and newlines inside quoted cells.
export function exportRows(text: string, filename: string, markdown: boolean): string[][] {
  if (markdown) {
    const lines = text.split("\n");
    const cells = (line: string) => line.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, "|"));
    return lines.map((line, i) => {
      if (!line.includes("|")) return [line];
      const row = cells(line);
      if (i && lines[i-1].includes("|") && row.every(cell => /^:?-{3,}:?$/.test(cell))) return [];
      return row;
    }).filter(row => row.length);
  }
  const delimiter = /\.csv$/i.test(filename) ? "," : /\.tsv$/i.test(filename) || text.includes("\t") ? "\t" : "";
  if (!delimiter) return text.split("\n").map(line => [line]);
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i+1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === delimiter || c === "\n") {
      row.push(field);
      field = ""; closed = false;
      if (c === "\n") { rows.push(row); row = []; }
    } else if (closed) throw new Error("Unexpected text after a quoted field.");
    else if (c === '"' && !field) quoted = true;
    else field += c;
  }
  if (quoted) throw new Error("Unclosed quoted field.");
  if (row.length || !text.endsWith("\n")) rows.push([...row, field]);
  return rows;
}
