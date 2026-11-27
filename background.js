"use strict";

const sessionsKey = "coursePlaybackSessions";
const expiryAlarm = "course-power-expiry";
const leaseDuration = 150_000;
const courseVideo = /^https:\/\/(?:qustgrad|www)\.yuketang\.cn\/ai-workspace\/lms-graph\/33863006\/video\/\d+\/?(?:[?#]|$)/;

// Serialize storage changes across tab events and messages from multiple course tabs.
let pending = Promise.resolve();
function enqueue(operation) {
  const result = pending.then(operation);
  pending = result.catch(() => {});
  return result;
}

async function readSessions() {
  const result = await chrome.storage.session.get(sessionsKey);
  return result[sessionsKey] ?? {};
}

async function writeSessions(sessions) {
  const now = Date.now();
  const expiries = Object.values(sessions).map((entry) => entry.powerUntil).filter((until) => until > now);
  const keepAwake = expiries.length > 0;
  // Persist before making the power request so a restarted worker can release it.
  await chrome.storage.session.set({ [sessionsKey]: sessions });
  if (keepAwake) {
    await chrome.alarms.create(expiryAlarm, { when: Math.min(...expiries) });
    chrome.power.requestKeepAwake("system");
  } else {
    chrome.power.releaseKeepAwake();
    await chrome.alarms.clear(expiryAlarm);
  }
  return keepAwake;
}

async function tabMode(tab, locked, change = {}) {
  if (locked) return "locked";
  const window = change.window?.id === tab.windowId ? change.window : await chrome.windows.get(tab.windowId);
  if (window.state === "minimized") return "minimized";
  const focused = change.focusedWindowId === undefined ? window.focused : change.focusedWindowId === tab.windowId;
  return tab.active && focused ? "foreground" : "background";
}

async function screenLocked() {
  return (await chrome.idle.queryState(60).catch(() => "active")) === "locked";
}

async function handleSession(message, tab) {
  const sessions = await readSessions();
  const previous = sessions[tab.id];
  if (message.action === "stop") {
    if (previous?.token === message.token) {
      delete sessions[tab.id];
      await writeSessions(sessions);
    }
    return {};
  }
  if (message.action !== "start" && previous?.token !== message.token) return { missing: true };

  const requested = message.hold === true && !tab.frozen && !tab.discarded;
  const mode = await tabMode(tab, await screenLocked()).catch(() => previous?.mode ?? "foreground");
  const powerUntil = requested ? Date.now() + leaseDuration : 0;
  sessions[tab.id] = { token: message.token, mode, powerUntil };
  const keepAwake = await writeSessions(sessions);
  return { mode, powerActive: keepAwake && requested };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const tab = sender.tab;
  if (message?.target !== "yuketang-session" || !["start", "lease", "stop"].includes(message.action) ||
      typeof message.token !== "string" || !Number.isInteger(tab?.id) || sender.frameId !== 0 ||
      !courseVideo.test(sender.url ?? "")) return;

  enqueue(() => handleSession(message, tab)).then(respond, () => respond({ error: true }));
  return true;
});

async function publishModes(change) {
  const sessions = await readSessions();
  const tabIds = Object.keys(sessions);
  if (!tabIds.length) return;
  const locked = change.locked ?? await screenLocked();
  let changed = false;
  for (const id of tabIds) {
    const tab = await chrome.tabs.get(Number(id)).catch(() => null);
    if (!tab) {
      delete sessions[id];
      changed = true;
      continue;
    }
    const entry = sessions[id];
    const mode = await tabMode(tab, locked, change).catch(() => entry.mode);
    if (mode === entry.mode) continue;
    entry.mode = mode;
    changed = true;
    void chrome.tabs.sendMessage(tab.id, { target: "yuketang-course", action: "environment", token: entry.token, mode },
      { frameId: 0 }).catch(() => {});
  }
  if (changed) await writeSessions(sessions);
}

function updateModes(change = {}) {
  void enqueue(() => publishModes(change)).catch(() => {});
}

chrome.windows.onFocusChanged.addListener((focusedWindowId) => updateModes({ focusedWindowId }));
chrome.windows.onBoundsChanged.addListener((window) => updateModes({ window }));
chrome.tabs.onActivated.addListener(() => updateModes());
chrome.tabs.onAttached.addListener(() => updateModes());
chrome.idle.onStateChanged.addListener((state) => updateModes({ locked: state === "locked" }));

function clearTab(tabId, frozen = false) {
  void enqueue(async () => {
    const sessions = await readSessions();
    if (!sessions[tabId]) return;
    if (frozen) sessions[tabId].powerUntil = 0;
    else delete sessions[tabId];
    await writeSessions(sessions);
  }).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId) => clearTab(tabId));
chrome.tabs.onReplaced.addListener((addedId, removedId) => clearTab(removedId));
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.discarded || change.status === "loading") clearTab(tabId);
  else if (change.frozen) clearTab(tabId, true);
  else if (change.frozen === false) updateModes();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== expiryAlarm) return;
  void enqueue(async () => writeSessions(await readSessions())).catch(() => {});
});
