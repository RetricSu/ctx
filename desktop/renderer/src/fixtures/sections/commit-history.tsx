import type { ReactElement } from "react";
import type { GitCommitRecord, ProjectCommitHistory } from "../../../../shared/ipc.js";
import { CommitHistoryDialog } from "../../components/CommitHistoryDialog.js";
import type { FixtureSection } from "../types.js";
import { noop } from "../shared.js";

const sampleCommits: GitCommitRecord[] = [
  {
    hash: "59f75f36689bc43251219a9dc20bf1829beb59f0",
    shortHash: "59f75f3",
    authorName: "RetricSu",
    authorEmail: "23436060+RetricSu@users.noreply.github.com",
    committedAt: new Date(Date.now() - 1000 * 60 * 15).toISOString(),
    subject: "feat(desktop): replace Local chip with commit history entry in header",
    body: "Replaces static 'Local' placeholder with dynamic commit SHA entry and dedicated commit history dialog.",
    stat: "4 files changed, 210 insertions(+), 8 deletions(-)",
    filesChanged: 4,
    insertions: 210,
    deletions: 8,
  },
  {
    hash: "0e0febc00bb8d6a0fd01ab0b8d0f04d66019f20a",
    shortHash: "0e0febc",
    authorName: "RetricSu",
    authorEmail: "23436060+RetricSu@users.noreply.github.com",
    committedAt: new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString(),
    subject: "perf: reduce local chat preparation and history render latency",
    body: "Avoid unnecessary re-renders of previous message turns and trim duplicate tool hydration passes.",
    stat: "16 files changed, 1872 insertions(+), 28 deletions(-)",
    filesChanged: 16,
    insertions: 1872,
    deletions: 28,
  },
  {
    hash: "f7614b7e40a658c02420ac74931ce298066c727c",
    shortHash: "f7614b7",
    authorName: "RetricSu",
    authorEmail: "23436060+RetricSu@users.noreply.github.com",
    committedAt: new Date(Date.now() - 1000 * 60 * 60 * 6).toISOString(),
    subject: "perf: trim chat tool setup and redundant Pi configuration",
    body: "",
    stat: "13 files changed, 395 insertions(+), 24 deletions(-)",
    filesChanged: 13,
    insertions: 395,
    deletions: 24,
  },
  {
    hash: "5c2ca7c3d12e54c08132fd37623d23c03b39f83b",
    shortHash: "5c2ca7c",
    authorName: "RetricSu",
    authorEmail: "23436060+RetricSu@users.noreply.github.com",
    committedAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    subject: "docs: trace Manager text and voice response latency",
    body: "",
  },
  {
    hash: "13e91357c0edf72ef2868e67e294d1a709a4fc50",
    shortHash: "13e9135",
    authorName: "RetricSu",
    authorEmail: "23436060+RetricSu@users.noreply.github.com",
    committedAt: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
    subject: "Merge commit 'b67fcfd91ea1d8d193ed85c230cc5a4e4e790b4f'",
    body: "",
  },
];

const sampleHistory: ProjectCommitHistory = {
  repoId: "repo_ctx",
  taskId: null,
  branch: "master",
  head: "59f75f36689bc43251219a9dc20bf1829beb59f0",
  commits: sampleCommits,
  truncated: false,
};

const emptyHistory: ProjectCommitHistory = {
  repoId: "repo_empty",
  taskId: null,
  branch: "master",
  head: null,
  commits: [],
  truncated: false,
};

export const section: FixtureSection = {
  id: "commit-history",
  title: "Commit history",
  component: "CommitHistoryDialog",
  files: ["desktop/renderer/src/components/CommitHistoryDialog.tsx"],
  fixtures: [
    {
      id: "dialog",
      title: "Commit history dialog",
      note: "timeline list of recent commits with metadata, stats and search",
      width: 680,
      render: () => (
        <CommitHistoryDialog
          inline
          repoId="repo_ctx"
          projectName="paper-shell"
          branch="master"
          history={sampleHistory}
          onClose={noop}
        />
      ),
    },
    {
      id: "dialog-dark",
      title: "Commit history dialog (dark)",
      note: "dark theme with ink-neutral contrast",
      theme: "dark",
      width: 680,
      render: () => (
        <CommitHistoryDialog
          inline
          repoId="repo_ctx"
          projectName="paper-shell"
          branch="master"
          history={sampleHistory}
          onClose={noop}
        />
      ),
    },
    {
      id: "empty",
      title: "Commit history · empty",
      note: "clean empty state when no commits exist",
      width: 680,
      render: () => (
        <CommitHistoryDialog
          inline
          repoId="repo_empty"
          projectName="paper-shell"
          branch="master"
          history={emptyHistory}
          onClose={noop}
        />
      ),
    },
  ],
};
