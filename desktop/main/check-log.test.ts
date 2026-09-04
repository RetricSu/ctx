import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECK_FEEDBACK_LOG_CHARS,
  CHECK_LOG_LINE_MAX_CHARS,
  CHECK_LOG_READ_MAX_CHARS,
  formatCheckLogRead,
  splitLogLines,
  truncateTail,
  truncateTailWithNotice,
} from "../shared/check-log.js";

test("truncateTail keeps the end and snaps to a line boundary", () => {
  const value = `${"A".repeat(50_000)}\nERROR_AT_END\n`;
  const result = truncateTail(value, CHECK_FEEDBACK_LOG_CHARS);
  assert.equal(result.truncated, true);
  assert.equal(result.originalChars, value.length);
  assert.match(result.text, /ERROR_AT_END/);
  assert.doesNotMatch(result.text, /^A/);
  assert.ok(result.text.length <= CHECK_FEEDBACK_LOG_CHARS);
});

test("truncateTail leaves short text alone", () => {
  assert.deepEqual(truncateTail("ok\n", 100), { text: "ok\n", truncated: false, originalChars: 3 });
});

test("truncateTailWithNotice marks the omitted prefix", () => {
  const value = `${"x".repeat(100)}TAIL`;
  const text = truncateTailWithNotice(value, 10);
  assert.match(text, /truncated \d+ chars from start/);
  assert.match(text, /TAIL/);
});

test("splitLogLines drops a trailing newline and keeps a final partial line", () => {
  assert.deepEqual(splitLogLines(""), []);
  assert.deepEqual(splitLogLines("a\nb\n"), ["a", "b"]);
  assert.deepEqual(splitLogLines("a\nb"), ["a", "b"]);
  assert.deepEqual(splitLogLines("\n"), [""]);
});

test("formatCheckLogRead pages by 1-based line numbers", () => {
  const text = ["one", "two", "three", "four"].join("\n");
  const page = formatCheckLogRead({
    command: "pnpm test",
    text,
    totalBytes: Buffer.byteLength(text),
    startLine: 2,
    lineCount: 2,
  });
  assert.match(page, /lines 2-3 of 4/);
  assert.match(page, /Command: pnpm test/);
  assert.match(page, /^2\| two$/m);
  assert.match(page, /^3\| three$/m);
  assert.doesNotMatch(page, /four/);
  assert.match(page, /Next: startLine=4/);
});

test("formatCheckLogRead reports an empty log and an overshoot", () => {
  assert.match(formatCheckLogRead({
    command: "true",
    text: "",
    totalBytes: 0,
    startLine: 1,
    lineCount: 10,
  }), /empty/);
  assert.match(formatCheckLogRead({
    command: "true",
    text: "only\n",
    totalBytes: 5,
    startLine: 9,
    lineCount: 10,
  }), /Requested startLine 9 but the log has 1 lines/);
});

test("formatCheckLogRead caps a huge line and stops at the character budget", () => {
  const huge = "H".repeat(CHECK_LOG_LINE_MAX_CHARS + 50);
  const hugePage = formatCheckLogRead({
    command: "pnpm test",
    text: huge,
    totalBytes: huge.length,
    startLine: 1,
    lineCount: 10,
  });
  assert.match(hugePage, /\[line truncated\]/);
  assert.doesNotMatch(hugePage, new RegExp(`H{${CHECK_LOG_LINE_MAX_CHARS + 10}}`));

  const many = Array.from({ length: 400 }, (_, index) => `line-${index + 1}-${"y".repeat(80)}`).join("\n");
  const capped = formatCheckLogRead({
    command: "pnpm test",
    text: many,
    totalBytes: many.length,
    startLine: 1,
    lineCount: 200,
  });
  assert.ok(capped.length <= CHECK_LOG_READ_MAX_CHARS + 200);
  assert.match(capped, /character cap/);
  assert.match(capped, /Continue with startLine=/);
});
