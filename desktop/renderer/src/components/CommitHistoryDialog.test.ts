import assert from "node:assert/strict";
import test from "node:test";
import { filterCommits, formatCommitDate } from "./CommitHistoryDialog.js";
import type { GitCommitRecord } from "../../../shared/ipc.js";

const sampleCommits: GitCommitRecord[] = [
  {
    hash: "59f75f36689bc43251219a9dc20bf1829beb59f0",
    shortHash: "59f75f3",
    authorName: "Alice",
    authorEmail: "alice@example.com",
    committedAt: "2026-11-12T17:25:57.000Z",
    subject: "feat: add commit history dialog",
    body: "Closes feature request",
  },
  {
    hash: "0e0febc00bb8d6a0fd01ab0b8d0f04d66019f20a",
    shortHash: "0e0febc",
    authorName: "Bob",
    authorEmail: "bob@example.com",
    committedAt: "2026-11-12T17:20:00.000Z",
    subject: "fix: resolve workspace latency",
    body: "",
  },
  {
    hash: "f7614b7e40a658c02420ac74931ce298066c727c",
    shortHash: "f7614b7",
    authorName: "Charlie",
    authorEmail: "charlie@example.com",
    committedAt: "2026-11-10T12:00:00.000Z",
    subject: "docs: update design language",
    body: "",
  },
];

test("filterCommits returns all commits when query is empty", () => {
  const result = filterCommits(sampleCommits, "");
  assert.equal(result.length, 3);
});

test("filterCommits filters by subject case-insensitively", () => {
  const result = filterCommits(sampleCommits, "LATENCY");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.shortHash, "0e0febc");
});

test("filterCommits filters by shortHash or full hash", () => {
  const byShort = filterCommits(sampleCommits, "59f75f3");
  assert.equal(byShort.length, 1);
  assert.equal(byShort[0]?.authorName, "Alice");

  const byFull = filterCommits(sampleCommits, "f7614b7e40a6");
  assert.equal(byFull.length, 1);
  assert.equal(byFull[0]?.authorName, "Charlie");
});

test("filterCommits filters by author name", () => {
  const result = filterCommits(sampleCommits, "charlie");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.shortHash, "f7614b7");
});

test("filterCommits filters by commit body", () => {
  const result = filterCommits(sampleCommits, "feature request");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.shortHash, "59f75f3");
});

test("formatCommitDate formats relative time correctly", () => {
  const now = Date.parse("2026-11-12T18:00:00.000Z");

  // Under 1 min
  assert.equal(formatCommitDate("2026-11-12T17:59:30.000Z", now), "just now");

  // Minutes
  assert.equal(formatCommitDate("2026-11-12T17:45:00.000Z", now), "15m ago");

  // Hours
  assert.equal(formatCommitDate("2026-11-12T15:00:00.000Z", now), "3h ago");

  // Days
  assert.equal(formatCommitDate("2026-11-09T18:00:00.000Z", now), "3d ago");

  // Same year date
  const octDate = formatCommitDate("2026-10-15T10:00:00.000Z", now);
  assert.match(octDate, /Oct 15/);

  // Different year date
  const prevYear = formatCommitDate("2025-10-15T10:00:00.000Z", now);
  assert.match(prevYear, /2025/);
});
