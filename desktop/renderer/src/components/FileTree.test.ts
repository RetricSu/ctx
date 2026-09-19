import assert from "node:assert/strict";
import test from "node:test";
import type { FileTreeNode } from "../../../shared/ipc.js";
import { defaultExpanded, ensureAncestorsExpanded, findFirstFileNode } from "./FileTree.js";

const sampleTree: FileTreeNode[] = [
  {
    name: "docs",
    path: "docs",
    kind: "directory",
    status: "clean",
    additions: null,
    deletions: null,
    children: [
      {
        name: "readme.md",
        path: "docs/readme.md",
        kind: "file",
        status: "clean",
        additions: null,
        deletions: null,
      },
    ],
  },
  {
    name: "src",
    path: "src",
    kind: "directory",
    status: "modified",
    additions: 10,
    deletions: 2,
    children: [
      {
        name: "components",
        path: "src/components",
        kind: "directory",
        status: "clean",
        additions: null,
        deletions: null,
        children: [
          {
            name: "Button.tsx",
            path: "src/components/Button.tsx",
            kind: "file",
            status: "clean",
            additions: null,
            deletions: null,
          },
        ],
      },
      {
        name: "app.ts",
        path: "src/app.ts",
        kind: "file",
        status: "modified",
        additions: 10,
        deletions: 2,
      },
      {
        name: "new.ts",
        path: "src/new.ts",
        kind: "file",
        status: "untracked",
        additions: null,
        deletions: null,
      },
    ],
  },
];

test("findFirstFileNode finds the first changed file across directories", () => {
  const first = findFirstFileNode(sampleTree, true);
  assert.ok(first);
  assert.equal(first?.path, "src/app.ts");
  assert.equal(first?.status, "modified");
});

test("findFirstFileNode falls back to first file when all are clean", () => {
  const cleanTree: FileTreeNode[] = [
    {
      name: "docs",
      path: "docs",
      kind: "directory",
      status: "clean",
      additions: null,
      deletions: null,
      children: [
        {
          name: "readme.md",
          path: "docs/readme.md",
          kind: "file",
          status: "clean",
          additions: null,
          deletions: null,
        },
      ],
    },
  ];
  const first = findFirstFileNode(cleanTree, true);
  assert.ok(first);
  assert.equal(first?.path, "docs/readme.md");
});

test("findFirstFileNode returns null for empty list", () => {
  assert.equal(findFirstFileNode([]), null);
});

test("ensureAncestorsExpanded adds all parent paths", () => {
  const initial = new Set<string>();
  const expanded = ensureAncestorsExpanded(initial, "src/components/sub/Card.tsx");
  assert.equal(expanded.has("src"), true);
  assert.equal(expanded.has("src/components"), true);
  assert.equal(expanded.has("src/components/sub"), true);
  assert.equal(expanded.has("src/components/sub/Card.tsx"), false);
});

test("ensureAncestorsExpanded handles top-level file gracefully", () => {
  const initial = new Set<string>(["existing"]);
  const expanded = ensureAncestorsExpanded(initial, "README.md");
  assert.equal(expanded, initial);
});

test("defaultExpanded in changes mode expands all directories", () => {
  const expanded = defaultExpanded(sampleTree, "changes");
  assert.equal(expanded.has("docs"), true);
  assert.equal(expanded.has("src"), true);
  assert.equal(expanded.has("src/components"), true);
});

test("defaultExpanded in all mode only expands directories with changes", () => {
  const expanded = defaultExpanded(sampleTree, "all");
  assert.equal(expanded.has("docs"), false);
  assert.equal(expanded.has("src"), true);
  assert.equal(expanded.has("src/components"), false);
});
