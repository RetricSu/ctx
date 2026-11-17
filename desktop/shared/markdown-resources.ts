export interface MarkdownResourceInput {
  taskId: string | null;
  destination: string;
}

export type MarkdownDestination = { kind: "external" | "local" | "image-data"; value: string };

/** Markdown is untrusted input, never a renderer navigation or an arbitrary protocol. */
export function markdownDestination(destination: string): MarkdownDestination | null {
  const value = destination.trim();
  if (!value || /[\u0000-\u001f\u007f\\]/.test(value) || value.startsWith("//") || value.startsWith("#")) return null;
  if (/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(value)) return { kind: "image-data", value };
  if (/^https?:|^mailto:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.username || url.password) return null;
      return { kind: "external", value: url.href };
    } catch { return null; }
  }
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.hostname && url.hostname !== "localhost") return null;
      return { kind: "local", value: url.href };
    } catch { return null; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return { kind: "local", value };
}
