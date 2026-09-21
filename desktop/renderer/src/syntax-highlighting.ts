import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const languages = {
  bash,
  c,
  cpp,
  csharp,
  css,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  makefile,
  markdown,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
} as const;

for (const [name, language] of Object.entries(languages)) {
  hljs.registerLanguage(name, language);
}

const EXTENSION_LANGUAGES: Readonly<Record<string, keyof typeof languages>> = {
  bash: "bash",
  c: "c",
  cc: "cpp",
  cjs: "javascript",
  cpp: "cpp",
  cs: "csharp",
  css: "css",
  cts: "typescript",
  cxx: "cpp",
  go: "go",
  h: "c",
  hpp: "cpp",
  htm: "xml",
  html: "xml",
  ini: "ini",
  java: "java",
  js: "javascript",
  json: "json",
  jsonc: "json",
  jsx: "javascript",
  md: "markdown",
  mdx: "markdown",
  mjs: "javascript",
  mts: "typescript",
  py: "python",
  rs: "rust",
  sh: "bash",
  sql: "sql",
  svg: "xml",
  toml: "ini",
  ts: "typescript",
  tsx: "typescript",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
};

const BASENAME_LANGUAGES: Readonly<Record<string, keyof typeof languages>> = {
  dockerfile: "dockerfile",
  makefile: "makefile",
};

export function languageForFile(path: string): keyof typeof languages | null {
  const basename = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  const namedLanguage = BASENAME_LANGUAGES[basename];
  if (namedLanguage) return namedLanguage;
  const extension = basename.includes(".") ? basename.split(".").at(-1) ?? "" : "";
  return EXTENSION_LANGUAGES[extension] ?? null;
}

export function highlightFile(path: string, source: string): string | null {
  const language = languageForFile(path);
  if (!language) return null;
  try {
    return hljs.highlight(source, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

export function splitHighlightedLines(html: string): string[] {
  if (!html) return [];
  const lines: string[] = [];
  const tagStack: string[] = [];
  let currentLine = "";
  let i = 0;
  while (i < html.length) {
    if (html[i] === "\n") {
      for (let t = tagStack.length - 1; t >= 0; t--) {
        currentLine += "</span>";
      }
      lines.push(currentLine);
      currentLine = "";
      for (let t = 0; t < tagStack.length; t++) {
        currentLine += tagStack[t];
      }
      i++;
    } else if (html.startsWith("</span>", i)) {
      tagStack.pop();
      currentLine += "</span>";
      i += 7;
    } else if (html[i] === "<") {
      const closeIdx = html.indexOf(">", i);
      if (closeIdx !== -1) {
        const tag = html.slice(i, closeIdx + 1);
        tagStack.push(tag);
        currentLine += tag;
        i = closeIdx + 1;
      } else {
        currentLine += html[i];
        i++;
      }
    } else {
      currentLine += html[i];
      i++;
    }
  }
  lines.push(currentLine);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

export function highlightLines(path: string, source: string): string[] | null {
  const highlighted = highlightFile(path, source);
  if (highlighted === null) return null;
  return splitHighlightedLines(highlighted);
}

export function highlightCode(path: string, code: string): string | null {
  return highlightFile(path, code);
}
