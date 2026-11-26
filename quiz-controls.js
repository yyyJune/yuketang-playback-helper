"use strict";

function quizButton(quizDocument, direction) {
  const label = direction === "previous" ? "上一题" : "下一题";
  return [...quizDocument.querySelectorAll(".problem-fixedbar button")].find(
    (button) => button.textContent.trim() === label &&
      button.getClientRects().length && !button.disabled &&
      button.getAttribute("aria-disabled") !== "true" &&
      !button.classList.contains("is-disabled")
  );
}
