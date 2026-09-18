/** Pure markdown parsing for Conversation.tsx. Keep UI components in Conversation. */
export type MarkdownTableAlign = "left" | "center" | "right";

export type MarkdownBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; language: string; value: string }
  | { type: "quote"; text: string }
  | { type: "table"; align: Array<MarkdownTableAlign | null>; header: string[]; rows: string[][] };

export type MarkdownInline =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; children: MarkdownInline[] }
  | { type: "em"; children: MarkdownInline[] };

export function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) break;
    if (line.trim() === "") {
      index += 1;
      continue;
    }

    const fence = line.match(/^(`{3,}|~{3,})\s*([^\s`~]*)\s*$/);
    if (fence && fence[1]) {
      const fenceChar = fence[1][0] ?? "`";
      const fenceLen = fence[1].length;
      const language = fence[2] ?? "";
      const body: string[] = [];
      const closeRegex = new RegExp(`^${fenceChar === "`" ? "`" : "~"}{${fenceLen},}\\s*$`);
      index += 1;
      while (index < lines.length && !closeRegex.test(lines[index] ?? "")) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, value: body.join("\n") });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading?.[1] && heading[2]) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      index += 1;
      continue;
    }

    const quote = line.match(/^>\s?(.*)$/);
    if (quote?.[1] !== undefined) {
      const quoted = [quote[1]];
      index += 1;
      while (index < lines.length) {
        const next = lines[index]?.match(/^>\s?(.*)$/);
        if (!next || next[1] === undefined) break;
        quoted.push(next[1]);
        index += 1;
      }
      blocks.push({ type: "quote", text: quoted.join("\n") });
      continue;
    }

    const unordered = line.match(/^[-*+]\s+(.+)$/);
    if (unordered?.[1] !== undefined) {
      const list = takeListItems(lines, index, /^[-*+]\s+(.+)$/, unordered[1]);
      blocks.push({ type: "list", ordered: false, items: list.items });
      index = list.nextIndex;
      continue;
    }

    const ordered = line.match(/^\d+[.)]\s+(.+)$/);
    if (ordered?.[1] !== undefined) {
      const list = takeListItems(lines, index, /^\d+[.)]\s+(.+)$/, ordered[1]);
      blocks.push({ type: "list", ordered: true, items: list.items });
      index = list.nextIndex;
      continue;
    }

    const table = takeTable(lines, index);
    if (table) {
      blocks.push(table.block);
      index = table.nextIndex;
      continue;
    }

    const para = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index];
      if (next === undefined || next.trim() === "") break;
      if (/^#{1,6}\s+/.test(next) || /^```/.test(next) || /^[-*+]\s+/.test(next) || /^\d+[.)]\s+/.test(next) || /^>\s?/.test(next)) break;
      if (isTableStart(lines, index)) break;
      para.push(next);
      index += 1;
    }
    blocks.push({ type: "paragraph", text: para.join("\n") });
  }

  return blocks;
}

function takeListItems(
  lines: string[],
  start: number,
  pattern: RegExp,
  firstItem: string,
): { items: string[]; nextIndex: number } {
  const items = [firstItem];
  let index = start + 1;
  while (index < lines.length) {
    const currentLine = lines[index];
    if (currentLine === undefined) break;
    const item = currentLine.match(pattern);
    const captured = item?.[1];
    if (captured !== undefined) {
      items.push(captured);
      index += 1;
      continue;
    }
    const last = items.at(-1);
    if (last !== undefined && /^[ \t]{2,}\S/.test(currentLine)) {
      items[items.length - 1] = `${last} ${currentLine.trim()}`;
      index += 1;
      continue;
    }
    break;
  }
  return { items, nextIndex: index };
}

function takeTable(
  lines: string[],
  start: number,
): { block: Extract<MarkdownBlock, { type: "table" }>; nextIndex: number } | null {
  if (!isTableStart(lines, start)) return null;
  const headerCells = splitTableRow(lines[start] ?? "");
  const align = parseTableAlign(lines[start + 1] ?? "");
  if (!headerCells || !align) return null;
  const columnCount = align.length;
  const header = normalizeTableRow(headerCells, columnCount);
  const rows: string[][] = [];
  let index = start + 2;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined || line.trim() === "") break;
    if (/^#{1,6}\s+/.test(line) || /^```/.test(line) || /^[-*+]\s+/.test(line) || /^\d+[.)]\s+/.test(line) || /^>\s?/.test(line)) break;
    if (!line.includes("|")) break;
    const cells = splitTableRow(line);
    if (!cells) break;
    rows.push(normalizeTableRow(cells, columnCount));
    index += 1;
  }
  return { block: { type: "table", align, header, rows }, nextIndex: index };
}

function isTableStart(lines: string[], index: number): boolean {
  const header = splitTableRow(lines[index] ?? "");
  const align = parseTableAlign(lines[index + 1] ?? "");
  return Boolean(header && align && header.length === align.length && align.length > 0);
}

function parseTableAlign(line: string): Array<MarkdownTableAlign | null> | null {
  const cells = splitTableRow(line);
  if (!cells || cells.length === 0) return null;
  const align: Array<MarkdownTableAlign | null> = [];
  for (const cell of cells) {
    const token = cell.replace(/\s+/g, "");
    if (!/^:?-{3,}:?$/.test(token)) return null;
    const left = token.startsWith(":");
    const right = token.endsWith(":");
    align.push(left && right ? "center" : right ? "right" : left ? "left" : null);
  }
  return align;
}

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;
  let start = 0;
  let end = trimmed.length;
  if (trimmed.startsWith("|")) start = 1;
  if (end > start && trimmed.endsWith("|") && trimmed[end - 2] !== "\\") end -= 1;
  const cells: string[] = [];
  let current = "";
  for (let i = start; i < end; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char ?? "";
  }
  cells.push(current.trim());
  return cells;
}

function normalizeTableRow(cells: string[], columnCount: number): string[] {
  const row = cells.slice(0, columnCount);
  while (row.length < columnCount) row.push("");
  return row;
}

export function parseMarkdownInline(text: string): MarkdownInline[] {
  const tokens: MarkdownInline[] = [];
  let i = 0;
  let textStart = 0;
  const flushText = (end: number) => {
    if (end > textStart) tokens.push({ type: "text", value: text.slice(textStart, end) });
  };

  while (i < text.length) {
    const char = text[i];
    if (char === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        flushText(i);
        tokens.push({ type: "code", value: text.slice(i + 1, end) });
        i = end + 1;
        textStart = i;
        continue;
      }
    } else if (text.startsWith("**", i)) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flushText(i);
        tokens.push({ type: "strong", children: parseMarkdownInline(text.slice(i + 2, end)) });
        i = end + 2;
        textStart = i;
        continue;
      }
    } else if (char === "*") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && text[end + 1] !== "*") {
        flushText(i);
        tokens.push({ type: "em", children: parseMarkdownInline(text.slice(i + 1, end)) });
        i = end + 1;
        textStart = i;
        continue;
      }
    }
    i += 1;
  }
  flushText(text.length);
  return tokens;
}

