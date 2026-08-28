export function rendererContentSecurityPolicy(development: boolean): string {
  const scriptSource = development
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self'";
  const styleSource = development
    ? "style-src 'self' 'unsafe-inline'"
    : "style-src 'self'";
  const connectSource = development
    ? "connect-src 'self' ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*"
    : "connect-src 'self'";

  return [
    "default-src 'self'",
    scriptSource,
    styleSource,
    // Pasted images use short-lived blob URLs in the renderer. Without blob:
    // Chromium shows the attachment shell but refuses to decode the preview.
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    connectSource,
  ].join("; ");
}
