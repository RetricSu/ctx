import assert from "node:assert/strict";
import test from "node:test";
import type { ProjectFilePreview } from "../../../shared/ipc.js";
import { buildFileDiff, buildFileDiffHunks, buildFullFileDiff, diffSides, diffVisibleSegments, fullDiffContext, isHtmlPreviewable, MAX_HIGHLIGHT_CHARS, shouldHighlightText } from "./FilePreview.js";
import type { FileDiffLine } from "./FilePreview.js";
import { highlightCode, highlightFile, highlightLines, languageForFile, splitHighlightedLines } from "../syntax-highlighting.js";

function preview(partial: Partial<ProjectFilePreview> = {}): ProjectFilePreview {
  return {
    repoId: "repo",
    path: "src/app.ts",
    name: "app.ts",
    status: "clean",
    kind: "text",
    bytes: 12,
    truncated: false,
    content: "one\n",
    original: null,
    additions: null,
    deletions: null,
    mimeType: null,
    image: null,
    ...partial,
  };
}

test("clean files have no diff sides", () => {
  assert.equal(diffSides(preview()), null);
});

test("modified files produce hunks with add and delete lines", () => {
  const sides = diffSides(preview({
    status: "modified",
    original: "export const n = 1;\n",
    content: "export const n = 2;\n",
  }));
  assert.ok(sides);
  const hunks = buildFileDiffHunks(sides!.original, sides!.content);
  assert.ok(hunks.length >= 1);
  const lines = hunks.flatMap((hunk) => hunk.lines);
  assert.equal(lines.some((line) => line.type === "del" && line.text.includes("n = 1")), true);
  assert.equal(lines.some((line) => line.type === "add" && line.text.includes("n = 2")), true);
});

test("full file diff keeps unchanged lines around the edit", () => {
  const original = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
  const content = original.replace("line 6", "line 6 changed");
  const lines = buildFullFileDiff(original, content);
  assert.equal(lines.some((line) => line.type === "context" && line.text === "line 1"), true);
  assert.equal(lines.some((line) => line.type === "del" && line.text === "line 6"), true);
  assert.equal(lines.some((line) => line.type === "add" && line.text === "line 6 changed"), true);
  assert.equal(lines.some((line) => line.type === "context" && line.text === "line 12"), true);
});

test("buildFileDiff reports complete line detail inside its budget", () => {
  const original = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
  const content = original.replace("line 20", "line 20 changed");
  const result = buildFileDiff(original, content, 4);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.lines, result.hunks.flatMap((hunk) => hunk.lines));
  assert.equal(result.lines.some((line) => line.type === "add" && line.text === "line 20 changed"), true);
});

test("buildFileDiff degrades instead of blocking when the diff exceeds its budget", () => {
  // Every line changed: unbounded this measured ~16 s for a 512 KB file, which is
  // long enough to freeze the preview dialog.
  const original = Array.from({ length: 12_000 }, (_, index) => `export const value = compute(${index})`).join("\n");
  const content = original.split("\n").map((line) => `// rewritten ${line}`).join("\n");
  const start = Date.now();
  const result = buildFileDiff(original, content, Number.MAX_SAFE_INTEGER, 50);
  const elapsed = Date.now() - start;
  assert.equal(result.truncated, true);
  assert.deepEqual(result.hunks, []);
  assert.deepEqual(result.lines, []);
  assert.deepEqual(buildFileDiffHunks(original, content, Number.MAX_SAFE_INTEGER), []);
  assert.ok(elapsed < 5_000, `gave up after ${elapsed} ms`);
});

test("fullDiffContext covers both sides and highlighting has a size ceiling", () => {
  assert.equal(fullDiffContext("a\nb\n", "a\nb\nc\n"), 3);
  assert.equal(fullDiffContext("", ""), 1);
  assert.equal(buildFullFileDiff("a\n", "a\nb\n").length >= 2, true);
  assert.equal(shouldHighlightText("x".repeat(MAX_HIGHLIGHT_CHARS)), true);
  assert.equal(shouldHighlightText("x".repeat(MAX_HIGHLIGHT_CHARS + 1)), false);
});

test("diffVisibleSegments windows context around changes", () => {
  const lines: FileDiffLine[] = [
    { type: "context", text: "a", oldNumber: 1, newNumber: 1 },
    { type: "context", text: "b", oldNumber: 2, newNumber: 2 },
    { type: "del", text: "c", oldNumber: 3, newNumber: null },
    { type: "add", text: "C", oldNumber: null, newNumber: 3 },
    { type: "context", text: "d", oldNumber: 4, newNumber: 4 },
    { type: "context", text: "e", oldNumber: 5, newNumber: 5 },
  ];
  assert.deepEqual(diffVisibleSegments(lines, 1), [
    { kind: "gap", start: 0, end: 0 },
    { kind: "run", start: 1, end: 4 },
    { kind: "gap", start: 5, end: 5 },
  ]);
});

test("untracked files diff against an empty original", () => {
  const sides = diffSides(preview({
    status: "untracked",
    original: null,
    content: "new file\n",
  }));
  assert.deepEqual(sides, { original: "", content: "new file\n" });
});

test("binary and image previews skip textual diffs", () => {
  assert.equal(diffSides(preview({ kind: "binary", status: "modified" })), null);
  assert.equal(diffSides(preview({ kind: "image", status: "modified", mimeType: "image/png" })), null);
});

test("file names map to supported syntax languages", () => {
  assert.equal(languageForFile("src/App.tsx"), "typescript");
  assert.equal(languageForFile("scripts/release.zsh"), "bash");
  assert.equal(languageForFile("Dockerfile"), "dockerfile");
  assert.equal(languageForFile("Makefile"), "makefile");
  assert.equal(languageForFile("notes.txt"), null);
});

test("syntax highlighting escapes source text before adding markup", () => {
  const highlighted = highlightFile("component.tsx", "const node = <script>alert('x')</script>;");
  assert.ok(highlighted);
  assert.match(highlighted, /hljs-keyword/);
  assert.doesNotMatch(highlighted, /<script>/);
  assert.match(highlighted, /&lt;/);
  assert.match(highlighted, /&gt;/);
});

test("splitHighlightedLines balances tags across newlines", () => {
  const multiLineHtml = '<span class="hljs-comment">/* multi\nline */</span>\n<span class="hljs-keyword">const</span> x = 1;';
  const lines = splitHighlightedLines(multiLineHtml);
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '<span class="hljs-comment">/* multi</span>');
  assert.equal(lines[1], '<span class="hljs-comment">line */</span>');
  assert.equal(lines[2], '<span class="hljs-keyword">const</span> x = 1;');
});

test("highlightLines provides per-line highlighted markup", () => {
  const lines = highlightLines("app.ts", "export const a = 1;\nexport const b = 2;\n");
  assert.ok(lines);
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /hljs-keyword/);
  assert.match(lines[0] ?? "", /hljs-number/);
  assert.match(lines[1] ?? "", /hljs-keyword/);
  assert.match(lines[1] ?? "", /hljs-number/);
});

test("highlightCode returns highlighted snippet or null for unsupported file", () => {
  assert.match(highlightCode("app.ts", "const x = 1;") ?? "", /hljs-keyword/);
  assert.equal(highlightCode("plain.txt", "hello"), null);
});

test("isHtmlPreviewable recognizes HTML extensions", () => {
  assert.equal(isHtmlPreviewable("index.html"), true);
  assert.equal(isHtmlPreviewable("nested/path/page.htm"), true);
  assert.equal(isHtmlPreviewable("DOC.XHTML"), true);
  assert.equal(isHtmlPreviewable("index.ts"), false);
  assert.equal(isHtmlPreviewable("style.css"), false);
  assert.equal(isHtmlPreviewable("image.svg"), false);
  assert.equal(isHtmlPreviewable("README.md"), false);
});

