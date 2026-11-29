import type { RuntimeTarget, TaskAccessMode } from "../../shared/ipc.js";

/** The piece of localStorage the composer intent store needs (minimal surface for tests). */
export interface ComposerPrefsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PROJECT_COMPOSER_PREFS_KEY_PREFIX = "ctx-desktop:project-composer-prefs:";
export const PROJECT_DESK_PREFS_KEY_PREFIX = "ctx-desktop:project-desk-prefs:";

export const DEFAULT_RUNTIME_TARGET: RuntimeTarget = { runtimeId: "opencode", profileId: null, model: null, reasoningEffort: null };

/** Per-project draft preferences for the new-task composer: approval mode, runtime override, runtime target. */
export interface ProjectComposerPrefs {
  accessMode: TaskAccessMode;
  runtimeOverride: boolean;
  runtimeTarget: RuntimeTarget;
}

/** Per-project draft preferences for the Task Floor Manager desk composer: runtime override, runtime target. */
export interface ProjectDeskPrefs {
  runtimeOverride: boolean;
  runtimeTarget: RuntimeTarget;
}

export function projectComposerPrefsKey(repoId: string): string {
  return `${PROJECT_COMPOSER_PREFS_KEY_PREFIX}${repoId}`;
}

export function projectDeskPrefsKey(repoId: string): string {
  return `${PROJECT_DESK_PREFS_KEY_PREFIX}${repoId}`;
}

export function defaultProjectComposerPrefs(): ProjectComposerPrefs {
  return { accessMode: "ask", runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET };
}

export function defaultProjectDeskPrefs(): ProjectDeskPrefs {
  return { runtimeOverride: false, runtimeTarget: DEFAULT_RUNTIME_TARGET };
}

/** Coerce an untrusted persisted value into a well-formed RuntimeTarget. */
export function parseRuntimeTarget(value: unknown): RuntimeTarget {
  if (!value || typeof value !== "object") return DEFAULT_RUNTIME_TARGET;
  const parsed = value as Partial<RuntimeTarget>;
  if (parsed.runtimeId !== "opencode" && parsed.runtimeId !== "codex" && parsed.runtimeId !== "pi" && parsed.runtimeId !== "omp" && parsed.runtimeId !== "dsh" && parsed.runtimeId !== "agy") return DEFAULT_RUNTIME_TARGET;
  return {
    runtimeId: parsed.runtimeId,
    profileId: typeof parsed.profileId === "string" && parsed.profileId ? parsed.profileId : null,
    model: parsed.model && typeof parsed.model === "object" && typeof parsed.model.modelId === "string"
      ? { providerId: typeof parsed.model.providerId === "string" ? parsed.model.providerId : null, modelId: parsed.model.modelId }
      : null,
    reasoningEffort: typeof parsed.reasoningEffort === "string" ? parsed.reasoningEffort : null,
  };
}

/** Read and validate the draft prefs for a repo. Missing/corrupt data falls back to defaults. */
export function readProjectComposerPrefs(storage: ComposerPrefsStorage, repoId: string | null | undefined): ProjectComposerPrefs {
  if (!repoId) return defaultProjectComposerPrefs();
  try {
    const raw = storage.getItem(projectComposerPrefsKey(repoId));
    if (!raw) return defaultProjectComposerPrefs();
    const parsed = JSON.parse(raw) as Partial<ProjectComposerPrefs>;
    const accessMode = parsed.accessMode === "ask" || parsed.accessMode === "auto" || parsed.accessMode === "full"
      ? parsed.accessMode
      : "ask";
    return {
      accessMode,
      runtimeOverride: parsed.runtimeOverride === true,
      runtimeTarget: parseRuntimeTarget(parsed.runtimeTarget),
    };
  } catch {
    return defaultProjectComposerPrefs();
  }
}

/** Merge a partial patch into the stored prefs for a repo. No-op when the repo is unknown. */
export function writeProjectComposerPrefs(storage: ComposerPrefsStorage, repoId: string | null | undefined, patch: Partial<ProjectComposerPrefs>): void {
  if (!repoId) return;
  const current = readProjectComposerPrefs(storage, repoId);
  storage.setItem(projectComposerPrefsKey(repoId), JSON.stringify({
    accessMode: patch.accessMode ?? current.accessMode,
    runtimeOverride: patch.runtimeOverride ?? current.runtimeOverride,
    runtimeTarget: patch.runtimeTarget ?? current.runtimeTarget,
  } satisfies ProjectComposerPrefs));
}

/** Read and validate the Task Floor Manager desk prefs for a repo. Missing/corrupt data falls back to defaults. */
export function readProjectDeskPrefs(storage: ComposerPrefsStorage, repoId: string | null | undefined): ProjectDeskPrefs {
  if (!repoId) return defaultProjectDeskPrefs();
  try {
    const raw = storage.getItem(projectDeskPrefsKey(repoId));
    if (!raw) return defaultProjectDeskPrefs();
    const parsed = JSON.parse(raw) as Partial<ProjectDeskPrefs>;
    return {
      runtimeOverride: parsed.runtimeOverride === true,
      runtimeTarget: parseRuntimeTarget(parsed.runtimeTarget),
    };
  } catch {
    return defaultProjectDeskPrefs();
  }
}

/** Merge a partial patch into the stored desk prefs for a repo. No-op when the repo is unknown. */
export function writeProjectDeskPrefs(storage: ComposerPrefsStorage, repoId: string | null | undefined, patch: Partial<ProjectDeskPrefs>): void {
  if (!repoId) return;
  const current = readProjectDeskPrefs(storage, repoId);
  storage.setItem(projectDeskPrefsKey(repoId), JSON.stringify({
    runtimeOverride: patch.runtimeOverride ?? current.runtimeOverride,
    runtimeTarget: patch.runtimeTarget ?? current.runtimeTarget,
  } satisfies ProjectDeskPrefs));
}
