export interface AgentAvatarUrlCache {
  /** A resolved URL (or null for an unreadable avatar); undefined means not loaded yet. */
  peek(storageId: string, mimeType: string): string | null | undefined;
  load(storageId: string, mimeType: string): Promise<string | null>;
}

/**
 * Shares avatar reads and object URLs across every rendered Agent mark. Resolved
 * entries live for the renderer session, so remounting a long conversation does
 * not refetch the same images or briefly restore their fallback glyphs.
 */
export function createAgentAvatarUrlCache(
  read: (storageId: string) => Promise<Uint8Array | null>,
  createUrl: (bytes: Uint8Array, mimeType: string) => string,
): AgentAvatarUrlCache {
  const resolved = new Map<string, string | null>();
  const pending = new Map<string, Promise<string | null>>();
  const keyFor = (storageId: string, mimeType: string) => `${storageId}\0${mimeType}`;

  return {
    peek(storageId, mimeType) {
      const key = keyFor(storageId, mimeType);
      return resolved.has(key) ? resolved.get(key)! : undefined;
    },
    load(storageId, mimeType) {
      const key = keyFor(storageId, mimeType);
      if (resolved.has(key)) return Promise.resolve(resolved.get(key)!);
      const existing = pending.get(key);
      if (existing) return existing;
      const request = read(storageId).then((bytes) => {
        const url = bytes ? createUrl(bytes, mimeType) : null;
        resolved.set(key, url);
        return url;
      }).catch((error: unknown) => {
        // A transient IPC failure must remain retryable on the next mount.
        resolved.delete(key);
        throw error;
      }).finally(() => {
        pending.delete(key);
      });
      pending.set(key, request);
      return request;
    },
  };
}
