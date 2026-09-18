export interface ParsedToolSection {
  label: string;
  value: string;
  data: unknown;
}

export interface ToolTodo {
  content: string;
  status: string;
  priority: string | null;
}

export function toolEventSubject(tool: string, title: string | null | undefined, sections: ParsedToolSection[]): string {
  return selectToolSubject(tool, title, sections).subject;
}

export function selectToolSubject(tool: string, title: string | null | undefined, sections: ParsedToolSection[]): { subject: string; tooltip: string } {
  for (const candidate of [title, ...subjectCandidatesFromSections(sections)]) {
    if (!candidate || isRedundantToolLabel(tool, candidate)) continue;
    const subject = displayToolSubject(candidate);
    if (!subject || isRedundantToolLabel(tool, subject)) continue;
    return { subject, tooltip: candidate.replaceAll(/\s+/g, " ").trim() };
  }
  return { subject: "", tooltip: "" };
}

function subjectCandidatesFromSections(sections: ParsedToolSection[]): string[] {
  const keys = ["command", "path", "file_path", "pattern", "glob", "query", "url", "target", "goal"];
  const candidates: string[] = [];
  for (const key of keys) {
    for (const section of sections) {
      if (section.label.toLowerCase() === key && section.value.trim()) candidates.push(section.value.trim());
      if (isRecord(section.data)) {
        const value = section.data[key];
        if (typeof value === "string" && value.trim()) candidates.push(value.trim());
      }
    }
  }
  return candidates;
}

function isRedundantToolLabel(tool: string, value: string): boolean {
  const normalizedTool = tool.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  const normalizedValue = value.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
  return !normalizedValue || normalizedValue === normalizedTool;
}

function displayToolSubject(value: string): string {
  const compact = value.replaceAll(/\s+/g, " ").trim().replace(/^cd\s+(?:'[^']+'|"[^"]+"|\S+)\s*&&\s*/, "");
  if (/^(?:~|\/|[A-Za-z]:[\\/])/.test(compact) && !compact.includes(" ")) {
    const parts = compact.replaceAll("\\", "/").split("/").filter(Boolean);
    if (parts.length > 3) return compactToolTitle(parts.slice(-3).join("/"));
  }
  return compactToolTitle(compact);
}

export function parseToolSections(detail?: string | null): ParsedToolSection[] {
  const value = detail?.trim();
  if (!value) return [];
  const headings = new Set(["input", "output", "error", "command", "cwd", "path", "changes", "aggregatedoutput", "result"]);
  const sections: Array<{ label: string; lines: string[] }> = [];
  let current: { label: string; lines: string[] } | null = null;
  for (const line of value.split(/\r?\n/)) {
    const normalized = line.trim().toLowerCase();
    if (headings.has(normalized)) {
      if (current) sections.push(current);
      current = { label: line.trim(), lines: [] };
      continue;
    }
    if (!current) current = { label: "Details", lines: [] };
    current.lines.push(line);
  }
  if (current) sections.push(current);

  const seen = new Set<string>();
  return sections.flatMap((section) => {
    const sectionValue = section.lines.join("\n").trim();
    if (!sectionValue || ["{}", "[]", "null", "undefined"].includes(sectionValue)) return [];
    return expandToolSection(section.label, sectionValue).flatMap((entry) => {
      const key = `${entry.label.toLowerCase()}\0${entry.value}`;
      if (seen.has(key) || !entry.value || ["{}", "[]", "null", "undefined"].includes(entry.value)) return [];
      seen.add(key);
      return [entry];
    });
  });
}

function expandToolSection(label: string, value: string): ParsedToolSection[] {
  const data = parseJson(value);
  if (data !== value) return normalizeParsedSection(label, value, data);
  const chunks = value.split(/\n\s*\n/).map((chunk) => chunk.trim()).filter(Boolean);
  if (chunks.length > 1) {
    const parsedChunks = chunks.map((chunk) => ({ chunk, data: parseJson(chunk) }));
    if (parsedChunks.every((entry) => entry.data !== entry.chunk)) {
      return parsedChunks.flatMap((entry) => normalizeParsedSection(label, entry.chunk, entry.data));
    }
  }
  return [{ label, value, data: value }];
}

function normalizeParsedSection(label: string, value: string, data: unknown): ParsedToolSection[] {
  if (isRecord(data) && Array.isArray(data.content)) {
    const texts = data.content.flatMap((entry) => {
      if (typeof entry === "string" && entry.trim()) return [entry];
      if (isRecord(entry) && typeof entry.text === "string" && entry.text.trim()) return [entry.text];
      return [];
    });
    if (texts.length > 0) {
      const text = texts.join("");
      return [{ label: label.toLowerCase() === "details" ? "Output" : label, value: text, data: text }];
    }
    const keys = Object.keys(data);
    if (data.content.length === 0 && keys.every((key) => key === "content" || key === "details")) return [];
  }
  return [{ label, value, data }];
}

export function todosFromData(value: unknown): ToolTodo[] {
  if (!isRecord(value) || !Array.isArray(value.todos)) return [];
  return value.todos.flatMap((todo) => {
    if (!isRecord(todo) || typeof todo.content !== "string") return [];
    return [{
      content: todo.content,
      status: typeof todo.status === "string" ? todo.status : "pending",
      priority: typeof todo.priority === "string" ? todo.priority : null,
    }];
  });
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function compactValue(value: unknown): string {
  if (typeof value === "string") return value.length > 240 ? `${value.slice(0, 239)}…` : value;
  if (value === null) return "None";
  try {
    const rendered = JSON.stringify(value);
    return rendered.length > 240 ? `${rendered.slice(0, 239)}…` : rendered;
  } catch {
    return String(value);
  }
}

export function friendlySectionLabel(value: string): string {
  if (value.toLowerCase() === "aggregatedoutput") return "Output";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function compactToolTitle(value?: string | null): string {
  if (!value) return "";
  const compact = value.replaceAll(/\s+/g, " ").trim();
  return compact.length > 120 ? `${compact.slice(0, 119)}…` : compact;
}

export function titleCaseTool(value: string): string {
  return value.replaceAll(/[_-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}
