"use strict";

function createPlaybackSpeedController(getVideo, getLesson) {
  const attemptsPerVideo = 2;
  let automatic = false;
  let requestedLesson = null;
  let track = null;

  function available(element) {
    return element && !element.matches("[hidden], [disabled], [aria-disabled='true'], .is-disabled, .disabled") &&
      getComputedStyle(element).display !== "none";
  }

  function highestOption(video) {
    const menu = video?.closest(".xt_video_player_wrap")?.querySelector(".xt_video_player_speed");
    if (!available(menu)) return null;
    let highest = null;
    for (const option of menu.querySelectorAll("li[data-speed]")) {
      const rate = Number(option.dataset.speed);
      if (available(option) && Number.isFinite(rate) && rate > (highest?.rate ?? 0)) highest = { menu, option, rate };
    }
    return highest;
  }

  function selectOption({ menu, option }) {
    const optionRect = option.getBoundingClientRect();
    const rect = optionRect.width ? optionRect : menu.getBoundingClientRect();
    const pointer = { bubbles: true, clientX: Math.round(rect.left + rect.width / 2), clientY: Math.round(rect.top + rect.height / 2) };
    // The desktop player accepts the option after the pointer moves within its speed control.
    option.dispatchEvent(new MouseEvent("mouseover", pointer));
    option.dispatchEvent(new MouseEvent("mousemove", { ...pointer, clientX: pointer.clientX + 1 }));
    option.click();
    option.dispatchEvent(new MouseEvent("mouseout", pointer));
  }

  function clearTrack() {
    if (track?.timer != null) clearTimeout(track.timer);
    track = null;
  }

  function refresh() {
    const lesson = getLesson();
    if (!automatic && requestedLesson !== lesson) return;
    const video = getVideo();
    if (!video) return;
    const source = video.currentSrc || video.getAttribute("src") || "";
    if (track?.video !== video || track.lesson !== lesson || track.source !== source) {
      clearTrack();
      track = { video, lesson, source, attempts: 0, timer: null, settledRate: null };
    }
    if (track.timer !== null || video.paused || video.ended || video.readyState < 2) return;
    const highest = highestOption(video);
    if (!highest || track.settledRate === highest.rate || track.attempts >= attemptsPerVideo) return;
    if (video.playbackRate === highest.rate) {
      track.settledRate = highest.rate;
      return;
    }

    const pending = track;
    pending.attempts++;
    selectOption(highest);
    if (track !== pending) return;
    pending.timer = setTimeout(() => {
      pending.timer = null;
      if (track !== pending || getVideo() !== video || getLesson() !== lesson) return;
      if (video.playbackRate === highest.rate) pending.settledRate = highest.rate;
      else refresh();
    }, 650);
  }

  function setAutomatic(enabled) {
    automatic = enabled;
    requestedLesson = null;
    clearTrack();
  }

  function useHighest() {
    requestedLesson = getLesson();
    clearTrack();
    refresh();
  }

  function handleEvent(event) {
    if (event.target !== getVideo()) return;
    if (event.type === "loadstart") clearTrack();
    else refresh();
  }

  function snapshot() {
    const video = getVideo();
    const highest = highestOption(video)?.rate ?? null;
    const actual = video?.playbackRate ?? null;
    const pending = track?.video === video && track.lesson === getLesson() ? track : null;
    let notice = "";
    if (video && !highest && video.readyState >= 2) notice = "此视频没有可用的网页倍速档位";
    if (pending && highest !== null && highest !== actual) {
      if (pending.settledRate === highest || (pending.attempts >= attemptsPerVideo && pending.timer === null)) {
        notice = "雨课堂未维持最高档，当前速度由网页播放器决定";
      } else if (video.paused && !video.ended) notice = "开始播放后会选择网页最高档";
      else if (pending.timer !== null) notice = "正在确认网页倍速";
    }
    return { maximumRate: highest, actualRate: actual, speedNotice: notice };
  }

  return { setAutomatic, useHighest, refresh, handleEvent, snapshot };
}
