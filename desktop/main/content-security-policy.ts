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
    "img-src 'self' data:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    connectSource,
  ].join("; ");
}
