import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { diffWords, structuredPatch } from "diff";
import { File, Globe, Image, LoaderCircle, X } from "lucide-react";
import type { FileTreeStatus, ProjectFilePreview } from "../../../shared/ipc.js";
import { highlightCode, highlightFile, highlightLines } from "../syntax-highlighting.js";

export function isHtmlPreviewable(filePath: string): boolean {
  const ext = filePath.split(".").at(-1)?.toLowerCase();
  return ext === "html" || ext === "htm" || ext === "xhtml";
}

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

export interface DiffVisibleSegment {
  kind: "run" | "gap";
  start: number;
  end: number;
}

const INITIAL_DIFF_CONTEXT = 3;

/**
 * Wall-clock budget for one line diff. jsdiff stops and returns undefined once the
 * budget is spent, which is what keeps a pathological diff from freezing the
 * preview: a 512 KB file whose every line changed measured ~16 s unbounded.
 */
export const DIFF_BUDGET_MS = 250;

/**
 * Above this source size highlighting is skipped. Highlighting is decoration that
 * costs time proportional to the whole file (512 KB measured ~163 ms per side),
 * not to what is actually on screen.
 */
export const MAX_HIGHLIGHT_CHARS = 192_000;

export function shouldHighlightText(source: string): boolean {
  return source.length <= MAX_HIGHLIGHT_CHARS;
}

export interface FileDiffResult {
  hunks: FileDiffHunk[];
  lines: FileDiffLine[];
  /** True when the diff exceeded its budget: there are changes, but no line detail. */
  truncated: boolean;
}

/** Context large enough to return every line, so expanding a gap needs no new diff. */
export function fullDiffContext(original: string, content: string): number {
  return Math.max(splitFileLines(original).length, splitFileLines(content).length, 1);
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

export function buildFileDiff(
  original: string,
  content: string,
  context = 4,
  budgetMs = DIFF_BUDGET_MS,
): FileDiffResult {
  const patch = structuredPatch("a", "b", original, content, undefined, undefined, { context, timeout: budgetMs });
  if (!patch) return { hunks: [], lines: [], truncated: true };
  const hunks = patch.hunks.map((hunk) => {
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
  return { hunks, lines: hunks.flatMap((hunk) => hunk.lines), truncated: false };
}

export function buildFileDiffHunks(original: string, content: string, context = 4): FileDiffHunk[] {
  return buildFileDiff(original, content, context).hunks;
}

export function buildFullFileDiff(original: string, content: string): FileDiffLine[] {
  return buildFileDiff(original, content, fullDiffContext(original, content)).lines;
}

export function diffVisibleSegments(lines: FileDiffLine[], pad: number): DiffVisibleSegment[] {
  const n = lines.length;
  if (n === 0) return [];
  const keep = new Array<boolean>(n).fill(false);
  let hasChange = false;
  for (let i = 0; i < n; i++) {
    const type = lines[i]?.type;
    if (type !== "add" && type !== "del") continue;
    hasChange = true;
    keep.fill(true, Math.max(0, i - pad), Math.min(n - 1, i + pad) + 1);
  }
  if (!hasChange) return [{ kind: "run", start: 0, end: n - 1 }];
  const segments: DiffVisibleSegment[] = [];
  let i = 0;
  while (i < n) {
    const kind: DiffVisibleSegment["kind"] = keep[i] ? "run" : "gap";
    let j = i;
    while (j + 1 < n && Boolean(keep[j + 1]) === (kind === "run")) j += 1;
    segments.push({ kind, start: i, end: j });
    i = j + 1;
  }
  return segments;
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
  const diff = useMemo(
    () => (sides ? buildFileDiff(sides.original, sides.content, fullDiffContext(sides.original, sides.content)) : null),
    [sides?.original, sides?.content],
  );
  const lines = diff?.lines ?? [];

  const isHtml = isHtmlPreviewable(props.name);
  const [userMode, setUserMode] = useState<"code" | "preview" | null>(null);

  useEffect(() => {
    setUserMode(null);
  }, [props.path]);

  const mode: "code" | "preview" = userMode ?? (isHtml && !sides ? "preview" : "code");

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
              {preview?.kind === "image" ? <Image size={16} /> : isHtml ? <Globe size={16} /> : <File size={16} />}
            </span>
            <div>
              <h2 id={titleId} title={props.path}>{props.name}</h2>
              <p className="file-preview-path" title={props.path}>{props.path}</p>
            </div>
          </div>
          <div className="file-preview-header-meta">
            {isHtml ? (
              <div className="segmented compact" role="tablist" aria-label="Preview mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "code"}
                  className={mode === "code" ? "is-active" : ""}
                  onClick={() => setUserMode("code")}
                >
                  {sides ? "Diff" : "Code"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "preview"}
                  className={mode === "preview" ? "is-active" : ""}
                  onClick={() => setUserMode("preview")}
                >
                  Preview
                </button>
              </div>
            ) : null}
            {status && status !== "clean" ? <StatusPill status={status} /> : null}
            {preview && (preview.additions || preview.deletions) ? (
              <span className="file-preview-counts">
                {preview.additions ? <em className="diff-add">+{preview.additions}</em> : null}
                {preview.deletions ? <em className="diff-del">-{preview.deletions}</em> : null}
              </span>
            ) : null}
            <button className="icon-button compact" type="button" onClick={props.onClose} aria-label="Close file preview" title="Close">
              <X size={16} />
            </button>
          </div>
        </header>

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
          ) : !preview ? (
            <p className="file-preview-empty">No files to show.</p>
          ) : null}
          {!props.loading && !props.error && preview ? (
            isHtml && mode === "preview" ? (
              <HtmlPane preview={preview} />
            ) : sides ? (
              diff?.truncated ? (
                <>
                  <p className="file-preview-banner">
                    This change is too large to lay out line by line. Showing the file instead.
                  </p>
                  <FilePane preview={preview} />
                </>
              ) : lines.length > 0 ? (
                <UnifiedDiffPane
                  key={props.path}
                  path={props.path}
                  lines={lines}
                  original={sides.original}
                  content={sides.content}
                />
              ) : (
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

function HtmlPane(props: { preview: ProjectFilePreview }): ReactElement {
  const { preview } = props;
  const content = preview.status === "deleted" ? preview.original : preview.content;
  if (!content) {
    return (
      <p className="file-preview-empty">
        {preview.status === "deleted" ? "Deleted from the worktree." : "This HTML file is empty."}
      </p>
    );
  }
  return (
    <div className="file-preview-html-pane">
      <iframe
        className="file-preview-iframe"
        title={`${preview.name} preview`}
        sandbox="allow-scripts allow-forms"
        srcDoc={content}
      />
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
    () => (shouldHighlightText(displayText) ? highlightFile(preview.path, displayText) : null),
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

function getVisibleLineAnchor(scroller: HTMLElement): { index: number; offsetFromTop: number } | null {
  const lineEls = scroller.querySelectorAll<HTMLElement>("[data-line-index]");
  const scrollerRect = scroller.getBoundingClientRect();
  for (const line of lineEls) {
    const rect = line.getBoundingClientRect();
    if (rect.bottom >= scrollerRect.top) {
      const index = Number(line.dataset.lineIndex);
      if (!Number.isNaN(index)) {
        return { index, offsetFromTop: rect.top - scrollerRect.top };
      }
    }
  }
  return null;
}

function getLineHighlightedHtml(
  line: FileDiffLine,
  originalHighlighted: string[] | null,
  contentHighlighted: string[] | null,
): string | null {
  if (line.type === "note") return null;
  if (line.type === "add") {
    if (!contentHighlighted || line.newNumber === null) return null;
    return contentHighlighted[line.newNumber - 1] ?? null;
  }
  if (line.type === "del") {
    if (!originalHighlighted || line.oldNumber === null) return null;
    return originalHighlighted[line.oldNumber - 1] ?? null;
  }
  if (contentHighlighted && line.newNumber !== null) {
    const html = contentHighlighted[line.newNumber - 1];
    if (html !== undefined) return html;
  }
  if (originalHighlighted && line.oldNumber !== null) {
    const html = originalHighlighted[line.oldNumber - 1];
    if (html !== undefined) return html;
  }
  return null;
}

function UnifiedDiffPane(props: {
  path: string;
  lines: FileDiffLine[];
  original: string;
  content: string;
}): ReactElement {
  const { path, lines, original, content } = props;
  const scrollerRef = useRef<HTMLDivElement>(null);
  const isMountedRef = useRef(false);
  const anchorRef = useRef<{ index: number; offsetFromTop: number } | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
  }, []);

  const originalHighlighted = useMemo(
    () => (shouldHighlightText(original) ? highlightLines(path, original) : null),
    [path, original],
  );
  const contentHighlighted = useMemo(
    () => (shouldHighlightText(content) ? highlightLines(path, content) : null),
    [path, content],
  );

  const segments = useMemo(
    () => (expanded ? [{ kind: "run" as const, start: 0, end: lines.length - 1 }] : diffVisibleSegments(lines, INITIAL_DIFF_CONTEXT)),
    [lines, expanded],
  );

  useLayoutEffect(() => {
    if (!expanded || anchorRef.current === null) return;
    const { index, offsetFromTop } = anchorRef.current;
    anchorRef.current = null;
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const target = scroller.querySelector<HTMLElement>(`[data-line-index="${index}"]`);
    if (!target) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const currentOffset = targetRect.top - scrollerRect.top;
    scroller.scrollTop += currentOffset - offsetFromTop;
  }, [expanded]);

  const expandAll = (anchor?: { index: number; offsetFromTop: number } | null) => {
    if (expanded) return;
    anchorRef.current = anchor ?? (scrollerRef.current ? getVisibleLineAnchor(scrollerRef.current) : null);
    setExpanded(true);
  };

  const onWheel = () => {
    if (expanded) return;
    expandAll();
  };

  const onScroll = () => {
    if (!isMountedRef.current || expanded) return;
    expandAll();
  };

  return (
    <div
      ref={scrollerRef}
      className="file-preview-diff"
      aria-label="File changes"
      onWheel={onWheel}
      onScroll={onScroll}
    >
      {segments.map((segment) => {
        if (segment.kind === "gap") {
          const hidden = segment.end - segment.start + 1;
          return (
            <button
              key={`gap-${segment.start}-${segment.end}`}
              className="file-preview-gap"
              type="button"
              onClick={() => expandAll({ index: segment.start, offsetFromTop: 0 })}
            >
              ··· {hidden} {hidden === 1 ? "line" : "lines"} ···
            </button>
          );
        }
        return (
          <div className="file-preview-hunk" key={`run-${segment.start}-${segment.end}`}>
            {lines.slice(segment.start, segment.end + 1).map((line, offset) => {
              const lineIndex = segment.start + offset;
              const paired = pairedWordLine(lines, lineIndex, path);
              const highlightedHtml = paired ? null : getLineHighlightedHtml(line, originalHighlighted, contentHighlighted);
              return (
                <div
                  className={`file-preview-line is-${line.type}`}
                  key={`line-${lineIndex}`}
                  data-line-index={lineIndex}
                >
                  <span className="file-preview-gutter">{line.oldNumber ?? ""}</span>
                  <span className="file-preview-gutter">{line.newNumber ?? ""}</span>
                  <span className="file-preview-mark" aria-hidden="true">{markFor(line.type)}</span>
                  {paired ? (
                    <span className="file-preview-text hljs">{paired}</span>
                  ) : highlightedHtml !== null ? (
                    <span
                      className="file-preview-text hljs"
                      dangerouslySetInnerHTML={{ __html: highlightedHtml || " " }}
                    />
                  ) : (
                    <span className="file-preview-text">{line.text || " "}</span>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function pairedWordLine(lines: FileDiffLine[], index: number, path: string): ReactNode | null {
  const line = lines[index];
  if (!line || line.type === "note" || line.type === "context") return null;
  const previous = lines[index - 1];
  const next = lines[index + 1];
  if (line.type === "del" && next?.type === "add") {
    return <WordDiff from={line.text} to={next.text} side="from" path={path} />;
  }
  if (line.type === "add" && previous?.type === "del") {
    return <WordDiff from={previous.text} to={line.text} side="to" path={path} />;
  }
  return null;
}

function WordDiff(props: { from: string; to: string; side: "from" | "to"; path: string }): ReactElement {
  const parts = diffWords(props.from, props.to);
  return (
    <>
      {parts.map((part, index) => {
        const keep = props.side === "from" ? !part.added : !part.removed;
        if (!keep) return null;
        const highlight = props.side === "from" ? part.removed : part.added;
        const highlighted = highlightCode(props.path, part.value);
        if (highlight) {
          return highlighted !== null ? (
            <mark key={index} dangerouslySetInnerHTML={{ __html: highlighted }} />
          ) : (
            <mark key={index}>{part.value}</mark>
          );
        }
        return highlighted !== null ? (
          <span key={index} dangerouslySetInnerHTML={{ __html: highlighted }} />
        ) : (
          <span key={index}>{part.value}</span>
        );
      })}
    </>
  );
}

function StatusPill(props: { status: FileTreeStatus }): ReactElement | null {
  const label = statusLabel(props.status);
  if (!label) return null;
  return (
    <span className={`file-preview-status is-${props.status}`}>
      <i className="status-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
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
