(function (window, document) {
  "use strict";

  const VALID_MODES = new Set(["briefing", "explorer"]);

  function resolveModeFromHash(hash) {
    const clean = String(hash || "")
      .replace(/^#/, "")
      .trim()
      .toLowerCase();
    if (clean === "explorer" || clean === "dashboard") {
      return "explorer";
    }
    return "briefing";
  }

  let currentMode = null;

  function applyMode(nextMode, options = {}) {
    const mode = VALID_MODES.has(nextMode) ? nextMode : "briefing";
    const updateHash = options.updateHash !== false;

    if (updateHash) {
      const targetHash = `#${mode}`;
      if (window.location.hash !== targetHash) {
        if (window.history && typeof window.history.replaceState === "function") {
          window.history.replaceState(null, "", targetHash);
        } else {
          window.location.hash = targetHash;
        }
      }
    }

    currentMode = mode;
    document.body.dataset.mode = mode;

    const narrativeEl = document.querySelector("#narrative");
    const dashboardEl = document.querySelector("#dashboard");
    if (narrativeEl) {
      narrativeEl.hidden = mode !== "briefing";
    }
    if (dashboardEl) {
      dashboardEl.hidden = mode !== "explorer";
    }

    document.querySelectorAll("[data-mode-link]").forEach((link) => {
      const active = link.dataset.modeLink === mode;
      link.classList.toggle("is-active", active);
      if (active) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    });

    if (options.scrollTop !== false) {
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    window.dispatchEvent(
      new CustomEvent("space-debris:modechange", { detail: { mode } })
    );
  }

  function handleClick(event) {
    const trigger = event.target.closest("[data-switch-mode], [data-mode-link]");
    if (!trigger) {
      return;
    }
    const targetMode =
      trigger.dataset.switchMode || trigger.dataset.modeLink;
    if (!VALID_MODES.has(targetMode)) {
      return;
    }
    event.preventDefault();
    applyMode(targetMode, { updateHash: true, scrollTop: true });
  }

  function handleHashChange() {
    const nextMode = resolveModeFromHash(window.location.hash);
    if (nextMode !== currentMode) {
      applyMode(nextMode, { updateHash: false, scrollTop: true });
    }
  }

  function boot() {
    document.addEventListener("click", handleClick);
    window.addEventListener("hashchange", handleHashChange);
    const initialMode = resolveModeFromHash(window.location.hash);
    applyMode(initialMode, { updateHash: false, scrollTop: false });
  }

  window.SpaceDebrisRouter = Object.freeze({
    getMode: () => currentMode || "briefing",
    setMode: (mode) => applyMode(mode, { updateHash: true, scrollTop: true }),
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})(window, document);
