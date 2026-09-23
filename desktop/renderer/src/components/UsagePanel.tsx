import React, { useState, type FormEvent, type ReactElement } from "react";
import { ChevronLeft, RefreshCw } from "lucide-react";
import type { UsageProfileSnapshot, UsageProviderId, UsageProviderSnapshot, UsageSnapshot, UsageWindow } from "../../../shared/ipc.js";

interface UsagePanelProps {
  snapshot: UsageSnapshot | null;
  loading: boolean;
  onRefresh(): void;
  onBack(): void;
  onConnect?(providerId: UsageProviderId, secret: string, proxyUrl?: string): void;
}

export function hasUsageData(provider: UsageProviderSnapshot): boolean {
  return provider.windows.length > 0 || provider.balance !== null || provider.consumption !== null;
}

export function partitionUsageProviders(providers: readonly UsageProviderSnapshot[]): {
  found: UsageProviderSnapshot[];
  missing: UsageProviderSnapshot[];
} {
  const found: UsageProviderSnapshot[] = [];
  const missing: UsageProviderSnapshot[] = [];
  for (const provider of providers) {
    (hasUsageData(provider) ? found : missing).push(provider);
  }
  return { found, missing };
}

export function UsagePanel(props: UsagePanelProps): ReactElement {
  const { found, missing } = partitionUsageProviders(props.snapshot?.providers ?? []);

  return (
    <section className="usage-panel" aria-label="Agent usage" aria-busy={props.loading}>
      <header className="usage-panel-header">
        <button className="icon-button compact" type="button" onClick={props.onBack} aria-label="Back to Agent team">
          <ChevronLeft size={16} />
        </button>
        <span className="usage-panel-title">
          <strong>Usage</strong>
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

      {props.loading && (!props.snapshot || props.snapshot.providers.length === 0) ? (
        <div className="usage-provider-list" aria-label="Loading usage">
          <UsageSkeleton />
          <UsageSkeleton />
        </div>
      ) : props.snapshot && props.snapshot.providers.length > 0 ? (
        <div className="usage-provider-list">
          {found.map((provider) => (
            <UsageProviderRow key={provider.id} provider={provider} onConnect={props.onConnect} />
          ))}
          {found.length > 0 && missing.length > 0 ? <div className="usage-missing-rule" /> : null}
          {missing.map((provider) => (
            <UsageProviderRow key={provider.id} provider={provider} onConnect={props.onConnect} />
          ))}
        </div>
      ) : (
        <div className="usage-empty">
          <strong>{props.snapshot ? "No usage sources found" : "Nothing checked yet"}</strong>
          <p>Account limits appear here when you refresh.</p>
          <button className="button-secondary" type="button" onClick={props.onRefresh} disabled={props.loading}>
            Check now
          </button>
        </div>
      )}
    </section>
  );
}

function UsageProviderRow(props: {
  provider: UsageProviderSnapshot;
  onConnect: UsagePanelProps["onConnect"];
}): ReactElement {
  const { provider } = props;
  const found = hasUsageData(provider);
  const canConnect = Boolean(props.onConnect) && isConfigurableUsageProvider(provider.id)
    && (
      provider.status === "no-credentials"
      || provider.status === "auth-expired"
      || (provider.id === "gemini" && provider.status === "network-error")
    );
  const meta = provider.plan;

  return (
    <article className={"usage-provider" + (found ? "" : " is-missing") + (provider.stale ? " is-stale" : "")} data-provider={provider.id}>
      <header className="usage-provider-header">
        <span className="usage-provider-copy">
          <strong>{provider.label}</strong>
          {meta ? <small>{meta}</small> : null}
          {found && provider.fetchedAt ? (
            <small className="usage-provider-updated">
              {formatUpdatedAgo(provider.fetchedAt)}
            </small>
          ) : null}
        </span>
        {found ? null : (
          <span className={"usage-provider-status" + (provider.status === "schema-changed" || provider.status === "auth-expired" ? " is-attention" : "")}>
            {statusLabel(provider.status, provider.id)}
          </span>
        )}
      </header>

      {provider.windows.map((window) => <UsageWindowRow key={window.id} window={window} />)}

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

      {provider.profiles && provider.profiles.length > 0 ? (
        <UsageProfileStrip profiles={provider.profiles} />
      ) : null}

      {(
        (!found && (provider.status !== "no-credentials" || provider.id === "gemini"))
        || (provider.id === "gemini" && provider.status === "network-error")
      ) ? (
        <p className="usage-provider-message">{usageProviderMessage(provider)}</p>
      ) : null}

      {canConnect && props.onConnect ? (
        <UsageConnectForm providerId={provider.id} onConnect={props.onConnect} />
      ) : null}
    </article>
  );
}

function usageProviderMessage(provider: UsageProviderSnapshot): string {
  if (provider.id === "grok" && provider.status === "auth-expired") {
    return "Automatic renewal failed. Sign in once with Grok CLI, or paste a fresh token.";
  }
  if (provider.id === "gemini" && provider.status === "network-error") {
    return "Google is unreachable. Add your local HTTP proxy below; it will be used only for Gemini usage.";
  }
  if (provider.id === "gemini" && provider.status === "no-credentials") {
    return "Ctx can reuse Gemini CLI or Antigravity login. Add a token only if no local login exists.";
  }
  return provider.message;
}

function UsageProfileStrip(props: { profiles: UsageProfileSnapshot[] }): ReactElement | null {
  // Only named API-key profiles need a row. A ready ChatGPT account is already
  // implied by the bars above, and a failed ChatGPT account is carried by the
  // card's own status (all ChatGPT profiles share the parent status), so both
  // would be noise. The default profile is covered by the card's message when
  // no ChatGPT windows are present.
  const notable = props.profiles.filter((profile) => profile.id !== "" && profile.scope === "api");
  if (notable.length === 0) return null;

  const labels = notable.map((profile) => profile.label).join(", ");
  return (
    <div className="usage-profile-strip" aria-label="Codex profiles">
      <span className="status-dot is-idle" aria-hidden="true" />
      <span className="usage-profile-strip-label" title={labels}>{labels}</span>
      <span className="usage-profile-strip-reason">API key · limits unavailable</span>
    </div>
  );
}

function UsageWindowRow(props: { window: UsageWindow }): ReactElement {
  const used = props.window.usedPercent;
  const tone = used === null ? "is-empty" : used >= 90 ? "is-danger" : used >= 70 ? "is-warning" : "is-healthy";
  const reset = formatResetAt(props.window.resetsAt);
  return (
    <div className="usage-window">
      <div className="usage-window-meta">
        <span>{props.window.label}</span>
        <strong>{used === null ? "No data" : String(Math.round(used)) + "%"}</strong>
      </div>
      {reset ? <small className="usage-window-reset">Resets {reset}</small> : null}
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
    </div>
  );
}

function UsageConnectForm(props: {
  providerId: UsageProviderId;
  onConnect(providerId: UsageProviderId, secret: string, proxyUrl?: string): void;
}): ReactElement {
  const [secret, setSecret] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const isGemini = props.providerId === "gemini";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = secret.trim();
    const trimmedProxy = proxyUrl.trim();
    if (!trimmed && !trimmedProxy) return;
    props.onConnect(props.providerId, trimmed, isGemini ? trimmedProxy : undefined);
    setSecret("");
    setProxyUrl("");
  };
  return (
    <form className={"usage-connect" + (isGemini ? " is-gemini" : "")} onSubmit={submit}>
      <input
        className="field-input"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={secret}
        placeholder={connectPlaceholder(props.providerId)}
        onChange={(event) => setSecret(event.target.value)}
        aria-label={connectPlaceholder(props.providerId)}
      />
      {isGemini ? (
        <input
          className="field-input usage-proxy-input"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={proxyUrl}
          placeholder="Local proxy · http://127.0.0.1:7890"
          onChange={(event) => setProxyUrl(event.target.value)}
          aria-label="Gemini local proxy URL"
        />
      ) : null}
      <button className="button-primary" type="submit" disabled={!secret.trim() && !proxyUrl.trim()}>
        {isGemini ? "Save" : "Connect"}
      </button>
    </form>
  );
}

function isConfigurableUsageProvider(id: UsageProviderId): boolean {
  return id === "grok" || id === "kimi" || id === "deepseek" || id === "opencode" || id === "gemini" || id === "cursor";
}

function connectPlaceholder(id: UsageProviderId): string {
  if (id === "grok") return "Grok token";
  if (id === "kimi") return "Kimi API key";
  if (id === "opencode") return "OpenCode Go API key";
  if (id === "gemini") return "Gemini token (optional)";
  if (id === "cursor") return "Cursor cookie or JWT";
  return "API key";
}

function UsageSkeleton(): ReactElement {
  return (
    <div className="usage-provider usage-skeleton" aria-hidden="true">
      <span />
      <span />
    </div>
  );
}

function statusLabel(status: UsageProviderSnapshot["status"], providerId: UsageProviderId): string {
  if (status === "no-credentials") return "Not connected";
  if (status === "auth-expired") return "Sign in";
  if (status === "network-error") return providerId === "gemini" ? "Proxy needed" : "Offline";
  if (status === "schema-changed") return "Needs update";
  return "Unavailable";
}

function formatUpdatedAgo(isoString: string | null): string {
  if (!isoString) return "";
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) return "";
  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  let timeStr = "just now";
  if (minutes >= 60 * 24) {
    const days = Math.floor(minutes / (60 * 24));
    timeStr = `${days}d ago`;
  } else if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    timeStr = `${hours}h ago`;
  } else if (minutes >= 1) {
    timeStr = `${minutes}m ago`;
  }
  return `Updated ${timeStr}`;
}

function formatResetAt(value: number | null): string {
  if (value === null) return "";
  const date = new Date(value * 1_000);
  if (!Number.isFinite(date.getTime())) return "";
  const difference = date.getTime() - Date.now();
  if (difference <= 60_000) return "soon";
  const hours = Math.round(difference / 3_600_000);
  if (hours < 24) return "in " + Math.max(1, hours) + "h";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
