export const PHONE_PWA_MANIFEST = JSON.stringify({
  name: "Manager",
  short_name: "Manager",
  start_url: "/",
  display: "standalone",
  background_color: "#1c1d1f",
  theme_color: "#202124",
  icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }],
});

export const PHONE_PWA_SERVICE_WORKER = `
const CACHE = "ctx-manager-phone-v9";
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
  <meta name="theme-color" content="#202124">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <link rel="manifest" href="/manifest.json">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Manager 专线</title>
  <style>
    :root {
      color-scheme: dark;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
      --phone-surface-main: #1c1d1f;
      --phone-surface-subtle: #282a2d;
      --phone-surface-hover: #323437;
      --phone-surface-selected: #3a3c40;
      --phone-surface-raised: #242629;
      --phone-surface-inset: #1f2022;
      --phone-surface-inverse: #f6f6f6;
      --phone-text-primary: #f1f1f1;
      --phone-text-secondary: #c3c4c6;
      --phone-text-muted: #96989c;
      --phone-text-faint: #707277;
      --phone-text-inverse: #1c1d1f;
      --phone-border-subtle: #393b3f;
      --phone-border-strong: #505258;
      --phone-focus: #aeb5c2;
      --phone-accent: #8fa3ff;
      --phone-accent-text: #aebcff;
      --phone-accent-soft: color-mix(in srgb, var(--phone-accent) 14%, transparent);
      --phone-success: #71c99d;
      --phone-warning: #e6b66c;
      --phone-warning-soft: #3d2d1e;
      --phone-danger: #ef8b86;
      --phone-danger-soft: #402525;
      --phone-shadow: 0 18px 40px rgba(0, 0, 0, .26);
      --phone-shadow-control: 0 8px 22px rgba(0, 0, 0, .3);
      --phone-duration-fast: 120ms;
      --phone-duration-normal: 180ms;
      --phone-ease-out: cubic-bezier(.16, 1, .3, 1);
      background: var(--phone-surface-main);
      color: var(--phone-text-primary);
    }
    * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
    body { margin:0; min-height:100dvh; overflow:hidden; background:var(--phone-surface-main); }
    button,input,select { font:inherit; }
    button { color:inherit; }
    button:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid var(--phone-focus); outline-offset:3px; }
    main { min-height:100dvh; padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom)); display:grid; grid-template-rows:auto minmax(0,1fr) auto; gap:12px; }
    .top { display:flex; align-items:center; justify-content:space-between; min-height:36px; gap:12px; }
    .secure { min-width:0; display:flex; align-items:center; gap:7px; color:var(--phone-text-secondary); font-size:12px; letter-spacing:.04em; }
    .secure > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .secure i { flex:0 0 auto; width:7px; height:7px; border-radius:50%; background:var(--phone-success); }
    .connection-state { color:var(--phone-text-faint); letter-spacing:0; }
    .top-actions { display:flex; align-items:center; gap:8px; flex:0 0 auto; }
    .call-timer { color:var(--phone-text-muted); font-variant-numeric:tabular-nums; font-size:11px; letter-spacing:.06em; }
    .blank { border:1px solid var(--phone-border-subtle); background:var(--phone-surface-subtle); width:34px; height:34px; border-radius:var(--phone-radius-control, 9px); display:grid; place-items:center; color:var(--phone-text-secondary); }
    .blank:active { background:var(--phone-surface-hover); transform:translateY(1px); }
    .stage { min-height:0; display:grid; place-items:center; align-content:center; gap:18px; text-align:center; }
    #callStage { place-items:stretch; align-content:start; gap:12px; padding:10px 0 6px; overflow-y:auto; overscroll-behavior:contain; }
    .identity { display:grid; justify-items:center; gap:5px; }
    .identity strong { font-size:28px; letter-spacing:-.035em; font-weight:680; }
    .identity-subtitle { color:var(--phone-text-muted); font-size:12px; }
    .project-picker { width:min(360px,100%); display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:10px; margin:0 auto; color:var(--phone-text-muted); font-size:12px; }
    .project-picker select { min-width:0; width:100%; border:1px solid var(--phone-border-strong); border-radius:9px; padding:9px 32px 9px 11px; background:var(--phone-surface-inset); color:var(--phone-text-primary); outline:none; text-overflow:ellipsis; }
    .project-picker select:focus-visible { border-color:var(--phone-focus); box-shadow:0 0 0 3px color-mix(in srgb, var(--phone-focus) 18%, transparent); }
    .project-picker select:disabled { opacity:.6; }
    main.in-call .project-picker { display:none; }
    .state-panel { width:min(360px,100%); margin:0 auto; border:1px solid var(--phone-border-subtle); border-radius:14px; padding:12px 13px 11px; background:var(--phone-surface-raised); text-align:left; box-shadow:var(--phone-shadow); }
    .state-row { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:start; gap:10px; }
    .status-mark { width:8px; height:8px; margin-top:5px; border-radius:50%; background:var(--phone-text-faint); transition:background var(--phone-duration-normal) var(--phone-ease-out), box-shadow var(--phone-duration-normal) var(--phone-ease-out); }
    .state-copy { min-width:0; }
    .state-copy strong { display:block; color:var(--phone-text-primary); font-size:14px; font-weight:620; line-height:1.25; }
    .state-copy span { display:block; margin-top:3px; color:var(--phone-text-muted); font-size:12px; line-height:1.4; overflow-wrap:anywhere; }
    .state-action { min-height:30px; border:1px solid var(--phone-border-strong); border-radius:8px; padding:5px 8px; background:transparent; color:var(--phone-text-secondary); font-size:12px; white-space:nowrap; }
    .state-action:active { background:var(--phone-surface-hover); transform:translateY(1px); }
    .state-error { margin:10px 0 0 18px; padding-top:9px; border-top:1px solid color-mix(in srgb, var(--phone-danger) 28%, transparent); color:var(--phone-danger); font-size:12px; line-height:1.45; overflow-wrap:anywhere; }
    .state-path { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); gap:5px; margin-top:12px; padding-top:10px; border-top:1px solid var(--phone-border-subtle); }
    .path-step { display:grid; justify-items:start; gap:5px; color:var(--phone-text-faint); font-size:10px; line-height:1; }
    .path-step::before { content:""; width:100%; height:3px; border-radius:var(--phone-radius-pill, 999px); background:var(--phone-border-subtle); transition:background var(--phone-duration-normal) var(--phone-ease-out); }
    .path-step.is-complete::before { background:var(--phone-accent); }
    .path-step.is-current { color:var(--phone-text-secondary); font-weight:620; }
    .path-step.is-current::before { background:var(--phone-accent-text); }
    main[data-state="listening"] .status-mark,main[data-state="connected"] .status-mark { background:var(--phone-success); }
    main[data-state="recording"] .status-mark { background:var(--phone-warning); box-shadow:0 0 0 5px color-mix(in srgb, var(--phone-warning) 15%, transparent); }
    main[data-state="recognizing"] .status-mark,main[data-state="thinking"] .status-mark,main[data-state="tool"] .status-mark,main[data-state="speaking"] .status-mark { background:var(--phone-accent); box-shadow:0 0 0 5px var(--phone-accent-soft); }
    main[data-state="tool"] .status-mark { animation:status-pulse 1.4s var(--phone-ease-out) infinite; }
    main[data-state="error"] .status-mark { background:var(--phone-danger); box-shadow:0 0 0 5px color-mix(in srgb, var(--phone-danger) 14%, transparent); }
    main[data-state="error"] .state-panel { border-color:color-mix(in srgb, var(--phone-danger) 52%, var(--phone-border-subtle)); background:var(--phone-danger-soft); }
    main[data-state="error"] .path-step::before { background:color-mix(in srgb, var(--phone-danger) 30%, var(--phone-border-subtle)); }
    @keyframes status-pulse { 0%,100% { box-shadow:0 0 0 4px var(--phone-accent-soft); } 50% { box-shadow:0 0 0 7px color-mix(in srgb, var(--phone-accent) 7%, transparent); } }
    .orb { position:relative; width:118px; height:118px; margin:0 auto; display:grid; place-items:center; }
    .orb::before,.orb::after { content:""; position:absolute; inset:14px; border:1px solid var(--phone-border-subtle); border-radius:50%; transform:scale(calc(1 + var(--level,0) * .18)); transition:transform 90ms linear,border-color var(--phone-duration-normal) var(--phone-ease-out); }
    .orb::after { inset:0; border-color:color-mix(in srgb, var(--phone-border-subtle) 56%, transparent); transform:scale(calc(1 + var(--level,0) * .1)); }
    .portrait { width:76px; height:76px; border-radius:50%; background:var(--phone-surface-subtle); border:1px solid var(--phone-border-strong); display:grid; place-items:center; color:var(--phone-text-primary); font-size:30px; font-weight:400; box-shadow:var(--phone-shadow); }
    main[data-state="listening"] .orb::before { border-color:color-mix(in srgb, var(--phone-success) 60%, transparent); }
    main[data-state="recording"] .orb::before { border-color:color-mix(in srgb, var(--phone-warning) 72%, transparent); }
    main[data-state="recognizing"] .orb::before,main[data-state="thinking"] .orb::before,main[data-state="tool"] .orb::before { border-color:color-mix(in srgb, var(--phone-accent) 60%, transparent); }
    main[data-state="speaking"] .orb::before { border-color:color-mix(in srgb, var(--phone-accent) 62%, transparent); animation:speak-ring 1.8s var(--phone-ease-out) infinite; }
    main[data-state="speaking"] .orb::after { border-color:color-mix(in srgb, var(--phone-accent) 28%, transparent); animation:speak-ring 1.8s .45s var(--phone-ease-out) infinite; }
    main[data-state="error"] .orb::before { border-color:color-mix(in srgb, var(--phone-danger) 65%, transparent); }
    @keyframes speak-ring { 0%,100% { transform:scale(.96); opacity:.45; } 55% { transform:scale(1.08); opacity:1; } }
    .transcript { width:min(360px,100%); min-height:108px; max-height:min(24dvh,218px); display:grid; grid-template-rows:auto minmax(0,1fr); overflow:hidden; border:1px solid var(--phone-border-subtle); border-radius:12px; background:var(--phone-surface-inset); text-align:left; }
    .transcript-head { display:flex; align-items:center; justify-content:space-between; gap:12px; border-bottom:1px solid var(--phone-border-subtle); padding:9px 11px 8px 13px; color:var(--phone-text-muted); font-size:11px; font-weight:620; letter-spacing:.05em; text-transform:uppercase; }
    .replay { display:flex; align-items:center; gap:6px; min-height:28px; border:0; border-radius:8px; padding:4px 7px; background:transparent; color:var(--phone-text-secondary); font-size:12px; font-weight:540; letter-spacing:0; text-transform:none; }
    .replay:disabled { color:var(--phone-text-faint); }
    .replay:not(:disabled):active { background:var(--phone-surface-hover); transform:translateY(1px); }
    .replay svg { width:13px; height:13px; fill:currentColor; }
    .captions { min-height:0; overflow-y:auto; padding:4px 13px 10px; scroll-behavior:smooth; }
    .caption { padding:9px 0 8px; border-bottom:1px solid var(--phone-border-subtle); }
    .caption:last-child { border-bottom:0; }
    .caption span { display:block; margin-bottom:4px; color:var(--phone-text-muted); font-size:11px; font-weight:620; }
    .caption[data-speaker="manager"] span { color:var(--phone-accent-text); }
    .caption[data-speaker="notice"] span { color:var(--phone-warning); }
    .caption p { margin:0; color:var(--phone-text-secondary); font-size:14px; line-height:1.5; white-space:pre-wrap; overflow-wrap:anywhere; }
    .caption-empty { margin:13px 0 2px; color:var(--phone-text-muted); font-size:13px; line-height:1.5; }
    .controls { display:flex; justify-content:center; align-items:flex-start; gap:18px; padding-top:4px; }
    .control { display:grid; justify-items:center; gap:8px; min-width:78px; }
    .round { border:0; width:62px; height:62px; border-radius:50%; display:grid; place-items:center; box-shadow:var(--phone-shadow-control); transition:transform var(--phone-duration-normal) var(--phone-ease-out),filter var(--phone-duration-normal) var(--phone-ease-out),opacity var(--phone-duration-normal) var(--phone-ease-out); }
    .round:active { transform:scale(.94); }
    .round:disabled { opacity:.28; filter:saturate(.35); }
    .round:disabled:active { transform:none; }
    .call { width:70px; height:70px; background:var(--phone-surface-inverse); color:var(--phone-text-inverse); }
    .talk { width:70px; height:70px; background:var(--phone-surface-inverse); color:var(--phone-text-inverse); }
    .talk.recording { background:var(--phone-warning); color:var(--phone-text-inverse); box-shadow:0 0 0 8px color-mix(in srgb, var(--phone-warning) 16%, transparent),var(--phone-shadow-control); }
    .talk.recording svg { transform:scale(.72); }
    .hang { background:var(--phone-danger); color:var(--phone-text-inverse); transform:rotate(135deg); }
    .hang:active { transform:rotate(135deg) scale(.94); }
    .new-chat { background:var(--phone-surface-selected); color:var(--phone-text-secondary); }
    .round svg { width:27px; height:27px; fill:currentColor; }
    .call-label { max-width:92px; color:var(--phone-text-secondary); font-size:12px; line-height:1.35; }
    .pin { width:min(340px,100%); display:grid; gap:12px; }
    .pin input,.pin select { width:100%; border:1px solid var(--phone-border-strong); border-radius:9px; padding:13px 14px; background:var(--phone-surface-inset); color:var(--phone-text-primary); outline:none; }
    .pin input { text-align:center; letter-spacing:.35em; font-size:22px; }
    .pin button { min-height:44px; border:0; border-radius:9px; padding:12px 16px; background:var(--phone-surface-inverse); color:var(--phone-text-inverse); font-weight:620; }
    .error { color:var(--phone-danger); font-size:13px; min-height:20px; }
    .hidden { display:none !important; }
    .oled { position:fixed; inset:0; z-index:50; background:#000; }
    .oled button { position:absolute; inset:0; width:100%; border:0; background:#000; color:#060606; font-size:11px; }
    @media (max-height:720px) {
      main { gap:8px; }
      #callStage { gap:8px; padding-top:4px; }
      .identity strong { font-size:24px; }
      .state-panel { padding:10px 11px 9px; }
      .orb { width:96px; height:96px; }
      .portrait { width:64px; height:64px; font-size:26px; }
      .transcript { max-height:22dvh; }
      .caption { padding:7px 0 6px; }
      .controls { gap:12px; }
      .round { width:56px; height:56px; }
      .call,.talk { width:62px; height:62px; }
    }
    @media (max-width:360px) {
      main { padding-inline:13px; }
      .controls { gap:8px; }
      .control { min-width:70px; }
    }
    @media (prefers-reduced-motion:reduce) { * { animation:none !important; scroll-behavior:auto !important; transition:none !important; } }
  </style>
</head>
<body>
<main>
  <div class="top"><span class="secure"><i></i><span>加密专线</span><span id="connectionState" class="connection-state">未连接</span></span><div class="top-actions"><span id="callTimer" class="call-timer hidden" aria-label="通话时长">00:00</span><button id="blank" class="blank hidden" aria-label="防误触黑屏">◐</button></div></div>
  <section id="auth" class="stage">
    <div class="identity"><strong>Manager 专线</strong><span>输入桌面端显示的六位 PIN</span></div>
    <form class="pin" id="authForm"><input id="pin" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" placeholder="••••••" required><button>验证身份</button><div id="authError" class="error"></div></form>
  </section>
  <section id="callStage" class="stage hidden">
    <div class="identity"><strong>Manager</strong><span class="identity-subtitle">语音项目更新</span></div>
    <label class="project-picker"><span>项目</span><select id="project" aria-label="选择要呼叫的项目" disabled><option>正在加载项目…</option></select></label>
    <section id="statePanel" class="state-panel" role="status" aria-live="polite" aria-atomic="true">
      <div class="state-row"><i class="status-mark" aria-hidden="true"></i><div class="state-copy"><strong id="status">准备呼叫</strong><span id="statusDetail">选择项目后，轻点呼叫</span></div><button id="retry" class="state-action hidden" type="button">重新连接</button></div>
      <div id="stateError" class="state-error hidden" role="alert"></div>
      <div class="state-path" aria-hidden="true"><span class="path-step" data-path="listen">听取</span><span class="path-step" data-path="recognize">识别</span><span class="path-step" data-path="think">处理</span><span class="path-step" data-path="reply">回复</span></div>
    </section>
    <div id="orb" class="orb"><div class="portrait">M</div></div>
    <section id="transcript" class="transcript" role="log" aria-live="polite" aria-label="通话字幕">
      <header class="transcript-head"><span>通话字幕</span><button id="replay" class="replay" type="button" aria-label="重听 Manager 上一条语音" disabled><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>重听</button></header>
      <div id="captions" class="captions"><p id="captionEmpty" class="caption-empty">通话内容会完整显示在这里</p></div>
    </section>
  </section>
  <div id="readyControls" class="controls hidden"><div class="control"><button id="call" class="round call" aria-label="呼叫 Manager" disabled><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg></button><div class="call-label">呼叫 Manager</div></div></div>
  <div id="liveControls" class="controls hidden"><div class="control"><button id="talk" class="round talk" aria-label="开始说话" disabled><svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z"/></svg></button><div id="talkLabel" class="call-label">轻点说话</div></div><div class="control"><button id="newChat" class="round new-chat" aria-label="开始新对话" disabled><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.6 11.1h-2.5v2.5a1.1 1.1 0 1 1-2.2 0v-2.5H9.4a1.1 1.1 0 0 1 0-2.2h2.5V8.4a1.1 1.1 0 0 1 2.2 0v2.5h2.5a1.1 1.1 0 0 1 0 2.2Z"/></svg></button><div class="call-label">新对话</div></div><div class="control"><button id="hang" class="round hang" aria-label="挂断"><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg></button><div class="call-label">挂断</div></div></div>
</main>
<div id="oled" class="oled hidden"><button aria-label="退出防误触模式">通话保持中，轻点返回</button></div>
<script>
(() => {
  const el = id => document.getElementById(id);
  const main=document.querySelector("main"), auth=el("auth"), callStage=el("callStage"), readyControls=el("readyControls"), liveControls=el("liveControls"), status=el("status"), statusDetail=el("statusDetail"), stateError=el("stateError"), retry=el("retry"), connectionState=el("connectionState"), callTimer=el("callTimer"), pathSteps=[...document.querySelectorAll(".path-step")], captions=el("captions"), orb=el("orb"), blank=el("blank"), oled=el("oled"), project=el("project"), call=el("call"), talk=el("talk"), talkLabel=el("talkLabel"), replay=el("replay"), newChat=el("newChat");
  let token=localStorage.getItem("ctx-phone-token")||"", socket=null, stream=null, audioContext=null, processor=null, source=null, recording=false, recordedMs=0, timer=null, connectedAt=0, wakeLock=null, scheduledAt=0, playing=[], playbackSampleRate=24000, callState="idle", replaying=false, currentReplyAudio=[], lastReplyAudio=[], activeAgentCaption=null, activeToolTitle="", lastError="";
  const MIN_TURN_MS=350,MAX_TURN_MS=120000;
  const queryRepoId=new URLSearchParams(location.search).get("repoId"); if(queryRepoId)localStorage.setItem("ctx-phone-repo",queryRepoId); let repoId=queryRepoId||localStorage.getItem("ctx-phone-repo")||"";
  const setView = authed => { auth.classList.toggle("hidden",authed); callStage.classList.toggle("hidden",!authed); readyControls.classList.toggle("hidden",!authed); };
  const resetCaptions=message=>{captions.replaceChildren(); const empty=document.createElement("p"); empty.className="caption-empty"; empty.textContent=message; captions.append(empty); activeAgentCaption=null;};
  const addCaption=(speaker,text,append=false)=>{ let row=append?activeAgentCaption:null; if(!row){if(captions.firstElementChild?.classList.contains("caption-empty"))captions.replaceChildren(); row=document.createElement("article"); row.className="caption"; row.dataset.speaker=speaker; const label=document.createElement("span"), body=document.createElement("p"); label.textContent=speaker==="manager"?"Manager":speaker==="user"?"你":"提示"; row.append(label,body); captions.append(row); if(speaker==="manager")activeAgentCaption=row; else activeAgentCaption=null;} const body=row.querySelector("p"); body.textContent=append?body.textContent+text:text; requestAnimationFrame(()=>{captions.scrollTop=captions.scrollHeight;});};
  const stateCopy={idle:{label:"准备呼叫",detail:"选择项目后，轻点呼叫"},ringing:{label:"正在连接",detail:"正在建立安全通话"},connected:{label:"已接通",detail:"可以开始说话"},listening:{label:"正在听你说",detail:"轻点麦克风开始一轮提问"},recording:{label:"正在录音",detail:"说完后再次轻点，发送给 Manager"},recognizing:{label:"正在识别",detail:"正在把你的话整理成文字"},thinking:{label:"Manager 正在思考",detail:"正在理解问题并准备回答"},tool:{label:"Manager 正在查资料",detail:"正在调用工具，完成后会继续回答"},speaking:{label:replaying?"正在重听上一条":"Manager 正在说话",detail:"请先听完这一段，随后即可继续提问"},error:{label:"通话遇到问题",detail:"这一轮没有继续发送"}};
  const pathIndex={idle:0,ringing:0,connected:0,listening:0,recording:0,recognizing:1,thinking:2,tool:2,speaking:3,error:0};
  const formatCallTimer=seconds=>String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
  const effectiveState=()=>callState==="error"?"error":recording?"recording":(playing.length||callState==="speaking"?"speaking":callState);
  const syncCallUi=()=>{const state=effectiveState(), copy=stateCopy[state]||stateCopy.idle, detail=state==="tool"&&activeToolTitle?"正在运行 "+activeToolTitle+"，完成后会继续回答":state==="error"?"可重新连接，或挂断后选择其他项目。":copy.detail, currentPath=pathIndex[state]??0; main.dataset.state=state; status.textContent=state==="speaking"&&replaying?"正在重听上一条":copy.label; statusDetail.textContent=detail; stateError.textContent=lastError; stateError.classList.toggle("hidden",state!=="error"||!lastError); retry.classList.toggle("hidden",state!=="error"); pathSteps.forEach((step,index)=>{step.classList.toggle("is-complete",index<currentPath);step.classList.toggle("is-current",index===currentPath);}); const canRecord=Boolean(socket&&socket.readyState===1&&(callState==="connected"||callState==="listening"||recording)&&!playing.length); talk.disabled=!canRecord; talk.classList.toggle("recording",recording); talk.setAttribute("aria-label",recording?"发送录音":state==="speaking"?"Manager 正在说话，请等待":state==="error"?"通话遇到问题，请点击重新连接":"开始说话"); talkLabel.textContent=recording?"轻点发送":state==="speaking"?"请先听完":state==="error"?"暂不可用":state==="thinking"||state==="recognizing"||state==="tool"?"请稍候":"轻点说话"; replay.disabled=!lastReplyAudio.length||recording||playing.length>0||!(callState==="connected"||callState==="listening"); newChat.disabled=!(socket&&socket.readyState===1); connectionState.textContent=state==="error"?"需要处理":socket?.readyState===1?"通话中":"未连接"; callTimer.classList.toggle("hidden",!main.classList.contains("in-call"));};
  const setStatus=(value,detail="")=>{const previous=callState; callState=value; if(value==="error"){if(detail)lastError=detail;}else{lastError="";if(value!=="tool")activeToolTitle="";} if(value==="speaking"&&previous!=="speaking")currentReplyAudio=[]; if(value==="listening"&&previous==="speaking"&&currentReplyAudio.length)lastReplyAudio=currentReplyAudio.map(item=>({data:item.data.slice(0),sampleRate:item.sampleRate})); syncCallUi();};
  const projectError=error=>{const message=error.message||"项目列表加载失败"; project.replaceChildren(new Option("项目不可用","")); project.disabled=true; call.disabled=true; resetCaptions(message); setStatus("error",message);};
  const loadProjects=async()=>{ const response=await fetch("/api/projects",{headers:{authorization:"Bearer "+token}}); if(!response.ok)throw new Error("项目列表加载失败"); const data=await response.json(), projects=Array.isArray(data.projects)?data.projects:[]; project.replaceChildren(...projects.map(item=>{const option=document.createElement("option"); option.value=item.repoId; option.textContent=item.branch?item.name+" · "+item.branch:item.name; return option;})); if(!projects.some(item=>item.repoId===repoId))repoId=projects[0]?.repoId||""; project.value=repoId; if(repoId)localStorage.setItem("ctx-phone-repo",repoId); project.disabled=!repoId; call.disabled=!repoId; resetCaptions(repoId?"呼叫后，双方的完整字幕会显示在这里":"桌面端还没有可呼叫的项目"); };
  const stopAudio = () => { playing.forEach(node=>{try{node.stop()}catch{}}); playing=[]; scheduledAt=audioContext?.currentTime||0; replaying=false; syncCallUi(); };
  const showCallError=error=>{const message=error instanceof Error?error.message:String(error||"通话暂时不可用"); setRecording(false); stopAudio(); addCaption("notice",message); setStatus("error",message);};
  const setRecording=value=>{recording=value; if(!value)orb.style.setProperty("--level",0); syncCallUi();};
  const finishTurn=()=>{ if(!recording)return; if(recordedMs<MIN_TURN_MS){addCaption("notice","再说长一点，我才能听清");return;} setRecording(false); socket?.send(JSON.stringify({type:"audio:turn_end"})); setStatus("recognizing"); };
  const toggleRecording=()=>{ if(!socket||socket.readyState!==1||talk.disabled)return; if(recording){finishTurn();return;} recordedMs=0; activeAgentCaption=null; setRecording(true); socket.send(JSON.stringify({type:"audio:turn_start"})); setStatus("recording"); };
  const requestNewChat=()=>{ if(!socket||socket.readyState!==1||newChat.disabled)return; socket.send(JSON.stringify({type:"call:new_chat"})); };
  const hangup = () => { if(socket?.readyState===1) socket.send(JSON.stringify({type:"call:end"})); socket?.close(); socket=null; setRecording(false); stopCapture(); stopAudio(); clearInterval(timer); timer=null; if(wakeLock)Promise.resolve(wakeLock.release?.()).catch(()=>{}); wakeLock=null; liveControls.classList.add("hidden"); readyControls.classList.remove("hidden"); blank.classList.add("hidden"); main.classList.remove("in-call"); project.disabled=!repoId; call.disabled=!repoId; callTimer.textContent="00:00"; lastReplyAudio=[]; currentReplyAudio=[]; activeToolTitle=""; setStatus("idle"); resetCaptions("呼叫后，双方的完整字幕会显示在这里"); };
  const retryCall=()=>{const shouldReconnect=Boolean(repoId); hangup(); if(shouldReconnect)window.setTimeout(()=>connect().catch(showCallError),0);};
  const startCapture = async () => {
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
    audioContext ||= new AudioContext(); await audioContext.resume();
    source=audioContext.createMediaStreamSource(stream); processor=audioContext.createScriptProcessor(2048,1,1); source.connect(processor); processor.connect(audioContext.destination);
    processor.onaudioprocess = event => {
      if(!socket||socket.readyState!==1) return;
      const input=event.inputBuffer.getChannelData(0), ratio=event.inputBuffer.sampleRate/16000, length=Math.floor(input.length/ratio), pcm=new Int16Array(length), frameMs=input.length/event.inputBuffer.sampleRate*1000; let sum=0;
      for(let i=0;i<length;i++){ const from=Math.floor(i*ratio), to=Math.max(from+1,Math.floor((i+1)*ratio)); let mixed=0; for(let j=from;j<to&&j<input.length;j++)mixed+=input[j]; const sample=Math.max(-1,Math.min(1,mixed/(to-from))); pcm[i]=sample<0?sample*32768:sample*32767; }
      for(let i=0;i<input.length;i++)sum+=input[i]*input[i];
      const level=Math.sqrt(sum/input.length); orb.style.setProperty("--level",recording?Math.min(1,level*18):0);
      if(!recording)return;
      recordedMs+=frameMs; socket.send(pcm.buffer);
      if(recordedMs>=MAX_TURN_MS)finishTurn();
    };
  };
  const stopCapture=()=>{ processor?.disconnect(); source?.disconnect(); stream?.getTracks().forEach(track=>track.stop()); processor=source=stream=null; recordedMs=0; setRecording(false); };
  const queuePcmChunk=(item,capture=true)=>{ if(!audioContext||!item.data.byteLength)return; if(capture)currentReplyAudio.push({data:item.data.slice(0),sampleRate:item.sampleRate}); const view=new DataView(item.data), samples=new Float32Array(Math.floor(item.data.byteLength/2)); for(let i=0;i<samples.length;i++){const value=view.getInt16(i*2,true); samples[i]=value<0?value/32768:value/32767;} const buffer=audioContext.createBuffer(1,samples.length,item.sampleRate); buffer.copyToChannel(samples,0); const node=audioContext.createBufferSource(); node.buffer=buffer; node.connect(audioContext.destination); const now=audioContext.currentTime; scheduledAt=Math.max(now+.02,scheduledAt); node.start(scheduledAt); scheduledAt+=buffer.duration; playing.push(node); syncCallUi(); node.onended=()=>{playing=playing.filter(value=>value!==node); if(!playing.length)replaying=false; syncCallUi();};};
  const playPcmChunk=arrayBuffer=>queuePcmChunk({data:arrayBuffer,sampleRate:playbackSampleRate});
  const replayLastReply=()=>{if(replay.disabled||!lastReplyAudio.length)return; scheduledAt=audioContext?.currentTime||0; replaying=true; lastReplyAudio.forEach(item=>queuePcmChunk(item,false)); syncCallUi();};
  const connect=async()=>{
    if(!repoId)throw new Error("请先选择项目"); project.disabled=true; call.disabled=true; lastError=""; activeToolTitle="";
    audioContext ||= new AudioContext(); await audioContext.resume();
    const proto=location.protocol==="https:"?"wss":"ws"; socket=new WebSocket(proto+"://"+location.host+"/ws/call?token="+encodeURIComponent(token)); socket.binaryType="arraybuffer"; setStatus("ringing");
    socket.onopen=async()=>{ try { await startCapture(); socket.send(JSON.stringify({type:"call:start",repoId})); connectedAt=Date.now(); readyControls.classList.add("hidden"); liveControls.classList.remove("hidden"); blank.classList.remove("hidden"); main.classList.add("in-call"); resetCaptions("正在建立安全通话…"); callTimer.textContent="00:00"; timer=setInterval(()=>{const seconds=Math.floor((Date.now()-connectedAt)/1000); callTimer.textContent=formatCallTimer(seconds); status.dataset.time=String(seconds); if(seconds%10===0&&socket?.readyState===1)socket.send(JSON.stringify({type:"call:ping"}));},1000); try{wakeLock=await navigator.wakeLock?.request("screen")}catch{}; syncCallUi(); } catch(error) { showCallError(error); socket?.close(); project.disabled=!repoId; call.disabled=!repoId; } };
    socket.onmessage=event=>{ try { if(event.data instanceof ArrayBuffer){playPcmChunk(event.data);return;} if(typeof event.data!=="string")return; const msg=JSON.parse(event.data); if(msg.type==="call:status"){activeToolTitle=msg.state==="tool"?String(msg.tool||msg.detail||"工具"):""; setStatus(msg.state,msg.message);} if(msg.type==="transcript:user"&&msg.isFinal)addCaption("user",msg.text); if(msg.type==="transcript:agent")addCaption("manager",msg.textChunk,true); if(msg.type==="audio:start"&&Number.isFinite(msg.sampleRate)&&msg.sampleRate>0)playbackSampleRate=msg.sampleRate; if(msg.type==="call:interrupted")stopAudio(); if(msg.type==="call:error")showCallError(msg.message); if(msg.type==="call:new_chat"&&msg.ok){stopAudio();lastReplyAudio=[];currentReplyAudio=[];activeAgentCaption=null;addCaption("notice","已开启新对话，Manager 将忘记本次通话内容");syncCallUi();} } catch(error) { showCallError(error); } };
    socket.onclose=()=>{ if(liveControls.classList.contains("hidden"))return; setRecording(false); stopCapture(); showCallError("连接已断开，正在重新连接…"); window.setTimeout(()=>{ if(!liveControls.classList.contains("hidden")) connect().catch(showCallError); },1500); };
  };
  el("authForm").onsubmit=async event=>{event.preventDefault(); el("authError").textContent=""; try{const response=await fetch("/api/auth",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin:el("pin").value})}); const data=await response.json(); if(!response.ok)throw new Error(data.error||"验证失败"); token=data.token; localStorage.setItem("ctx-phone-token",token); setView(true); await loadProjects().catch(projectError);}catch(error){el("authError").textContent=error.message;}};
  project.onchange=()=>{repoId=project.value; localStorage.setItem("ctx-phone-repo",repoId); lastError=""; setStatus("idle"); resetCaptions("呼叫后，双方的完整字幕会显示在这里");};
  call.onclick=()=>connect().catch(error=>{project.disabled=!repoId; call.disabled=!repoId; showCallError(error);}); talk.onclick=toggleRecording; replay.onclick=replayLastReply; newChat.onclick=requestNewChat; retry.onclick=retryCall; el("hang").onclick=hangup; blank.onclick=()=>oled.classList.remove("hidden"); oled.onclick=()=>oled.classList.add("hidden");
  syncCallUi();
  fetch("/api/session",{headers:{authorization:"Bearer "+token}}).then(async response=>{if(response.ok){setView(true);await loadProjects().catch(projectError);}else setView(false)}).catch(()=>setView(false));
  navigator.serviceWorker?.register("/sw.js").catch(()=>{});
})();
</script>
</body></html>`;
