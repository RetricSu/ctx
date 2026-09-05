import { useState, type FormEvent, type ReactElement } from "react";
import { ChevronLeft, RefreshCw } from "lucide-react";
import type { UsageProfileSnapshot, UsageProviderId, UsageProviderSnapshot, UsageSnapshot, UsageWindow } from "../../../shared/ipc.js";

interface UsagePanelProps {
  snapshot: UsageSnapshot | null;
  loading: boolean;
  experimentalEnabled: boolean;
  onRefresh(): void;
  onBack(): void;
  onToggleExperimental(): void;
  onConnect?(providerId: UsageProviderId, secret: string): void;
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
    <section className="usage-panel" aria-label="Agent usage">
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

      {props.loading && !props.snapshot ? (
        <div className="usage-provider-list" aria-label="Loading usage">
          <UsageSkeleton />
          <UsageSkeleton />
        </div>
      ) : props.snapshot ? (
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
          <strong>Nothing checked yet</strong>
          <p>Account limits appear here when you refresh.</p>
          <button className="button-secondary" type="button" onClick={props.onRefresh} disabled={props.loading}>
            Check now
          </button>
        </div>
      )}

      <div className="usage-panel-footer">
        <div className="usage-experimental-toggle">
          <strong>Experimental sources</strong>
          <button
            className={props.experimentalEnabled ? "is-enabled" : ""}
            type="button"
            aria-pressed={props.experimentalEnabled}
            onClick={props.onToggleExperimental}
          >
            {props.experimentalEnabled ? "On" : "Off"}
          </button>
        </div>
        {props.snapshot ? <small>Checked {formatCheckedAt(props.snapshot.fetchedAt)}</small> : null}
      </div>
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
    && (provider.status === "no-credentials" || provider.status === "auth-expired");
  const meta = [provider.plan, provider.experimental ? "experimental" : null].filter(Boolean).join(" · ");

  return (
    <article className={"usage-provider" + (found ? "" : " is-missing")} data-provider={provider.id}>
      <header className="usage-provider-header">
        <span className="usage-provider-copy">
          <strong>{provider.label}</strong>
          {meta ? <small>{meta}</small> : null}
        </span>
        {found ? null : (
          <span className={"usage-provider-status" + (provider.status === "schema-changed" || provider.status === "auth-expired" ? " is-attention" : "")}>
            {statusLabel(provider.status)}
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
        <UsageProfileList profiles={provider.profiles} />
      ) : null}

      {!found && provider.status !== "no-credentials" ? (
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
    return "Grok login tokens expire after about 7 days. Sign in with Grok CLI to refresh automatically, or paste a fresh token.";
  }
  return provider.message;
}

function UsageProfileList(props: { profiles: UsageProfileSnapshot[] }): ReactElement {
  return (
    <div className="usage-profiles">
      <div className="usage-profiles-heading">
        <span>Codex profiles</span>
      </div>
      {props.profiles.map((profile) => (
        <div
          className={"usage-profile" + (profile.status !== "ready" ? " is-unavailable" : "")}
          data-profile={profile.id || "default"}
          key={profile.id || "default"}
        >
          <header className="usage-profile-header">
            <span className="usage-profile-copy">
              <strong>{profile.label || "Default"}</strong>
              <small>{profile.scope === "chatgpt" ? "ChatGPT account" : "API key"}</small>
            </span>
            {profile.status !== "ready" ? (
              <span className={"usage-provider-status" + (profile.status === "schema-changed" || profile.status === "auth-expired" ? " is-attention" : "")}>
                {statusLabel(profile.status)}
              </span>
            ) : null}
          </header>
          <p className="usage-profile-message">{profile.message}</p>
          {profile.providerName ? <small className="usage-profile-provider">Provider · {profile.providerName}</small> : null}
        </div>
      ))}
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
        <span>{props.window.label}{reset ? " · " + reset : ""}</span>
        <strong>{used === null ? "No data" : String(Math.round(used)) + "%"}</strong>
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
