import type { ComposerFileAttachment } from "./composer-files.js";

export interface ComposerDraftAttachment {
  previewUrl: string;
}

export interface ComposerDraft<
  TAttachment extends ComposerDraftAttachment = ComposerDraftAttachment,
  TFile extends ComposerFileAttachment = ComposerFileAttachment,
> {
  value: string;
  imageAttachments: TAttachment[];
  fileAttachments: TFile[];
}

export function composerDraftKey(repoId: string | null | undefined, taskId: string | null | undefined): string | null {
  if (!repoId) return null;
  return taskId ? `task:${taskId}` : `project:${repoId}`;
}

export function emptyComposerDraft<TAttachment extends ComposerDraftAttachment>(): ComposerDraft<TAttachment> {
  return { value: "", imageAttachments: [], fileAttachments: [] };
}

export function isEmptyComposerDraft(draft: ComposerDraft): boolean {
  return !draft.value.trim() && draft.imageAttachments.length === 0 && draft.fileAttachments.length === 0;
}

export function stashComposerDraft<TAttachment extends ComposerDraftAttachment>(
  drafts: Map<string, ComposerDraft<TAttachment>>,
  key: string | null,
  draft: ComposerDraft<TAttachment>,
  releasePreviewUrl: (url: string) => void,
): void {
  if (!key) return;
  const previous = drafts.get(key);
  if (isEmptyComposerDraft(draft)) {
    if (previous) {
      releaseDraftAttachments(previous, releasePreviewUrl);
      drafts.delete(key);
    }
    return;
  }
  if (previous) releaseUnusedAttachments(previous, draft, releasePreviewUrl);
  drafts.set(key, {
    value: draft.value,
    imageAttachments: draft.imageAttachments,
    fileAttachments: draft.fileAttachments,
  });
}

export function takeComposerDraft<TAttachment extends ComposerDraftAttachment>(
  drafts: Map<string, ComposerDraft<TAttachment>>,
  key: string | null,
): ComposerDraft<TAttachment> {
  if (!key) return emptyComposerDraft();
  const draft = drafts.get(key);
  if (!draft) return emptyComposerDraft();
  drafts.delete(key);
  return draft;
}

export function switchComposerDraft<TAttachment extends ComposerDraftAttachment>(input: {
  drafts: Map<string, ComposerDraft<TAttachment>>;
  fromKey: string | null;
  toKey: string | null;
  current: ComposerDraft<TAttachment>;
  releasePreviewUrl: (url: string) => void;
}): ComposerDraft<TAttachment> {
  if (input.fromKey === input.toKey) return input.current;
  stashComposerDraft(input.drafts, input.fromKey, input.current, input.releasePreviewUrl);
  return takeComposerDraft(input.drafts, input.toKey);
}

export function disposeComposerDrafts<TAttachment extends ComposerDraftAttachment>(
  drafts: Map<string, ComposerDraft<TAttachment>>,
  releasePreviewUrl: (url: string) => void,
): void {
  for (const draft of drafts.values()) releaseDraftAttachments(draft, releasePreviewUrl);
  drafts.clear();
}

function releaseDraftAttachments(draft: ComposerDraft, releasePreviewUrl: (url: string) => void): void {
  for (const attachment of draft.imageAttachments) releasePreviewUrl(attachment.previewUrl);
}

function releaseUnusedAttachments(
  previous: ComposerDraft,
  next: ComposerDraft,
  releasePreviewUrl: (url: string) => void,
): void {
  const kept = new Set(next.imageAttachments.map((attachment) => attachment.previewUrl));
  for (const attachment of previous.imageAttachments) {
    if (!kept.has(attachment.previewUrl)) releasePreviewUrl(attachment.previewUrl);
  }
}
