export const PHONE_PWA_MANIFEST = JSON.stringify({
  name: "Manager",
  short_name: "Manager",
  start_url: "/",
  display: "standalone",
  background_color: "#0c0d0e",
  theme_color: "#0c0d0e",
  icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }],
});

export const PHONE_PWA_SERVICE_WORKER = `
const CACHE = "ctx-manager-phone-v12";
self.addEventListener("install", event => event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(["/", "/manifest.json"])).then(() => self.skipWaiting())));
self.addEventListener("activate", event => event.waitUntil(Promise.all([
  caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith("ctx-manager-phone-") && key !== CACHE).map(key => caches.delete(key)))),
  self.clients.claim(),
])));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  event.respondWith(fetch(event.request).then(response => {
    const copy = response.clone();
    caches.open(CACHE).then(cache => cache.put(event.request, copy));
    return response;
  }).catch(() => caches.open(CACHE).then(cache => cache.match(event.request)).then(cached => cached || Response.error())));
});`;

export const PHONE_PWA_HTML = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
  <meta name="theme-color" content="#0c0d0e">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <link rel="manifest" href="/manifest.json">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Manager 专线</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
      --phone-bg: #0c0d0e;
      --phone-surface-main: #121316;
      --phone-surface-raised: #1a1c20;
      --phone-surface-subtle: #23252a;
      --phone-surface-hover: #2c2f36;
      --phone-surface-selected: #353842;
      --phone-surface-inset: #151619;
      --phone-surface-inverse: #f4f4f5;
      --phone-text-primary: #f4f4f5;
      --phone-text-secondary: #c4c5c8;
      --phone-text-muted: #86888d;
      --phone-text-faint: #5a5c62;
      --phone-text-inverse: #0c0d0e;
      --phone-border-subtle: rgba(255, 255, 255, 0.08);
      --phone-border-strong: rgba(255, 255, 255, 0.16);
      --phone-focus: #aeb5c2;
      --phone-accent: #8fa3ff;
      --phone-accent-text: #aebcff;
      --phone-accent-soft: rgba(143, 163, 255, 0.14);
      --phone-accent-glow: rgba(143, 163, 255, 0.28);
      --phone-success: #71c99d;
      --phone-success-soft: rgba(113, 201, 157, 0.14);
      --phone-warning: #e6b66c;
      --phone-warning-soft: rgba(230, 182, 108, 0.18);
      --phone-danger: #ef8b86;
      --phone-danger-soft: rgba(239, 139, 134, 0.16);
      --phone-shadow-elevated: 0 20px 48px rgba(0, 0, 0, 0.45);
      --phone-shadow-control: 0 10px 24px rgba(0, 0, 0, 0.35);
      --phone-ease-out: cubic-bezier(0.16, 1, 0.3, 1);
    }
    * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; margin:0; padding:0; }
    html, body {
      height: 100%;
      height: 100dvh;
    }
    body {
      overflow: hidden;
      background: var(--phone-bg);
      background-image: radial-gradient(circle at 50% 28%, rgba(28, 30, 36, 0.95) 0%, #0c0d0e 82%);
      color: var(--phone-text-primary);
      display: flex;
      flex-direction: column;
      user-select: none;
      -webkit-user-select: none;
    }
    button,input,select { font:inherit; color:inherit; }
    button:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid var(--phone-focus); outline-offset:2px; }
    main {
      flex: 1;
      height: 100%;
      height: 100dvh;
      min-height: 0;
      max-height: 100dvh;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: max(16px, env(safe-area-inset-top)) 18px max(20px, env(safe-area-inset-bottom));
      position: relative;
      overflow: hidden;
    }

    /* Top Ambient Bar */
    .top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 40px;
      gap: 10px;
      z-index: 10;
    }
    .top-identity {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .secure-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 6px 12px 6px 9px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid var(--phone-border-subtle);
      font-size: 12px;
      letter-spacing: 0.02em;
      color: var(--phone-text-secondary);
      max-width: 210px;
      min-width: 0;
    }
    .secure-dot {
      flex: 0 0 auto;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--phone-success);
      box-shadow: 0 0 8px rgba(113, 201, 157, 0.45);
      transition: background 200ms ease;
    }
    .header-project-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 540;
    }
    .connection-state {
      font-size: 12px;
      color: var(--phone-text-faint);
      white-space: nowrap;
    }
    .top-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    }
    .call-timer {
      font-size: 13px;
      font-variant-numeric: tabular-nums;
      font-weight: 540;
      letter-spacing: 0.04em;
      color: var(--phone-text-muted);
      padding: 0 4px;
    }
    .icon-btn {
      border: 1px solid var(--phone-border-subtle);
      background: rgba(255, 255, 255, 0.04);
      width: 36px;
      height: 36px;
      border-radius: 10px;
      display: grid;
      place-items: center;
      color: var(--phone-text-secondary);
      cursor: pointer;
      transition: background 140ms ease, transform 100ms ease;
    }
    .icon-btn:active { background: var(--phone-surface-hover); transform: translateY(1px); }
    .icon-btn svg { width: 17px; height: 17px; fill: currentColor; }

    /* Stages */
    .stage {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      position: relative;
    }

    /* Auth Stage */
    .auth-stage {
      gap: 24px;
      padding: 20px 0;
    }
    .auth-badge {
      width: 68px;
      height: 68px;
      border-radius: 20px;
      background: var(--phone-surface-subtle);
      border: 1px solid var(--phone-border-strong);
      display: grid;
      place-items: center;
      color: var(--phone-accent-text);
      box-shadow: var(--phone-shadow-elevated);
      margin-bottom: 4px;
    }
    .auth-badge svg { width: 32px; height: 32px; fill: currentColor; }
    .auth-hero .identity strong { font-size: 24px; font-weight: 680; letter-spacing: -0.02em; display: block; }
    .auth-hero .identity span { display: block; margin-top: 6px; font-size: 13px; color: var(--phone-text-muted); }
    .pin-card {
      width: min(320px, 100%);
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .pin-card input {
      width: 100%;
      border: 1px solid var(--phone-border-strong);
      border-radius: 12px;
      padding: 14px;
      background: var(--phone-surface-inset);
      color: var(--phone-text-primary);
      outline: none;
      text-align: center;
      letter-spacing: 0.35em;
      font-size: 24px;
      font-weight: 600;
      box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.4);
      transition: border-color 160ms ease, box-shadow 160ms ease;
    }
    .pin-card input:focus {
      border-color: var(--phone-accent);
      box-shadow: 0 0 0 3px var(--phone-accent-soft);
    }
    .btn-primary {
      min-height: 48px;
      border: 0;
      border-radius: 12px;
      padding: 12px 20px;
      background: var(--phone-surface-inverse);
      color: var(--phone-text-inverse);
      font-weight: 620;
      font-size: 15px;
      cursor: pointer;
      box-shadow: var(--phone-shadow-control);
      transition: transform 120ms ease, opacity 120ms ease;
    }
    .btn-primary:active { transform: scale(0.98); }
    .error { color: var(--phone-danger); font-size: 13px; min-height: 20px; }

    /* Call Stage */
    .call-stage {
      justify-content: flex-start;
      gap: 10px;
      padding-top: 4px;
      overflow: hidden;
    }

    /* Standby Project Picker */
    .project-card {
      width: min(360px, 100%);
      margin: 0 auto 6px;
      border: 1px solid var(--phone-border-subtle);
      border-radius: 12px;
      padding: 8px 12px;
      background: rgba(255, 255, 255, 0.03);
      display: flex;
      align-items: center;
      gap: 10px;
      text-align: left;
    }
    .project-card-label { font-size: 12px; color: var(--phone-text-muted); white-space: nowrap; }
    .project-picker {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      position: relative;
    }
    .project-picker select {
      width: 100%;
      border: 0;
      background: transparent;
      color: var(--phone-text-primary);
      font-size: 13px;
      font-weight: 540;
      outline: none;
      cursor: pointer;
      padding-right: 20px;
      text-overflow: ellipsis;
      white-space: nowrap;
      overflow: hidden;
    }
    .project-picker select:disabled { opacity: 0.5; cursor: not-allowed; }
    main.in-call .project-card { display: none; }

    /* The Living Acoustic Orb */
    .orb-container {
      margin: 6px auto 0;
      display: grid;
      place-items: center;
    }
    .orb-wrapper {
      position: relative;
      width: 136px;
      height: 136px;
      display: grid;
      place-items: center;
    }
    .orb-halo {
      position: absolute;
      inset: -12px;
      border-radius: 50%;
      background: radial-gradient(circle, var(--phone-success-soft) 0%, transparent 70%);
      filter: blur(24px);
      opacity: 0.35;
      transition: background 300ms var(--phone-ease-out), opacity 300ms var(--phone-ease-out);
    }
    .orb-ring {
      position: absolute;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.08);
      transition: transform 100ms linear, border-color 240ms var(--phone-ease-out);
    }
    .orb-ring-1 {
      inset: 8px;
      transform: scale(calc(1 + var(--level, 0) * 0.28));
    }
    .orb-ring-2 {
      inset: -4px;
      border-color: rgba(255, 255, 255, 0.04);
      transform: scale(calc(1 + var(--level, 0) * 0.14));
    }
    .orb-core {
      width: 84px;
      height: 84px;
      border-radius: 50%;
      background: linear-gradient(145deg, #212328, #151619);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55), inset 0 1px 2px rgba(255, 255, 255, 0.12);
      display: grid;
      place-items: center;
      position: relative;
      z-index: 2;
      transition: border-color 240ms var(--phone-ease-out);
    }

    /* Equalizer Sound Bars inside Orb */
    .sound-bars {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 3.5px;
      height: 28px;
    }
    .sound-bar {
      width: 3.5px;
      height: 8px;
      background: var(--phone-text-muted);
      border-radius: 2px;
      transition: height 120ms ease, background-color 200ms ease;
    }
    .sound-bar:nth-child(1) { height: 10px; }
    .sound-bar:nth-child(2) { height: 16px; }
    .sound-bar:nth-child(3) { height: 22px; }
    .sound-bar:nth-child(4) { height: 14px; }
    .sound-bar:nth-child(5) { height: 8px; }

    /* State-Driven Visual Reactions */
    main[data-state="listening"] .orb-halo {
      background: radial-gradient(circle, var(--phone-success) 0%, transparent 70%);
      opacity: 0.35;
      animation: orb-breathe 4s ease-in-out infinite;
    }
    main[data-state="listening"] .orb-core { border-color: rgba(113, 201, 157, 0.3); }
    main[data-state="listening"] .sound-bar { background: var(--phone-success); opacity: 0.85; }

    main[data-state="recording"] .orb-halo {
      background: radial-gradient(circle, var(--phone-warning) 0%, transparent 70%);
      opacity: 0.55;
    }
    main[data-state="recording"] .orb-ring-1 {
      border-color: rgba(230, 182, 108, 0.4);
    }
    main[data-state="recording"] .orb-core {
      border-color: var(--phone-warning);
      box-shadow: 0 0 24px rgba(230, 182, 108, 0.28), inset 0 1px 2px rgba(255, 255, 255, 0.2);
    }
    main[data-state="recording"] .sound-bar {
      background: var(--phone-warning);
      height: calc(8px + var(--level, 0) * 22px);
    }

    main[data-state="recognizing"] .orb-halo,
    main[data-state="thinking"] .orb-halo,
    main[data-state="tool"] .orb-halo {
      background: radial-gradient(circle, var(--phone-accent) 0%, transparent 70%);
      opacity: 0.45;
      animation: orb-pulse 2s ease-in-out infinite;
    }
    main[data-state="recognizing"] .orb-core,
    main[data-state="thinking"] .orb-core,
    main[data-state="tool"] .orb-core {
      border-color: var(--phone-accent);
    }
    main[data-state="recognizing"] .sound-bar,
    main[data-state="thinking"] .sound-bar,
    main[data-state="tool"] .sound-bar {
      background: var(--phone-accent-text);
      animation: bar-ripple 1.4s ease-in-out infinite;
    }
    .sound-bar:nth-child(2) { animation-delay: 0.15s; }
    .sound-bar:nth-child(3) { animation-delay: 0.3s; }
    .sound-bar:nth-child(4) { animation-delay: 0.45s; }
    .sound-bar:nth-child(5) { animation-delay: 0.6s; }

    main[data-state="speaking"] .orb-halo {
      background: radial-gradient(circle, var(--phone-accent) 0%, transparent 70%);
      opacity: 0.6;
      animation: orb-speak 1.6s ease-out infinite;
    }
    main[data-state="speaking"] .orb-ring-1 {
      border-color: rgba(143, 163, 255, 0.35);
      animation: speak-wave 1.6s ease-out infinite;
    }
    main[data-state="speaking"] .orb-ring-2 {
      border-color: rgba(143, 163, 255, 0.18);
      animation: speak-wave 1.6s 0.4s ease-out infinite;
    }
    main[data-state="speaking"] .orb-core {
      border-color: var(--phone-accent);
      box-shadow: 0 0 28px rgba(143, 163, 255, 0.3);
    }
    main[data-state="speaking"] .sound-bar {
      background: var(--phone-accent-text);
      animation: bar-dance 1.1s ease-in-out infinite alternate;
    }

    main[data-state="error"] .orb-halo {
      background: radial-gradient(circle, var(--phone-danger) 0%, transparent 70%);
      opacity: 0.4;
    }
    main[data-state="error"] .orb-core { border-color: var(--phone-danger); }
    main[data-state="error"] .sound-bar { background: var(--phone-danger); }

    @keyframes orb-breathe { 0%,100% { opacity:0.25; transform:scale(0.96); } 50% { opacity:0.42; transform:scale(1.04); } }
    @keyframes orb-pulse { 0%,100% { transform:scale(0.96); } 50% { transform:scale(1.08); } }
    @keyframes orb-speak { 0% { transform:scale(0.94); opacity:0.3; } 50% { transform:scale(1.1); opacity:0.65; } 100% { transform:scale(0.94); opacity:0.3; } }
    @keyframes speak-wave { 0% { transform:scale(0.98); opacity:0.8; } 100% { transform:scale(1.22); opacity:0; } }
    @keyframes bar-dance { 0% { height:6px; } 50% { height:26px; } 100% { height:12px; } }
    @keyframes bar-ripple { 0%,100% { transform:scaleY(0.5); opacity:0.5; } 50% { transform:scaleY(1.3); opacity:1; } }

    /* Ambient Status Whisper */
    .status-whisper {
      text-align: center;
      width: min(360px, 100%);
      margin: 2px auto 6px;
    }
    .whisper-title-row {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }
    .whisper-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--phone-text-faint);
      transition: background 200ms ease, box-shadow 200ms ease;
    }
    main[data-state="listening"] .whisper-dot { background: var(--phone-success); box-shadow: 0 0 6px rgba(113, 201, 157, 0.4); }
    main[data-state="recording"] .whisper-dot { background: var(--phone-warning); box-shadow: 0 0 6px rgba(230, 182, 108, 0.4); }
    main[data-state="recognizing"] .whisper-dot,
    main[data-state="thinking"] .whisper-dot,
    main[data-state="tool"] .whisper-dot,
    main[data-state="speaking"] .whisper-dot { background: var(--phone-accent); box-shadow: 0 0 6px var(--phone-accent-soft); }
    main[data-state="error"] .whisper-dot { background: var(--phone-danger); box-shadow: 0 0 6px rgba(239, 139, 134, 0.4); }

    .whisper-title {
      font-size: 16px;
      font-weight: 620;
      color: var(--phone-text-primary);
      letter-spacing: -0.015em;
    }
    .whisper-detail {
      font-size: 13px;
      color: var(--phone-text-muted);
      margin-top: 3px;
      line-height: 1.4;
      overflow-wrap: anywhere;
    }
    .state-error {
      margin-top: 8px;
      padding: 8px 12px;
      border-radius: 9px;
      background: var(--phone-danger-soft);
      border: 1px solid rgba(239, 139, 134, 0.3);
      color: var(--phone-danger);
      font-size: 12px;
      line-height: 1.45;
      text-align: left;
    }
    .state-retry-btn {
      margin-top: 6px;
      padding: 5px 12px;
      border-radius: 8px;
      border: 1px solid var(--phone-border-strong);
      background: rgba(255, 255, 255, 0.05);
      color: var(--phone-text-secondary);
      font-size: 12px;
      cursor: pointer;
    }
    .state-retry-btn:active { background: var(--phone-surface-hover); }

    /* Hidden step markers for accessibility & test contracts */
    .state-path-contract {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    /* Live Transcript Glass Card */
    .transcript-card {
      width: min(360px, 100%);
      flex: 1;
      min-height: 140px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      border: 1px solid var(--phone-border-subtle);
      border-radius: 16px;
      background: rgba(22, 24, 28, 0.76);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      overflow: hidden;
      box-shadow: var(--phone-shadow-elevated);
      text-align: left;
    }
    .transcript-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 12px 7px 14px;
      border-bottom: 1px solid var(--phone-border-subtle);
      font-size: 11px;
      font-weight: 620;
      color: var(--phone-text-muted);
      letter-spacing: 0.04em;
    }
    .transcript-tag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .transcript-tag::before {
      content: "";
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--phone-accent);
    }
    .replay-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: 26px;
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 7px;
      padding: 3px 8px;
      background: rgba(255, 255, 255, 0.04);
      color: var(--phone-text-secondary);
      font-size: 11px;
      font-weight: 540;
      cursor: pointer;
      transition: background 140ms ease;
    }
    .replay-btn:disabled { color: var(--phone-text-faint); border-color: transparent; background: transparent; cursor: not-allowed; }
    .replay-btn:not(:disabled):active { background: var(--phone-surface-hover); }
    .replay-btn svg { width: 11px; height: 11px; fill: currentColor; }

    .captions-scroll {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      -webkit-overflow-scrolling: touch;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.16) transparent;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .captions-scroll::-webkit-scrollbar {
      width: 4px;
    }
    .captions-scroll::-webkit-scrollbar-track {
      background: transparent;
    }
    .captions-scroll::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.16);
      border-radius: 4px;
    }
    .caption {
      padding: 9px 12px;
      border-radius: 12px;
      font-size: 13px;
      line-height: 1.5;
      max-width: 90%;
    }
    .caption span {
      display: block;
      font-size: 10px;
      font-weight: 620;
      letter-spacing: 0.02em;
      margin-bottom: 3px;
    }
    .caption p {
      color: #f4f4f5;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .caption[data-speaker="user"] {
      align-self: flex-end;
      background: #23252a;
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-bottom-right-radius: 3px;
    }
    .caption[data-speaker="user"] span { color: #9da0a6; text-align: right; }
    .caption[data-speaker="manager"] {
      align-self: flex-start;
      background: rgba(143, 163, 255, 0.12);
      border: 1px solid rgba(143, 163, 255, 0.22);
      border-bottom-left-radius: 3px;
    }
    .caption[data-speaker="manager"] span { color: var(--phone-accent-text); }
    .caption[data-speaker="notice"] {
      align-self: center;
      max-width: 100%;
      background: rgba(230, 182, 108, 0.12);
      border: 1px solid rgba(230, 182, 108, 0.26);
      border-radius: 8px;
      padding: 6px 12px;
    }
    .caption[data-speaker="notice"] span { color: var(--phone-warning); font-size: 11px; }
    .caption[data-speaker="notice"] p { color: #f4d8a8; font-size: 12px; }
    .caption-empty {
      color: var(--phone-text-muted);
      font-size: 12px;
      text-align: center;
      margin: auto;
      padding: 14px 6px;
      line-height: 1.5;
    }

    /* Controls Decks */
    .controls {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 22px;
      padding: 12px 0 4px;
      margin-top: auto;
      z-index: 10;
    }
    .control-slot {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
      min-width: 68px;
    }
    .round-btn {
      border: 0;
      border-radius: 50%;
      display: grid;
      place-items: center;
      box-shadow: var(--phone-shadow-control);
      cursor: pointer;
      transition: transform var(--phone-ease-out) 140ms, filter 140ms ease, opacity 140ms ease, background 160ms ease, box-shadow 160ms ease;
    }
    .round-btn:active { transform: scale(0.92); }
    .round-btn:disabled { opacity: 0.32; filter: grayscale(0.6); cursor: not-allowed; }
    .round-btn:disabled:active { transform: none; }
    .round-btn svg { fill: currentColor; }

    /* Call Button (Standby) */
    .btn-call {
      width: 74px;
      height: 74px;
      background: linear-gradient(135deg, #2fa36f, #227c54);
      color: #fff;
      box-shadow: 0 12px 30px rgba(38, 131, 93, 0.42);
    }
    .btn-call svg { width: 30px; height: 30px; }

    /* Talk / Interrupt Button (Live In-Call) */
    .btn-talk {
      width: 74px;
      height: 74px;
      background: var(--phone-surface-inverse);
      color: var(--phone-text-inverse);
      position: relative;
    }
    .btn-talk svg { width: 30px; height: 30px; }
    .btn-talk.recording {
      background: var(--phone-warning);
      color: var(--phone-text-inverse);
      box-shadow: 0 0 0 10px rgba(230, 182, 108, 0.22), var(--phone-shadow-control);
      animation: record-pulse 1.4s ease-out infinite;
    }
    .btn-talk.recording svg { transform: scale(0.85); }
    .btn-talk.is-interrupt {
      background: var(--phone-accent);
      color: #0c0d0e;
      box-shadow: 0 0 0 9px var(--phone-accent-soft), var(--phone-shadow-control);
      animation: interrupt-glow 1.6s ease-in-out infinite;
    }
    .btn-talk .glyph-interrupt { display: none; }
    .btn-talk.is-interrupt .glyph-mic { display: none; }
    .btn-talk.is-interrupt .glyph-interrupt { display: block; }

    @keyframes record-pulse { 0%,100% { box-shadow:0 0 0 8px rgba(230, 182, 108, 0.2),var(--phone-shadow-control); } 50% { box-shadow:0 0 0 14px rgba(230, 182, 108, 0.1),var(--phone-shadow-control); } }
    @keyframes interrupt-glow { 0%,100% { box-shadow:0 0 0 8px var(--phone-accent-soft),var(--phone-shadow-control); } 50% { box-shadow:0 0 0 12px rgba(143, 163, 255, 0.25),var(--phone-shadow-control); } }

    /* Hang Up Button */
    .btn-hang {
      width: 56px;
      height: 56px;
      background: linear-gradient(135deg, #e65249, #bf372e);
      color: #fff;
      transform: rotate(135deg);
      box-shadow: 0 8px 22px rgba(191, 55, 46, 0.36);
    }
    .btn-hang:active { transform: rotate(135deg) scale(0.92); }
    .btn-hang svg { width: 24px; height: 24px; }

    /* Mute Button */
    .btn-mute {
      width: 56px;
      height: 56px;
      background: var(--phone-surface-subtle);
      border: 1px solid var(--phone-border-subtle);
      color: var(--phone-text-secondary);
    }
    .btn-mute.is-muted {
      background: rgba(239, 139, 134, 0.18);
      border-color: var(--phone-danger);
      color: var(--phone-danger);
    }
    .btn-mute svg { width: 22px; height: 22px; }

    .call-label {
      font-size: 11px;
      font-weight: 540;
      color: var(--phone-text-secondary);
      line-height: 1.3;
      text-align: center;
      max-width: 80px;
      white-space: nowrap;
    }

    /* Popover Menu for Secondary Actions */
    .popover-backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      background: rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      padding: max(16px, env(safe-area-inset-bottom)) 16px;
      animation: popover-fade 180ms ease-out;
    }
    @keyframes popover-fade { from { opacity: 0; } to { opacity: 1; } }
    .popover-sheet {
      width: min(380px, 100%);
      margin: 0 auto;
      background: #191b20;
      border: 1px solid var(--phone-border-strong);
      border-radius: 20px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
    }
    .popover-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--phone-border-subtle);
    }
    .popover-head strong { font-size: 15px; font-weight: 620; }
    .sheet-btn {
      display: flex;
      align-items: center;
      gap: 12px;
      width: 100%;
      border: 0;
      border-radius: 12px;
      padding: 12px 14px;
      background: rgba(255, 255, 255, 0.04);
      color: var(--phone-text-primary);
      text-align: left;
      cursor: pointer;
      transition: background 140ms ease;
    }
    .sheet-btn:not(:disabled):active { background: var(--phone-surface-hover); }
    .sheet-btn:disabled { opacity: 0.4; cursor: not-allowed; }
    .sheet-btn svg { width: 22px; height: 22px; flex: 0 0 auto; fill: currentColor; color: var(--phone-accent-text); }
    .sheet-btn-copy strong { display: block; font-size: 13px; font-weight: 600; }
    .sheet-btn-copy span { display: block; font-size: 11px; color: var(--phone-text-muted); margin-top: 2px; }

    /* OLED Pure Black Screen */
    .oled {
      position: fixed;
      inset: 0;
      z-index: 100;
      background: #000;
    }
    .oled-trigger {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      border: 0;
      background: #000;
      color: #333;
      font-size: 12px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      cursor: pointer;
    }
    .oled-beacon {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #444;
      animation: oled-blink 3s ease-in-out infinite;
    }
    @keyframes oled-blink { 0%,100% { opacity:0.1; } 50% { opacity:0.4; } }

    .hidden { display: none !important; }

    @media (max-height: 720px) {
      main { padding-block: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-bottom)); }
      .call-stage { gap: 6px; }
      .orb-wrapper { width: 110px; height: 110px; }
      .orb-core { width: 68px; height: 68px; }
      .transcript-card { min-height: 100px; }
      .btn-call, .btn-talk { width: 66px; height: 66px; }
      .btn-hang, .btn-mute { width: 50px; height: 50px; }
    }
    @media (prefers-reduced-motion: reduce) {
      * { animation: none !important; scroll-behavior: auto !important; transition: none !important; }
    }
  </style>
</head>
<body>
<main data-state="idle">
  <!-- Top Ambient Header -->
  <header class="top-bar">
    <div class="top-identity">
      <div class="secure-pill">
        <i class="secure-dot" aria-hidden="true"></i>
        <span id="headerProject" class="header-project-name">Manager 专线</span>
      </div>
      <span id="connectionState" class="connection-state">未连接</span>
    </div>
    <div class="top-actions">
      <span id="callTimer" class="call-timer hidden" aria-label="通话时长">00:00</span>
      <button id="blank" class="icon-btn hidden" type="button" aria-label="防误触黑屏" title="防误触黑屏">
        <svg viewBox="0 0 24 24"><path d="M12 2 4 5v6.1c0 5 3.4 9.7 8 10.9 4.6-1.2 8-5.9 8-10.9V5l-8-3Zm0 10.9a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z"/></svg>
      </button>
      <button id="moreBtn" class="icon-btn hidden" type="button" aria-label="通话选项" title="通话选项">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="5" cy="12" r="2"/></svg>
      </button>
    </div>
  </header>

  <!-- Auth Stage (PIN) -->
  <section id="auth" class="stage auth-stage">
    <div class="auth-hero">
      <div class="auth-badge">
        <svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg>
      </div>
      <div class="identity">
        <strong>Manager 专线</strong>
        <span class="identity-subtitle">输入桌面端设置中显示的六位 PIN</span>
      </div>
    </div>
    <form class="pin-card" id="authForm">
      <input id="pin" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" placeholder="••••••" required aria-label="六位 PIN">
      <button type="submit" class="btn-primary">验证身份并连接</button>
      <div id="authError" class="error" role="alert"></div>
    </form>
  </section>

  <!-- Call / Ready Stage -->
  <section id="callStage" class="stage call-stage hidden">
    <!-- Standby Project Picker Card -->
    <div class="project-card">
      <span class="project-card-label">呼叫项目</span>
      <label class="project-picker">
        <select id="project" aria-label="选择要呼叫的项目" disabled>
          <option>正在加载项目…</option>
        </select>
      </label>
    </div>

    <!-- The Living Acoustic Orb -->
    <div class="orb-container">
      <div id="orb" class="orb-wrapper">
        <div class="orb-halo" aria-hidden="true"></div>
        <div class="orb-ring orb-ring-2" aria-hidden="true"></div>
        <div class="orb-ring orb-ring-1" aria-hidden="true"></div>
        <div class="orb-core">
          <div class="sound-bars" aria-hidden="true">
            <span class="sound-bar"></span>
            <span class="sound-bar"></span>
            <span class="sound-bar"></span>
            <span class="sound-bar"></span>
            <span class="sound-bar"></span>
          </div>
        </div>
      </div>
    </div>

    <!-- Ambient Status Whisper -->
    <section id="statePanel" class="status-whisper" role="status" aria-live="polite">
      <div class="whisper-title-row">
        <i class="whisper-dot" aria-hidden="true"></i>
        <strong id="status" class="whisper-title">准备呼叫</strong>
      </div>
      <div id="statusDetail" class="whisper-detail">选择项目后，轻点呼叫</div>
      <div id="stateError" class="state-error hidden" role="alert"></div>
      <button id="retry" class="state-retry-btn hidden" type="button">重新连接</button>
      <!-- Hidden path indicators to preserve accessibility and testing contracts -->
      <div class="state-path-contract" aria-hidden="true">
        <span class="path-step" data-path="listen">听取</span>
        <span class="path-step" data-path="recognize">识别</span>
        <span class="path-step" data-path="think">处理</span>
        <span class="path-step" data-path="reply">回复</span>
      </div>
    </section>

    <!-- Floating Live Transcript Glass Card -->
    <section id="transcript" class="transcript-card" role="log" aria-live="polite" aria-label="通话字幕">
      <header class="transcript-header">
        <span class="transcript-tag">通话字幕</span>
        <button id="replay" class="replay-btn" type="button" aria-label="重听 Manager 上一条语音" disabled>
          <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
          <span>重听</span>
        </button>
      </header>
      <div id="captions" class="captions-scroll">
        <p id="captionEmpty" class="caption-empty">呼叫后，双方的完整字幕会显示在这里</p>
      </div>
    </section>
  </section>

  <!-- Ready Dial Controls (Standby) -->
  <div id="readyControls" class="controls hidden">
    <div class="control-slot">
      <button id="call" class="round-btn btn-call" aria-label="呼叫 Manager" disabled>
        <svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg>
      </button>
      <span class="call-label">呼叫 Manager</span>
    </div>
  </div>

  <!-- Live In-Call Controls Deck -->
  <div id="liveControls" class="controls hidden">
    <!-- Left slot: Mute -->
    <div class="control-slot">
      <button id="muteBtn" class="round-btn btn-mute" type="button" aria-label="静音麦克风">
        <svg class="icon-unmuted" viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z"/></svg>
        <svg class="icon-muted hidden" viewBox="0 0 24 24"><path d="m2 2 20 20-1.4 1.4-3.1-3.1A7 7 0 0 1 13 20.93V23h-2v-2.07A7 7 0 0 1 5 14a1 1 0 1 1 2 0 5 5 0 0 0 7.8 4.1L3.4 3.4 2 2Zm7 4.2V5a3 3 0 0 1 5.8-1.1l-5.8 5.8V6.2ZM19 14a1 1 0 0 1-2 0 5 5 0 0 0-.6-2.4l1.5-1.5A7 7 0 0 1 19 14Z"/></svg>
      </button>
      <span id="muteLabel" class="call-label">静音</span>
    </div>

    <!-- Center slot: Talk / Barge-in -->
    <div class="control-slot">
      <button id="talk" class="round-btn btn-talk" aria-label="开始说话" disabled>
        <!-- Mic glyph for listening/recording -->
        <svg class="glyph-mic" viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z"/></svg>
        <!-- Pause / Interruption glyph for Barge-in when Manager is speaking -->
        <svg class="glyph-interrupt" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
      </button>
      <span id="talkLabel" class="call-label">轻点说话</span>
    </div>

    <!-- Right slot: Hang Up -->
    <div class="control-slot">
      <button id="hang" class="round-btn btn-hang" aria-label="挂断"><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg></button>
      <span class="call-label">挂断</span>
    </div>
  </div>

  <!-- Secondary Actions Menu Popover (Safe for New Chat) -->
  <div id="callMenu" class="popover-backdrop hidden">
    <div class="popover-sheet">
      <div class="popover-head">
        <strong>通话选项</strong>
        <button id="closeMenuBtn" class="icon-btn" type="button" aria-label="关闭选项">✕</button>
      </div>
      <button id="newChat" class="sheet-btn" type="button" aria-label="开始新对话" disabled>
        <svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 11.1h-2.5v2.5a1.1 1.1 0 1 1-2.2 0v-2.5H9.4a1.1 1.1 0 0 1 0-2.2h2.5V8.4a1.1 1.1 0 0 1 2.2 0v2.5h2.5a1.1 1.1 0 0 1 0 2.2Z"/></svg>
        <div class="sheet-btn-copy">
          <strong>开启新对话</strong>
          <span>重置当前会话，Manager 将开启全新讨论</span>
        </div>
      </button>
      <button id="menuReconnectBtn" class="sheet-btn" type="button">
        <svg viewBox="0 0 24 24"><path d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
        <div class="sheet-btn-copy">
          <strong>重新连接专线</strong>
          <span>网络波动或断开时刷新 WebSocket 连接</span>
        </div>
      </button>
    </div>
  </div>
</main>

<!-- OLED True Black Blanking Overlay -->
<div id="oled" class="oled hidden">
  <button id="oledDismiss" class="oled-trigger" type="button" aria-label="退出防误触模式">
    <span class="oled-beacon" aria-hidden="true"></span>
    <span>通话保持中 · 轻点返回</span>
  </button>
</div>

<script>
(() => {
  const el = id => document.getElementById(id);
  const main=document.querySelector("main"), auth=el("auth"), callStage=el("callStage"), readyControls=el("readyControls"), liveControls=el("liveControls"), status=el("status"), statusDetail=el("statusDetail"), stateError=el("stateError"), retry=el("retry"), connectionState=el("connectionState"), headerProject=el("headerProject"), callTimer=el("callTimer"), pathSteps=[...document.querySelectorAll(".path-step")], captions=el("captions"), orb=el("orb"), blank=el("blank"), moreBtn=el("moreBtn"), callMenu=el("callMenu"), closeMenuBtn=el("closeMenuBtn"), menuReconnectBtn=el("menuReconnectBtn"), oled=el("oled"), project=el("project"), call=el("call"), talk=el("talk"), talkLabel=el("talkLabel"), replay=el("replay"), newChat=el("newChat"), muteBtn=el("muteBtn"), muteLabel=el("muteLabel");
  let token=localStorage.getItem("ctx-phone-token")||"", socket=null, stream=null, audioContext=null, processor=null, source=null, recording=false, isMuted=false, recordedMs=0, timer=null, connectedAt=0, wakeLock=null, scheduledAt=0, playing=[], playbackSampleRate=24000, callState="idle", replaying=false, currentReplyAudio=[], lastReplyAudio=[], activeAgentCaption=null, activeToolTitle="", lastError="";
  let sessionEpoch=0, isExplicitHangup=true, reconnectTimer=null, reconnectAttempts=0, dialTimeoutTimer=null, statusTimeoutTimer=null, lastServerMessageAt=0, callSessionId="";
  const MIN_TURN_MS=350,MAX_TURN_MS=120000,DIAL_TIMEOUT_MS=15000,STATUS_TIMEOUT_MS=30000,CLIENT_HEARTBEAT_TIMEOUT_MS=30000;
  const queryRepoId=new URLSearchParams(location.search).get("repoId"); if(queryRepoId)localStorage.setItem("ctx-phone-repo",queryRepoId); let repoId=queryRepoId||localStorage.getItem("ctx-phone-repo")||"";
  const haptic=pattern=>{try{if(navigator.vibrate)navigator.vibrate(pattern)}catch{}};
  const setView=authed=>{ auth.classList.toggle("hidden",authed); callStage.classList.toggle("hidden",!authed); readyControls.classList.toggle("hidden",!authed); };
  const resetCaptions=message=>{ captions.replaceChildren(); const empty=document.createElement("p"); empty.className="caption-empty"; empty.id="captionEmpty"; empty.textContent=message; captions.append(empty); activeAgentCaption=null; };
  const addCaption=(speaker,text,append=false)=>{
    let row=append?activeAgentCaption:null;
    if(!row){
      if(captions.firstElementChild?.classList.contains("caption-empty"))captions.replaceChildren();
      row=document.createElement("article"); row.className="caption"; row.dataset.speaker=speaker;
      const label=document.createElement("span"), body=document.createElement("p");
      label.textContent=speaker==="manager"?"Manager":speaker==="user"?"你":"提示";
      row.append(label,body); captions.append(row);
      if(speaker==="manager")activeAgentCaption=row; else activeAgentCaption=null;
    }
    const body=row.querySelector("p");
    if(append&&body.textContent){
      const prev=body.textContent;
      const needsSpace=/[A-Za-z0-9.,!?;:]$/.test(prev)&&/^[A-Za-z0-9]/.test(text);
      body.textContent=prev+(needsSpace?" ":"")+text;
    } else {
      body.textContent=text;
    }
    requestAnimationFrame(()=>{captions.scrollTop=captions.scrollHeight;});
  };
  const stateCopy={
    idle:{label:"准备呼叫",detail:"选择项目后，轻点呼叫"},
    ringing:{label:"正在连接",detail:"正在建立安全通话"},
    connected:{label:"已接通",detail:"可以开始说话"},
    listening:{label:"正在听你说",detail:"轻点麦克风开始一轮提问"},
    recording:{label:"正在录音",detail:"说完后再次轻点，发送给 Manager"},
    recognizing:{label:"正在识别",detail:"正在把你的话整理成文字"},
    thinking:{label:"Manager 正在思考",detail:"正在理解问题并准备回答"},
    tool:{label:"Manager 正在查资料",detail:"正在调用工具，完成后会继续回答"},
    speaking:{label:replaying?"正在重听上一条":"Manager 正在说话",detail:"轻点麦克风即可打断并插话"},
    error:{label:"通话遇到问题",detail:"这一轮没有继续发送"}
  };
  const pathIndex={idle:0,ringing:0,connected:0,listening:0,recording:0,recognizing:1,thinking:2,tool:2,speaking:3,error:0};
  const formatCallTimer=seconds=>String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
  const effectiveState=()=>callState==="error"?"error":recording?"recording":(playing.length||callState==="speaking"?"speaking":callState);
  const syncCallUi=()=>{
    const state=effectiveState(), copy=stateCopy[state]||stateCopy.idle;
    const detail=state==="tool"&&activeToolTitle?activeToolTitle+"，完成后会继续回答":state==="error"?"可重新连接，或挂断后选择其他项目。":copy.detail;
    const currentPath=pathIndex[state]??0;
    main.dataset.state=state;
    status.textContent=state==="speaking"&&replaying?"正在重听上一条":copy.label;
    statusDetail.textContent=detail;
    stateError.textContent=lastError;
    stateError.classList.toggle("hidden",state!=="error"||!lastError);
    retry.classList.toggle("hidden",state!=="error");
    pathSteps.forEach((step,index)=>{step.classList.toggle("is-complete",index<currentPath);step.classList.toggle("is-current",index===currentPath);});
    const canRecord=Boolean(socket&&socket.readyState===1&&(callState==="connected"||callState==="listening"||callState==="speaking"||recording||playing.length>0));
    talk.disabled=!canRecord;
    talk.classList.toggle("recording",recording);
    const isBargeIn=!recording&&(callState==="speaking"||playing.length>0);
    talk.classList.toggle("is-interrupt",isBargeIn);
    talk.setAttribute("aria-label",recording?"发送录音":isBargeIn?"轻点打断 Manager 讲话":state==="error"?"通话遇到问题，请点击重新连接":"开始说话");
    talkLabel.textContent=recording?"轻点发送":isBargeIn?"轻点打断":state==="error"?"暂不可用":state==="thinking"||state==="recognizing"||state==="tool"?"请稍候":"轻点说话";
    replay.disabled=!lastReplyAudio.length||recording||playing.length>0||!(callState==="connected"||callState==="listening");
    newChat.disabled=!(socket&&socket.readyState===1);
    connectionState.textContent=state==="error"?"需要处理":socket?.readyState===1?"通话中":"未连接";
    callTimer.classList.toggle("hidden",!main.classList.contains("in-call"));
    blank.classList.toggle("hidden",!main.classList.contains("in-call"));
    moreBtn.classList.toggle("hidden",!main.classList.contains("in-call"));
  };
  const setStatus=(value,detail="")=>{
    const previous=callState; callState=value;
    if(value==="error"){if(detail)lastError=detail;}else{lastError="";if(value!=="tool")activeToolTitle="";}
    if(value==="speaking"&&previous!=="speaking")currentReplyAudio=[];
    if(value==="listening"&&previous==="speaking"&&currentReplyAudio.length)lastReplyAudio=currentReplyAudio.map(item=>({data:item.data.slice(0),sampleRate:item.sampleRate}));
    syncCallUi();
  };
  const updateProjectLabel=()=>{
    const text=project.selectedOptions?.[0]?.textContent||"Manager 专线";
    if(headerProject)headerProject.textContent=text;
  };
  const projectError=error=>{
    const message=error.message||"项目列表加载失败";
    project.replaceChildren(new Option("项目不可用",""));
    project.disabled=true; call.disabled=true;
    resetCaptions(message); setStatus("error",message);
  };
  const loadProjects=async()=>{
    const response=await fetch("/api/projects",{headers:{authorization:"Bearer "+token}});
    if(!response.ok)throw new Error("项目列表加载失败");
    const data=await response.json(), projects=Array.isArray(data.projects)?data.projects:[];
    project.replaceChildren(...projects.map(item=>{
      const option=document.createElement("option");
      option.value=item.repoId;
      option.textContent=item.branch?item.name+" · "+item.branch:item.name;
      return option;
    }));
    if(!projects.some(item=>item.repoId===repoId))repoId=projects[0]?.repoId||"";
    project.value=repoId;
    if(repoId)localStorage.setItem("ctx-phone-repo",repoId);
    project.disabled=!repoId; call.disabled=!repoId;
    updateProjectLabel();
    resetCaptions(repoId?"呼叫后，双方的完整字幕会显示在这里":"桌面端还没有可呼叫的项目");
  };
  const clearTimeouts=()=>{
    if(dialTimeoutTimer){clearTimeout(dialTimeoutTimer);dialTimeoutTimer=null;}
    if(statusTimeoutTimer){clearTimeout(statusTimeoutTimer);statusTimeoutTimer=null;}
  };
  const clearReconnectTimer=()=>{
    if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
  };
  const cleanupCallResources=()=>{
    clearReconnectTimer();
    clearTimeouts();
    if(timer){clearInterval(timer);timer=null;}
    if(socket){
      const s=socket; socket=null;
      s.onopen=s.onclose=s.onmessage=s.onerror=null;
      try{s.close();}catch{}
    }
    stopCapture();
    stopAudio();
    if(wakeLock){
      const w=wakeLock; wakeLock=null;
      Promise.resolve(w.release?.()).catch(()=>{});
    }
  };
  const stopAudio=()=>{
    playing.forEach(node=>{try{node.stop()}catch{}});
    playing=[]; scheduledAt=audioContext?.currentTime||0; replaying=false; syncCallUi();
  };
  const showCallError=error=>{
    const message=error instanceof Error?error.message:String(error||"通话暂时不可用");
    setRecording(false); stopAudio(); addCaption("notice",message); setStatus("error",message);
  };
  const setRecording=value=>{
    recording=value;
    if(!value)orb.style.setProperty("--level",0);
    syncCallUi();
  };
  const finishTurn=()=>{
    if(!recording)return;
    if(recordedMs<MIN_TURN_MS){addCaption("notice","再说长一点，我才能听清");return;}
    setRecording(false);
    haptic(15);
    socket?.send(JSON.stringify({type:"audio:turn_end"}));
    setStatus("recognizing");
  };
  const toggleRecording=()=>{
    if(!socket||socket.readyState!==1||talk.disabled)return;
    if(recording){finishTurn();return;}
    if(playing.length>0||callState==="speaking"){
      stopAudio();
      haptic([15,40,15]);
    }else{
      haptic(15);
    }
    recordedMs=0; activeAgentCaption=null;
    setRecording(true);
    socket.send(JSON.stringify({type:"audio:turn_start"}));
    setStatus("recording");
  };
  const requestNewChat=()=>{
    if(!socket||socket.readyState!==1||newChat.disabled)return;
    haptic(20);
    socket.send(JSON.stringify({type:"call:new_chat"}));
  };
  const hangup=()=>{
    haptic(30);
    isExplicitHangup=true;
    sessionEpoch++;
    reconnectAttempts=0;
    callSessionId="";
    if(socket?.readyState===1){try{socket.send(JSON.stringify({type:"call:end"}));}catch{}}
    cleanupCallResources();
    setRecording(false);
    liveControls.classList.add("hidden"); readyControls.classList.remove("hidden");
    blank.classList.add("hidden"); moreBtn.classList.add("hidden"); callMenu.classList.add("hidden");
    main.classList.remove("in-call");
    project.disabled=!repoId; call.disabled=!repoId;
    callTimer.textContent="00:00"; connectedAt=0; lastReplyAudio=[]; currentReplyAudio=[]; activeToolTitle="";
    updateProjectLabel();
    setStatus("idle");
    resetCaptions("呼叫后，双方的完整字幕会显示在这里");
  };
  const checkAuthBeforeReconnect=async epoch=>{
    if(epoch!==sessionEpoch||isExplicitHangup)return false;
    const controller=new AbortController();
    const timeoutId=setTimeout(()=>controller.abort(),5000);
    try {
      const response=await fetch("/api/session",{headers:{authorization:"Bearer "+token},signal:controller.signal});
      clearTimeout(timeoutId);
      if(epoch!==sessionEpoch||isExplicitHangup)return false;
      if(response.status===401){
        localStorage.removeItem("ctx-phone-token");
        token="";
        hangup();
        setView(false);
        const authErr=el("authError");
        if(authErr)authErr.textContent="PIN 已失效，请重新输入。";
        return false;
      }
      return true;
    } catch {
      clearTimeout(timeoutId);
      if(epoch!==sessionEpoch||isExplicitHangup)return false;
      return true;
    }
  };
  const scheduleReconnect=async epoch=>{
    if(isExplicitHangup||epoch!==sessionEpoch||reconnectTimer)return;
    const authed=await checkAuthBeforeReconnect(epoch);
    if(!authed||isExplicitHangup||epoch!==sessionEpoch||reconnectTimer)return;
    reconnectAttempts++;
    const delay=Math.min(10000,Math.floor(1500*Math.pow(1.5,reconnectAttempts-1)));
    showCallError("连接已断开，正在重新连接（第 "+reconnectAttempts+" 次）…");
    clearReconnectTimer();
    reconnectTimer=setTimeout(()=>{
      clearReconnectTimer();
      if(isExplicitHangup||epoch!==sessionEpoch)return;
      connect(true).catch(showCallError);
    },delay);
  };
  const retryCall=()=>{
    if(!repoId)return;
    clearReconnectTimer();
    clearTimeouts();
    reconnectAttempts=0;
    isExplicitHangup=false;
    connect(true).catch(showCallError);
  };
  const startCapture=async (epoch,ws)=>{
    let localStream=null, localSource=null, localProcessor=null;
    try {
      localStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
      if(epoch!==sessionEpoch||isExplicitHangup||!socket||socket!==ws||ws.readyState!==1){
        localStream.getTracks().forEach(track=>{try{track.stop();}catch{}});
        return false;
      }
      audioContext ||= new AudioContext();
      if(audioContext.state==="suspended")await audioContext.resume();
      if(epoch!==sessionEpoch||isExplicitHangup||!socket||socket!==ws||ws.readyState!==1){
        localStream.getTracks().forEach(track=>{try{track.stop();}catch{}});
        return false;
      }
      localSource=audioContext.createMediaStreamSource(localStream);
      localProcessor=audioContext.createScriptProcessor(2048,1,1);
      localSource.connect(localProcessor);
      localProcessor.connect(audioContext.destination);
      if(epoch!==sessionEpoch||isExplicitHangup||!socket||socket!==ws||ws.readyState!==1){
        try{localProcessor.disconnect();}catch{}
        try{localSource.disconnect();}catch{}
        localStream.getTracks().forEach(track=>{try{track.stop();}catch{}});
        return false;
      }
      stopCapture();
      stream=localStream;
      source=localSource;
      processor=localProcessor;
      processor.onaudioprocess=event=>{
        if(epoch!==sessionEpoch||isExplicitHangup||!socket||socket!==ws||socket.readyState!==1)return;
        const input=event.inputBuffer.getChannelData(0), ratio=event.inputBuffer.sampleRate/16000, length=Math.floor(input.length/ratio), pcm=new Int16Array(length), frameMs=input.length/event.inputBuffer.sampleRate*1000;
        let sum=0;
        for(let i=0;i<length;i++){
          const from=Math.floor(i*ratio), to=Math.max(from+1,Math.floor((i+1)*ratio));
          let mixed=0;
          for(let j=from;j<to&&j<input.length;j++)mixed+=input[j];
          const sample=Math.max(-1,Math.min(1,mixed/(to-from)));
          pcm[i]=sample<0?sample*32768:sample*32767;
        }
        for(let i=0;i<input.length;i++)sum+=input[i]*input[i];
        const level=Math.sqrt(sum/input.length);
        orb.style.setProperty("--level",recording?Math.min(1,level*18):0);
        if(!recording||isMuted)return;
        recordedMs+=frameMs; socket.send(pcm.buffer);
        if(recordedMs>=MAX_TURN_MS)finishTurn();
      };
      return true;
    } catch(error) {
      try{localProcessor?.disconnect();}catch{}
      try{localSource?.disconnect();}catch{}
      localStream?.getTracks().forEach(track=>{try{track.stop();}catch{}});
      if(epoch===sessionEpoch&&!isExplicitHangup&&socket===ws&&ws.readyState===1){
        throw error;
      }
      return false;
    }
  };
  const stopCapture=()=>{
    try{processor?.disconnect();}catch{}
    try{source?.disconnect();}catch{}
    if(stream){stream.getTracks().forEach(track=>{try{track.stop();}catch{}});}
    processor=source=stream=null; recordedMs=0; setRecording(false);
  };
  const queuePcmChunk=(item,capture=true)=>{
    if(!audioContext||!item.data.byteLength)return;
    if(capture)currentReplyAudio.push({data:item.data.slice(0),sampleRate:item.sampleRate});
    const view=new DataView(item.data), samples=new Float32Array(Math.floor(item.data.byteLength/2));
    for(let i=0;i<samples.length;i++){
      const value=view.getInt16(i*2,true);
      samples[i]=value<0?value/32768:value/32767;
    }
    const buffer=audioContext.createBuffer(1,samples.length,item.sampleRate);
    buffer.copyToChannel(samples,0);
    const node=audioContext.createBufferSource(); node.buffer=buffer; node.connect(audioContext.destination);
    const now=audioContext.currentTime; scheduledAt=Math.max(now+0.02,scheduledAt);
    node.start(scheduledAt); scheduledAt+=buffer.duration;
    playing.push(node); syncCallUi();
    node.onended=()=>{
      playing=playing.filter(value=>value!==node);
      if(!playing.length)replaying=false;
      syncCallUi();
    };
  };
  const playPcmChunk=arrayBuffer=>queuePcmChunk({data:arrayBuffer,sampleRate:playbackSampleRate});
  const replayLastReply=()=>{
    if(replay.disabled||!lastReplyAudio.length)return;
    scheduledAt=audioContext?.currentTime||0; replaying=true;
    lastReplyAudio.forEach(item=>queuePcmChunk(item,false));
    haptic(15);
    syncCallUi();
  };
  const toggleMute=()=>{
    isMuted=!isMuted;
    muteBtn.classList.toggle("is-muted",isMuted);
    muteBtn.querySelector(".icon-unmuted").classList.toggle("hidden",isMuted);
    muteBtn.querySelector(".icon-muted").classList.toggle("hidden",!isMuted);
    muteLabel.textContent=isMuted?"已静音":"静音";
    if(stream)stream.getAudioTracks().forEach(track=>{track.enabled=!isMuted;});
    haptic(15);
  };
  const connect=async(isReconnect=false)=>{
    if(!repoId)throw new Error("请先选择项目");
    if(window.isSecureContext===false)throw new Error("当前局域网地址使用 HTTP，浏览器无法访问麦克风。语音通话需要受信任的 HTTPS 地址。");
    isExplicitHangup=false;
    const currentEpoch=++sessionEpoch;
    cleanupCallResources();

    project.disabled=true; call.disabled=true; lastError=""; activeToolTitle="";
    audioContext ||= new AudioContext();
    if(audioContext.state==="suspended")await audioContext.resume();
    if(currentEpoch!==sessionEpoch||isExplicitHangup)return;

    const proto=location.protocol==="https:"?"wss":"ws";
    callSessionId ||= globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+"-"+Math.random().toString(36).slice(2);
    const ws=new WebSocket(proto+"://"+location.host+"/ws/call?token="+encodeURIComponent(token)+"&callSessionId="+encodeURIComponent(callSessionId));
    socket=ws;
    ws.binaryType="arraybuffer"; setStatus("ringing");

    dialTimeoutTimer=setTimeout(()=>{
      if(currentEpoch!==sessionEpoch||isExplicitHangup)return;
      if(ws.readyState!==1){
        showCallError("连接已断开，正在重新连接…");
        try{ws.close();}catch{}
      }
    },DIAL_TIMEOUT_MS);

    ws.onopen=async()=>{
      if(currentEpoch!==sessionEpoch||isExplicitHangup||socket!==ws){
        try{ws.close();}catch{}
        return;
      }
      clearTimeouts();
      try {
        const ok=await startCapture(currentEpoch,ws);
        if(!ok||currentEpoch!==sessionEpoch||isExplicitHangup||socket!==ws||ws.readyState!==1){
          try{ws.close();}catch{}
          return;
        }
        ws.send(JSON.stringify({type:"call:start",repoId}));
        lastServerMessageAt=Date.now();

        statusTimeoutTimer=setTimeout(()=>{
          if(currentEpoch!==sessionEpoch||isExplicitHangup||socket!==ws)return;
          if(callState==="ringing"){
            showCallError("连接已断开，正在重新连接…");
            try{ws.close();}catch{}
          }
        },STATUS_TIMEOUT_MS);

        if(!isReconnect||!connectedAt)connectedAt=Date.now();

        readyControls.classList.add("hidden"); liveControls.classList.remove("hidden");
        blank.classList.remove("hidden"); moreBtn.classList.remove("hidden");
        main.classList.add("in-call");
        updateProjectLabel();
        if(!isReconnect){
          resetCaptions("正在建立安全通话…");
          callTimer.textContent="00:00";
        }
        if(!timer){
          timer=setInterval(()=>{
            if(currentEpoch!==sessionEpoch||isExplicitHangup||socket!==ws)return;
            const seconds=Math.floor((Date.now()-connectedAt)/1000);
            callTimer.textContent=formatCallTimer(seconds);
            status.dataset.time=String(seconds);
            if(seconds%10===0&&socket?.readyState===1)socket.send(JSON.stringify({type:"call:ping"}));
            if(lastServerMessageAt>0&&Date.now()-lastServerMessageAt>CLIENT_HEARTBEAT_TIMEOUT_MS&&socket?.readyState===1){
              try{socket.close();}catch{}
            }
          },1000);
        }
        try{
          const lock=await navigator.wakeLock?.request("screen");
          if(currentEpoch===sessionEpoch&&!isExplicitHangup&&socket===ws&&ws.readyState===1){
            if(wakeLock&&wakeLock!==lock)Promise.resolve(wakeLock.release?.()).catch(()=>{});
            wakeLock=lock;
          }else{
            Promise.resolve(lock?.release?.()).catch(()=>{});
          }
        }catch{}
        haptic(25);
        syncCallUi();
      } catch(error) {
        if(currentEpoch!==sessionEpoch||isExplicitHangup||socket!==ws)return;
        showCallError(error);
        try{ws.close();}catch{}
        project.disabled=!repoId; call.disabled=!repoId;
      }
    };
    ws.onmessage=event=>{
      if(currentEpoch!==sessionEpoch||isExplicitHangup)return;
      lastServerMessageAt=Date.now();
      try {
        if(event.data instanceof ArrayBuffer){playPcmChunk(event.data);return;}
        if(typeof event.data!=="string")return;
        const msg=JSON.parse(event.data);
        if(msg.type==="call:pong")return;
        if(msg.type==="call:status"){
          if(statusTimeoutTimer){clearTimeout(statusTimeoutTimer);statusTimeoutTimer=null;}
          if(msg.state==="connected"||msg.state==="listening"){
            reconnectAttempts=0;
          }
          activeToolTitle=msg.state==="tool"?String(msg.tool||msg.detail||"工具"):"";
          setStatus(msg.state,msg.message);
        }
        if(msg.type==="transcript:user"&&msg.isFinal)addCaption("user",msg.text);
        if(msg.type==="transcript:agent")addCaption("manager",msg.textChunk,true);
        if(msg.type==="audio:start"&&Number.isFinite(msg.sampleRate)&&msg.sampleRate>0)playbackSampleRate=msg.sampleRate;
        if(msg.type==="call:interrupted")stopAudio();
        if(msg.type==="call:error")showCallError(msg.message);
        if(msg.type==="call:new_chat"&&msg.ok){
          stopAudio(); lastReplyAudio=[]; currentReplyAudio=[]; activeAgentCaption=null;
          addCaption("notice","已开启新对话，Manager 将忘记本次通话内容");
          haptic(20);
          syncCallUi();
        }
      } catch(error) { showCallError(error); }
    };
    ws.onerror=()=>{
      if(currentEpoch!==sessionEpoch||isExplicitHangup)return;
    };
    ws.onclose=()=>{
      if(currentEpoch!==sessionEpoch||isExplicitHangup||(socket&&socket!==ws))return;
      const retryEpoch=++sessionEpoch;
      clearTimeouts();
      if(timer){clearInterval(timer);timer=null;}
      stopCapture();
      if(wakeLock){const w=wakeLock; wakeLock=null; Promise.resolve(w.release?.()).catch(()=>{});}
      if(recording){
        setRecording(false);
        addCaption("notice","网络连接中断，当前录音已取消");
      }
      if(playing.length>0||callState==="speaking"){
        stopAudio();
        addCaption("notice","网络连接中断，Manager 回答已暂停，正在重新连接…");
      }
      scheduleReconnect(retryEpoch);
    };
  };

  const handleResume=async()=>{
    if(isExplicitHangup||main.dataset.state==="idle")return;
    const resumeEpoch=sessionEpoch;
    const currentWs=socket;
    try{
      if(audioContext&&audioContext.state==="suspended")await audioContext.resume();
    }catch{}
    if(resumeEpoch!==sessionEpoch||isExplicitHangup)return;
    if(!socket||socket.readyState===3){
      retryCall();
      return;
    }
    if(socket!==currentWs||socket.readyState!==1)return;
    try{
      if(!wakeLock&&navigator.wakeLock){
        const lock=await navigator.wakeLock.request("screen");
        if(resumeEpoch===sessionEpoch&&!isExplicitHangup&&socket===currentWs&&socket.readyState===1){
          wakeLock=lock;
        }else{
          Promise.resolve(lock?.release?.()).catch(()=>{});
        }
      }
    }catch{}
    if(resumeEpoch!==sessionEpoch||isExplicitHangup||!socket||socket!==currentWs)return;
    if(socket.readyState===3){
      retryCall();
      return;
    }
    if(socket.readyState!==1)return;
    if(lastServerMessageAt>0&&Date.now()-lastServerMessageAt>CLIENT_HEARTBEAT_TIMEOUT_MS){
      retryCall();
    }else{
      try{socket.send(JSON.stringify({type:"call:ping"}));}catch{}
    }
  };
  window.addEventListener("online",handleResume);
  document.addEventListener("visibilitychange",()=>{
    if(document.visibilityState==="visible")handleResume();
  });

  el("authForm").onsubmit=async event=>{
    event.preventDefault(); el("authError").textContent="";
    try {
      const response=await fetch("/api/auth",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin:el("pin").value})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||"验证失败");
      token=data.token; localStorage.setItem("ctx-phone-token",token);
      setView(true); await loadProjects().catch(projectError);
    } catch(error) { el("authError").textContent=error.message; }
  };
  project.onchange=()=>{
    repoId=project.value; localStorage.setItem("ctx-phone-repo",repoId);
    lastError=""; updateProjectLabel(); setStatus("idle");
    resetCaptions("呼叫后，双方的完整字幕会显示在这里");
  };
  call.onclick=()=>connect(false).catch(error=>{project.disabled=!repoId; call.disabled=!repoId; showCallError(error);});
  talk.onclick=toggleRecording;
  replay.onclick=replayLastReply;
  muteBtn.onclick=toggleMute;
  newChat.onclick=()=>{ callMenu.classList.add("hidden"); requestNewChat(); };
  moreBtn.onclick=()=>callMenu.classList.remove("hidden");
  closeMenuBtn.onclick=()=>callMenu.classList.add("hidden");
  menuReconnectBtn.onclick=()=>{ callMenu.classList.add("hidden"); retryCall(); };
  callMenu.onclick=event=>{ if(event.target===callMenu)callMenu.classList.add("hidden"); };
  retry.onclick=retryCall;
  el("hang").onclick=hangup;
  blank.onclick=()=>{ oled.classList.remove("hidden"); haptic(20); };
  oled.onclick=()=>{ oled.classList.add("hidden"); haptic(15); };

  syncCallUi();
  fetch("/api/session",{headers:{authorization:"Bearer "+token}}).then(async response=>{
    if(response.ok){setView(true);await loadProjects().catch(projectError);}else setView(false);
  }).catch(()=>setView(false));
  navigator.serviceWorker?.register("/sw.js").catch(()=>{});
})();
</script>
</body></html>`;
