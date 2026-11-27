"use strict";

(() => {
  const coursePath = "/ai-workspace/lms-graph/33863006/";
  const framePath = "/v2/web/iframe-exercise/33863006/";
  const directorySelector = ".learning-space-student-chapter-nav";
  const videoSelector = ".learning-space-video video.xt_video_player";
  const playControls = ".xt_video_player_play_btn, .xt_video_bit_play_btn, video.xt_video_player";
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  let run = null;
  let status = "连播未开启";
  let activation = null;
  const quizShortcuts = createQuizShortcuts(quizDocument);
  const defaults = { skipCompleted: true, quizEnabled: false, backgroundPlayback: true, keepSystemAwake: true };
  const speed = createPlaybackSpeedController(
    () => {
      if (!activation || !chrome.runtime.id || run?.switching || pageType() !== "video") return null;
      const video = document.querySelector(videoSelector);
      if (run?.track?.video === video && run.track.path !== location.pathname) return null;
      return video;
    },
    () => location.pathname
  );
  let settings = { ...defaults };
  const settingsReady = chrome.storage.local.get(defaults).then((saved) => {
    settings = saved;
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    void settingsReady.then(() => {
      for (const key of Object.keys(defaults)) {
        if (changes[key]) settings[key] = changes[key].newValue ?? defaults[key];
      }
      if (changes.quizEnabled) syncQuizShortcuts();
      wake();
    });
  });

  function pageType() {
    if (!location.pathname.startsWith(coursePath)) return "other";
    const detail = location.pathname.slice(coursePath.length);
    if (/^video\/\d+\/?$/.test(detail)) return "video";
    if (/^exercise\/\d+\/?$/.test(detail)) return "exercise";
    return "other";
  }

  function visible(element) {
    return Boolean(element?.getClientRects().length && getComputedStyle(element).visibility === "visible");
  }

  function directory() {
    const nav = document.querySelector(directorySelector);
    const rows = [...(nav?.querySelectorAll(".leaf-item") ?? [])].map((element) => ({
      element,
      title: element.querySelector(".leaf-item-title")?.textContent.trim() ?? "",
      type: element.querySelector(".leaf-item-tag")?.textContent.trim() ?? ""
    }));
    const collapsed = [...(nav?.querySelectorAll(".nav-item-title:not(.is-expand)") ?? [])]
      .filter((title) => title.querySelector(".expand-icon"));
    const filtered = Boolean(nav?.querySelector("input.el-input__inner")?.value.trim());
    return { rows, collapsed, filtered };
  }

  function expandDirectory() {
    const owner = activation;
    if (!owner || pageType() === "other") return;
    if (owner.directoryWork) return owner.directoryWork;
    owner.directoryWork = (async () => {
      const expanded = new Set();
      for (let level = 0; level < 8 && activation === owner && pageType() !== "other"; level++) {
        const { collapsed, filtered } = directory();
        if (filtered || collapsed.length === 0) break;
        const pending = collapsed.filter((title) => !expanded.has(title));
        if (pending.length === 0) break;
        for (const title of pending) {
          expanded.add(title);
          title.click();
        }
        await wait(100);
      }
    })().finally(() => { owner.directoryWork = null; });
    return owner.directoryWork;
  }

  function completed(row) {
    const element = row.element;
    if (element.querySelector(".leaf-item-status .icon-yuanquangou-mianzhuang")) return true;
    const pie = element.querySelector(".leaf-item-status .status-pie");
    return Number(pie?.style.getPropertyValue("--p") || 0) >= 100;
  }

  function stop(message = "连播已停止") {
    if (run) {
      clearInterval(run.interval);
      if (chrome.runtime.id) void sendSession(run, "stop").catch(() => {});
    }
    speed.setAutomatic(false);
    run = null;
    status = message;
  }

  function disablePage() {
    activation = null;
    pageChanges.disconnect();
    quizShortcuts.attach(null);
    stop("连播未开启");
  }

  function checkPage() {
    if (activation && (pageType() === "other" || !document.querySelector(directorySelector))) disablePage();
  }

  function currentEnding(runState, track) {
    return run === runState && runState.track === track && location.pathname === track.path &&
      track.video.isConnected && track.finished && (track.video.paused || track.video.ended);
  }

  function atVideoEnd(video) {
    return video.ended && Number.isFinite(video.duration) && video.duration > 0 &&
      video.duration - video.currentTime <= 1.5;
  }

  async function advance(runState, track) {
    track.advancing = true;
    status = "本节已播完，准备下一节…";
    await wait(3000);
    if (!currentEnding(runState, track) || playerPrompt(track.video)) {
      track.advancing = false;
      return;
    }

    await expandDirectory();
    if (!currentEnding(runState, track) || playerPrompt(track.video)) {
      track.advancing = false;
      return;
    }

    const { rows, filtered, collapsed } = directory();
    if (filtered) return stop("目录正在搜索，清空搜索框后可继续连播");
    if (collapsed.length) return stop("目录未能展开，请展开目录后重新开始");

    const current = rows.findIndex((row) => row.type === "视频" && row.element.classList.contains("is-active"));
    if (current < 0) return stop("目录未定位到当前视频，请在目录中重新选中本节");

    const next = rows.slice(current + 1).find((row) => row.type === "视频" &&
      (!settings.skipCompleted || !completed(row)));
    if (!next) return stop("本节播完，后面没有待播视频");

    runState.switching = { from: track.path, until: Date.now() + 20000 };
    status = `即将播放 ${next.title}`;
    next.element.click();
  }

  function playerPrompt(video) {
    const wrapper = video.closest(".xt_video_player_wrap");
    if (visible(wrapper?.querySelector(".xt_video_player_alertbox"))) return true;
    return [...document.querySelectorAll(".detail-container [role=dialog], .detail-container .el-dialog")]
      .some(visible);
  }

  function playButton(video) {
    const wrapper = video.closest(".xt_video_player_wrap");
    return [wrapper?.querySelector(".xt_video_bit_play_btn"),
      wrapper?.querySelector(".xt_video_player_play_btn:not(.xt_video_player_play_btn_pause)")]
      .find((button) => visible(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true");
  }

  async function resumeInBackground(session, track, now) {
    const { video } = track;
    track.resumeUntil = -1;
    track.resumeRequestedAt = now;
    track.resumePending = true;
    status = "切到后台后正在尝试恢复播放";
    playButton(video)?.click();
    try {
      await wait(650);
      if (run !== session || session.track !== track || location.pathname !== track.path ||
          !settings.backgroundPlayback || !session.inBackground || !video.isConnected ||
          track.manuallyPaused || !video.paused || video.ended || video.readyState < 1 || playerPrompt(video)) return;

      // Try the browser's regular media playback once if the course button did not start it.
      await video.play();
    } catch {
      // The browser can require a fresh user gesture or the site can pause media again.
    } finally {
      track.resumePending = false;
      if (run === session) wake();
    }
  }

  function observePlayback(track, now) {
    if (track.video.currentTime !== track.position) {
      track.position = track.video.currentTime;
      track.progressAt = now;
    }
    if (!track.video.paused) {
      if (!track.wasPlaying) track.progressAt = now;
      track.hasPlayed = true;
      track.wasPlaying = true;
      track.pausedAt = null;
      track.manuallyPaused = false;
    } else if (track.wasPlaying) {
      track.wasPlaying = false;
      track.pausedAt = now;
      track.manuallyPaused = now <= track.manualIntentUntil;
    }
  }

  function sendSession(session, action, hold = false) {
    return chrome.runtime.sendMessage({ target: "yuketang-session", action, token: session.token, hold });
  }

  function syncPower(session) {
    if (session.requestInFlight || Date.now() < session.retryAfter) return;
    const track = session.track;
    const hold = settings.keepSystemAwake && !session.frozen && Boolean(!track?.blocked &&
      (session.switching || track?.advancing || track?.resumePending || (track && !track.video.paused &&
        performance.now() - track.progressAt <= 60_000)));
    if (session.registered && session.lastHold === hold && (!hold || Date.now() < session.renewAfter)) return;

    session.requestInFlight = true;
    void sendSession(session, session.registered ? "lease" : "start", hold).then((reply) => {
      if (run !== session) return;
      session.registered = Boolean(reply && !reply.error && !reply.missing);
      session.powerActive = Boolean(reply?.powerActive);
      session.lastHold = hold;
      session.renewAfter = Date.now() + 45_000;
      if (reply?.mode) setEnvironment(reply.mode);
    }).catch(() => {
      session.registered = false;
      session.powerActive = false;
    }).finally(() => {
      session.requestInFlight = false;
      if (!session.registered) session.retryAfter = Date.now() + 10_000;
      if (run === session) wake();
    });
  }

  function tick() {
    checkPage();
    updatePlayback();
    if (run) {
      speed.refresh();
      syncPower(run);
    }
  }

  function updatePlayback() {
    if (!run) return;
    if (!chrome.runtime.id) return stop();
    if (pageType() !== "video") return stop("已离开视频页，连播已停止");

    const path = location.pathname;
    const video = document.querySelector(videoSelector);
    const source = video?.currentSrc || video?.getAttribute("src") || "";
    const samePlayer = run.track && run.track.video === video && run.track.source === source;
    if (run.switching) {
      if (run.switching.from === path || !video || samePlayer) {
        if (Date.now() >= run.switching.until) stop("下一节播放器未就绪，请在课程目录中手动选择");
        return;
      }
      run.switching = null;
      run.track = null;
    }
    if (!video || (run.track?.path !== path && samePlayer)) {
      status = "正在等待雨课堂播放器…";
      return;
    }
    if (!samePlayer || run.track.path !== path) {
      run.track = {
        path, video, source, tried: false, advancing: false, hasPlayed: false, finished: false,
        wasPlaying: false, pausedAt: null, manuallyPaused: false, manualIntentUntil: -1, resumeUntil: -1,
        position: video.currentTime, progressAt: performance.now(), blocked: false
      };
    }

    const track = run.track;
    const now = performance.now();
    observePlayback(track, now);
    if (track.advancing) return;
    track.blocked = playerPrompt(video);
    if (track.blocked) {
      status = "播放器有提示，请先在雨课堂页面处理";
      return;
    }
    if (video.error) {
      stop("播放器加载失败，请在雨课堂页面重试");
      return;
    }
    if (track.finished || video.ended) {
      if (track.finished || atVideoEnd(video)) {
        track.finished = true;
        void advance(run, track).catch(() => {
          if (run?.track === track) stop("未能切换下一节，请在课程目录中手动选择");
        });
      } else {
        stop("视频提前结束，请在课程页面检查播放状态");
      }
      return;
    }
    if (!video.paused) {
      status = run.inBackground ? "后台播放中，播完后接播" : "正在播放，播完后接播";
      return;
    }
    if (track.hasPlayed || track.tried) {
      if (track.resumePending) return;
      const mayResume = settings.backgroundPlayback && run.inBackground && !track.manuallyPaused && now <= track.resumeUntil;
      if (mayResume) {
        void resumeInBackground(run, track, now);
      } else {
        status = run.inBackground ? "后台播放已暂停，可返回课程页继续" : "播放已暂停，可点雨课堂播放器继续";
      }
      return;
    }

    const play = playButton(video);
    if (play) {
      track.tried = true;
      status = "已请求播放，正在等待播放器…";
      play.click();
    } else {
      status = "请点雨课堂播放器开始，播完后会接播";
    }
  }

  let tickQueued = false;
  function wake() {
    if (!run || tickQueued) return;
    tickQueued = true;
    queueMicrotask(() => {
      tickQueued = false;
      tick();
    });
  }

  // Detect route changes and wake playback when the site inserts a new player.
  const pageChanges = new MutationObserver((records) => {
    checkPage();
    if (!run) return;
    if (run?.track?.video.isConnected && run.track.path === location.pathname && !run.switching) return;
    if (records.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some((node) =>
      node.nodeType === Node.ELEMENT_NODE &&
        (node.matches("video.xt_video_player") || node.querySelector("video.xt_video_player"))))) wake();
  });

  function handleMedia(event) {
    const video = event.target;
    if (!event.isTrusted || !run || !video.matches?.(videoSelector)) return;
    if (run.track?.video === video && run.track.path === location.pathname) {
      // Capture a genuine end before the site resets its player.
      if (event.type === "ended" && atVideoEnd(video)) run.track.finished = true;
      if (event.type === "play") run.track.finished = false;
    }
    wake();
  }

  for (const name of ["loadedmetadata", "canplay", "play", "playing", "pause", "ended", "error"]) {
    document.addEventListener(name, handleMedia, true);
  }

  function handleSpeedMedia(event) {
    if (activation && event.isTrusted && event.target.matches?.(videoSelector)) speed.handleEvent(event);
  }

  for (const name of ["loadstart", "loadedmetadata", "canplay", "playing"]) {
    document.addEventListener(name, handleSpeedMedia, true);
  }

  function setEnvironment(mode) {
    if (!run) return;
    const previousMode = run.mode;
    if (mode) run.mode = mode;
    const track = run.track;
    const inBackground = document.hidden || run.windowBlurred || run.mode !== "foreground";
    const becameMinimizedOrLocked = previousMode !== run.mode && ["minimized", "locked"].includes(run.mode);
    if (inBackground !== run.inBackground || becameMinimizedOrLocked) {
      run.inBackground = inBackground;
      if (track) {
        const now = performance.now();
        observePlayback(track, now);
        // A foreground pause may arrive just before the visibility change.
        const justPaused = track.pausedAt !== null && now - track.pausedAt <= 3000;
        const justRequestedResume = track.resumePending || (track.resumeRequestedAt !== undefined && now - track.resumeRequestedAt <= 1500);
        track.resumeUntil = inBackground && settings.backgroundPlayback && !track.manuallyPaused &&
          !justRequestedResume && (!track.video.paused || justPaused) ? now + 8000 : -1;
      }
    }
    wake();
  }

  document.addEventListener("visibilitychange", () => setEnvironment());
  window.addEventListener("blur", () => {
    if (!run) return;
    run.windowBlurred = true;
    setEnvironment();
  });
  window.addEventListener("focus", () => {
    if (!run) return;
    run.windowBlurred = false;
    setEnvironment();
  });
  document.addEventListener("freeze", () => {
    if (run) {
      run.frozen = true;
      run.powerActive = false;
    }
    wake();
  });
  document.addEventListener("resume", () => {
    if (run) {
      run.frozen = false;
      run.lastHold = null;
    }
    setEnvironment();
  });
  window.addEventListener("pagehide", disablePage);
  window.addEventListener("popstate", () => {
    checkPage();
    syncQuizShortcuts();
  });
  document.addEventListener("load", (event) => {
    if (activation && event.target.id === "iframeExerciseId") syncQuizShortcuts();
  }, true);

  function markManualPause() {
    const track = run?.track;
    if (!track || track.video.paused) return;
    track.manualIntentUntil = performance.now() + 1000;
    track.resumeUntil = -1;
  }

  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const control = event.target.closest?.(playControls);
    if (control?.closest(".xt_video_player_wrap") === run?.track?.video.closest(".xt_video_player_wrap")) {
      markManualPause();
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.repeat) return;
    if (["MediaPause", "MediaPlayPause"].includes(event.key) ||
        (event.code === "Space" && event.target.closest?.(".xt_video_player_wrap"))) markManualPause();
  }, true);

  function quizFrame() {
    const frame = document.querySelector("iframe#iframeExerciseId");
    if (!frame) return null;
    try {
      const url = new URL(frame.src, location.href);
      if (url.origin === location.origin && url.pathname.startsWith(framePath)) return frame;
    } catch {
      return null;
    }
    return null;
  }

  function quizDocument() {
    if (!activation || !settings.quizEnabled || pageType() !== "exercise") return null;
    return quizFrame()?.contentDocument ?? null;
  }

  function syncQuizShortcuts() {
    quizShortcuts.attach(quizDocument());
  }

  function enablePage() {
    if (activation) return true;
    const page = pageType();
    const player = page === "video" && document.querySelector(videoSelector);
    const frame = page === "exercise" && quizFrame();
    if ((!player && !frame) || !document.querySelector(directorySelector)) return false;
    activation = { directoryWork: null };
    status = "连播未开启";
    pageChanges.observe(document.body, { childList: true, subtree: true });
    return true;
  }

  function snapshot() {
    if (!activation) return { enabled: false, active: false, quizzes: [] };
    const page = pageType();
    const { rows, collapsed, filtered } = directory();
    const current = rows.find((row) => row.element.classList.contains("is-active"));
    const quizzes = settings.quizEnabled ? rows.flatMap((row, index) =>
      row.type === "作业" && row.title.includes("测验") ? [{ index, title: row.title }] : []) : [];
    const quiz = quizDocument();
    quizShortcuts.attach(quiz);
    return {
      enabled: true,
      page,
      active: Boolean(run),
      status: page === "exercise" ? "已启用当前测验页面" : status,
      ...speed.snapshot(),
      powerActive: Boolean(run?.powerActive),
      powerError: Boolean(run && settings.keepSystemAwake && !run.registered && run.retryAfter),
      currentTitle: current?.title ?? "",
      quizzes,
      collapsed: collapsed.length > 0,
      filtered,
      quizProgress: quiz?.querySelector(".aside-body--progress")?.textContent.trim().match(/\d+\s*\/\s*\d+\s*题/)?.[0] ?? "",
      quizPrevious: Boolean(quiz && quizButton(quiz, "previous")),
      quizNext: Boolean(quiz && quizButton(quiz, "next"))
    };
  }

  async function command(message) {
    checkPage();
    if (message.action === "set-enabled") {
      if (message.enabled !== true) disablePage();
      else if (!enablePage()) {
        return { enabled: false, status: "未识别到播放器或测验。请登录并打开本课程，等页面加载后再开启。" };
      }
      return snapshot();
    }
    const owner = activation;
    if (!owner) return snapshot();
    // Storage changes normally arrive immediately, but a popup action can race their delivery.
    if (message.action.startsWith("quiz")) {
      const saved = await chrome.storage.local.get({ quizEnabled: false });
      checkPage();
      if (activation !== owner) return snapshot();
      settings.quizEnabled = saved.quizEnabled;
    }
    if (message.action === "use-highest-speed" && pageType() === "video") speed.useHighest();

    if (message.action === "toggle") {
      if (run) stop();
      else if (pageType() === "video") {
        run = {
          token: crypto.randomUUID(), mode: "foreground", inBackground: document.hidden, windowBlurred: false, frozen: false,
          track: null, switching: null, interval: setInterval(tick, 600),
          registered: false, requestInFlight: false, lastHold: null, powerActive: false, retryAfter: 0, renewAfter: 0
        };
        speed.setAutomatic(true);
        tick();
      }
    }
    if (settings.quizEnabled) {
      if (message.action === "quiz-directory") await expandDirectory();
      if (message.action === "quiz-open") {
        const row = directory().rows[message.index];
        if (row?.type === "作业" && row.title === message.title && row.title.includes("测验")) {
          if (run) stop("已停止连播，可以开始做测验");
          if (!row.element.classList.contains("is-active")) row.element.click();
        }
      }
      if (message.action === "quiz-turn" && ["previous", "next"].includes(message.direction)) {
        const quiz = quizDocument();
        if (quiz) quizButton(quiz, message.direction)?.click();
      }
    }
    return snapshot();
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.target !== "yuketang-course" || typeof message.action !== "string") return;
    if (message.action === "environment") {
      if (run?.token === message.token) setEnvironment(message.mode);
      return;
    }
    settingsReady.then(() => command(message)).then(respond).catch(() => {
      respond({ error: "雨课堂页面未响应，请刷新课程页后重试" });
    });
    return true;
  });
})();
