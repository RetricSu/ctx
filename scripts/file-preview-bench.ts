// Synthetic file-preview probe; no Electron, provider calls, or user state access.
// Run: pnpm exec tsx scripts/file-preview-bench.ts
import { performance } from "node:perf_hooks";
import { diffWords } from "diff";
import { buildFileDiff, fullDiffContext, shouldHighlightText } from "../desktop/renderer/src/components/FilePreview.js";
import { highlightLines } from "../desktop/renderer/src/syntax-highlighting.js";

console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch }));

const TARGET_BYTES = 512_000; // mirrors MAX_TEXT_PREVIEW_BYTES in desktop/main/workspace-view.ts

function repeatedLine(text: string, lineCount: number): string {
  return `${Array.from({ length: lineCount }, (_, index) => `${text}${index}`).join("\n")}\n`;
}

function measure(label: string, original: string, content: string): void {
  // Production path: full-line context and the shipped budget.
  const start = performance.now();
  const result = buildFileDiff(original, content, fullDiffContext(original, content));
  console.log(JSON.stringify({
    probe: "buildFileDiff", scenario: label,
    milliseconds: Math.round(performance.now() - start),
    truncated: result.truncated, lines: result.lines.length,
  }));
}

const codeLines = Math.floor(TARGET_BYTES / 40);
const base = repeatedLine("export const value = compute(", codeLines);

const scattered = base.split("\n");
for (let index = 0; index < 200; index += 1) {
  const target = index * Math.floor(scattered.length / 200);
  scattered[target] = `${scattered[target] ?? ""} // edited`;
}
measure("200 scattered edits", base, scattered.join("\n"));

measure("whole-file rewrite", base, base.split("\n").map((line) => `// rewritten ${line}`).join("\n"));

const braces = repeatedLine("}", codeLines);
measure("duplicated lines, one edit", braces, `${braces.slice(0, braces.length / 2)}changed\n${braces.slice(braces.length / 2)}`);

const longLine = "x".repeat(TARGET_BYTES);
measure("one 512 KB line replaced", longLine, `${"x".repeat(TARGET_BYTES / 2)}y${"x".repeat(TARGET_BYTES / 2 - 1)}`);

// Highlighting is skipped above MAX_HIGHLIGHT_CHARS, so measure what that gate avoids.
const rawHighlightStart = performance.now();
highlightLines("bench.ts", base);
console.log(JSON.stringify({
  probe: "highlight", scenario: "512 KB of code (skipped by the gate)",
  milliseconds: Math.round(performance.now() - rawHighlightStart),
  highlighted: shouldHighlightText(base),
}));
const smallHighlightStart = performance.now();
highlightLines("bench.ts", base.slice(0, 100_000));
console.log(JSON.stringify({
  probe: "highlight", scenario: "100 KB of code (still highlighted)",
  milliseconds: Math.round(performance.now() - smallHighlightStart),
  highlighted: shouldHighlightText(base.slice(0, 100_000)),
}));

const longLineEdited = `${"x".repeat(TARGET_BYTES / 2)}y${"x".repeat(TARGET_BYTES / 2 - 1)}`;
const wordStart = performance.now();
diffWords(longLine, longLineEdited);
console.log(JSON.stringify({ probe: "diffWords", scenario: "2 x 512 KB lines", milliseconds: Math.round(performance.now() - wordStart) }));
