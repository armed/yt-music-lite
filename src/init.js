(() => {
  if (window.top !== window || location.hostname !== "music.youtube.com") return;

  const INTERACTIVE =
    "a,button,input,textarea,select,video,[contenteditable],[draggable=true]," +
    "[role=button],[role=slider],[role=menuitem],[role=option],[role=tab],[role=link]," +
    "[role=checkbox],[role=switch],[role=listbox],[role=menu],tp-yt-paper-slider";

  const NAV_BAR_HEIGHT = 84;

  const mount = () => {
    const style = document.createElement("style");
    style.textContent = `
      html { background: #030303; scrollbar-width: none; --ytmusic-nav-bar-height: ${NAV_BAR_HEIGHT}px !important; }
      ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
      *, *::before, *::after { -webkit-user-select: none !important; user-select: none !important; }
      input, textarea, [contenteditable], [contenteditable] * {
        -webkit-user-select: text !important; user-select: text !important;
      }
    `;
    document.documentElement.append(style);

    const inInteractive = (path) =>
      path.some((el) => {
        if (!(el instanceof Element)) return false;
        if (el.matches(INTERACTIVE)) return true;
        const cursor = getComputedStyle(el).cursor;
        return cursor !== "auto" && cursor !== "default";
      });

    document.addEventListener(
      "mousedown",
      (e) => {
        if (e.button !== 0) return;
        if (e.clientX >= document.documentElement.clientWidth) return;
        if (inInteractive(e.composedPath())) return;
        e.preventDefault();
        const invoke = window.__TAURI_INTERNALS__?.invoke;
        if (!invoke) return;
        const maximize = e.detail === 2 && e.clientY < NAV_BAR_HEIGHT;
        invoke(maximize ? "toggle_maximize" : "start_drag").catch(() => {});
      },
      true,
    );
  };
  if (document.documentElement) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  const $ = (s) => document.querySelector(s);
  const video = () => $("video");
  const click = (...selectors) => {
    for (const s of selectors) {
      const el = $(s);
      if (el) return el.click();
    }
  };

  const queueState = () => {
    try {
      return $("ytmusic-player-queue").queue.store.store.getState().queue;
    } catch {
      return {};
    }
  };

  window.__ytm = {
    play: () => {
      if (video()?.paused) click("ytmusic-player-bar #play-pause-button");
    },
    playPause: () => click("ytmusic-player-bar #play-pause-button"),
    next: () => click("ytmusic-player-bar .next-button"),
    prev: () => click("ytmusic-player-bar .previous-button"),
    like: () =>
      click(
        "ytmusic-player-bar #like-button-renderer #button-shape-like button",
        "ytmusic-player-bar #like-button-renderer .like",
      ),
    dislike: () =>
      click(
        "ytmusic-player-bar #like-button-renderer #button-shape-dislike button",
        "ytmusic-player-bar #like-button-renderer .dislike",
      ),
    toggleShuffle: () => click("ytmusic-player-bar .shuffle"),
    toggleRepeat: () => click("ytmusic-player-bar .repeat"),
    toggleMute: () => {
      const v = video();
      if (v) v.muted = !v.muted;
    },
    seek: (fraction) => {
      const v = video();
      if (v && Number.isFinite(v.duration)) v.currentTime = fraction * v.duration;
    },
  };

  const snapshot = () => {
    const v = video();
    const title = $("ytmusic-player-bar .title")?.textContent?.trim() ?? "";
    const byline = $("ytmusic-player-bar .byline")?.textContent ?? "";
    const cover = $("ytmusic-player-bar img.image")?.src ?? "";
    return {
      title,
      artist: byline.split("•")[0].trim(),
      cover: cover.replace(/=w\d+-h\d+.*$/, "=w544-h544"),
      playing: !!v && !v.paused && !v.ended,
      position: v?.currentTime ?? 0,
      duration: Number.isFinite(v?.duration) ? v.duration : 0,
      muted: !!v?.muted,
      shuffle: !!queueState().shuffleEnabled,
      repeat: queueState().repeatMode ?? "NONE",
      likeStatus:
        $("ytmusic-player-bar ytmusic-like-button-renderer")?.getAttribute("like-status") ??
        "INDIFFERENT",
    };
  };

  const SESSION_PROMPT_COOLDOWN_MS = 60_000;
  let sessionPromptAt = 0;
  const surfaceSessionProblem = () => {
    if (!document.hidden || Date.now() - sessionPromptAt < SESSION_PROMPT_COOLDOWN_MS) return;
    sessionPromptAt = Date.now();
    window.__TAURI_INTERNALS__?.invoke("show_main").catch(() => {});
  };

  const SIGNED_IN_KEY = "ytm-lite.signedIn";
  const REAUTH_AT_KEY = "ytm-lite.reauthAt";
  const REAUTH_COOLDOWN_MS = 10 * 60_000;
  const storage = {
    get: (key) => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set: (key, value) => {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch {}
    },
  };

  const loggedIn = () => window.ytcfg?.get?.("LOGGED_IN");

  const signInUrl = () =>
    document.querySelector('a[href*="accounts.google.com/ServiceLogin"]')?.href ??
    "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&uilel=3&passive=true&continue=" +
      encodeURIComponent(
        "https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=" +
          encodeURIComponent(location.href),
      );

  // The Google account session outlives the youtube.com one (e.g. after a long
  // sleep), so a top-level pass through ServiceLogin restores it without input.
  const handleSessionLoss = () => {
    if (storage.get(SIGNED_IN_KEY) !== "1") return surfaceSessionProblem();
    const lastAttempt = Number(storage.get(REAUTH_AT_KEY)) || 0;
    if (Date.now() - lastAttempt < REAUTH_COOLDOWN_MS) return surfaceSessionProblem();
    storage.set(REAUTH_AT_KEY, String(Date.now()));
    location.assign(signInUrl());
  };

  document.addEventListener(
    "click",
    (e) => {
      const signsOut = e
        .composedPath()
        .some((el) => el instanceof HTMLAnchorElement && /logout/i.test(el.href));
      if (signsOut) storage.set(SIGNED_IN_KEY, null);
    },
    true,
  );

  const nativeFetch = window.fetch;
  window.fetch = async (...args) => {
    const response = await nativeFetch.apply(window, args);
    if (response.status === 401 && response.url.includes("/youtubei/")) handleSessionLoss();
    return response;
  };

  const signInDialogOpen = () =>
    [...document.querySelectorAll("tp-yt-paper-dialog")].some(
      (dialog) =>
        dialog.offsetParent !== null &&
        dialog.querySelector('a[href*="accounts.google.com"], a[href*="ServiceLogin"]'),
    );

  let last = "";
  setInterval(() => {
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    if (!invoke) return;
    const signedIn = loggedIn();
    if (signedIn === true) storage.set(SIGNED_IN_KEY, "1");
    if (signedIn === false || signInDialogOpen()) handleSessionLoss();
    const state = snapshot();
    const json = JSON.stringify(state);
    if (json === last) return;
    last = json;
    invoke("report_state", { state }).catch(() => {});
  }, 500);
})();
