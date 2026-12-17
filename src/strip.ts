// Search-only mode: a site that's out of time stays open with only search left. The service worker decides
// when and sends away any URL that isn't part of it. strip.css hides the rest of the page, keyed on the
// attribute set here. The search page is drawn here too, so it keeps working whatever the site changes.
// It also says why a video opened in a new tab closed, since YouTube plays one at a time.
// This is a classic content script, so it can't import; SearchInfo mirrors messages.ts.
(() => {
  interface SearchInfo { groupId: string; name: string; home: string; action: string; param: string; atHome: boolean; until: number; left: number; nuclear: boolean; searchFirst: boolean }

  const html = document.documentElement;
  let host: HTMLDivElement | null = null;
  let shown = "";
  let video: string | null = null;
  let current: SearchInfo | null = null;

  // Hidden until the worker answers, so a feed never flashes first. If it never answers, the site just opens.
  html.dataset.speedbump = "wait";
  const giveUp = setTimeout(() => { if (html.dataset.speedbump === "wait") delete html.dataset.speedbump; }, 2000);

  const STYLE = `
    :host { color-scheme: light dark; --bg:#f6f5fa; --surface:#fff; --line:rgb(30 20 60 / .14); --text:#17151f; --muted:#615c72; --accent:#6c5bc4; --ink:#fff; }
    @media (prefers-color-scheme: dark) { :host { --bg:#0e0d13; --surface:#16141d; --line:rgb(240 235 255 / .14); --text:#ebe8f4; --muted:#9893aa; --accent:#b7a6f4; --ink:#1a1430; } }
    * { box-sizing:border-box; }
    button:focus-visible, a:focus-visible, input:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    .page { position:fixed; inset:0; display:grid; place-content:center; justify-items:center; gap:14px; padding:24px; background:var(--bg); color:var(--text); font:15px/1.5 ui-sans-serif,-apple-system,system-ui,sans-serif; }
    h1 { margin:0; font-size:24px; font-weight:650; letter-spacing:-.02em; text-align:center; }
    form { display:flex; gap:8px; width:min(560px, calc(100vw - 48px)); margin-top:6px; }
    input { flex:1; min-width:0; padding:12px 18px; border-radius:999px; border:1px solid var(--line); background:var(--surface); color:var(--text); font:inherit; }
    .go { appearance:none; border:0; border-radius:999px; padding:12px 22px; background:var(--accent); color:var(--ink); font:600 14px/1 ui-sans-serif,-apple-system,system-ui,sans-serif; cursor:pointer; }
    .back { margin:0; color:var(--muted); font-size:13px; }
    .more { all:unset; color:var(--muted); font-size:13px; cursor:pointer; text-decoration:underline; text-underline-offset:3px; }
    .more:hover { color:var(--text); }
    .pill { display:flex; align-items:center; gap:8px; padding:8px 8px 8px 14px; border-radius:999px; font:500 13px/1.2 ui-sans-serif,-apple-system,system-ui,sans-serif; color:#ebe8f4; background:rgb(22 20 29 / .92); border:1px solid rgb(255 255 255 / .1); box-shadow:0 8px 28px rgb(0 0 0 / .28); }
    .pill a, .pill button { all:unset; cursor:pointer; padding:6px 11px; border-radius:999px; background:rgb(255 255 255 / .08); font-weight:600; font-size:12px; }
    .pill a:hover, .pill button:hover { background:rgb(255 255 255 / .16); }`;

  const at = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  // YouTube stays search only with time left, and the button is how a session gets asked for.
  const asks = (info: SearchInfo) => info.searchFirst && !info.until && info.left > 0;
  const backText = (info: SearchInfo) =>
    info.nuclear ? `Nuclear mode until ${at(info.until)}. Gaming videos close.`
    : info.until ? `Full site back at ${at(info.until)}.`
    : asks(info) ? `${Math.floor(info.left / 60000)} min of the full site left today.`
    : "Your time is back for the next page you open.";

  function mount(info: SearchInfo) {
    host = document.createElement("div");
    host.style.cssText = `all:initial;position:fixed;z-index:2147483647;${info.atHome ? "inset:0;" : "right:16px;bottom:16px;"}`;
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${STYLE}</style>${info.atHome ? `
      <div class="page">
        <h1>${info.name} is search only</h1>
        <form action="${info.action}" method="get">
          <input name="${info.param}" type="search" placeholder="Search ${info.name}" aria-label="Search ${info.name}" autocomplete="off" required>
          <button class="go">Search</button>
        </form>
        <p class="back">${backText(info)}</p>
        ${info.nuclear ? "" : `<button class="more" data-more>${asks(info) ? `Use the full site` : "Need more time?"}</button>`}
      </div>` : `
      <div class="pill" title="${backText(info)}">
        <span>Search only</span>
        <a href="${info.home}">New search</a>
        ${info.nuclear ? "" : `<button data-more>${asks(info) ? "Full site" : "More time"}</button>`}
      </div>`}`;
    // Nuclear mode closes the gate, so there's no asking for more time while it lasts.
    root.querySelector("[data-more]")?.addEventListener("click", () => chrome.runtime.sendMessage({ type: "openGate", groupId: info.groupId }));
    // Otherwise the site reads what's typed here as its own keyboard shortcuts.
    for (const type of ["keydown", "keypress", "keyup"]) root.addEventListener(type, (e) => e.stopPropagation());
    html.appendChild(host);
    root.querySelector("input")?.focus();
  }

  async function refresh() {
    let reply: SearchInfo | "session" | null = null;
    try {
      reply = await chrome.runtime.sendMessage({ type: "searchOnly", url: location.href });
    } catch {
      // The extension was reloaded or the worker failed, so the site just opens.
    }
    clearTimeout(giveUp);
    const info = reply === "session" ? null : reply;
    current = info;
    // Autoplay, or anything else that goes straight from one video to another. Reaching a new one takes a search.
    const next = location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;
    if (info && video && next && next !== video) return location.replace(info.home);
    video = next;
    const before = html.dataset.speedbump;
    if (reply === "session") html.dataset.speedbump = "session";
    else if (!info) delete html.dataset.speedbump;
    else html.dataset.speedbump = info.atHome ? "home" : info.name.toLowerCase();
    // Stripping a page with a video playing widens the player, and YouTube only resizes the video on this event.
    if (html.dataset.speedbump !== before) window.dispatchEvent(new Event("resize"));
    if (info?.nuclear && next) reportCategory(next);
    const key = JSON.stringify(info);
    if (key === shown) return;
    shown = key;
    host?.remove();
    host = null;
    if (info) mount(info);
  }

  // During nuclear mode the worker closes a video in a category it rules out (Gaming), so it hears about each
  // video. It looks the category up itself: this page's own copy belongs to whichever video loaded first, and
  // YouTube has changed where it keeps it before.
  let reported: string | null = null;
  function reportCategory(id: string) {
    if (reported === id) return;
    reported = id;
    chrome.runtime.sendMessage({ type: "videoCategory", id }).catch(() => {});
  }

  // A finished video goes to the search page before autoplay can start another. With the cooldown over, that next
  // video would count as a visit and start a session. Capturing, because media events don't bubble. An ad ending
  // fires this too, but the wait lets the real video take over, so it no longer reads as ended.
  document.addEventListener("ended", (e) => {
    const v = e.target;
    setTimeout(() => {
      if (!current || !(v instanceof HTMLVideoElement) || !v.ended) return;
      if (document.querySelector(".html5-video-player.ended-mode:not(.ad-showing)")) chrome.runtime.sendMessage({ type: "videoEnded", groupId: current.groupId });
    }, 500);
  }, true);

  // The worker closed a tab this page opened to another video (opensSecondTab in core.ts). This says why, and
  // offers to play the video here instead.
  let note: HTMLDivElement | null = null;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  function oneTab(url: string) {
    if (!/^https:\/\//.test(url)) return;
    note?.remove();
    clearTimeout(noteTimer);
    note = document.createElement("div");
    note.style.cssText = "all:initial;position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;";
    const root = note.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${STYLE}</style><div class="pill" role="status"><span>One video at a time.</span><button>Watch it now</button></div>`;
    root.querySelector("button")!.addEventListener("click", () => location.assign(url));
    html.appendChild(note);
    noteTimer = setTimeout(() => { note?.remove(); note = null; }, 6000);
  }

  chrome.runtime.onMessage.addListener((m: { type?: string; url?: string }) => {
    if (m?.type === "searchOnlyChanged") refresh();
    else if (m?.type === "oneTab" && m.url) oneTab(m.url);
  });
  refresh();
})();
