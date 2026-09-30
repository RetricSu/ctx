export const PHONE_PWA_MANIFEST = JSON.stringify({
  name: "Manager",
  short_name: "Manager",
  start_url: "/",
  display: "standalone",
  background_color: "#050607",
  theme_color: "#0a0a0c",
  icons: [{ src: "/icon.png", sizes: "512x512", type: "image/png" }],
});

export const PHONE_PWA_SERVICE_WORKER = `
const CACHE = "ctx-manager-phone-v8";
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
  <meta name="theme-color" content="#0a0a0c">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <link rel="manifest" href="/manifest.json">
  <link rel="apple-touch-icon" href="/icon.png">
  <title>Manager 专线</title>
  <style>
    :root { color-scheme:dark; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; background:#050607; color:#f4f4f2; }
    * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
    body { margin:0; min-height:100dvh; overflow:hidden; background:radial-gradient(circle at 50% 18%,#202327 0,#0b0c0e 40%,#050607 74%); }
    button,input,select { font:inherit; }
    button { color:inherit; }
    button:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid #b8c7ff; outline-offset:3px; }
    main { min-height:100dvh; padding:max(24px,env(safe-area-inset-top)) 20px max(20px,env(safe-area-inset-bottom)); display:grid; grid-template-rows:auto minmax(0,1fr) auto; gap:12px; }
    .top { display:flex; align-items:center; justify-content:space-between; min-height:36px; }
    .secure { display:flex; align-items:center; gap:8px; color:#a5aaa9; font-size:12px; letter-spacing:.05em; }
    .secure i { width:7px; height:7px; border-radius:50%; background:#58c785; box-shadow:0 0 12px #58c78588; }
    .blank { border:1px solid #ffffff12; background:#1a1c1f; width:36px; height:36px; border-radius:50%; display:grid; place-items:center; }
    .stage { min-height:0; display:grid; place-items:center; align-content:center; gap:18px; text-align:center; }
    .identity { display:grid; justify-items:center; gap:7px; }
    .identity strong { font-size:30px; letter-spacing:-.035em; font-weight:650; }
    .status { display:flex; align-items:center; gap:8px; color:#a5aaa9; font-size:14px; }
    .status i { width:6px; height:6px; border-radius:50%; background:#747977; transition:background 180ms cubic-bezier(.16,1,.3,1),box-shadow 180ms cubic-bezier(.16,1,.3,1); }
    main[data-state="listening"] .status i,main[data-state="connected"] .status i { background:#58c785; }
    main[data-state="recording"] .status i { background:#e9a03b; box-shadow:0 0 0 5px #e9a03b1f; }
    main[data-state="speaking"] .status i,main[data-state="thinking"] .status i,main[data-state="recognizing"] .status i { background:#8aa2f6; box-shadow:0 0 0 5px #8aa2f619; }
    .project-picker { width:min(340px,86vw); display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:10px; color:#8f9593; font-size:12px; }
    .project-picker select { min-width:0; width:100%; border:1px solid #ffffff1d; border-radius:12px; padding:10px 34px 10px 12px; background:#141619; color:#f4f4f2; outline:none; text-overflow:ellipsis; }
    .project-picker select:focus-visible { border-color:#ffffff52; }
    .project-picker select:disabled { opacity:.55; }
    main.in-call .project-picker { display:none; }
    .orb { position:relative; width:154px; height:154px; display:grid; place-items:center; }
    .orb::before,.orb::after { content:""; position:absolute; inset:18px; border:1px solid #ffffff18; border-radius:50%; transform:scale(calc(1 + var(--level,0) * .18)); transition:transform 90ms linear,border-color 180ms cubic-bezier(.16,1,.3,1); }
    .orb::after { inset:0; border-color:#ffffff0c; transform:scale(calc(1 + var(--level,0) * .1)); }
    .portrait { width:98px; height:98px; border-radius:50%; background:linear-gradient(145deg,#34383d,#16181b); border:1px solid #ffffff20; display:grid; place-items:center; font-size:36px; box-shadow:0 22px 58px #0009; }
    main[data-state="speaking"] .orb::before { border-color:#8aa2f65c; animation:speak-ring 1.8s cubic-bezier(.16,1,.3,1) infinite; }
    main[data-state="speaking"] .orb::after { border-color:#8aa2f62b; animation:speak-ring 1.8s .45s cubic-bezier(.16,1,.3,1) infinite; }
    @keyframes speak-ring { 0%,100% { transform:scale(.96); opacity:.45; } 55% { transform:scale(1.08); opacity:1; } }
    .transcript { width:min(34rem,92vw); min-height:112px; max-height:min(28dvh,236px); display:grid; grid-template-rows:auto minmax(0,1fr); overflow:hidden; border:1px solid #ffffff17; border-radius:16px; background:#0d0f11d9; text-align:left; box-shadow:0 14px 42px #0005; }
    .transcript-head { display:flex; align-items:center; justify-content:space-between; gap:12px; border-bottom:1px solid #ffffff0f; padding:9px 12px 8px 14px; color:#8f9593; font-size:11px; font-weight:650; letter-spacing:.05em; text-transform:uppercase; }
    .replay { display:flex; align-items:center; gap:6px; border:0; border-radius:8px; padding:5px 7px; background:transparent; color:#c8ccca; font-size:12px; font-weight:550; letter-spacing:0; text-transform:none; }
    .replay:disabled { color:#656a68; }
    .replay:not(:disabled):active { background:#ffffff0d; transform:translateY(1px); }
    .replay svg { width:13px; height:13px; fill:currentColor; }
    .captions { min-height:0; overflow-y:auto; padding:4px 14px 12px; scroll-behavior:smooth; }
    .caption { padding:10px 0 8px; border-bottom:1px solid #ffffff0d; }
    .caption:last-child { border-bottom:0; }
    .caption span { display:block; margin-bottom:4px; color:#8f9593; font-size:11px; font-weight:650; }
    .caption[data-speaker="manager"] span { color:#aebdf8; }
    .caption p { margin:0; color:#daddda; font-size:15px; line-height:1.55; white-space:pre-wrap; overflow-wrap:anywhere; }
    .caption-empty { margin:13px 0 2px; color:#8f9593; font-size:14px; line-height:1.5; }
    .controls { display:flex; justify-content:center; align-items:flex-start; gap:30px; padding-top:4px; }
    .control { display:grid; justify-items:center; gap:9px; min-width:86px; }
    .round { border:0; width:64px; height:64px; border-radius:50%; display:grid; place-items:center; box-shadow:0 10px 28px #0008; transition:transform 150ms cubic-bezier(.16,1,.3,1),filter 150ms cubic-bezier(.16,1,.3,1),opacity 150ms cubic-bezier(.16,1,.3,1); }
    .round:active { transform:scale(.94); }
    .round:disabled { opacity:.28; filter:saturate(.35); }
    .round:disabled:active { transform:none; }
    .call { width:76px; height:76px; background:#40c975; }
    .talk { width:76px; height:76px; background:#f0f2ee; color:#101112; }
    .talk.recording { background:#e9a03b; color:#17110a; box-shadow:0 0 0 8px #e9a03b22,0 12px 34px #0009; }
    .talk.recording svg { transform:scale(.72); }
    .hang { background:#e34e50; transform:rotate(135deg); }
    .hang:active { transform:rotate(135deg) scale(.94); }
    .new-chat { background:#24282d; }
    .round svg { width:27px; height:27px; fill:currentColor; }
    .call-label { max-width:92px; color:#c8ccca; font-size:12px; line-height:1.35; }
    .pin { width:min(340px,90vw); display:grid; gap:14px; }
    .pin input,.pin select { width:100%; border:1px solid #ffffff1d; border-radius:14px; padding:14px 16px; background:#141619; color:#f4f4f2; outline:none; }
    .pin input { text-align:center; letter-spacing:.35em; font-size:22px; }
    .pin button { border:0; border-radius:14px; padding:14px 16px; background:#f0f2ee; color:#101112; font-weight:650; }
    .error { color:#f58a8c; font-size:13px; min-height:20px; }
    .hidden { display:none !important; }
    .oled { position:fixed; inset:0; z-index:50; background:#000; }
    .oled button { position:absolute; inset:0; width:100%; border:0; background:#000; color:#060606; font-size:11px; }
    @media (max-height:720px) { .stage { gap:12px; } .orb { width:116px; height:116px; } .portrait { width:76px; height:76px; font-size:30px; } .transcript { max-height:25dvh; } }
    @media (prefers-reduced-motion:reduce) { * { animation:none !important; scroll-behavior:auto !important; transition:none !important; } }
  </style>
</head>
<body>
<main>
  <div class="top"><span class="secure"><i></i>加密专线</span><button id="blank" class="blank hidden" aria-label="防误触黑屏">◐</button></div>
  <section id="auth" class="stage">
    <div class="identity"><strong>Manager 专线</strong><span>输入桌面端显示的六位 PIN</span></div>
    <form class="pin" id="authForm"><input id="pin" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="one-time-code" placeholder="••••••" required><button>验证身份</button><div id="authError" class="error"></div></form>
  </section>
  <section id="callStage" class="stage hidden">
    <div class="identity"><strong>Manager</strong><span class="status"><i></i><span id="status">准备呼叫</span></span></div>
    <label class="project-picker"><span>项目</span><select id="project" aria-label="选择要呼叫的项目" disabled><option>正在加载项目…</option></select></label>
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
  const main=document.querySelector("main"), auth=el("auth"), callStage=el("callStage"), readyControls=el("readyControls"), liveControls=el("liveControls"), status=el("status"), captions=el("captions"), orb=el("orb"), blank=el("blank"), oled=el("oled"), project=el("project"), call=el("call"), talk=el("talk"), talkLabel=el("talkLabel"), replay=el("replay"), newChat=el("newChat");
  let token=localStorage.getItem("ctx-phone-token")||"", socket=null, stream=null, audioContext=null, processor=null, source=null, recording=false, recordedMs=0, timer=null, connectedAt=0, wakeLock=null, scheduledAt=0, playing=[], playbackSampleRate=24000, callState="idle", replaying=false, currentReplyAudio=[], lastReplyAudio=[], activeAgentCaption=null;
  const MIN_TURN_MS=350,MAX_TURN_MS=120000;
  const queryRepoId=new URLSearchParams(location.search).get("repoId"); if(queryRepoId)localStorage.setItem("ctx-phone-repo",queryRepoId); let repoId=queryRepoId||localStorage.getItem("ctx-phone-repo")||"";
  const setView = authed => { auth.classList.toggle("hidden",authed); callStage.classList.toggle("hidden",!authed); readyControls.classList.toggle("hidden",!authed); };
  const resetCaptions=message=>{captions.replaceChildren(); const empty=document.createElement("p"); empty.className="caption-empty"; empty.textContent=message; captions.append(empty); activeAgentCaption=null;};
  const addCaption=(speaker,text,append=false)=>{ let row=append?activeAgentCaption:null; if(!row){if(captions.firstElementChild?.classList.contains("caption-empty"))captions.replaceChildren(); row=document.createElement("article"); row.className="caption"; row.dataset.speaker=speaker; const label=document.createElement("span"), body=document.createElement("p"); label.textContent=speaker==="manager"?"Manager":speaker==="user"?"你":"提示"; row.append(label,body); captions.append(row); if(speaker==="manager")activeAgentCaption=row; else activeAgentCaption=null;} const body=row.querySelector("p"); body.textContent=append?body.textContent+text:text; requestAnimationFrame(()=>{captions.scrollTop=captions.scrollHeight;});};
  const effectiveState=()=>recording?"recording":(playing.length||callState==="speaking"?"speaking":callState);
  const syncCallUi=()=>{const state=effectiveState(), labels={idle:"准备呼叫",ringing:"正在呼叫…",connected:"已接通",listening:"轮到你说",recording:"正在录音，轻点发送",recognizing:"正在识别…",thinking:"Manager 正在思考",speaking:replaying?"正在重听上一条":"Manager 正在说话，请听完"}; main.dataset.state=state; status.textContent=labels[state]||state; const canRecord=Boolean(socket&&socket.readyState===1&&(callState==="connected"||callState==="listening"||recording)&&!playing.length); talk.disabled=!canRecord; talk.classList.toggle("recording",recording); talk.setAttribute("aria-label",recording?"发送录音":state==="speaking"?"Manager 正在说话，请等待":"开始说话"); talkLabel.textContent=recording?"轻点发送":state==="speaking"?"请先听完":state==="thinking"||state==="recognizing"?"请稍候":"轻点说话"; replay.disabled=!lastReplyAudio.length||recording||playing.length>0||!(callState==="connected"||callState==="listening"); newChat.disabled=!(socket&&socket.readyState===1);};
  const setStatus=value=>{const previous=callState; callState=value; if(value==="speaking"&&previous!=="speaking")currentReplyAudio=[]; if(value==="listening"&&previous==="speaking"&&currentReplyAudio.length)lastReplyAudio=currentReplyAudio.map(item=>({data:item.data.slice(0),sampleRate:item.sampleRate})); syncCallUi();};
  const projectError=error=>{project.replaceChildren(new Option("项目不可用","")); project.disabled=true; call.disabled=true; resetCaptions(error.message||"项目列表加载失败");};
  const loadProjects=async()=>{ const response=await fetch("/api/projects",{headers:{authorization:"Bearer "+token}}); if(!response.ok)throw new Error("项目列表加载失败"); const data=await response.json(), projects=Array.isArray(data.projects)?data.projects:[]; project.replaceChildren(...projects.map(item=>{const option=document.createElement("option"); option.value=item.repoId; option.textContent=item.branch?item.name+" · "+item.branch:item.name; return option;})); if(!projects.some(item=>item.repoId===repoId))repoId=projects[0]?.repoId||""; project.value=repoId; if(repoId)localStorage.setItem("ctx-phone-repo",repoId); project.disabled=!repoId; call.disabled=!repoId; resetCaptions(repoId?"呼叫后，双方的完整字幕会显示在这里":"桌面端还没有可呼叫的项目"); };
  const stopAudio = () => { playing.forEach(node=>{try{node.stop()}catch{}}); playing=[]; scheduledAt=audioContext?.currentTime||0; replaying=false; syncCallUi(); };
  const setRecording=value=>{recording=value; if(!value)orb.style.setProperty("--level",0); syncCallUi();};
  const finishTurn=()=>{ if(!recording)return; if(recordedMs<MIN_TURN_MS){addCaption("notice","再说长一点，我才能听清");return;} setRecording(false); socket?.send(JSON.stringify({type:"audio:turn_end"})); setStatus("recognizing"); };
  const toggleRecording=()=>{ if(!socket||socket.readyState!==1||talk.disabled)return; if(recording){finishTurn();return;} recordedMs=0; activeAgentCaption=null; setRecording(true); socket.send(JSON.stringify({type:"audio:turn_start"})); setStatus("recording"); };
  const requestNewChat=()=>{ if(!socket||socket.readyState!==1||newChat.disabled)return; socket.send(JSON.stringify({type:"call:new_chat"})); };
  const hangup = () => { if(socket?.readyState===1) socket.send(JSON.stringify({type:"call:end"})); socket?.close(); socket=null; setRecording(false); stopCapture(); stopAudio(); clearInterval(timer); liveControls.classList.add("hidden"); readyControls.classList.remove("hidden"); blank.classList.add("hidden"); main.classList.remove("in-call"); project.disabled=!repoId; call.disabled=!repoId; lastReplyAudio=[]; currentReplyAudio=[]; setStatus("idle"); resetCaptions("呼叫后，双方的完整字幕会显示在这里"); };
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
    if(!repoId)throw new Error("请先选择项目"); project.disabled=true; call.disabled=true;
    audioContext ||= new AudioContext(); await audioContext.resume();
    const proto=location.protocol==="https:"?"wss":"ws"; socket=new WebSocket(proto+"://"+location.host+"/ws/call?token="+encodeURIComponent(token)); socket.binaryType="arraybuffer"; setStatus("ringing");
    socket.onopen=async()=>{ await startCapture(); socket.send(JSON.stringify({type:"call:start",repoId})); connectedAt=Date.now(); readyControls.classList.add("hidden"); liveControls.classList.remove("hidden"); blank.classList.remove("hidden"); main.classList.add("in-call"); resetCaptions("正在建立安全通话…"); timer=setInterval(()=>{ if(socket?.readyState===1) socket.send(JSON.stringify({type:"call:ping"})); status.dataset.time=String(Math.floor((Date.now()-connectedAt)/1000)); },10000); try{wakeLock=await navigator.wakeLock?.request("screen")}catch{} };
    socket.onmessage=event=>{ if(event.data instanceof ArrayBuffer){playPcmChunk(event.data);return;} if(typeof event.data!=="string")return; const msg=JSON.parse(event.data); if(msg.type==="call:status")setStatus(msg.state); if(msg.type==="transcript:user"&&msg.isFinal)addCaption("user",msg.text); if(msg.type==="transcript:agent")addCaption("manager",msg.textChunk,true); if(msg.type==="audio:start"&&Number.isFinite(msg.sampleRate)&&msg.sampleRate>0)playbackSampleRate=msg.sampleRate; if(msg.type==="call:interrupted")stopAudio(); if(msg.type==="call:error"){setRecording(false);addCaption("notice",msg.message);} if(msg.type==="call:new_chat"&&msg.ok){stopAudio();lastReplyAudio=[];currentReplyAudio=[];activeAgentCaption=null;addCaption("notice","已开启新对话，Manager 将忘记本次通话内容");syncCallUi();} };
    socket.onclose=()=>{ if(liveControls.classList.contains("hidden"))return; setRecording(false); stopCapture(); setStatus("连接已断开"); setTimeout(()=>{ if(!liveControls.classList.contains("hidden")) connect().catch(()=>hangup()); },1500); };
  };
  el("authForm").onsubmit=async event=>{event.preventDefault(); el("authError").textContent=""; try{const response=await fetch("/api/auth",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin:el("pin").value})}); const data=await response.json(); if(!response.ok)throw new Error(data.error||"验证失败"); token=data.token; localStorage.setItem("ctx-phone-token",token); setView(true); await loadProjects().catch(projectError);}catch(error){el("authError").textContent=error.message;}};
  project.onchange=()=>{repoId=project.value; localStorage.setItem("ctx-phone-repo",repoId); resetCaptions("呼叫后，双方的完整字幕会显示在这里");};
  call.onclick=()=>connect().catch(error=>{project.disabled=!repoId; call.disabled=!repoId; resetCaptions(error.message);}); talk.onclick=toggleRecording; replay.onclick=replayLastReply; newChat.onclick=requestNewChat; el("hang").onclick=hangup; blank.onclick=()=>oled.classList.remove("hidden"); oled.onclick=()=>oled.classList.add("hidden");
  fetch("/api/session",{headers:{authorization:"Bearer "+token}}).then(async response=>{if(response.ok){setView(true);await loadProjects().catch(projectError);}else setView(false)}).catch(()=>setView(false));
  navigator.serviceWorker?.register("/sw.js").catch(()=>{});
})();
</script>
</body></html>`;
