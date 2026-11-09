import type { ReactElement } from "react";
import type { ProjectFilePreview } from "../../../../shared/ipc.js";
import { FilePreview } from "../../components/FilePreview.js";
import type { FixtureSection } from "../types.js";
import { noop, makeFilePreview } from "../shared.js";

function FilePreviewFixture(props: {
  preview?: ProjectFilePreview | null;
  path?: string;
  name?: string;
  loading?: boolean;
  error?: string | null;
}): ReactElement {
  const preview = props.preview === undefined ? makeFilePreview() : props.preview;
  return (
    <FilePreview
      path={props.path ?? preview?.path ?? "src/app.ts"}
      name={props.name ?? preview?.name ?? "app.ts"}
      preview={preview}
      loading={props.loading === true}
      error={props.error ?? null}
      onClose={noop}
    />
  );
}

export const section: FixtureSection = {
  id: "file-preview",
  title: "File preview",
  component: "FilePreview",
  files: ["FilePreview.tsx", "FileTree.tsx"],
  fixtures: [
    {
      id: "clean",
      title: "Clean file",
      note: "line numbers, no diff",
      frame: "file-preview",
      render: () => <FilePreviewFixture />,
    },
    {
      id: "long-line",
      title: "Long highlighted line",
      note: "horizontal scrolling stays inside the preview",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          preview={makeFilePreview({
            content: `export const longValue: string = "${"syntax-highlighted-content-".repeat(12)}";\n`,
          })}
        />
      ),
    },
    {
      id: "changes",
      title: "With changes",
      note: "unified diff; scroll or expand for more context",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          preview={makeFilePreview({
            status: "modified",
            additions: 2,
            deletions: 1,
            original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
            content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
          })}
        />
      ),
    },
    {
      id: "oversized-change",
      title: "Change too large to diff",
      note: "every line changed; falls back to the file plus a notice instead of blocking on the diff",
      frame: "file-preview",
      render: () => {
        const lines = Array.from({ length: 12_800 }, (_, index) => `export const value${index} = compute(${index});`);
        return (
          <FilePreviewFixture
            preview={makeFilePreview({
              status: "modified",
              additions: 12_800,
              deletions: 12_800,
              original: `${lines.join("\n")}\n`,
              content: `${lines.map((line) => `// rewritten ${line}`).join("\n")}\n`,
            })}
          />
        );
      },
    },
    {
      id: "changes-context",
      title: "With changes · more context",
      note: "collapsed context around the edit; expand or scroll to load the rest",
      frame: "file-preview",
      render: () => {
        const lines = Array.from({ length: 36 }, (_, index) => `export const n${index + 1} = ${index + 1};`);
        const original = `${lines.join("\n")}\n`;
        const content = original.replace("export const n18 = 18;", "export const n18 = 180;");
        return (
          <FilePreviewFixture
            preview={makeFilePreview({
              status: "modified",
              additions: 1,
              deletions: 1,
              original,
              content,
            })}
          />
        );
      },
    },
    {
      id: "changes-dark",
      title: "With changes · dark",
      note: "diff hunk, add/delete rows, highlights, and syntax roles",
      frame: "file-preview",
      theme: "dark",
      render: () => (
        <FilePreviewFixture
          preview={makeFilePreview({
            status: "modified",
            additions: 2,
            deletions: 1,
            original: "export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n",
            content: "export function greet(name: string): string {\n  const greeting = `Hello, ${name}`;\n  return greeting;\n}\n",
          })}
        />
      ),
    },
    {
      id: "binary",
      title: "Binary file",
      note: "can't preview",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          preview={makeFilePreview({
            path: "assets/icon.bin",
            name: "icon.bin",
            kind: "binary",
            content: null,
            bytes: 12_288,
          })}
        />
      ),
    },
    {
      id: "loading",
      title: "Loading",
      frame: "file-preview",
      render: () => <FilePreviewFixture preview={null} loading />,
    },
    {
      id: "long-path",
      title: "Long file path",
      note: "deep path and long filename truncate safely without pushing the close button",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          name="deeply-nested-service-implementation-provider.configuration.ts"
          path="desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts"
          preview={makeFilePreview({
            name: "deeply-nested-service-implementation-provider.configuration.ts",
            path: "desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts",
            status: "modified",
            additions: 12,
            deletions: 4,
          })}
        />
      ),
    },
    {
      id: "narrow",
      title: "Narrow modal",
      note: "narrow modal viewport keeps close button visible and truncates path",
      width: 480,
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          name="deeply-nested-service-implementation-provider.configuration.ts"
          path="desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts"
          preview={makeFilePreview({
            name: "deeply-nested-service-implementation-provider.configuration.ts",
            path: "desktop/renderer/src/components/worktree/deeply-nested-service-implementation-provider.configuration.ts",
            status: "modified",
            additions: 12,
            deletions: 4,
          })}
        />
      ),
    },
    {
      id: "html-preview",
      title: "HTML preview",
      note: "clean HTML file renders in sandboxed iframe with Code/Preview tabs",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          name="index.html"
          path="public/index.html"
          preview={makeFilePreview({
            name: "index.html",
            path: "public/index.html",
            status: "clean",
            content: `<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; padding: 32px; color: #1c1d1f; }
    h1 { font-size: 24px; margin-bottom: 8px; color: #111; }
    p { font-size: 14px; line-height: 1.6; color: #555; }
    .card { background: #f6f7f9; border-radius: 12px; padding: 20px; border: 1px solid #e1e4e8; margin-top: 16px; }
    .btn { display: inline-block; padding: 8px 16px; background: #111; color: #fff; border-radius: 8px; text-decoration: none; font-size: 13px; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>Frontend Project Preview</h1>
  <p>Direct HTML rendering inside ctx Desktop using a sandboxed frame.</p>
  <div class="card">
    <strong>Component Demo</strong>
    <p>Supports modern HTML, inline CSS, SVG, and interactive JavaScript.</p>
    <a href="#" class="btn">Explore Project</a>
  </div>
</body>
</html>`,
          })}
        />
      ),
    },
    {
      id: "html-preview-dark",
      title: "HTML preview · dark",
      note: "dark theme dialog with sandboxed HTML canvas",
      frame: "file-preview",
      theme: "dark",
      render: () => (
        <FilePreviewFixture
          name="index.html"
          path="public/index.html"
          preview={makeFilePreview({
            name: "index.html",
            path: "public/index.html",
            status: "clean",
            content: `<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; padding: 32px; color: #1c1d1f; }
    h1 { font-size: 24px; margin-bottom: 8px; color: #111; }
    p { font-size: 14px; line-height: 1.6; color: #555; }
    .card { background: #f6f7f9; border-radius: 12px; padding: 20px; border: 1px solid #e1e4e8; margin-top: 16px; }
    .btn { display: inline-block; padding: 8px 16px; background: #111; color: #fff; border-radius: 8px; text-decoration: none; font-size: 13px; margin-top: 12px; }
  </style>
</head>
<body>
  <h1>Frontend Project Preview</h1>
  <p>Direct HTML rendering inside ctx Desktop using a sandboxed frame.</p>
  <div class="card">
    <strong>Component Demo</strong>
    <p>Supports modern HTML, inline CSS, SVG, and interactive JavaScript.</p>
    <a href="#" class="btn">Explore Project</a>
  </div>
</body>
</html>`,
          })}
        />
      ),
    },
    {
      id: "html-diff",
      title: "HTML with changes",
      note: "modified HTML file starts in diff view with option to switch to Preview",
      frame: "file-preview",
      render: () => (
        <FilePreviewFixture
          name="index.html"
          path="public/index.html"
          preview={makeFilePreview({
            name: "index.html",
            path: "public/index.html",
            status: "modified",
            additions: 2,
            deletions: 1,
            original: "<h1>Frontend Project</h1>\n<p>Old subtitle</p>\n",
            content: "<h1>Frontend Project</h1>\n<p>Direct HTML rendering inside ctx Desktop</p>\n<div class=\"badge\">New</div>\n",
          })}
        />
      ),
    },
  ],
};
