import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Image as ImageIcon } from "lucide-react";
import type { ImageAttachmentMetadata } from "../../../shared/ipc.js";
import { ImagePreview } from "./ImagePreview.js";

// Attachment previews shared between the composer, the task thread, and the
// Manager desk. Blob URLs are cached by attachment identity so a sent image
// stays visible without re-reading it from disk; retained URLs survive the
// composer's own release until the send resolves.

const attachmentPreviewCache = new Map<string, string>();
const retainedPreviewUrls = new Set<string>();

function attachmentCacheKey(attachment: { name: string; mimeType: string; size: number }): string {
  return `${attachment.mimeType}:${attachment.size}:${attachment.name}`;
}

export function rememberAttachmentPreview(attachment: { name: string; mimeType: string; size: number }, previewUrl: string): void {
  attachmentPreviewCache.set(attachmentCacheKey(attachment), previewUrl);
}

export function forgetAttachmentPreview(attachment: { name: string; mimeType: string; size: number }): void {
  attachmentPreviewCache.delete(attachmentCacheKey(attachment));
}

function peekAttachmentPreview(attachment: { name: string; mimeType: string; size: number }): string | undefined {
  return attachmentPreviewCache.get(attachmentCacheKey(attachment));
}

function retainAttachmentPreview(previewUrl: string): void {
  retainedPreviewUrls.add(previewUrl);
}

function releaseRetainedPreview(previewUrl: string): void {
  retainedPreviewUrls.delete(previewUrl);
}

export function releasePreviewUrl(value: string): void {
  if (retainedPreviewUrls.has(value)) return;
  if (value.startsWith("blob:")) URL.revokeObjectURL(value);
}

type PreviewAttachment = { name: string; mimeType: string; data: { byteLength: number }; previewUrl: string };

export function retainComposerPreviews(attachments: PreviewAttachment[]): void {
  for (const attachment of attachments) {
    rememberAttachmentPreview({ name: attachment.name, mimeType: attachment.mimeType, size: attachment.data.byteLength }, attachment.previewUrl);
    retainAttachmentPreview(attachment.previewUrl);
  }
}

export function releaseRetainedPreviews(attachments: PreviewAttachment[]): void {
  for (const attachment of attachments) releaseRetainedPreview(attachment.previewUrl);
}

function useImageAttachmentUrl(attachment: ImageAttachmentMetadata): { previewUrl: string | null; failed: boolean; markFailed(): void } {
  const cached = peekAttachmentPreview(attachment);
  const [previewUrl, setPreviewUrl] = useState<string | null>(cached ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const remembered = peekAttachmentPreview(attachment);
    if (remembered) {
      setPreviewUrl(remembered);
      setFailed(false);
      return;
    }
    let disposed = false;
    let objectUrl: string | null = null;
    setPreviewUrl(null);
    setFailed(false);
    if (!attachment.storageId || !window.ctxDesktop) return;

    void window.ctxDesktop.readImageAttachment(attachment.storageId).then((bytes) => {
      if (disposed) return;
      const copy = new Uint8Array(bytes).slice();
      objectUrl = URL.createObjectURL(new Blob([copy], { type: attachment.mimeType }));
      setPreviewUrl(objectUrl);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });

    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.mimeType, attachment.name, attachment.size, attachment.storageId]);

  return { previewUrl, failed, markFailed: () => setFailed(true) };
}

export function MessageAttachmentList(props: { attachments: ImageAttachmentMetadata[] }): ReactElement {
  return (
    <div className="message-attachments" aria-label="Image attachments">
      {props.attachments.map((attachment, index) => (
        <MessageAttachment attachment={attachment} key={`${attachment.storageId ?? attachment.name}-${index}`} />
      ))}
    </div>
  );
}

function MessageAttachment(props: { attachment: ImageAttachmentMetadata }): ReactElement {
  const { attachment } = props;
  const { previewUrl, failed, markFailed } = useImageAttachmentUrl(attachment);

  return (
    <figure className={`message-attachment${previewUrl && !failed ? " has-preview" : ""}`} title={attachment.name}>
      {previewUrl && !failed ? (
        <ImagePreview
          className="message-attachment-preview"
          src={previewUrl}
          name={attachment.name}
          onError={markFailed}
        />
      ) : (
        <span className="message-attachment-fallback" title={attachment.name}>
          <ImageIcon size={11} />
        </span>
      )}
    </figure>
  );
}

/** Image shared by the Agent via the show_image tool, rendered inline on the assistant side. */
export function AgentSharedImage(props: { attachment: ImageAttachmentMetadata; caption: string | null }): ReactElement {
  const { attachment } = props;
  const { previewUrl, failed, markFailed } = useImageAttachmentUrl(attachment);

  return (
    <div className="agent-image">
      <figure className={`agent-image-frame${previewUrl && !failed ? " has-preview" : ""}`} title={attachment.name}>
        {previewUrl && !failed ? (
          <ImagePreview
            className="agent-image-preview"
            src={previewUrl}
            name={attachment.name}
            onError={markFailed}
          />
        ) : (
          <span className="agent-image-fallback" title={attachment.name}>
            <ImageIcon size={14} />
            <small>{attachment.name}</small>
          </span>
        )}
      </figure>
      {props.caption ? <p className="agent-image-caption">{props.caption}</p> : null}
    </div>
  );
}
