import type { ReactElement } from "react";

export type FixtureFrame =
  | "side-chat"
  | "composer"
  | "sidebar"
  | "agent-manager"
  | "toast"
  | "file-preview"
  | "file-tree-preview"
  | "terminal"
  | "worktree"
  | "tray"
  | "context"
  | "create-project"
  | "phone";

export interface FixtureEntry {
  id: string;
  title: string;
  note?: string;
  width?: number;
  theme?: "light" | "dark";
  frame?: FixtureFrame;
  render(): ReactElement;
}

export interface FixtureSection {
  id: string;
  title: string;
  component: string;
  files: string[];
  fixtures: FixtureEntry[];
}

export interface FixtureIndexEntry {
  component: string;
  files: string[];
  section: string;
  id: string;
  title: string;
  path: string;
  hash: string;
  shot: string;
}

export interface FixtureRoute {
  shot: boolean;
  sectionId: string | null;
  fixtureId: string | null;
}

export const SECTION_ORDER: readonly string[] = [
  "phone-pwa",
  "design-language",
  "titlebar",
  "acceptance-check",
  "agent-dock",
  "project-home",
  "project-context",
  "worktree-manager",
  "commit-history",
  "reminders",
  "task-search",
  "floor",
  "delivery",
  "acceptance-toast",
  "run-history",
  "handoff",
  "side-chat",
  "thread",
  "squad-member",
  "question",
  "composer",
  "file-preview",
  "file-tree",
  "terminal",
  "agent-manager",
  "tray-preview",
];
