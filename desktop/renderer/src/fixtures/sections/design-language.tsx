import type { ReactElement } from "react";
import { MessagesSquare } from "lucide-react";
import type { FixtureSection } from "../types.js";

function TokenSwatch(props: { token: string; note: string }): ReactElement {
  return (
    <div className="token-swatch">
      <i style={{ background: `var(${props.token})` }} />
      <strong>{props.token}</strong>
      <span>{props.note}</span>
    </div>
  );
}

function DesignLanguageTokens(): ReactElement {
  return (
    <div className="design-language">
      <header>
        <strong>Quiet workbench</strong>
        <p>Paper surfaces, ink actions, dots for status. Accent is live/working — never a primary fill.</p>
      </header>
      <h3>Surfaces</h3>
      <div className="token-grid">
        <TokenSwatch token="--surface-main" note="canvas" />
        <TokenSwatch token="--surface-sidebar" note="index" />
        <TokenSwatch token="--surface-subtle" note="wells" />
        <TokenSwatch token="--surface-hover" note="hover" />
        <TokenSwatch token="--surface-selected" note="selected" />
        <TokenSwatch token="--surface-inverse" note="primary fill" />
      </div>
      <h3>Text</h3>
      <div className="token-grid">
        <TokenSwatch token="--text-primary" note="body" />
        <TokenSwatch token="--text-secondary" note="labels" />
        <TokenSwatch token="--text-muted" note="meta" />
        <TokenSwatch token="--text-faint" note="placeholder" />
        <TokenSwatch token="--text-icon" note="icons" />
        <TokenSwatch token="--text-icon-muted" note="idle icons" />
      </div>
      <h3>Semantic</h3>
      <div className="token-grid">
        <TokenSwatch token="--accent" note="live / side" />
        <TokenSwatch token="--todo" note="queued task" />
        <TokenSwatch token="--success" note="ready" />
        <TokenSwatch token="--warning" note="needs you" />
        <TokenSwatch token="--danger" note="stop / error" />
        <TokenSwatch token="--access-full" note="full access" />
        <TokenSwatch token="--focus" note="focus ring" />
      </div>
      <h3>Type</h3>
      <div className="type-ladder">
        <span style={{ fontSize: "var(--text-display)", fontWeight: "var(--weight-semibold)" }}>Display 21 / 620</span>
        <span style={{ fontSize: "var(--text-lg)" }}>Composer 15</span>
        <span style={{ fontSize: "var(--text-base)" }}>Body 14 / 1.45</span>
        <span style={{ fontSize: "var(--text-md)", color: "var(--text-secondary)" }}>Chrome 13</span>
        <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>Meta 11</span>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)" }}>Mono 12</span>
      </div>
    </div>
  );
}

function DesignLanguageParts(props: { focusField?: boolean } = {}): ReactElement {
  return (
    <div className="design-language">
      <header>
        <strong>Primitives</strong>
        <p>Reuse these before writing one-off chrome. Buttons live in app.css; the rest in primitives.css.</p>
      </header>
      <h3>Buttons</h3>
      <div className="parts-row">
        <button type="button" className="button-primary">Continue</button>
        <button type="button" className="button-secondary">Cancel</button>
        <button type="button" className="button-quiet">Skip</button>
        <button type="button" className="button-quiet is-danger">Abandon</button>
        <button type="button" className="button-primary" disabled>Disabled</button>
        <button type="button" className="icon-button" aria-label="Icon">
          <MessagesSquare size={16} />
        </button>
      </div>
      <h3>Field</h3>
      <label className="field">
        Check command
        <textarea className="field-input" defaultValue={"pnpm run test:desktop"} autoFocus={props.focusField} />
      </label>
      <h3>Menu</h3>
      <div className="menu-panel" style={{ position: "relative" }}>
        <button type="button" className="menu-item">Open in Finder</button>
        <button type="button" className="menu-item">New task from default branch</button>
        <div className="menu-separator" />
        <button type="button" className="menu-item is-destructive">Remove from sidebar</button>
      </div>
      <h3>Segmented</h3>
      <div className="parts-row">
        <div className="segmented" role="group" aria-label="Segmented sample">
          <button type="button">Floor</button>
          <button type="button" className="is-active">Board</button>
        </div>
        <div className="segmented compact" role="group" aria-label="Compact segmented sample">
          <button type="button" className="is-active">List</button>
          <button type="button">Graph</button>
        </div>
      </div>
      <h3>Status and chips</h3>
      <div className="parts-row">
        <span className="status-dot is-ready" />
        <span className="status-dot is-live" />
        <span className="status-dot is-todo" />
        <span className="status-dot is-attention" />
        <span className="status-dot is-danger" />
        <span className="status-dot is-idle" />
        <span className="chip">Ask</span>
        <span className="chip is-live">Side chat</span>
      </div>
    </div>
  );
}

export const section: FixtureSection = {
  id: "design-language",
  title: "Design language",
  component: "tokens / primitives",
  files: ["tokens.css", "primitives.css"],
  fixtures: [
    {
      id: "tokens",
      title: "Tokens",
      note: "quiet-neutral ladder",
      width: 760,
      render: () => <DesignLanguageTokens />,
    },
    {
      id: "parts",
      title: "Primitives",
      note: "buttons, field, menu, status",
      width: 760,
      render: () => <DesignLanguageParts />,
    },
    {
      id: "parts-dark",
      title: "Primitives · dark",
      note: "same semantic roles under the dark theme",
      width: 760,
      theme: "dark",
      render: () => <DesignLanguageParts focusField />,
    },
  ],
};
