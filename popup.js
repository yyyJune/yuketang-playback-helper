"use strict";

const byId = (id) => document.getElementById(id);
const statusText = byId("status");
const current = byId("current");
const toggle = byId("toggle");
const pageEnabled = byId("page-enabled");
const setupHint = "请先登录雨课堂并打开课程视频或测验，再开启此页。";
const useHighestSpeed = byId("use-highest-speed");
const speedStatus = byId("speed-status");
const speedNotice = byId("speed-notice");
const skip = byId("skip-completed");
const background = byId("background-playback");
const keepAwake = byId("keep-system-awake");
const powerStatus = byId("power-status");
const quizEnabled = byId("quiz-enabled");
const quizList = byId("quiz-list");
const quizHint = byId("quiz-hint");
const openQuiz = byId("open-quiz");
const expand = byId("expand-directory");
const previous = byId("previous");
const next = byId("next");

let tabId;
let updating = false;
let switchRevision = 0;
let catalog = [];
let catalogKey = "";

async function send(action = "state", fields = {}) {
  if (tabId == null) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, { target: "yuketang-course", action, ...fields }, { frameId: 0 });
  } catch {
    if (action === "set-enabled" && fields.enabled) {
      return { status: "未识别到课程。请登录后打开课程视频或测验，再开启此页。" };
    }
    return null;
  }
}

function render(state) {
  const onCourse = state?.enabled === true;
  const onVideo = onCourse && state.page === "video";
  pageEnabled.checked = onCourse;
  statusText.textContent = state?.error ?? state?.status ?? setupHint;
  byId("player-controls").hidden = !onVideo;
  byId("quiz-controls").hidden = !onCourse;
  skip.disabled = background.disabled = keepAwake.disabled = !onVideo;
  quizEnabled.disabled = !onCourse;
  current.hidden = !state?.currentTitle;
  current.textContent = state?.currentTitle ?? "";
  toggle.disabled = !onVideo;
  toggle.classList.toggle("running", Boolean(state?.active));
  toggle.textContent = state?.active ? "停止连播" : "开始连播";
  byId("speed-controls").hidden = !onVideo;
  useHighestSpeed.disabled = !onVideo;
  const highest = Number.isFinite(state?.maximumRate) ? `最高 ${state.maximumRate}×` : "";
  const actual = Number.isFinite(state?.actualRate) ? `当前 ${state.actualRate}×` : "加载中…";
  const displayedRate = [highest, actual].filter(Boolean).join(" · ");
  if (speedStatus.textContent !== displayedRate) speedStatus.textContent = displayedRate;
  const notice = state?.speedNotice ?? "";
  if (speedNotice.textContent !== notice) speedNotice.textContent = notice;
  speedNotice.hidden = !notice;
  powerStatus.textContent = state?.powerActive ? "已请求系统保持运行，显示器可以熄屏。" :
    state?.powerError ? "暂时无法保持系统运行，播放仍按浏览器设置进行。" : "";
  powerStatus.hidden = !powerStatus.textContent;

  byId("quiz-tools").hidden = !onCourse || !quizEnabled.checked;
  catalog = state?.quizzes ?? [];
  const key = JSON.stringify(catalog);
  if (key !== catalogKey) {
    const selected = quizList.selectedOptions[0]?.textContent;
    quizList.replaceChildren(...catalog.map((quiz, index) => new Option(quiz.title, String(index), false, quiz.title === selected)));
    if (!catalog.length) quizList.add(new Option("暂无可用的章节测验", ""));
    catalogKey = key;
  }
  quizList.disabled = openQuiz.disabled = !catalog.length || Boolean(state?.filtered);
  const hint = state?.filtered ? "请清空课程目录的搜索框。" : "";
  quizHint.hidden = !hint;
  quizHint.textContent = hint;
  expand.hidden = !state?.collapsed || Boolean(state?.filtered);
  byId("quiz-navigation").hidden = state?.page !== "exercise";
  byId("quiz-progress").textContent = state?.quizProgress ? `作答进度 ${state.quizProgress}` : "正在读取测验页面…";
  previous.disabled = !state?.quizPrevious;
  next.disabled = !state?.quizNext;
}

async function update(action, fields) {
  if (updating || pageEnabled.disabled) return;
  const revision = switchRevision;
  updating = true;
  try {
    const state = await send(action, fields);
    if (revision === switchRevision) render(state);
  } finally {
    updating = false;
  }
}

pageEnabled.addEventListener("change", async () => {
  const enabled = pageEnabled.checked;
  switchRevision++;
  pageEnabled.disabled = true;
  try {
    render(await send("set-enabled", { enabled }));
  } finally {
    pageEnabled.disabled = false;
  }
});

toggle.addEventListener("click", () => void update("toggle"));
useHighestSpeed.addEventListener("click", () => void update("use-highest-speed"));
expand.addEventListener("click", () => void update("quiz-directory"));
previous.addEventListener("click", () => void update("quiz-turn", { direction: "previous" }));
next.addEventListener("click", () => void update("quiz-turn", { direction: "next" }));
openQuiz.addEventListener("click", () => {
  const quiz = catalog[quizList.selectedIndex];
  if (quiz) void update("quiz-open", quiz);
});

skip.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({ skipCompleted: skip.checked });
  } catch {
    statusText.textContent = "跳过已完成视频的设置未能保存";
  }
});

background.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({ backgroundPlayback: background.checked });
  } catch {
    background.checked = !background.checked;
    statusText.textContent = "后台续播设置未能保存";
  }
});

keepAwake.addEventListener("change", async () => {
  try {
    await chrome.storage.local.set({ keepSystemAwake: keepAwake.checked });
  } catch {
    keepAwake.checked = !keepAwake.checked;
    statusText.textContent = "熄屏播放设置未能保存";
  }
});

quizEnabled.addEventListener("change", async () => {
  quizEnabled.disabled = true;
  try {
    await chrome.storage.local.set({ quizEnabled: quizEnabled.checked });
    await update(quizEnabled.checked ? "quiz-directory" : "state");
  } catch {
    quizEnabled.checked = !quizEnabled.checked;
    statusText.textContent = "测验辅助设置未能保存";
  } finally {
    quizEnabled.disabled = !pageEnabled.checked;
  }
});

async function initialize() {
  try {
    const [tabs, settings] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.storage.local.get({ skipCompleted: true, quizEnabled: false, backgroundPlayback: true, keepSystemAwake: true })
    ]);
    tabId = tabs[0]?.id;
    skip.checked = settings.skipCompleted;
    background.checked = settings.backgroundPlayback;
    keepAwake.checked = settings.keepSystemAwake;
    quizEnabled.checked = settings.quizEnabled;
    render(await send());
  } catch {
    render(null);
  } finally {
    pageEnabled.disabled = false;
  }
  setInterval(() => {
    if (pageEnabled.checked) void update();
  }, 900);
}

void initialize();
