"use strict";

function createQuizShortcuts(getQuizDocument) {
  let quizDocument = null;

  function handleKey(event) {
    if (!chrome.runtime.id || event.currentTarget !== getQuizDocument() || event.defaultPrevented || event.repeat ||
        event.isComposing || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    if (event.target.closest?.("textarea,select,[contenteditable]:not([contenteditable='false']),input:not([type=radio]):not([type=checkbox])")) return;

    const button = quizButton(event.currentTarget, event.key === "ArrowLeft" ? "previous" : "next");
    event.preventDefault();
    if (button) button.click();
  }

  function attach(document) {
    if (document === quizDocument) return;
    quizDocument?.removeEventListener("keydown", handleKey);
    quizDocument = document;
    quizDocument?.addEventListener("keydown", handleKey);
  }

  return { attach };
}
