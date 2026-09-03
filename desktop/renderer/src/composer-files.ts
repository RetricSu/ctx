import type { ImageAttachmentMimeType } from "../../shared/ipc.js";

export const MAX_FILE_ATTACHMENTS = 8;
export const MAX_FILE_ATTACHMENT_BYTES = 256 * 1024;
export const MAX_FILE_ATTACHMENTS_TOTAL_BYTES = 1024 * 1024;

export interface ComposerFileAttachment {
  id: string;
  name: string;
  text: string;
}

const IMAGE_EXTENSIONS: Record<string, ImageAttachmentMimeType> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

const TEXT_EXTENSIONS = new Set([
  "md", "markdown", "txt", "text", "rst", "adoc", "org",
  "json", "jsonc", "json5", "yml", "yaml", "toml", "ini", "cfg", "conf", "env",
  "xml", "html", "htm", "css", "scss", "less", "svg",
  "js", "mjs", "cjs", "ts", "tsx", "jsx", "vue", "svelte",
  "py", "rb", "go", "rs", "java", "kt", "kts", "swift", "php",
  "c", "h", "cc", "cpp", "cxx", "hpp", "m", "mm", "cs",
  "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "zshrc", "bashrc",
  "sql", "graphql", "gql", "proto", "cmake", "gradle", "lock",
  "csv", "tsv", "log", "diff", "patch",
  "gitignore", "npmrc", "nvmrc", "editorconfig", "dockerignore",
]);

const TEXT_MIME_PREFIXES = ["text/"];
const TEXT_MIME_TYPES = new Set([
  "application/json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/sql",
  "application/x-sh",
  "application/x-yaml",
  "application/toml",
  "application/graphql",
  "image/svg+xml",
]);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  md: "markdown",
  markdown: "markdown",
  ts: "ts",
  tsx: "tsx",
  js: "js",
  jsx: "jsx",
  mjs: "js",
  cjs: "js",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  php: "php",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "fish",
  ps1: "powershell",
  json: "json",
  jsonc: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  xml: "xml",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  svg: "xml",
  sql: "sql",
  graphql: "graphql",
  gql: "graphql",
  proto: "protobuf",
  csv: "csv",
  diff: "diff",
  patch: "diff",
};

export function extensionOf(name: string): string {
  const trimmed = name.trim();
  const dotted = trimmed.startsWith(".") ? trimmed.slice(1) : trimmed;
  const parts = dotted.split(".");
  if (parts.length < 2) return "";
  return (parts.at(-1) ?? "").toLowerCase();
}

export function imageMimeTypeForFile(file: { name: string; type: string }): ImageAttachmentMimeType | null {
  if (file.type === "image/png" || file.type === "image/jpeg" || file.type === "image/webp" || file.type === "image/gif") {
    return file.type;
  }
  return IMAGE_EXTENSIONS[extensionOf(file.name)] ?? null;
}

export function looksLikeTextFile(file: { name: string; type: string }): boolean {
  if (TEXT_MIME_TYPES.has(file.type) || TEXT_MIME_PREFIXES.some((prefix) => file.type.startsWith(prefix))) return true;
  const extension = extensionOf(file.name);
  if (extension && TEXT_EXTENSIONS.has(extension)) return true;
  const base = file.name.trim().toLowerCase();
  return base === "makefile" || base === "dockerfile" || base === "license" || base === "readme";
}

export function isProbablyText(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192));
  if (sample.includes(0)) return false;
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(sample);
  let replacements = 0;
  for (const char of decoded) {
    if (char === "\uFFFD") replacements += 1;
  }
  return replacements / Math.max(decoded.length, 1) < 0.1;
}

export async function readTextFileAttachment(file: File): Promise<string | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isProbablyText(bytes)) return null;
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  return text;
}

export function formatFileAttachmentsForMessage(value: string, files: ComposerFileAttachment[]): string {
  const body = value.trim();
  if (files.length === 0) return body;
  const blocks = files.map(formatAttachedFile).join("\n\n");
  return body ? `${body}\n\n${blocks}` : blocks;
}

export function composerTaskTitle(value: string, files: ComposerFileAttachment[], imageCount: number): string {
  const text = value.trim();
  if (text) return text;
  if (files.length === 1) return `Review ${files[0]!.name}`;
  if (files.length > 1) return "Review the attached files";
  if (imageCount > 0) return "Review the attached image";
  return "New task";
}

function formatAttachedFile(file: ComposerFileAttachment): string {
  const fence = fenceFor(file.text);
  const language = LANGUAGE_BY_EXTENSION[extensionOf(file.name)] ?? "";
  return `Attached file \`${file.name}\`:\n\n${fence}${language}\n${file.text}\n${fence}`;
}

function fenceFor(text: string): string {
  let longest = 2;
  const matches = text.match(/`+/g);
  if (matches) {
    for (const match of matches) longest = Math.max(longest, match.length);
  }
  return "`".repeat(longest + 1);
}
