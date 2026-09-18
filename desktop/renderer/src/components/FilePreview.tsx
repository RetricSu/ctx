import { useEffect, useMemo, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { diffWords, structuredPatch } from "diff";
import { File, Image, LoaderCircle, X } from "lucide-react";
import type { FileTreeStatus, ProjectFilePreview } from "../../../shared/ipc.js";
import { highlightFile } from "../syntax-highlighting.js";

export interface FileDiffLine {
  type: "context" | "add" | "del" | "note";
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
}

export interface FileDiffHunk {
  header: string;
  lines: FileDiffLine[];
}

export function diffSides(preview: ProjectFilePreview): { original: string; content: string } | null {
  if (preview.kind !== "text") return null;
  if (preview.status === "clean") return null;
  if (preview.status === "untracked" || preview.status === "added") {
    const content = preview.content ?? "";
    return content ? { original: "", content } : null;
  }
  if (preview.status === "deleted") {
    const original = preview.original ?? "";
    return original ? { original, content: "" } : null;
  }
  const original = preview.original ?? "";
  const content = preview.content ?? "";
  if (!original && !content) return null;
  if (preview.original === null && preview.content === null) return null;
  if (original === content) return null;
  return { original, content };
}

export function buildFileDiffHunks(original: string, content: string): FileDiffHunk[] {
  const patch = structuredPatch("a", "b", original, content);
  return patch.hunks.map((hunk) => {
    let oldNumber = hunk.oldStart;
    let newNumber = hunk.newStart;
    const lines: FileDiffLine[] = [];
    for (const raw of hunk.lines) {
      if (raw.startsWith("\\")) {
        lines.push({ type: "note", text: raw.replace(/^\\ ?/, ""), oldNumber: null, newNumber: null });
        continue;
      }
      const mark = raw[0] ?? " ";
      const text = raw.slice(1);
      if (mark === "+") {
        lines.push({ type: "add", text, oldNumber: null, newNumber: newNumber++ });
        continue;
      }
      if (mark === "-") {
        lines.push({ type: "del", text, oldNumber: oldNumber++, newNumber: null });
        continue;
      }
      lines.push({ type: "context", text, oldNumber: oldNumber++, newNumber: newNumber++ });
    }
    return {
      header: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      lines,
    };
  });
}

export function FilePreview(props: {
  path: string;
  name: string;
  preview: ProjectFilePreview | null;
  loading: boolean;
  error: string | null;
  sidebar?: ReactNode;
  onClose(): void;
}): ReactElement {
  const sides = props.preview ? diffSides(props.preview) : null;
  const hunks = useMemo(
    () => (sides ? buildFileDiffHunks(sides.original, sides.content) : []),
    [sides?.original, sides?.content],
  );
  const [pane, setPane] = useState<"file" | "diff">(sides ? "diff" : "file");

  useEffect(() => {
    setPane(sides ? "diff" : "file");
  }, [props.path, props.preview?.status, Boolean(sides)]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [props.onClose]);

  const preview = props.preview;
  const titleId = "file-preview-title";
  const status = preview?.status ?? null;

  return (
    <div
      className="file-preview-backdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) props.onClose(); }}
    >
      <section
        className={`file-preview-dialog${props.sidebar ? " has-sidebar" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {props.sidebar ? <div className="file-preview-sidebar">{props.sidebar}</div> : null}
        <div className="file-preview-main">
        <header className="file-preview-header">
          <div className="file-preview-title">
            <span className="file-preview-icon" aria-hidden="true">
              {preview?.kind === "image" ? <Image size={18} /> : <File size={18} />}
            </span>
            <div>
              <small>Preview</small>
              <h2 id={titleId} title={props.path}>{props.name}</h2>
              <p className="file-preview-path" title={props.path}>{props.path}</p>
            </div>
          </div>
          <div className="file-preview-header-meta">
            {status && status !== "clean" ? <StatusPill status={status} /> : null}
            {preview && (preview.additions || preview.deletions) ? (
              <span className="file-preview-counts">
                {preview.additions ? <em className="diff-add">+{preview.additions}</em> : null}
                {preview.deletions ? <em className="diff-del">-{preview.deletions}</em> : null}
              </span>
            ) : null}
            <button className="icon-button" type="button" onClick={props.onClose} aria-label="Close file preview">
              <X size={18} />
            </button>
          </div>
        </header>

        {sides ? (
          <div className="file-preview-tabs" role="tablist" aria-label="Preview mode">
            <button
              type="button"
              role="tab"
              aria-selected={pane === "file"}
              className={pane === "file" ? "is-active" : ""}
              onClick={() => setPane("file")}
            >
              File
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pane === "diff"}
              className={pane === "diff" ? "is-active" : ""}
              onClick={() => setPane("diff")}
            >
              Changes
            </button>
          </div>
        ) : null}

        <div className="file-preview-body">
          {props.loading ? (
            <p className="file-preview-empty">
              <LoaderCircle size={16} className="spin" />
              Opening {props.name}…
            </p>
          ) : props.error ? (
            <p className="file-preview-empty is-error">{props.error}</p>
          ) : preview?.truncated ? (
            <p className="file-preview-banner">Showing the first part of this file.</p>
          ) : null}
          {!props.loading && !props.error && preview ? (
            pane === "diff" && sides ? (
              hunks.length > 0 ? <DiffPane hunks={hunks} /> : (
                <p className="file-preview-empty">No textual changes to show.</p>
              )
            ) : (
              <FilePane preview={preview} />
            )
          ) : null}
        </div>
        </div>
      </section>
    </div>
  );
}

function FilePane(props: { preview: ProjectFilePreview }): ReactElement {
  const preview = props.preview;
  if (preview.kind === "image") return <ImagePane preview={preview} />;
  if (preview.kind === "binary") {
    return <p className="file-preview-empty">This file can’t be previewed.</p>;
  }
  const text = preview.status === "deleted" ? preview.original : preview.content;
  if (text === null || text === undefined) {
    return <p className="file-preview-empty">{preview.status === "deleted" ? "Deleted from the worktree." : "This file is empty."}</p>;
  }
  if (text === "") {
    return <p className="file-preview-empty">{preview.status === "deleted" ? "Deleted from the worktree." : "This file is empty."}</p>;
  }
  return <TextFilePane preview={preview} text={text} />;
}

function TextFilePane(props: { preview: ProjectFilePreview; text: string }): ReactElement {
  const { preview, text } = props;
  const lines = splitFileLines(text);
  const displayText = lines.join("\n");
  const highlighted = useMemo(
    () => highlightFile(preview.path, displayText),
    [preview.path, displayText],
  );
  return (
    <pre className="file-preview-code" aria-label={`${preview.name} contents`}>
      <span className="file-preview-line-numbers" aria-hidden="true">
        {lines.map((_, index) => index + 1).join("\n")}
      </span>
      {highlighted === null ? (
        <code className="file-preview-source">{displayText}</code>
      ) : (
        <code
          className="file-preview-source hljs"
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      )}
    </pre>
  );
}

function ImagePane(props: { preview: ProjectFilePreview }): ReactElement {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!props.preview.image || !props.preview.mimeType) {
      setUrl(null);
      return;
    }
    const copy = new Uint8Array(props.preview.image).slice();
    const objectUrl = URL.createObjectURL(new Blob([copy], { type: props.preview.mimeType }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [props.preview.image, props.preview.mimeType]);

  if (!url) {
    return (
      <p className="file-preview-empty">
        {props.preview.truncated ? "This image is too large to preview." : "This image can’t be previewed."}
      </p>
    );
  }
  return (
    <div className="file-preview-image">
      <img src={url} alt={props.preview.name} />
    </div>
  );
}

function DiffPane(props: { hunks: FileDiffHunk[] }): ReactElement {
  return (
    <div className="file-preview-diff" aria-label="File changes">
      {props.hunks.map((hunk, hunkIndex) => (
        <div className="file-preview-hunk" key={`hunk-${hunkIndex}-${hunk.header}`}>
          <div className="file-preview-hunk-header">{hunk.header}</div>
          {hunk.lines.map((line, lineIndex) => {
            const paired = pairedWordLine(hunk.lines, lineIndex);
            return (
              <div className={`file-preview-line is-${line.type}`} key={`hunk-${hunkIndex}-line-${lineIndex}`}>
                <span className="file-preview-gutter">{line.oldNumber ?? ""}</span>
                <span className="file-preview-gutter">{line.newNumber ?? ""}</span>
                <span className="file-preview-mark" aria-hidden="true">{markFor(line.type)}</span>
                <span className="file-preview-text">{paired ?? (line.text || " ")}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function pairedWordLine(lines: FileDiffLine[], index: number): ReactNode | null {
  const line = lines[index];
  if (!line || line.type === "note" || line.type === "context") return null;
  const previous = lines[index - 1];
  const next = lines[index + 1];
  if (line.type === "del" && next?.type === "add") {
    return <WordDiff from={line.text} to={next.text} side="from" />;
  }
  if (line.type === "add" && previous?.type === "del") {
    return <WordDiff from={previous.text} to={line.text} side="to" />;
  }
  return null;
}

function WordDiff(props: { from: string; to: string; side: "from" | "to" }): ReactElement {
  const parts = diffWords(props.from, props.to);
  return (
    <>
      {parts.map((part, index) => {
        const keep = props.side === "from" ? !part.added : !part.removed;
        if (!keep) return null;
        const highlight = props.side === "from" ? part.removed : part.added;
        if (highlight) return <mark key={index}>{part.value}</mark>;
        return <span key={index}>{part.value}</span>;
      })}
    </>
  );
}

function StatusPill(props: { status: FileTreeStatus }): ReactElement | null {
  const label = statusLabel(props.status);
  if (!label) return null;
  return <span className={`file-preview-status is-${props.status}`}>{label}</span>;
}

function statusLabel(status: FileTreeStatus): string | null {
  if (status === "modified") return "Modified";
  if (status === "added") return "Added";
  if (status === "untracked") return "Untracked";
  if (status === "deleted") return "Deleted";
  if (status === "conflict") return "Conflict";
  if (status === "renamed") return "Renamed";
  return null;
}

function markFor(type: FileDiffLine["type"]): string {
  if (type === "add") return "+";
  if (type === "del") return "−";
  return " ";
}

function splitFileLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}
