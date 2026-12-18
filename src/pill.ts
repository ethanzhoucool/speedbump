// Floating session timer on limited sites. Shadow DOM keeps the page's CSS out. It's meant to be glanced at,
// so it counts in whole minutes, looks the same the whole way down, and can be hidden.
// This is a classic content script, so it can't import; PillInfo mirrors messages.ts.
(() => {
  interface PillInfo { groupId: string; end: number; halfway: number; intent: string }
  const w = window as Window & { __speedbump?: boolean };
  if (window.top !== window || w.__speedbump) return;
  w.__speedbump = true;

  let host: HTMLDivElement | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let info: PillInfo | null = null;

  function mount() {
    host = document.createElement("div");
    host.style.cssText = "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .p { display:flex; align-items:center; gap:2px; padding:4px 4px 4px 12px; border-radius:999px;
             font:400 12px/1.2 ui-sans-serif,-apple-system,system-ui,sans-serif; color:#d6d1e2;
             background:rgb(38 35 48 / .82); backdrop-filter:blur(12px); -webkit-backdrop-filter:blur(12px);
             max-width:min(360px, calc(100vw - 32px)); opacity:.9; transition:opacity .2s; }
        .p:hover, .p:focus-within { opacity:1; }
        .t { white-space:nowrap; margin-right:6px; }
        .i { color:#a8a2b8; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-right:6px; }
        .i:empty { display:none; }
        button { all:unset; box-sizing:border-box; flex:none; cursor:pointer; height:24px; padding:0 9px; border-radius:999px; color:#d6d1e2; display:grid; place-items:center; }
        button:hover { background:rgb(255 255 255 / .12); color:#fff; }
        button:focus-visible { outline:2px solid #b7a6f4; outline-offset:-2px; }
        .x { width:24px; padding:0; }
        .x svg { display:block; }
      </style>
      <div class="p" part="pill">
        <span class="t"></span>
        <span class="i"></span>
        <button type="button" class="end">End</button>
        <button type="button" class="x" aria-label="Hide timer" title="Hide until your next session. The minutes stay on Speedbump's icon."><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg></button>
      </div>`;
    const t = root.querySelector(".t")!;
    const i = root.querySelector(".i")!;
    const end = root.querySelector<HTMLButtonElement>(".end")!;
    end.addEventListener("click", () => chrome.runtime.sendMessage({ type: "end", groupId: info?.groupId }));
    root.querySelector(".x")!.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "hidePill", groupId: info?.groupId });
      unmount();
    });
    document.documentElement.appendChild(host);
    const set = (el: Element, text: string) => { if (el.textContent !== text) el.textContent = text; };
    const paint = () => {
      if (!info) return;
      const left = info.end - Date.now();
      set(t, `${Math.max(1, Math.ceil(left / 60_000))} min left`);
      set(i, info.intent);
      const title = Date.now() <= info.halfway
        ? `End now and get ${Math.round((info.end - info.halfway) / 6000) / 10} min back`
        : "End now. You're past halfway, so no time comes back.";
      if (end.title !== title) end.title = title;
      if (left <= 0) refresh();
    };
    paint();
    timer = setInterval(paint, 1000);
  }

  function unmount() {
    clearInterval(timer);
    host?.remove();
    host = null;
  }

  async function refresh() {
    try {
      info = await chrome.runtime.sendMessage({ type: "pill" });
    } catch {
      return;
    }
    unmount();
    if (info) mount();
  }

  refresh();
  chrome.storage.onChanged.addListener((c) => { if (c.state) refresh(); });
})();
