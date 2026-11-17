import React, { createContext, useContext, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { markdownDestination } from "../../../shared/markdown-resources.js";
import { ImagePreview } from "./ImagePreview.js";

/** The conversation owns the scope; individual Markdown messages cannot choose it. */
export const MarkdownTaskContext = createContext<string | null>(null);

export function MarkdownLink(props: { destination: string; title?: string | undefined; children: ReactNode }): ReactElement {
  const taskId = useContext(MarkdownTaskContext);
  const [error, setError] = useState<string | null>(null);
  const target = markdownDestination(props.destination);
  if (!target || target.kind === "image-data") return <>{props.children}</>;
  return <>
    <a href={target.value} title={props.title ?? (target.kind === "local" ? `Show in folder: ${props.destination}` : undefined)} onClick={(event) => {
      event.preventDefault();
      setError(null);
      if (!window.ctxDesktop) { setError("Link unavailable"); return; }
      void window.ctxDesktop.openMarkdownLink({ taskId, destination: props.destination }).catch(() => setError("Could not open link"));
    }}>{props.children}</a>
    {error ? <span className="markdown-resource-fallback" role="status"> ({error})</span> : null}
  </>;
}

export function MarkdownImage(props: { destination: string; alt: string; title?: string | undefined }): ReactElement {
  const taskId = useContext(MarkdownTaskContext);
  const target = markdownDestination(props.destination);
  const directUrl = target?.kind === "image-data" || (target?.kind === "external" && /^https?:/i.test(target.value)) ? target.value : null;
  const [local, setLocal] = useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const key = JSON.stringify([taskId, props.destination]);
  const src = directUrl ?? (local?.key === key ? local.url : null);
  const failed = failedKey === key || !target || (target.kind === "external" && !directUrl);

  useEffect(() => {
    setFailedKey(null);
    if (markdownDestination(props.destination)?.kind !== "local") return;
    let disposed = false;
    let objectUrl: string | null = null;
    if (!taskId || !window.ctxDesktop) { setFailedKey(key); return; }
    void window.ctxDesktop.readMarkdownImage({ taskId, destination: props.destination }).then((image) => {
      if (disposed) return;
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(image.data).slice()], { type: image.mimeType }));
      setLocal({ key, url: objectUrl });
    }).catch(() => { if (!disposed) setFailedKey(key); });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [taskId, props.destination, key]);

  return <span className="markdown-image" title={props.title}>
    {src && !failed
      ? <ImagePreview src={src} name={props.alt || "Image"} className="markdown-image-preview" onError={() => setFailedKey(key)} />
      : <span className="markdown-resource-fallback" role="status">{props.alt || "Image"} · {failed ? "Image unavailable" : "Loading image…"}</span>}
  </span>;
}
