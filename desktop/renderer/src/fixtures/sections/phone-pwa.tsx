import { useMemo } from "react";
import type { ReactElement } from "react";
import { PHONE_PWA_HTML } from "../../../../main/phone-pwa.js";
import type { FixtureSection } from "../types.js";

type PhonePwaFixtureState = "ready" | "auth" | "listening" | "recognizing" | "thinking" | "tool" | "speaking" | "error";

function PhonePwaFixture(props: { state?: PhonePwaFixtureState } = {}): ReactElement {
  const state = props.state ?? "speaking";
  const isAuth = state === "auth";
  const isReady = state === "ready";
  const isInCall = !isAuth && !isReady;
  const config = {
    ready: { label: "准备呼叫", detail: "选择项目后，轻点呼叫", path: 0, canTalk: false, talkLabel: "轻点说话", replay: false, connection: "已就绪", error: "", captions: "" },
    auth: { label: "身份验证", detail: "输入六位 PIN 码", path: 0, canTalk: false, talkLabel: "轻点说话", replay: false, connection: "未连接", error: "", captions: "" },
    listening: { label: "正在听你说", detail: "轻点麦克风开始一轮提问", path: 0, canTalk: true, talkLabel: "轻点说话", replay: true, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>今天还有哪些任务在阻塞？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>The repair lane is clear. Only one task needs user confirmation on the new phone client layout.</p></article><article class="caption" data-speaker="user"><span>你</span><p>目前项目进展怎么样？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>All core tests pass and the worktree is clean. I am reviewing the delivery checklist next.</p></article><article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>I found the issue in the delivery flow. Ask another question whenever you are ready.</p></article>' },
    recognizing: { label: "正在识别", detail: "正在把你的话整理成文字", path: 1, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article>' },
    thinking: { label: "Manager 正在思考", detail: "正在理解问题并准备回答", path: 2, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article>' },
    tool: { label: "Manager 正在查资料", detail: "正在运行 inspect_task，完成后会继续回答", path: 2, canTalk: false, talkLabel: "请稍候", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="notice"><span>进度</span><p>Manager 正在检查最近一次交付记录。</p></article>' },
    speaking: { label: "Manager 正在说话", detail: "轻点麦克风即可打断并插话", path: 3, canTalk: true, talkLabel: "轻点打断", replay: false, connection: "通话中", error: "", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="manager"><span>Manager</span><p>I found the issue in the delivery flow. The context check passes, but the final acceptance step is still waiting for the desktop build to finish before I can give you a reliable result.</p></article>' },
    error: { label: "通话遇到问题", detail: "可重新连接，或挂断后选择其他项目。", path: 0, canTalk: false, talkLabel: "暂不可用", replay: false, connection: "需要处理", error: "Manager 暂时无法连接到桌面端。", captions: '<article class="caption" data-speaker="user"><span>你</span><p>现在交付检查还有什么问题？</p></article><article class="caption" data-speaker="notice"><span>提示</span><p>Manager 暂时无法连接到桌面端。</p></article>' },
  }[state];
  const srcDoc = useMemo(() => PHONE_PWA_HTML
    .replace('<main data-state="idle">', `<main data-state="${isReady ? 'idle' : state}" class="${isInCall ? 'in-call' : ''}">`)
    .replace('<section id="auth" class="stage auth-stage">', `<section id="auth" class="stage auth-stage ${isAuth ? '' : 'hidden'}">`)
    .replace('<section id="callStage" class="stage call-stage hidden">', `<section id="callStage" class="stage call-stage ${isAuth ? 'hidden' : ''}">`)
    .replace('<div id="readyControls" class="controls hidden">', `<div id="readyControls" class="controls ${isReady ? '' : 'hidden'}">`)
    .replace('<div id="liveControls" class="controls hidden">', `<div id="liveControls" class="controls ${isInCall ? '' : 'hidden'}">`)
    .replace('<span id="connectionState" class="connection-state">未连接</span>', `<span id="connectionState" class="connection-state">${config.connection}</span>`)
    .replace('<span id="callTimer" class="call-timer hidden"', `<span id="callTimer" class="call-timer ${isInCall ? '' : 'hidden'}"`)
    .replace('>00:00</span>', '>02:18</span>')
    .replace('<strong id="status" class="whisper-title">准备呼叫</strong>', `<strong id="status" class="whisper-title">${config.label}</strong>`)
    .replace('<div id="statusDetail" class="whisper-detail">选择项目后，轻点呼叫</div>', `<div id="statusDetail" class="whisper-detail">${config.detail}</div>`)
    .replace(/<p id="captionEmpty"[\s\S]*?<\/p>/u, config.captions || '<p id="captionEmpty" class="caption-empty">呼叫后，双方的完整字幕会显示在这里</p>')
    .replace('<span id="headerProject" class="header-project-name">Manager 专线</span>', '<span id="headerProject" class="header-project-name">ctx Desktop · feat/phone-ui</span>')
    .replace(
      /<script>[\s\S]*<\/script>/u,
      `<script>
        const show = id => document.getElementById(id).classList.remove("hidden");
        const hide = id => document.getElementById(id).classList.add("hidden");
        if (${JSON.stringify(isAuth)}) {
          show("auth"); hide("callStage"); hide("readyControls"); hide("liveControls"); hide("blank");
        } else if (${JSON.stringify(isReady)}) {
          hide("auth"); show("callStage"); show("readyControls"); hide("liveControls"); hide("blank");
          const callBtn = document.getElementById("call");
          callBtn.disabled = false;
        } else {
          hide("auth"); show("callStage"); hide("readyControls"); show("liveControls"); show("blank");
        }
        const project = document.getElementById("project");
        project.replaceChildren(new Option("ctx Desktop · feat/phone-ui", "ctx"));
        project.disabled = ${JSON.stringify(isInCall)};
        const main = document.querySelector("main");
        const config = ${JSON.stringify(config)};
        if (${JSON.stringify(isInCall)}) main.classList.add("in-call");
        main.dataset.state = ${JSON.stringify(isReady ? 'idle' : state)};
        document.getElementById("connectionState").textContent = config.connection;
        if (${JSON.stringify(isInCall)}) {
          document.getElementById("callTimer").textContent = "02:18";
          show("callTimer");
        }
        document.getElementById("status").textContent = config.label;
        document.getElementById("statusDetail").textContent = config.detail;
        document.getElementById("stateError").textContent = config.error;
        if (config.error) show("stateError"); else hide("stateError");
        if (${JSON.stringify(state)} === "error") show("retry"); else hide("retry");
        document.querySelectorAll(".path-step").forEach((step, index) => { step.classList.toggle("is-complete", index < config.path); step.classList.toggle("is-current", index === config.path); });
        if (config.captions) {
          const captionsEl = document.getElementById("captions");
          captionsEl.innerHTML = config.captions;
          requestAnimationFrame(() => {
            captionsEl.scrollTop = captionsEl.scrollHeight;
          });
        }
        const talkEl = document.getElementById("talk");
        talkEl.disabled = !config.canTalk;
        talkEl.classList.toggle("is-interrupt", ${JSON.stringify(state === "speaking")});
        talkEl.setAttribute("aria-label", ${JSON.stringify(state === "speaking" ? "轻点打断 Manager 讲话" : state === "error" ? "通话遇到问题，请点击重新连接" : state === "listening" ? "开始说话" : "请稍候")});
        document.getElementById("talkLabel").textContent = config.talkLabel;
        document.getElementById("newChat").disabled = false;
        document.getElementById("replay").disabled = !config.replay;
        if (${JSON.stringify(isAuth)}) {
          headerProject.textContent = "Manager 专线";
        } else {
          headerProject.textContent = "ctx Desktop · feat/phone-ui";
        }
      <\/script>`,
    ), [config, isAuth, isInCall, isReady, state]);
  return <iframe className="phone-pwa-fixture" title="Manager phone call" srcDoc={srcDoc} />;
}

export const section: FixtureSection = {
  id: "phone-pwa",
  title: "Manager phone PWA",
  component: "PHONE_PWA_HTML",
  files: ["phone-pwa.ts"],
  fixtures: [
    {
      id: "ready",
      title: "Ready to call",
      note: "standby phone surface with project card and call trigger",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="ready" />,
    },
    {
      id: "auth",
      title: "PIN authentication",
      note: "initial security entry screen before phone access",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="auth" />,
    },
    {
      id: "speaking",
      title: "Manager speaking",
      note: "full mobile call surface while the reply is still playing",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture />,
    },
    {
      id: "listening",
      title: "Ready for the caller",
      note: "reply finished, microphone and replay are available",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="listening" />,
    },
    {
      id: "recognizing",
      title: "Recognizing the caller",
      note: "the submitted turn is being converted into text",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="recognizing" />,
    },
    {
      id: "thinking",
      title: "Manager thinking",
      note: "the transcript is ready and the answer is being prepared",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="thinking" />,
    },
    {
      id: "tool",
      title: "Manager using a tool",
      note: "a named tool call is visible while the answer is in progress",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="tool" />,
    },
    {
      id: "error",
      title: "Call error with recovery",
      note: "the failure is explicit and offers a one-tap reconnect",
      width: 390,
      frame: "phone",
      render: () => <PhonePwaFixture state="error" />,
    },
  ],
};
