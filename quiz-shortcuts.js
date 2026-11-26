"use strict";

(() => {
  if (window === window.top) return;

  let enabled = false;
  const settingsReady = chrome.storage.local.get({ quizEnabled: false }).then((settings) => {
    enabled = settings.quizEnabled;
  }).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.quizEnabled) {
      void settingsReady.then(() => { enabled = Boolean(changes.quizEnabled.newValue); });
    }
  });

  document.addEventListener("keydown", (event) => {
    if (!enabled || !chrome.runtime.id || event.defaultPrevented || event.repeat ||
        event.isComposing || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.target.closest?.("textarea,select,[contenteditable]:not([contenteditable='false']),input:not([type=radio]):not([type=checkbox])")) return;

    const button = quizButton(document, event.key === "ArrowLeft" ? "previous" : "next");
    event.preventDefault();
    if (button) button.click();
  });
})();
