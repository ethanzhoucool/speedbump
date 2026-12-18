import { MIN, NUCLEAR, refundMs } from "./core.ts";
import type { Summary, SummaryRow } from "./core.ts";
import { send } from "./messages.ts";
import { $, esc, favicon } from "./dom.ts";

const list = $("list");
const tally = $("tally");
const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

let data: Summary | undefined;

function stateText(r: SummaryRow, now: number): [string, string] {
  switch (r.status) {
    case "active": return [`${fmt(r.session!.end - now)} left`, "on"];
    case "cooldown": return [`next at ${new Date(r.cooldownUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`, "cool"];
    case "exhausted": return ["done for today", "cool"];
    default: return [`${r.sessionsLeft} session${r.sessionsLeft === 1 ? "" : "s"} ready`, ""];
  }
}

const nukeMin = $<HTMLInputElement>("nukeMin");
const nukeGo = $<HTMLButtonElement>("nukeGo");
const nukePresets = $("nukePresets");
let nukeArmed: ReturnType<typeof setTimeout> | undefined;

const nukeLength = (m: number) => {
  const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ""}` : `${m} min`;
};

// Null until the box holds a whole number of minutes inside the limits.
function nukeChosen(): number | null {
  const m = Number(nukeMin.value);
  return Number.isInteger(m) && m >= 1 && m <= NUCLEAR.maxMin ? m : null;
}

// It can't be undone, so the first click only arms the button.
function nukeDisarm() {
  clearTimeout(nukeArmed);
  nukeArmed = undefined;
  nukeGo.classList.remove("armed");
  const m = nukeChosen();
  nukeGo.disabled = m === null;
  nukeGo.textContent = m === null ? `Pick 1 to ${NUCLEAR.maxMin} min` : `Go nuclear for ${nukeLength(m)}`;
  nukePresets.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.m) === m)));
}

nukePresets.innerHTML = NUCLEAR.presets.map((m) => `<button type="button" data-m="${m}">${m < 60 ? `${m}m` : `${m / 60}h`}</button>`).join("");
nukePresets.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
  nukeMin.value = b.dataset.m!;
  nukeDisarm();
}));
nukeMin.max = String(NUCLEAR.maxMin);
nukeMin.value = String(NUCLEAR.defaultMin);
nukeMin.addEventListener("input", nukeDisarm);
nukeGo.addEventListener("click", async () => {
  const minutes = nukeChosen();
  if (minutes === null) return;
  if (nukeArmed === undefined) {
    nukeGo.classList.add("armed");
    nukeGo.textContent = "Click again. This can't be undone.";
    nukeArmed = setTimeout(nukeDisarm, 4000);
    return;
  }
  nukeDisarm();
  nukeGo.disabled = true;
  await send({ type: "nuclear", minutes });
  await load();
  nukeDisarm();
});
nukeDisarm();

function renderNuclear(data: Summary, now: number) {
  const on = data.nuclearUntil > now;
  $("nukeLive").hidden = !on;
  $("nukePanel").hidden = on;
  if (!on) return;
  $("nukeLeft").textContent = `${fmt(data.nuclearUntil - now)} left`;
  $("nukeUntil").textContent = `Limited sites close on sight until ${new Date(data.nuclearUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. YouTube stays for search.`;
}

function render(data: Summary) {
  const now = Date.now();
  renderNuclear(data, now);
  const rows = data.rows.filter((r) => r.group.enabled);
  const attempts = rows.reduce((a, r) => a + r.attempts, 0);
  const dismissed = rows.reduce((a, r) => a + r.dismissed, 0);
  tally.textContent = attempts ? `Stopped at the gate ${attempts} time${attempts === 1 ? "" : "s"}, backed out ${dismissed}.` : "No attempts yet today.";
  const p = data.pending;
  $("banner").textContent = p?.status === "ready" ? "Your settings request is ready to confirm." : p?.status === "waiting" ? `Settings request waiting, ready in ${fmt(p.readyAt - now)}.` : "";
  if (!rows.length) { list.innerHTML = `<li class="empty">No limited sites. Add some in Settings.</li>`; return; }
  list.innerHTML = rows.map((r) => {
    // usedMs was measured at data.now; a live session keeps adding to it.
    const used = r.usedMs + (r.session ? Math.max(0, Math.min(now, r.session.end) - Math.max(r.session.start, data.now)) : 0);
    const back = r.session ? refundMs(r.session, now) : 0;
    const budget = r.budgetMs;
    const pct = budget ? Math.min(100, (used / budget) * 100) : 100;
    const [label, cls] = stateText(r, now);
    const total = Math.min(8, Math.ceil(budget / (r.group.sessionMin * MIN)));
    // Each dot is one session's worth of minutes, so a 5 min visit spends a third of a 15 min dot.
    // Dots empty from the right, matching the time-based "sessions left" count.
    const per = r.group.sessionMin * MIN;
    const spent = (i: number) => Math.max(0, Math.min(1, (used - (total - 1 - i) * per) / per));
    const dots = `<span class="dots" title="${Math.round(used / MIN)} of ${Math.round(budget / MIN)} min used, ${r.group.sessionMin} min per dot">${Array.from({ length: total }, (_, i) => {
      const f = spent(i);
      return `<i class="${f >= 1 ? "used" : ""}" style="--f:${Math.round(f * 100)}%"></i>`;
    }).join("")}</span>`;
    return `<li class="${r.status === "active" ? "live" : ""}">
      <div class="row"><span class="name"><img class="ico" src="${favicon(`https://${r.group.sites[0] || ""}`)}" alt="">${esc(r.group.name)}</span><span class="state num ${cls}">${label}</span></div>
      <div class="meter ${pct >= 100 ? "full" : ""}"><span style="width:${pct}%"></span></div>
      <div class="row">
        <span class="sub num">${dots}${Math.round(used / MIN)} of ${Math.round(budget / MIN)} min${r.penaltyMs ? ` <span class="debt">(−${Math.round(r.penaltyMs / MIN)} min, borrowed yesterday)</span>` : ""}${r.session?.intent ? ` · ${esc(r.session.intent)}` : ""}</span>
        ${r.status === "active" ? `<button class="btn btn-ghost btn-small" data-end="${esc(r.group.id)}" title="${back ? `You get ${Math.round(back / MIN * 10) / 10} min back` : "You're past halfway, so no time comes back"}">End now</button>` : ""}
      </div>
    </li>`;
  }).join("");
  list.querySelectorAll<HTMLButtonElement>("[data-end]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    await send({ type: "end", groupId: b.dataset.end! });
    load();
  }));
}

async function load() {
  data = await send({ type: "summary" });
  render(data);
}

load();
setInterval(() => data && render(data), 1000);
