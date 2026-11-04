import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Check, Hammer, Search, Sparkles } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import type { AgentAvatarRef } from "../../../shared/ipc.js";
import { createAgentAvatarUrlCache } from "./agent-avatar-cache.js";

/** Source of the shared Agent mark: the custom avatar ref plus the glyph+color default identity. */
export interface AgentMarkSource {
  avatar?: AgentAvatarRef | null;
  icon?: string;
  color?: string;
  /** Fixture-only preview of the custom avatar; production loads bytes through the avatar IPC. */
  previewUrl?: string | null;
}

/** Agent icons are stored as names; map them to glyphs with a neutral fallback. */
const AGENT_GLYPHS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  hammer: Hammer,
  search: Search,
  check: Check,
};

export function agentGlyph(icon: string | undefined): LucideIcon {
  return (icon ? AGENT_GLYPHS[icon] : undefined) ?? Sparkles;
}

/** Soft tinted tile: the Agent's color at low alpha instead of a solid block with a letter. */
export function agentTileStyle(color: string): CSSProperties {
  return { background: `color-mix(in srgb, ${color} 14%, transparent)`, color };
}

const avatarUrls = createAgentAvatarUrlCache(
  (storageId) => window.ctxDesktop?.readAgentAvatar(storageId) ?? Promise.resolve(null),
  (bytes, mimeType) => URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType })),
);

/** Loads each stored avatar once per renderer session; undefined means still loading. */
export function useAgentAvatarUrl(avatar: AgentAvatarRef | null | undefined): string | null | undefined {
  const storageId = avatar?.storageId ?? null;
  const mimeType = avatar?.mimeType ?? null;
  const requestKey = storageId && mimeType ? `${storageId}\0${mimeType}` : null;
  const [state, setState] = useState<{ key: string | null; url: string | null | undefined }>(() => ({
    key: requestKey,
    url: storageId && mimeType ? avatarUrls.peek(storageId, mimeType) : null,
  }));
  useEffect(() => {
    if (!storageId || !mimeType || !requestKey) {
      setState({ key: null, url: null });
      return;
    }
    const cached = avatarUrls.peek(storageId, mimeType);
    if (cached !== undefined) {
      setState({ key: requestKey, url: cached });
      return;
    }
    let disposed = false;
    setState({ key: requestKey, url: undefined });
    void avatarUrls.load(storageId, mimeType).then((url) => {
      if (!disposed) setState({ key: requestKey, url });
    }).catch(() => {
      if (!disposed) setState({ key: requestKey, url: null });
    });
    return () => { disposed = true; };
  }, [storageId, mimeType, requestKey]);
  return state.key === requestKey
    ? state.url
    : storageId && mimeType ? avatarUrls.peek(storageId, mimeType) : null;
}

/**
 * One shared mark used by the Agent manager, Composer roster, and assistant
 * thread messages: the custom avatar when set and readable, otherwise the
 * glyph+color default. A broken image falls back to the same glyph tile.
 */
export function AgentAvatarMark(props: {
  agent: AgentMarkSource;
  glyphSize?: number;
}): ReactElement {
  const loadedUrl = useAgentAvatarUrl(props.agent.avatar ?? null);
  const url = props.agent.previewUrl ?? loadedUrl;
  const [imgFailed, setImgFailed] = useState(false);
  const storageId = props.agent.avatar?.storageId ?? null;
  useEffect(() => {
    setImgFailed(false);
  }, [storageId]);
  if (url && !imgFailed) {
    return (
      <img
        className="agent-avatar-img"
        src={url}
        alt=""
        aria-hidden="true"
        onError={() => setImgFailed(true)}
      />
    );
  }
  if (loadedUrl === undefined && !props.agent.previewUrl) {
    return <i className="agent-avatar-tile is-loading" aria-hidden="true" />;
  }
  const Glyph = agentGlyph(props.agent.icon);
  return (
    <i className="agent-avatar-tile" style={agentTileStyle(props.agent.color ?? "#5b6ee1")}>
      <Glyph size={props.glyphSize ?? 14} />
    </i>
  );
}
