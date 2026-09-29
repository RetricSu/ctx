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
const CACHE = "ctx-manager-phone-v6";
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
    :root { color-scheme: dark; font-family: -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; background:#050607; color:#f4f4f2; }
    * { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }
    body { margin:0; min-height:100dvh; overflow:hidden; background:radial-gradient(circle at 50% 22%,#202327 0,#0b0c0e 42%,#050607 72%); }
    button,input,select { font:inherit; }
    button { color:inherit; }
    main { min-height:100dvh; padding:max(26px,env(safe-area-inset-top)) 22px max(24px,env(safe-area-inset-bottom)); display:grid; grid-template-rows:auto 1fr auto; }
    .top { display:flex; align-items:center; justify-content:space-between; min-height:36px; }
    .secure { display:flex; align-items:center; gap:8px; color:#a5aaa9; font-size:12px; letter-spacing:.05em; }
    .secure i { width:7px; height:7px; border-radius:50%; background:#58c785; box-shadow:0 0 12px #58c78588; }
    .blank { border:0; background:#1a1c1f; width:36px; height:36px; border-radius:50%; display:grid; place-items:center; }
    .stage { display:grid; place-items:center; align-content:center; gap:24px; text-align:center; }
    .identity { display:grid; gap:8px; }
    .identity strong { font-size:32px; letter-spacing:-.035em; font-weight:650; }
    .identity span { color:#a5aaa9; font-size:15px; }
    .project-picker { width:min(340px,86vw); display:grid; grid-template-columns:auto minmax(0,1fr); align-items:center; gap:10px; color:#8f9593; font-size:12px; }
    .project-picker select { min-width:0; width:100%; border:1px solid #ffffff1d; border-radius:12px; padding:10px 34px 10px 12px; background:#141619; color:#f4f4f2; outline:none; text-overflow:ellipsis; }
    .project-picker select:focus-visible { border-color:#ffffff52; }
    .project-picker select:disabled { opacity:.55; }
    .orb { position:relative; width:184px; height:184px; display:grid; place-items:center; }
    .orb::before,.orb::after { content:""; position:absolute; inset:20px; border:1px solid #ffffff18; border-radius:50%; transform:scale(calc(1 + var(--level,0) * .18)); transition:transform 90ms linear; }
    .orb::after { inset:0; border-color:#ffffff0c; transform:scale(calc(1 + var(--level,0) * .1)); }
    .portrait { width:116px; height:116px; border-radius:50%; background:linear-gradient(145deg,#34383d,#16181b); border:1px solid #ffffff20; display:grid; place-items:center; font-size:42px; box-shadow:0 24px 70px #0009; }
    .transcript { width:min(34rem,92vw); min-height:44px; color:#c8ccca; font-size:15px; line-height:1.5; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .controls { display:flex; justify-content:center; align-items:flex-start; gap:30px; }
    .control { display:grid; justify-items:center; gap:10px; min-width:82px; }
    .round { border:0; width:66px; height:66px; border-radius:50%; display:grid; place-items:center; box-shadow:0 10px 28px #0008; transition:transform 150ms cubic-bezier(.16,1,.3,1),filter 150ms; }
    .round:active { transform:scale(.94); }
    .round:disabled { opacity:.35; filter:saturate(.4); }
    .round:disabled:active { transform:none; }
    .call { width:78px; height:78px; background:#40c975; }
    .talk { width:78px; height:78px; background:#f0f2ee; color:#101112; }
    .talk.recording { background:#e9a03b; color:#17110a; box-shadow:0 0 0 8px #e9a03b22,0 12px 34px #0009; }
    .talk.recording svg { transform:scale(.72); }
    .hang { background:#e34e50; transform:rotate(135deg); }
    .hang:active { transform:rotate(135deg) scale(.94); }
    .round svg { width:28px; height:28px; fill:currentColor; }
    .call-label { color:#c8ccca; font-size:13px; }
    .pin { width:min(340px,90vw); display:grid; gap:14px; }
    .pin input,.pin select { width:100%; border:1px solid #ffffff1d; border-radius:14px; padding:14px 16px; background:#141619; color:#f4f4f2; outline:none; }
    .pin input { text-align:center; letter-spacing:.35em; font-size:22px; }
    .pin button { border:0; border-radius:14px; padding:14px 16px; background:#f0f2ee; color:#101112; font-weight:650; }
    .error { color:#f58a8c; font-size:13px; min-height:20px; }
    .hidden { display:none !important; }
    .oled { position:fixed; inset:0; z-index:50; background:#000; }
    .oled button { position:absolute; inset:0; width:100%; border:0; background:#000; color:#060606; font-size:11px; }
    @media (prefers-reduced-motion:reduce) { * { transition:none !important; } }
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
    <div class="identity"><strong>Manager</strong><span id="status">准备呼叫</span></div>
    <label class="project-picker"><span>项目</span><select id="project" aria-label="选择要呼叫的项目" disabled><option>正在加载项目…</option></select></label>
    <div id="orb" class="orb"><div class="portrait">M</div></div>
    <div id="transcript" class="transcript">随时了解项目进展</div>
  </section>
  <div id="readyControls" class="controls hidden"><div class="control"><button id="call" class="round call" aria-label="呼叫 Manager" disabled><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg></button><div class="call-label">呼叫 Manager</div></div></div>
  <div id="liveControls" class="controls hidden"><div class="control"><button id="talk" class="round talk" aria-label="开始说话" disabled><svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a1 1 0 1 1 2 0 7 7 0 0 1-6 6.93V21h3a1 1 0 1 1 0 2H8a1 1 0 1 1 0-2h3v-3.07A7 7 0 0 1 5 11a1 1 0 1 1 2 0 5 5 0 0 0 10 0Z"/></svg></button><div id="talkLabel" class="call-label">轻点说话</div></div><div class="control"><button id="hang" class="round hang" aria-label="挂断"><svg viewBox="0 0 24 24"><path d="M6.6 10.8c1.7 3.4 3.2 4.9 6.6 6.6l2.2-2.2c.3-.3.7-.4 1.1-.3 1.2.4 2.5.6 3.8.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.7 21 3 13.3 3 3.7c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.6.6 3.8.1.4 0 .8-.3 1.1z"/></svg></button><div class="call-label">挂断</div></div></div>
</main>
<div id="oled" class="oled hidden"><button aria-label="退出防误触模式">通话保持中，轻点返回</button></div>
<script>
(() => {
  const el = id => document.getElementById(id);
  const auth=el("auth"), callStage=el("callStage"), readyControls=el("readyControls"), liveControls=el("liveControls"), status=el("status"), transcript=el("transcript"), orb=el("orb"), blank=el("blank"), oled=el("oled"), project=el("project"), call=el("call"), talk=el("talk"), talkLabel=el("talkLabel");
  let token=localStorage.getItem("ctx-phone-token")||"", socket=null, stream=null, audioContext=null, processor=null, source=null, speaking=false, recording=false, recordedMs=0, timer=null, connectedAt=0, wakeLock=null, scheduledAt=0, playing=[], playbackSampleRate=24000;
  const MIN_TURN_MS=350,MAX_TURN_MS=120000;
  const queryRepoId=new URLSearchParams(location.search).get("repoId"); if(queryRepoId)localStorage.setItem("ctx-phone-repo",queryRepoId); let repoId=queryRepoId||localStorage.getItem("ctx-phone-repo")||"";
  const setView = authed => { auth.classList.toggle("hidden",authed); callStage.classList.toggle("hidden",!authed); readyControls.classList.toggle("hidden",!authed); };
  const projectError=error=>{project.replaceChildren(new Option("项目不可用","")); project.disabled=true; call.disabled=true; transcript.textContent=error.message||"项目列表加载失败";};
  const loadProjects=async()=>{ const response=await fetch("/api/projects",{headers:{authorization:"Bearer "+token}}); if(!response.ok)throw new Error("项目列表加载失败"); const data=await response.json(), projects=Array.isArray(data.projects)?data.projects:[]; project.replaceChildren(...projects.map(item=>{const option=document.createElement("option"); option.value=item.repoId; option.textContent=item.branch?item.name+" · "+item.branch:item.name; return option;})); if(!projects.some(item=>item.repoId===repoId))repoId=projects[0]?.repoId||""; project.value=repoId; if(repoId)localStorage.setItem("ctx-phone-repo",repoId); project.disabled=!repoId; call.disabled=!repoId; transcript.textContent=repoId?"选择项目后呼叫 Manager":"桌面端还没有可呼叫的项目"; };
  const setStatus = value => { const labels={ringing:"正在呼叫…",connected:"已接通",listening:"轻点话筒开始说话",recording:"正在录音，轻点发送",recognizing:"正在识别…",thinking:"Manager 正在思考",speaking:"Manager 正在汇报"}; status.textContent=labels[value]||value; talk.disabled=!socket||socket.readyState!==1||value==="ringing"||value==="recognizing"; };
  const stopAudio = () => { playing.forEach(node=>{try{node.stop()}catch{}}); playing=[]; scheduledAt=audioContext?.currentTime||0; speaking=false; };
  const setRecording=value=>{recording=value; talk.classList.toggle("recording",value); talk.setAttribute("aria-label",value?"发送录音":"开始说话"); talkLabel.textContent=value?"轻点发送":"轻点说话"; if(!value)orb.style.setProperty("--level",0);};
  const finishTurn=()=>{ if(!recording)return; if(recordedMs<MIN_TURN_MS){transcript.textContent="再说长一点，我才能听清";return;} setRecording(false); talk.disabled=true; socket?.send(JSON.stringify({type:"audio:turn_end"})); setStatus("recognizing"); };
  const toggleRecording=()=>{ if(!socket||socket.readyState!==1)return; if(recording){finishTurn();return;} stopAudio(); recordedMs=0; setRecording(true); socket.send(JSON.stringify({type:"audio:turn_start"})); setStatus("recording"); };
  const hangup = () => { if(socket?.readyState===1) socket.send(JSON.stringify({type:"call:end"})); socket?.close(); socket=null; setRecording(false); stopCapture(); stopAudio(); clearInterval(timer); liveControls.classList.add("hidden"); readyControls.classList.remove("hidden"); blank.classList.add("hidden"); project.disabled=!repoId; call.disabled=!repoId; talk.disabled=true; setStatus("准备呼叫"); transcript.textContent="选择项目后呼叫 Manager"; };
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
  const playPcmChunk=arrayBuffer=>{ if(!audioContext||!arrayBuffer.byteLength)return; const view=new DataView(arrayBuffer), samples=new Float32Array(Math.floor(arrayBuffer.byteLength/2)); for(let i=0;i<samples.length;i++){const value=view.getInt16(i*2,true); samples[i]=value<0?value/32768:value/32767;} const buffer=audioContext.createBuffer(1,samples.length,playbackSampleRate); buffer.copyToChannel(samples,0); const node=audioContext.createBufferSource(); node.buffer=buffer; node.connect(audioContext.destination); const now=audioContext.currentTime; scheduledAt=Math.max(now+.02,scheduledAt); node.start(scheduledAt); scheduledAt+=buffer.duration; speaking=true; playing.push(node); node.onended=()=>{ playing=playing.filter(item=>item!==node); if(!playing.length)speaking=false; }; };
  const connect=async()=>{
    if(!repoId)throw new Error("请先选择项目"); project.disabled=true; call.disabled=true;
    audioContext ||= new AudioContext(); await audioContext.resume();
    const proto=location.protocol==="https:"?"wss":"ws"; socket=new WebSocket(proto+"://"+location.host+"/ws/call?token="+encodeURIComponent(token)); socket.binaryType="arraybuffer"; setStatus("ringing");
    socket.onopen=async()=>{ await startCapture(); socket.send(JSON.stringify({type:"call:start",repoId})); connectedAt=Date.now(); readyControls.classList.add("hidden"); liveControls.classList.remove("hidden"); blank.classList.remove("hidden"); timer=setInterval(()=>{ if(socket?.readyState===1) socket.send(JSON.stringify({type:"call:ping"})); status.dataset.time=String(Math.floor((Date.now()-connectedAt)/1000)); },10000); try{wakeLock=await navigator.wakeLock?.request("screen")}catch{} };
    socket.onmessage=event=>{ if(event.data instanceof ArrayBuffer){playPcmChunk(event.data);return;} if(typeof event.data!=="string")return; const msg=JSON.parse(event.data); if(msg.type==="call:status")setStatus(msg.state); if(msg.type==="transcript:user"&&msg.isFinal)transcript.textContent="你："+msg.text; if(msg.type==="transcript:agent")transcript.textContent=(transcript.textContent.startsWith("Manager：")?transcript.textContent: "Manager：")+msg.textChunk; if(msg.type==="audio:start"&&Number.isFinite(msg.sampleRate)&&msg.sampleRate>0)playbackSampleRate=msg.sampleRate; if(msg.type==="call:interrupted")stopAudio(); if(msg.type==="call:error"){setRecording(false);transcript.textContent=msg.message;} };
    socket.onclose=()=>{ if(liveControls.classList.contains("hidden"))return; setRecording(false); stopCapture(); setStatus("连接已断开"); setTimeout(()=>{ if(!liveControls.classList.contains("hidden")) connect().catch(()=>hangup()); },1500); };
  };
  el("authForm").onsubmit=async event=>{event.preventDefault(); el("authError").textContent=""; try{const response=await fetch("/api/auth",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pin:el("pin").value})}); const data=await response.json(); if(!response.ok)throw new Error(data.error||"验证失败"); token=data.token; localStorage.setItem("ctx-phone-token",token); setView(true); await loadProjects().catch(projectError);}catch(error){el("authError").textContent=error.message;}};
  project.onchange=()=>{repoId=project.value; localStorage.setItem("ctx-phone-repo",repoId); transcript.textContent="选择项目后呼叫 Manager";};
  call.onclick=()=>connect().catch(error=>{project.disabled=!repoId; call.disabled=!repoId; transcript.textContent=error.message;}); talk.onclick=toggleRecording; el("hang").onclick=hangup; blank.onclick=()=>oled.classList.remove("hidden"); oled.onclick=()=>oled.classList.add("hidden");
  fetch("/api/session",{headers:{authorization:"Bearer "+token}}).then(async response=>{if(response.ok){setView(true);await loadProjects().catch(projectError);}else setView(false)}).catch(()=>setView(false));
  navigator.serviceWorker?.register("/sw.js").catch(()=>{});
})();
</script>
</body></html>`;
