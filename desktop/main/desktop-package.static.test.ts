import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const packageJson = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
  dependencies: Record<string, string>;
  build: {
    files: Array<string | { filter?: string | string[] }>;
    asarUnpack: string[];
    extraResources: Array<{ from: string; to: string }>;
  };
};
const workerSource = readFileSync(path.join(process.cwd(), "desktop", "main", "speech-worker.ts"), "utf8");
const mainSource = readFileSync(path.join(process.cwd(), "desktop", "main", "index.ts"), "utf8");

function filePatterns(files: typeof packageJson.build.files): string[] {
  return files.flatMap((entry) => {
    if (typeof entry === "string") return [entry];
    const filter = entry.filter;
    if (typeof filter === "string") return [filter];
    return filter ?? [];
  });
}

test("mac package files exclude unused Transformers.js ML runtimes and source maps", () => {
  const files = filePatterns(packageJson.build.files);
  const excludes = files.filter((pattern) => pattern.startsWith("!"));
  assert.ok(
    excludes.some((pattern) => pattern.includes("node_modules/onnxruntime-web")),
    "files must exclude onnxruntime-web",
  );
  assert.ok(
    excludes.some((pattern) => pattern.includes("onnxruntime-node")),
    "files must exclude onnxruntime-node (the whole package or its linux binaries)",
  );
  assert.ok(
    excludes.some((pattern) => /\*\.map/.test(pattern)),
    "files must exclude source maps packed into asar",
  );
  assert.equal(excludes.some((pattern) => pattern.includes("sherpa-onnx")), false);
  assert.equal(excludes.some((pattern) => pattern.includes("node-pty")), false);
});

test("native speech and terminal addons stay production dependencies and unpacked", () => {
  assert.ok(packageJson.dependencies["sherpa-onnx-node"]);
  assert.ok(packageJson.dependencies["node-pty"]);
  assert.ok(packageJson.build.asarUnpack.includes("**/*.node"));
  assert.ok(packageJson.build.asarUnpack.includes("**/node-pty/**"));
});

test("the built-in merge-and-accept script ships outside the app archive", () => {
  assert.deepEqual(packageJson.build.extraResources, [{
    from: "scripts/merge-and-accept.sh",
    to: "merge-and-accept.sh",
  }]);
});

test("legacy Transformers.js STT source path remains available", () => {
  assert.match(workerSource, /import\("@huggingface\/transformers"\)/);
  assert.match(mainSource, /CTX_STT_PROVIDER === "transformers"/);
});
