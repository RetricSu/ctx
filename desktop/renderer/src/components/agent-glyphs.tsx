import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Check, Hammer, Search, Sparkles } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import type { AgentAvatarRef } from "../../../shared/ipc.js";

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

/** Loads the stored avatar bytes through the single read IPC as a blob URL; null when unset or unreadable. */
export function useAgentAvatarUrl(avatar: AgentAvatarRef | null | undefined): string | null {
  const storageId = avatar?.storageId ?? null;
  const mimeType = avatar?.mimeType ?? null;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setUrl(null);
    setFailed(false);
    if (!storageId || !mimeType || !window.ctxDesktop) return;
    let disposed = false;
    let objectUrl: string | null = null;
    void window.ctxDesktop.readAgentAvatar(storageId).then((bytes) => {
      if (disposed) return;
      if (!bytes) {
        setFailed(true);
        return;
      }
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mimeType }));
      setUrl(objectUrl);
    }).catch(() => {
      if (!disposed) setFailed(true);
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storageId, mimeType]);
  return failed ? null : url;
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
  const Glyph = agentGlyph(props.agent.icon);
  return (
    <i className="agent-avatar-tile" style={agentTileStyle(props.agent.color ?? "#5b6ee1")}>
      <Glyph size={props.glyphSize ?? 14} />
    </i>
  );
}
