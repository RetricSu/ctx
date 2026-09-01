import { useState, type FormEvent, type ReactElement } from "react";
import { CheckCircle2, ChevronLeft, CircleAlert, Clock3, Gauge, RefreshCw, TriangleAlert } from "lucide-react";
import type { UsageProviderId, UsageProviderSnapshot, UsageSnapshot, UsageWindow } from "../../../shared/ipc.js";

interface UsagePanelProps {
  snapshot: UsageSnapshot | null;
  loading: boolean;
  experimentalEnabled: boolean;
  onRefresh(): void;
  onBack(): void;
  onToggleExperimental(): void;
  onConnect?(providerId: UsageProviderId, secret: string): void;
}

export function UsagePanel(props: UsagePanelProps): ReactElement {
  const providers = props.snapshot?.providers ?? [];
  const readyCount = providers.filter((provider) => provider.status === "ready").length;
  const issueCount = providers.filter((provider) => provider.status !== "ready").length;

  return (
    <section className="usage-panel" aria-label="Agent usage">
      <header className="usage-panel-header">
        <button className="icon-button compact" type="button" onClick={props.onBack} aria-label="Back to Agent team">
          <ChevronLeft size={16} />
        </button>
        <span className="usage-panel-title">
          <strong>Usage</strong>
          <small>Subscription windows</small>
        </span>
        <button
          className={"icon-button compact usage-refresh" + (props.loading ? " is-loading" : "")}
          type="button"
          onClick={props.onRefresh}
          disabled={props.loading}
          aria-label={props.loading ? "Refreshing usage" : "Refresh usage"}
          title={props.loading ? "Refreshing…" : "Refresh usage"}
        >
          <RefreshCw size={15} />
        </button>
      </header>

      <div className="usage-panel-summary">
        <span><Gauge size={14} /> {props.snapshot
          ? String(readyCount) + " live provider" + (readyCount === 1 ? "" : "s")
          : "Check account limits"}</span>
        {props.snapshot && issueCount > 0 ? <small>{issueCount} need attention</small> : null}
        {props.snapshot && props.loading ? <small>Updating…</small> : null}
      </div>

      <div className="usage-experimental-toggle">
        <span>
          <strong>Experimental sources</strong>
          <small>Claude and Codex fallback</small>
        </span>
        <button
          className={props.experimentalEnabled ? "is-enabled" : ""}
          type="button"
          aria-pressed={props.experimentalEnabled}
          onClick={props.onToggleExperimental}
        >
          {props.experimentalEnabled ? "On" : "Off"}
        </button>
      </div>

      {props.loading && !props.snapshot ? (
        <div className="usage-provider-list" aria-label="Loading usage">
          <UsageSkeleton />
          <UsageSkeleton />
          <UsageSkeleton />
        </div>
      ) : props.snapshot ? (
        <div className="usage-provider-list">
          {providers.map((provider) => (
            <UsageProviderRow key={provider.id} provider={provider} onConnect={props.onConnect} />
          ))}
        </div>
      ) : (
        <div className="usage-empty">
          <Gauge size={22} />
          <strong>Nothing checked yet</strong>
          <p>Read-only account limits appear here when you refresh.</p>
          <button className="button-secondary" type="button" onClick={props.onRefresh} disabled={props.loading}>
            <RefreshCw size={14} /> Check now
          </button>
        </div>
      )}

      {props.snapshot ? (
        <footer className="usage-panel-footer">
          <span><Clock3 size={12} /> Last checked {formatCheckedAt(props.snapshot.fetchedAt)}</span>
          <small>Reported limits and balances stay separate.</small>
        </footer>
      ) : null}
    </section>
  );
}

function UsageProviderRow(props: {
  provider: UsageProviderSnapshot;
  onConnect?: ((providerId: UsageProviderId, secret: string) => void) | undefined;
}): ReactElement {
  const { provider } = props;
  const canConnect = Boolean(props.onConnect) && isConfigurableUsageProvider(provider.id)
    && (provider.status === "no-credentials" || provider.status === "auth-expired");
  const status = provider.status === "ready" ? (
    <span className="usage-provider-status is-ready"><CheckCircle2 size={12} /> Live</span>
  ) : provider.status === "schema-changed" || provider.status === "auth-expired" ? (
    <span className="usage-provider-status is-attention"><TriangleAlert size={12} /> {statusLabel(provider.status)}</span>
  ) : (
    <span className="usage-provider-status is-muted"><CircleAlert size={12} /> {statusLabel(provider.status)}</span>
  );

  return (
    <article className={"usage-provider is-" + provider.status} data-provider={provider.id}>
      <header className="usage-provider-header">
        <span className="usage-provider-mark" data-provider={provider.id}>{provider.mark}</span>
        <span className="usage-provider-copy">
          <strong>{provider.label}</strong>
          <small>{provider.plan ?? sourceLabel(provider.source)}{provider.experimental ? " · experimental" : ""}</small>
        </span>
        {status}
      </header>

      {provider.windows.length > 0 ? (
        <div className="usage-window-list">
          {provider.windows.map((window) => <UsageWindowRow key={window.id} window={window} />)}
        </div>
      ) : null}

      {provider.balance ? (
        <div className="usage-balance">
          <span>Balance</span>
          <strong>{formatBalance(provider.balance.amount, provider.balance.currency)}</strong>
        </div>
      ) : null}

      {provider.consumption ? (
        <div className="usage-consumption">
          <span>Activity</span>
          <strong>{formatConsumption(provider.consumption.totalTokens, provider.consumption.estimatedCost, provider.consumption.currency)}</strong>
          <small>{provider.consumption.periodLabel}</small>
        </div>
      ) : null}

      {provider.status !== "ready" || (provider.windows.length === 0 && !provider.balance && !provider.consumption) ? (
        <p className="usage-provider-message">{provider.message}</p>
      ) : null}

      {canConnect && props.onConnect ? (
        <UsageConnectForm providerId={provider.id} onConnect={props.onConnect} />
      ) : null}

      {provider.status === "ready" && provider.source === "private-api" ? (
        <p className="usage-provider-note">Read-only compatibility source. It may change without notice.</p>
      ) : null}
    </article>
  );
}

function UsageWindowRow(props: { window: UsageWindow }): ReactElement {
  const used = props.window.usedPercent;
  const tone = used === null ? "is-empty" : used >= 90 ? "is-danger" : used >= 70 ? "is-warning" : "is-healthy";
  return (
    <div className="usage-window">
      <div className="usage-window-meta">
        <span>{props.window.label}</span>
        <strong>{used === null ? "No data" : String(Math.round(used)) + "% used"}</strong>
      </div>
      <div
        className={"usage-progress " + tone}
        role="progressbar"
        aria-label={props.window.label + " usage"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={used ?? undefined}
      >
        <span style={{ width: used === null ? "0%" : String(Math.min(100, Math.max(0, used))) + "%" }} />
      </div>
      <small>{formatResetAt(props.window.resetsAt)}</small>
    </div>
  );
}

function UsageConnectForm(props: {
  providerId: UsageProviderId;
  onConnect(providerId: UsageProviderId, secret: string): void;
}): ReactElement {
  const [secret, setSecret] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = secret.trim();
    if (!trimmed) return;
    props.onConnect(props.providerId, trimmed);
    setSecret("");
  };
  return (
    <form className="usage-connect" onSubmit={submit}>
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={secret}
        placeholder={connectPlaceholder(props.providerId)}
        onChange={(event) => setSecret(event.target.value)}
        aria-label={connectPlaceholder(props.providerId)}
      />
      <button type="submit" disabled={!secret.trim()}>Connect</button>
    </form>
  );
}

function isConfigurableUsageProvider(id: UsageProviderId): boolean {
  return id === "grok" || id === "kimi" || id === "deepseek" || id === "opencode";
}

function connectPlaceholder(id: UsageProviderId): string {
  if (id === "grok") return "Grok token";
  if (id === "kimi") return "Kimi API key";
  if (id === "opencode") return "OpenCode Go API key";
  return "API key";
}

function UsageSkeleton(): ReactElement {
  return (
    <div className="usage-provider usage-skeleton" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

function statusLabel(status: UsageProviderSnapshot["status"]): string {
  if (status === "no-credentials") return "Not connected";
  if (status === "auth-expired") return "Sign in";
  if (status === "network-error") return "Offline";
  if (status === "schema-changed") return "Needs update";
  return "Unavailable";
}

function sourceLabel(source: UsageProviderSnapshot["source"]): string {
  if (source === "app-server") return "app-server";
  if (source === "official-api") return "official API";
  if (source === "private-api") return "private source";
  if (source === "local") return "local activity";
  return "Not connected";
}

function formatResetAt(value: number | null): string {
  if (value === null) return "Reset time unavailable";
  const date = new Date(value * 1_000);
  if (!Number.isFinite(date.getTime())) return "Reset time unavailable";
  const difference = date.getTime() - Date.now();
  if (difference <= 60_000) return "Resets soon";
  const hours = Math.round(difference / 3_600_000);
  if (hours < 24) return "Resets in " + Math.max(1, hours) + "h";
  return "Resets " + date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatCheckedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "unknown";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function formatBalance(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return amount.toFixed(2) + " " + currency;
  }
}

function formatConsumption(tokens: number | null, cost: number | null, currency: string | null): string {
  if (tokens !== null) return formatTokenCount(tokens) + " tokens";
  if (cost !== null) return currency ? formatBalance(cost, currency) : cost.toFixed(2);
  return "Reported activity";
}

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  if (value >= 1_000) return (value / 1_000).toFixed(1) + "K";
  return String(Math.round(value));
}
