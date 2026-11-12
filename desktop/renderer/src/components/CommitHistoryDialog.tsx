import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { ChevronDown, ChevronUp, Copy, Check, GitBranch, GitCommitHorizontal, LoaderCircle, RefreshCw, Search, X } from "lucide-react";
import type { GitCommitRecord, ProjectCommitHistory } from "../../../shared/ipc.js";

export interface CommitHistoryDialogProps {
  repoId: string;
  taskId?: string | null;
  projectName: string;
  branch?: string | null;
  onClose(): void;
  /** Inline frame rendering without HTML dialog modal for fixtures or embedded use. */
  inline?: boolean;
  /** Optional preloaded history for tests or fixtures. */
  history?: ProjectCommitHistory;
}

export function formatCommitDate(iso: string, nowMs = Date.now()): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffMs = Math.max(0, nowMs - ms);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const date = new Date(ms);
  const now = new Date(nowMs);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const formatted = `${months[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? formatted : `${formatted}, ${date.getFullYear()}`;
}

export function filterCommits(commits: readonly GitCommitRecord[], query: string): GitCommitRecord[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...commits];
  return commits.filter((c) =>
    c.subject.toLowerCase().includes(trimmed)
    || c.shortHash.toLowerCase().includes(trimmed)
    || c.hash.toLowerCase().includes(trimmed)
    || c.authorName.toLowerCase().includes(trimmed)
    || (c.body && c.body.toLowerCase().includes(trimmed)),
  );
}

export function CommitHistoryDialog(props: CommitHistoryDialogProps): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const resultsId = useId();

  const [history, setHistory] = useState<ProjectCommitHistory | null>(props.history ?? null);
  const [loading, setLoading] = useState(props.history === undefined);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [expandedHashes, setExpandedHashes] = useState<Set<string>>(() => new Set());

  const loadHistory = async () => {
    if (props.history) return;
    const api = window.ctxDesktop;
    if (!api) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listCommitHistory({
        repoId: props.repoId,
        taskId: props.taskId ?? null,
      });
      setHistory(res);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (props.inline) return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
    }
  }, [props.inline]);

  useEffect(() => {
    if (props.history) {
      setHistory(props.history);
      setLoading(false);
      return;
    }
    void loadHistory();
  }, [props.repoId, props.taskId, props.history]);

  useEffect(() => {
    if (!loading && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [loading]);

  const commits = history?.commits ?? [];
  const filtered = useMemo(() => filterCommits(commits, query), [commits, query]);

  const copyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      setTimeout(() => {
        setCopiedHash((curr) => (curr === hash ? null : curr));
      }, 1500);
    } catch {
      // clipboard access error ignored
    }
  };

  const toggleExpand = (hash: string) => {
    setExpandedHashes((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });
  };

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      props.onClose();
    }
  };

  const currentBranch = history?.branch ?? props.branch ?? null;

  const content = (
    <div className="commit-history-panel" onClick={(e) => e.stopPropagation()}>
      <header className="commit-history-header">
        <div className="commit-history-heading">
          <GitCommitHorizontal size={18} className="commit-history-title-icon" aria-hidden="true" />
          <strong>Commit history</strong>
          {currentBranch ? (
            <span className="commit-history-branch" title={`Branch: ${currentBranch}`}>
              <GitBranch size={13} aria-hidden="true" />
              <span>{currentBranch}</span>
            </span>
          ) : null}
          {!loading && history ? (
            <span className="commit-history-count" aria-label={`${commits.length} commits`}>
              {commits.length}{history.truncated ? "+" : ""}
            </span>
          ) : null}
        </div>
        <div className="commit-history-actions">
          {!props.history ? (
            <button
              className="icon-button compact"
              type="button"
              onClick={() => void loadHistory()}
              disabled={loading}
              aria-label="Refresh commits"
              title="Refresh commits"
            >
              {loading ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
            </button>
          ) : null}
          <button
            className="icon-button compact"
            type="button"
            onClick={props.onClose}
            aria-label="Close dialog"
            title="Close (Esc)"
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="commit-history-search">
        <Search size={14} className="commit-history-search-icon" aria-hidden="true" />
        <input
          ref={searchInputRef}
          type="search"
          className="commit-history-search-input"
          placeholder="Filter commits by message, author, or hash…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
          aria-label="Filter commits"
          aria-controls={resultsId}
        />
        {query ? (
          <button
            className="commit-history-search-clear"
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear filter"
          >
            <X size={13} />
          </button>
        ) : (
          <kbd className="commit-history-kbd" aria-hidden="true">Esc</kbd>
        )}
      </div>

      <div className="commit-history-body" id={resultsId} role="region" aria-label="Commits list">
        {loading ? (
          <div className="commit-history-status" role="status">
            <LoaderCircle size={16} className="spin" aria-hidden="true" />
            <span>Loading commit history…</span>
          </div>
        ) : error ? (
          <div className="commit-history-status is-error" role="alert">
            <p className="commit-history-error-message">{error}</p>
            <button className="button-secondary" type="button" onClick={() => void loadHistory()}>
              Retry
            </button>
          </div>
        ) : commits.length === 0 ? (
          <div className="commit-history-empty" role="status">
            <GitCommitHorizontal size={24} className="commit-history-empty-icon" aria-hidden="true" />
            <p className="commit-history-empty-title">No commits yet</p>
            <p className="commit-history-empty-detail">
              This repository has no commit history on the current branch.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="commit-history-empty" role="status">
            <Search size={24} className="commit-history-empty-icon" aria-hidden="true" />
            <p className="commit-history-empty-title">No matching commits</p>
            <p className="commit-history-empty-detail">No commits match “{query}”.</p>
          </div>
        ) : (
          <div className="commit-history-timeline">
            {filtered.map((commit) => {
              const isExpanded = expandedHashes.has(commit.hash);
              const isCopied = copiedHash === commit.hash;
              const hasBody = Boolean(commit.body && commit.body.trim());
              return (
                <article className={`commit-history-item${isExpanded ? " is-expanded" : ""}`} key={commit.hash}>
                  <div className="commit-history-node" aria-hidden="true">
                    <span className="commit-history-dot" />
                    <span className="commit-history-line" />
                  </div>
                  <div className="commit-history-content">
                    <div className="commit-history-row-main">
                      <span className="commit-history-subject" title={commit.subject}>
                        {commit.subject}
                      </span>
                      <time className="commit-history-time" dateTime={commit.committedAt}>
                        {formatCommitDate(commit.committedAt)}
                      </time>
                    </div>

                    <div className="commit-history-row-meta">
                      <button
                        className={`commit-history-hash-btn${isCopied ? " is-copied" : ""}`}
                        type="button"
                        onClick={() => void copyHash(commit.hash)}
                        title={isCopied ? "Copied!" : `Copy full SHA: ${commit.hash}`}
                        aria-label={`Copy SHA ${commit.shortHash}`}
                      >
                        <code>{commit.shortHash}</code>
                        {isCopied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
                      </button>
                      <span className="commit-history-author" title={commit.authorEmail ? `${commit.authorName} <${commit.authorEmail}>` : commit.authorName}>
                        {commit.authorName}
                      </span>
                      {commit.filesChanged !== undefined && commit.filesChanged > 0 ? (
                        <span className="commit-history-stat">
                          <span>{commit.filesChanged} file{commit.filesChanged === 1 ? "" : "s"}</span>
                          {commit.insertions ? <em className="diff-add">+{commit.insertions}</em> : null}
                          {commit.deletions ? <em className="diff-del">−{commit.deletions}</em> : null}
                        </span>
                      ) : null}
                      {hasBody ? (
                        <button
                          className="commit-history-expand-btn"
                          type="button"
                          onClick={() => toggleExpand(commit.hash)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? "Collapse commit details" : "Expand commit details"}
                        >
                          {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>
                      ) : null}
                    </div>

                    {isExpanded && hasBody ? (
                      <pre className="commit-history-body-text">{commit.body}</pre>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  if (props.inline) {
    return <div className="commit-history-inline-frame">{content}</div>;
  }

  return (
    <dialog
      ref={dialogRef}
      className="commit-history-dialog"
      onClick={handleBackdropClick}
      onCancel={(e) => {
        e.preventDefault();
        props.onClose();
      }}
      aria-label="Commit history"
    >
      {content}
    </dialog>
  );
}
