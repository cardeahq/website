// ───────────────────── Theme toggle ─────────────────────
// Three states: light · system · dark. "system" follows prefers-color-scheme.
(() => {
  const group = document.getElementById("theme-toggle");
  if (!group) return;
  const radios = [...group.querySelectorAll('[role="radio"]')];
  const META = { light: "#f5f7fa", dark: "#1e293b" };
  const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
  const originals = metas.map((m) => m.content);

  function apply(mode, save) {
    const root = document.documentElement;
    if (mode === "system") delete root.dataset.theme; else root.dataset.theme = mode;
    metas.forEach((m, i) => (m.content = mode === "system" ? originals[i] : META[mode]));
    group.dataset.mode = mode;
    radios.forEach((r) => {
      const on = r.dataset.mode === mode;
      r.setAttribute("aria-checked", String(on));
      r.tabIndex = on ? 0 : -1;
    });
    if (save) try { mode === "system" ? localStorage.removeItem("cardea-theme") : localStorage.setItem("cardea-theme", mode); } catch {}
  }

  let initial = "system";
  try { initial = localStorage.getItem("cardea-theme") || "system"; } catch {}
  apply(["light", "system", "dark"].includes(initial) ? initial : "system", false);

  group.addEventListener("click", (e) => {
    const r = e.target.closest('[role="radio"]');
    if (r) apply(r.dataset.mode, true);
  });
  group.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = radios.findIndex((r) => r.getAttribute("aria-checked") === "true");
    const next = radios[(i + step + radios.length) % radios.length];
    apply(next.dataset.mode, true);
    next.focus();
  });
})();

// Tabs: HTMX loads the panel; this keeps aria-selected in sync.
document.addEventListener("htmx:beforeRequest", (e) => {
  const tab = e.detail.elt;
  if (tab.getAttribute("role") !== "tab") return;
  tab.closest('[role="tablist"]')
    .querySelectorAll('[role="tab"]')
    .forEach((t) => t.setAttribute("aria-selected", String(t === tab)));
});

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ───────────────────── Platform preview: live records ─────────────────────
// Sample records for the design preview.

const AGENTS = {
  "build-bot":     { model: "claude-opus-5",    session: "header",     tools: ["Bash", "Read", "Edit", "Grep", "Glob"] },
  "support-bot":   { model: "claude-sonnet-5",  session: "baggage",    tools: ["search_tickets", "get_customer", "draft_reply"] },
  "claims-triage": { model: "claude-haiku-4-5", session: "body_field", tools: ["lookup_policy", "ocr_document", "flag_claim"] },
};
const STAGES = ["identification", "policies", "filtering", "rate_limiting", "tracing"];
const STAGE_LABEL = { identification: "identify", policies: "policy", filtering: "filter", rate_limiting: "limit", tracing: "audit" };
const DENIALS = [
  { agent: null,            stage: "identification", status: 401, message: "could not identify caller", reason: "no credential matches a registered agent" },
  { agent: "support-bot",   stage: "filtering",      status: 403, message: "request denied",            reason: "tool result contains an IBAN (get_customer)" },
  { agent: "build-bot",     stage: "filtering",      status: 403, message: "request denied",            reason: "tool result contains an AWS access key (Read .env)" },
  { agent: "claims-triage", stage: "policies",       status: 403, message: "request denied",            reason: "claims policy: model not allowed for this agent" },
  { agent: "build-bot",     stage: "rate_limiting",  status: 429, message: "rate limit exceeded",       reason: "per-agent quota 600 calls/10m" },
];

const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[(Math.random() * 16) | 0]).join("");
const pick = (a) => a[(Math.random() * a.length) | 0];
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));
const sessions = {};
const sessionFor = (agent) => (sessions[agent] ??= `${hex(8)}-${hex(4)}-${hex(4)}-${hex(4)}-${hex(12)}`);

function makeRecord(t) {
  const denied = Math.random() < 0.12;
  if (denied) {
    const d = pick(DENIALS);
    const idx = STAGES.indexOf(d.stage);
    return {
      t, record: "request", call_id: `ak_${hex(16)}`, agent_id: d.agent,
      model: d.agent ? AGENTS[d.agent].model : "claude-opus-5",
      session: d.agent ? { id: sessionFor(d.agent), status: "claimed", source: AGENTS[d.agent].session } : { id: null, status: "absent", source: null },
      tools: [], tokens: null, duration_us: rnd(180, 900),
      outcome: { result: "denied", status: d.status, stage: d.stage, reason: d.reason },
      stages: STAGES.map((name, i) => ({ name, decision: i < idx ? "allowed" : i === idx ? "denied" : "not_run", duration_us: i <= idx ? rnd(40, 400) : null })),
      findings: d.stage === "filtering" ? ["secret_detected"] : [],
    };
  }
  const agent = pick(Object.keys(AGENTS));
  const a = AGENTS[agent];
  const isResponse = Math.random() < 0.5;
  const tools = Array.from({ length: rnd(isResponse ? 0 : 1, 3) }, () => pick(a.tools));
  return {
    t, record: isResponse ? "response" : "request", call_id: `ak_${hex(16)}`, agent_id: agent, model: a.model,
    session: { id: sessionFor(agent), status: "claimed", source: a.session },
    tools, tokens: isResponse ? { sent: rnd(2000, 90000), received: rnd(40, 2400) } : null,
    duration_us: isResponse ? rnd(600000, 9000000) : rnd(300, 1200),
    first_byte_us: isResponse ? rnd(300000, 1800000) : null,
    outcome: isResponse ? { result: "delivered", status: 200 } : { result: "forwarded" },
    stages: isResponse
      ? [{ name: "tracing", observation: "completed", duration_us: rnd(90, 400) }]
      : STAGES.map((name) => ({ name, decision: "allowed", duration_us: rnd(30, 420) })),
    stop_reason: isResponse ? (tools.length ? "tool_use" : "end_turn") : null,
    findings: [],
  };
}

const fmtTime = (d) => d.toISOString().slice(11, 23);
const fmtDur = (us) => (us >= 1e6 ? `${(us / 1e6).toFixed(2)} s` : us >= 1000 ? `${(us / 1000).toFixed(1)} ms` : `${us} µs`);
const fmtNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const isDenied = (r) => r.outcome.result === "denied" || r.outcome.result === "failed";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function rowHTML(r) {
  const outcome = isDenied(r)
    ? `<span class="text-deny">✕ ${r.outcome.status}</span> <span class="text-ink-400">${STAGE_LABEL[r.outcome.stage]}</span>`
    : r.record === "response"
      ? `<span class="text-allow">✓ ${r.outcome.status}</span> <span class="text-ink-500">delivered</span>`
      : `<span class="text-allow">✓</span> <span class="text-ink-500">forwarded</span>`;
  const tools = r.tools.length
    ? r.tools.map((t) => `<span class="rounded bg-ink-800 px-1.5 py-0.5 text-ink-200">${t}</span>`).join(" ")
    : `<span class="text-ink-600">—</span>`;
  return `<tr class="rec-row ${isDenied(r) ? "bg-deny/[0.04]" : ""}" data-id="${r.call_id}" tabindex="0">
    <td class="px-5 py-2 text-ink-500">${fmtTime(r.t)}</td>
    <td class="py-2"><span class="${r.record === "request" ? "text-keeper-300" : "text-ink-300"}">${r.record === "request" ? "REQ" : "RES"}</span></td>
    <td class="truncate py-2 ${r.agent_id ? "text-ink-100" : "text-deny"}">${r.agent_id ?? "unknown"}</td>
    <td class="truncate py-2 text-ink-400">${r.call_id.slice(0, 11)}…</td>
    <td class="truncate py-2">${tools}</td>
    <td class="py-2 text-right text-ink-300">${r.tokens ? `${fmtNum(r.tokens.sent)} / ${fmtNum(r.tokens.received)}` : `<span class="text-ink-600">—</span>`}</td>
    <td class="py-2 text-right text-ink-300">${fmtDur(r.duration_us)}</td>
    <td class="truncate py-2 pr-5 pl-4">${outcome}</td>
  </tr>`;
}

function detailHTML(r) {
  const row = (k, v) => `<div class="flex justify-between gap-3 py-1"><dt class="text-ink-500">${k}</dt><dd class="truncate text-right text-ink-100">${v}</dd></div>`;
  const stageColor = { allowed: "bg-allow", completed: "bg-allow", denied: "bg-deny", failed: "bg-deny", not_run: "bg-ink-700" };
  const stages = r.stages.map((s) => {
    const d = s.decision ?? s.observation;
    return `<li class="flex items-center justify-between gap-2 py-1">
      <span class="flex items-center gap-2"><span class="size-1.5 rounded-full ${stageColor[d]}"></span><span class="${d === "not_run" ? "text-ink-500" : "text-ink-200"}">${STAGE_LABEL[s.name]}</span></span>
      <span class="${d === "denied" ? "text-deny" : "text-ink-500"}">${{ allowed: "passed", completed: "passed", denied: "blocked", failed: "failed", not_run: "skipped" }[d]}</span></li>`;
  }).join("");
  const tools = r.tools.length
    ? `<p class="mt-5 text-[10px] tracking-widest text-ink-500 uppercase">${r.record === "response" ? "tools requested" : "tool results"}</p>
       <ul class="mt-2 space-y-1.5">${r.tools.map((t) => `<li class="rounded border border-ink-800 bg-ink-950 px-2.5 py-1.5"><div class="flex justify-between"><span class="text-ink-100">${t}</span><span class="text-ink-500">${rnd(120, 9000)} B</span></div></li>`).join("")}</ul>`
    : "";
  const reason = isDenied(r)
    ? `<div class="mt-4 rounded border border-deny/30 bg-deny/10 p-2.5"><p class="text-[10px] tracking-widest text-deny uppercase">reason · operators only</p><p class="mt-1 text-ink-100">${esc(r.outcome.reason)}</p></div>`
    : "";
  return `<div class="font-mono text-[11px]">
    <div class="flex items-center justify-between"><span class="text-ink-500">${r.record}</span>
      <span class="${isDenied(r) ? "text-deny" : "text-allow"}">${isDenied(r) ? "denied" : r.outcome.result}</span></div>
    <p class="mt-1 truncate text-[13px] text-ink-50">${r.call_id}</p>
    ${reason}
    <dl class="mt-4 divide-y divide-ink-800">
      ${row("agent", r.agent_id ?? '<span class="text-deny">unknown</span>')}
      ${row("model", r.model)}
      ${row("session", r.session.id ? `${r.session.id.slice(0, 8)}…` : '<span class="text-ink-500">absent</span>')}
      ${row("time", fmtTime(r.t))}
      ${r.tokens ? row("tokens", `${r.tokens.sent.toLocaleString("en")} → ${r.tokens.received.toLocaleString("en")}`) : ""}
      ${r.first_byte_us ? row("first response", fmtDur(r.first_byte_us)) : ""}
      
    </dl>
    <p class="mt-5 text-[10px] tracking-widest text-ink-500 uppercase">checks</p>
    <ul class="mt-1">${stages}</ul>
    ${tools}
    <p class="mt-5 text-[10px]/4 text-ink-600">No prompt, argument or result content is ever recorded.</p>
  </div>`;
}

function initLiveRecords(root) {
  const tbody = root.querySelector("[data-rows]");
  const detail = root.querySelector("[data-detail]");
  const records = [];
  const agents = new Set(["build-bot", "support-bot", "claims-triage", ""]);
  let filter = "all";
  let live = true;
  let selected = null;

  const visible = (r) => agents.has(r.agent_id ?? "") &&
    (filter === "all" || (filter === "denied") === isDenied(r));

  function render() {
    const shown = records.filter(visible).slice(0, 16);
    tbody.innerHTML = shown.map(rowHTML).join("");
    if (selected) tbody.querySelector(`[data-id="${selected}"]`)?.setAttribute("aria-selected", "true");
    const inAgents = records.filter((r) => agents.has(r.agent_id ?? ""));
    root.querySelector('[data-count="all"]').textContent = inAgents.length;
    root.querySelector('[data-count="allowed"]').textContent = inAgents.filter((r) => !isDenied(r)).length;
    root.querySelector('[data-count="denied"]').textContent = inAgents.filter(isDenied).length;
  }

  function select(id) {
    const r = records.find((x) => x.call_id === id);
    if (!r) return;
    selected = id;
    detail.innerHTML = detailHTML(r);
    render();
  }

  // Seed with a minute of history, including one denial to show in the detail panel.
  let t = Date.now();
  for (let i = 0; i < 30; i++) records.push(makeRecord(new Date((t -= rnd(900, 2400)))));
  const firstDenied = records.find(isDenied) ?? records[0];
  render();
  select(firstDenied.call_id);

  const tick = () => {
    if (!root.isConnected) return clearInterval(timer);
    if (!live) return;
    records.unshift(makeRecord(new Date()));
    records.length = Math.min(records.length, 400);
    render();
    const first = tbody.firstElementChild;
    if (first && !reducedMotion) first.classList.add("rec-new");
  };
  const timer = setInterval(tick, 1400);

  tbody.addEventListener("click", (e) => { const tr = e.target.closest("tr"); if (tr) select(tr.dataset.id); });
  tbody.addEventListener("keydown", (e) => { if (e.key === "Enter") { const tr = e.target.closest("tr"); if (tr) select(tr.dataset.id); } });
  root.querySelectorAll(".agent-chip").forEach((chip) => chip.addEventListener("click", () => {
    const on = chip.getAttribute("aria-pressed") !== "true";
    chip.setAttribute("aria-pressed", String(on));
    on ? agents.add(chip.dataset.agent) : agents.delete(chip.dataset.agent);
    render();
  }));
  root.querySelectorAll(".rec-filter").forEach((b) => b.addEventListener("click", () => {
    filter = b.dataset.filter;
    root.querySelectorAll(".rec-filter").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    render();
  }));
  const toggle = root.querySelector("[data-live-toggle]");
  toggle.addEventListener("click", () => {
    live = !live;
    toggle.querySelector("[data-live-label]").textContent = live ? "live" : "paused";
    toggle.classList.toggle("is-paused", !live);
  });
  // Pause while the reader hovers the table, so rows don't move under the cursor.
  tbody.addEventListener("mouseenter", () => { if (live) toggle.click(); });
  tbody.addEventListener("mouseleave", () => { if (!live) toggle.click(); });
}

// ───────────────────── Platform preview: honeycomb host map ─────────────────────

const HEX_SCALES = {
  activity: { steps: [[0, "var(--hx-a0)"], [1, "var(--hx-a1)"], [40, "var(--hx-a2)"], [90, "var(--hx-a3)"], [150, "var(--hx-a4)"]], key: "calls", label: ["idle", "busy"] },
  denials:  { steps: [[0, "var(--hx-a0)"], [1, "var(--hx-d1)"], [3, "var(--hx-d2)"], [6, "var(--hx-d3)"], [10, "var(--hx-d4)"]], key: "denied", label: ["0", "10+"] },
};
const hexColor = (scale, v) => scale.steps.reduce((c, [min, col]) => (v >= min ? col : c), scale.steps[0][1]);

function initHexmap(root) {
  const hosts = JSON.parse(root.querySelector("[data-hosts]").textContent);
  const hexes = [...root.querySelectorAll(".hx")];
  const detail = root.querySelector("[data-hexdetail]");
  const legend = root.querySelector("[data-legend]");
  let mode = "activity";

  function paint() {
    const scale = HEX_SCALES[mode];
    hexes.forEach((el) => {
      const h = hosts[el.dataset.i];
      el.style.fill = h.unknown ? (mode === "denials" ? hexColor(scale, h.denied) : "var(--color-deny-bg)") : hexColor(scale, h[scale.key]);
      el.style.stroke = h.unknown || (h.denied && mode === "activity") ? "var(--color-deny)" : "transparent";
    });
    legend.innerHTML = `<span>${scale.label[0]}</span>${scale.steps.map(([, c]) => `<span class="inline-block h-2 w-4 rounded-sm" style="background:${c}"></span>`).join("")}<span>${scale.label[1]}</span>`
      + (mode === "activity" ? `<span class="ml-3 inline-block size-2.5 rounded-sm border border-deny"></span><span>has denials</span>` : "");
  }

  function show(i) {
    const h = hosts[i];
    hexes.forEach((el) => el.classList.toggle("is-selected", el.dataset.i == i));
    const agents = h.agents.map((a) => `<li class="flex justify-between gap-3 rounded border border-ink-800 bg-ink-950 px-2.5 py-1.5">
        <span class="${a.id === "unidentified" ? "text-deny" : "text-ink-100"}">${a.id}</span>
        <span class="text-ink-400">${h.unknown ? "" : a.calls + " calls"}${a.denied ? ` · <span class="text-deny">${a.denied} denied</span>` : ""}</span></li>`).join("");
    const row = (k, v) => `<div class="flex justify-between gap-3 py-1"><dt class="text-ink-500">${k}</dt><dd class="text-right text-ink-100">${v}</dd></div>`;
    detail.innerHTML = `
      <div class="flex items-center justify-between"><span class="text-ink-500">host</span>
        <span class="${h.unknown ? "text-deny" : h.denied ? "text-alert" : "text-allow"}">${h.unknown ? "unknown" : h.denied ? "attention" : "healthy"}</span></div>
      <p class="mt-1 text-[13px] text-ink-50">${h.host}</p>
      ${h.reason ? `<div class="mt-4 rounded border border-deny/30 bg-deny/10 p-2.5"><p class="text-[10px] tracking-widest text-deny uppercase">last denial</p><p class="mt-1 text-ink-100">${h.reason}</p></div>` : ""}
      <dl class="mt-4 divide-y divide-ink-800">
        ${row("group", h.group)}${row("environment", h.env)}${row("gateway", h.gw)}
        ${row("calls · 15m", h.unknown ? "—" : h.calls)}${row("denied · 15m", h.denied ? `<span class="text-deny">${h.denied}</span>` : "0")}${row("last seen", h.seen)}
      </dl>
      <p class="mt-5 text-[10px] tracking-widest text-ink-500 uppercase">agents on this host</p>
      <ul class="mt-2 space-y-1.5">${agents}</ul>`;
  }

  root.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => {
    mode = b.dataset.mode;
    root.querySelectorAll("[data-mode]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    paint();
  }));
  root.addEventListener("click", (e) => { const hx = e.target.closest(".hx"); if (hx) show(hx.dataset.i); });
  root.addEventListener("keydown", (e) => { const hx = e.target.closest(".hx"); if (hx && e.key === "Enter") show(hx.dataset.i); });
  paint();
  show(hosts.findIndex((h) => h.host === "10.4.2.19"));
}

// ───────────────────── Platform preview: token usage ─────────────────────

const USAGE_SOURCES = [
  { agent: "claude-code",   base: 1.6e6,  weekend: 0.12, hosts: ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "12", "13", "14"].map((n) => `dev-${n}`) },
  { agent: "opencode",      base: 0.9e6,  weekend: 0.1,  hosts: ["dev-02", "dev-06", "dev-10", "dev-14"] },
  { agent: "build-bot",     base: 2.2e6,  weekend: 0.45, hosts: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `ci-runner-0${n}`) },
  { agent: "review-bot",    base: 0.7e6,  weekend: 0.3,  hosts: ["ci-runner-01", "ci-runner-03", "ci-runner-05", "ci-runner-07"] },
  { agent: "support-bot",   base: 0.55e6, weekend: 0.6,  hosts: ["support-7f9c", "support-2a1d", "support-b83e", "support-c0f4", "support-91aa", "support-e57b"] },
  { agent: "claims-triage", base: 0.45e6, weekend: 0.15, hosts: ["claims-api-1", "claims-api-2", "claims-api-3"] },
  { agent: "intake-bot",    base: 0.06e6, weekend: 0.5,  hosts: ["clinic-edge-01", "clinic-edge-02", "clinic-edge-03"] },
];

// Seeded, so the sample looks the same on every visit.
function makeUsage(days) {
  let s = 0x9e3779b9;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const dates = Array.from({ length: days }, (_, i) => new Date(today.getTime() - (days - 1 - i) * 864e5));
  const rows = [];
  dates.forEach((date, d) => {
    const trend = 0.75 + (0.25 * d) / days;
    const weekend = date.getDay() % 6 === 0;
    for (const src of USAGE_SOURCES) for (const host of src.hosts) {
      const input = Math.round(src.base * trend * (weekend ? src.weekend : 1) * (0.5 + rand()));
      const output = Math.round(input * (0.02 + rand() * 0.03));
      rows.push({ d, agent: src.agent, host, input, output, calls: Math.max(1, Math.round(input / 28000)) });
    }
  });
  return { dates, rows };
}

const fmtTok = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const fmtDay = (d) => d.toLocaleDateString("en", { month: "short", day: "numeric" });

function usageDaysSVG(dates, totals, from) {
  const W = 940, H = 170, L = 44, R = 20, B = 20, T = 8;
  const n = totals.length;
  const max = Math.max(...totals, 1);
  const step = 10 ** Math.floor(Math.log10(max));
  const top = Math.ceil(max / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const slot = (W - L - R) / n;
  const bw = Math.min(28, slot * 0.68);
  const grid = [0, top / 2, top].map((v) => `<line class="us-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>
    <text x="${L - 8}" y="${y(v) + 3.5}" text-anchor="end" font-size="10" fill="#7c8aa0">${fmtTok(v)}</text>`).join("");
  const every = n > 14 ? 5 : 1;
  const bars = totals.map((v, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    const date = dates[from + i];
    const label = (n - 1 - i) % every === 0
      ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="10" fill="#7c8aa0">${fmtDay(date)}</text>` : "";
    return `<rect class="us-bar" data-i="${i}" x="${x}" y="${y(v)}" width="${bw}" height="${Math.max(0, y(0) - y(v))}" rx="2"><title>${fmtDay(date)} · ${v.toLocaleString("en")} tokens</title></rect>${label}`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="block w-full font-mono" role="img" aria-label="Bar chart of tokens per day">${grid}${bars}</svg>`;
}

function usageRowHTML(kind, id, value, total, max, pressed) {
  const pct = (100 * value) / total;
  return `<li><button type="button" class="us-row" data-kind="${kind}" data-id="${esc(id)}" aria-pressed="${pressed}">
    <span class="w-28 truncate text-ink-100">${esc(id)}</span>
    <span class="relative h-1.5 flex-1 overflow-hidden rounded-full bg-ink-800"><span class="absolute inset-y-0 left-0 rounded-full bg-keeper-500" style="width:${((100 * value) / max).toFixed(1)}%"></span></span>
    <span class="w-12 text-right text-ink-200">${fmtTok(value)}</span>
    <span class="w-9 text-right text-ink-500">${pct < 1 ? "<1" : Math.round(pct)}%</span>
  </button></li>`;
}

function initUsage(root) {
  const { dates, rows } = makeUsage(30);
  const days = root.querySelector("[data-usage-days]");
  const readout = root.querySelector("[data-usage-readout]");
  let range = 14;
  let sel = null; // { kind: "agent" | "host", id }
  let dayTotals = [], dayCalls = [], from = 0;

  const tok = (r) => r.input + r.output;
  const sumBy = (list, key) => {
    const m = new Map();
    for (const r of list) m.set(r[key], (m.get(r[key]) ?? 0) + tok(r));
    return [...m].sort((a, b) => b[1] - a[1]);
  };

  function showDay(i) {
    readout.innerHTML = `<span class="text-ink-500">${fmtDay(dates[from + i])}</span> · <span class="text-ink-50">${dayTotals[i].toLocaleString("en")}</span> tokens · ${dayCalls[i].toLocaleString("en")} calls`;
    days.querySelectorAll(".us-bar").forEach((b) => b.classList.toggle("is-hover", +b.dataset.i === i));
  }

  function render() {
    from = dates.length - range;
    const inRange = rows.filter((r) => r.d >= from);
    const shown = sel ? inRange.filter((r) => r[sel.kind] === sel.id) : inRange;

    const input = shown.reduce((a, r) => a + r.input, 0);
    const output = shown.reduce((a, r) => a + r.output, 0);
    const calls = shown.reduce((a, r) => a + r.calls, 0);
    root.querySelector("[data-usage-stats]").innerHTML = `
      <span><span class="text-ink-50">${fmtTok(input + output)}</span> tokens</span>
      <span><span class="text-ink-50">${fmtTok(input)}</span> sent</span>
      <span><span class="text-ink-50">${fmtTok(output)}</span> received</span>
      <span><span class="text-ink-50">${calls.toLocaleString("en")}</span> calls</span>
      <span><span class="text-ink-50">${fmtTok((input + output) / range)}</span> / day</span>
      ${sel ? `<button type="button" class="agent-chip ml-auto" data-clear aria-pressed="true">${sel.kind}: ${esc(sel.id)} ✕</button>` : ""}`;

    dayTotals = Array(range).fill(0);
    dayCalls = Array(range).fill(0);
    for (const r of shown) { dayTotals[r.d - from] += tok(r); dayCalls[r.d - from] += r.calls; }
    days.innerHTML = usageDaysSVG(dates, dayTotals, from);
    showDay(range - 1);

    // Each list is cross-filtered by a selection in the other one.
    const agentRows = sel?.kind === "host" ? shown : inRange;
    const agents = sumBy(agentRows, "agent");
    const agentTotal = agents.reduce((a, [, v]) => a + v, 0);
    root.querySelector("[data-usage-agents]").innerHTML = agents
      .map(([id, v]) => usageRowHTML("agent", id, v, agentTotal, agents[0][1], sel?.kind === "agent" && sel.id === id)).join("");

    const hostRows = sel?.kind === "agent" ? shown : inRange;
    const hosts = sumBy(hostRows, "host");
    const hostTotal = hosts.reduce((a, [, v]) => a + v, 0);
    const top = hosts.slice(0, 9);
    const rest = hosts.slice(9);
    root.querySelector("[data-usage-hosts]").innerHTML = top
      .map(([id, v]) => usageRowHTML("host", id, v, hostTotal, hosts[0][1], sel?.kind === "host" && sel.id === id)).join("")
      + (rest.length ? `<li class="px-2 py-1 text-ink-500">+ ${rest.length} more hosts · ${fmtTok(rest.reduce((a, [, v]) => a + v, 0))}</li>` : "");
  }

  root.addEventListener("click", (e) => {
    const row = e.target.closest(".us-row");
    const chip = e.target.closest("[data-range]");
    if (row) sel = sel?.kind === row.dataset.kind && sel.id === row.dataset.id ? null : { kind: row.dataset.kind, id: row.dataset.id };
    else if (e.target.closest("[data-clear]")) sel = null;
    else if (chip) {
      range = +chip.dataset.range;
      root.querySelectorAll("[data-range]").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    } else return;
    render();
  });
  days.addEventListener("mouseover", (e) => { const b = e.target.closest(".us-bar"); if (b) showDay(+b.dataset.i); });
  days.addEventListener("mouseleave", () => showDay(range - 1));
  render();
}

document.addEventListener("htmx:afterSettle", (e) => {
  const live = e.detail.target.querySelector("[data-live-records]");
  if (live) initLiveRecords(live);
  const hexmap = e.detail.target.querySelector("[data-hexmap]");
  if (hexmap) initHexmap(hexmap);
  const usage = e.detail.target.querySelector("[data-usage]");
  if (usage) initUsage(usage);
  if (reducedMotion) e.detail.target.querySelectorAll(".map-flow").forEach((g) => g.remove());
});

// ───────────────────── Pilot form ─────────────────────
// Posted to Web3Forms, which emails contact@cardeahq.com. On failure, offer a mailto link.
const CONTACT_EMAIL = "contact@cardeahq.com";
const PILOT_FIELDS = ["name", "email", "organisation", "sector", "context"];

function pilotMessage(form, cls, html) {
  form.querySelector("#pilot-result").innerHTML =
    `<p class="rounded-md border p-3 text-sm ${cls}">${html}</p>`;
}

function pilotFallback(form) {
  const data = new FormData(form);
  const body = PILOT_FIELDS.map((k) => `${k}: ${data.get(k) ?? ""}`).join("\n");
  const href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent("Cardea pilot request")}&body=${encodeURIComponent(body)}`;
  pilotMessage(form, "border-alert/30 bg-alert/10 text-alert",
    `The form could not be sent from here. <a class="underline" href="${href}">Send it by email instead</a>.`);
}

async function submitPilot(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const sending = form.querySelector(".pilot-sending");
  button.disabled = true;
  sending.classList.remove("hidden");
  form.querySelector("#pilot-result").innerHTML = "";
  try {
    const res = await fetch(form.action, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new FormData(form),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.success) throw new Error(json.message || res.statusText);
    form.reset();
    pilotMessage(form, "border-allow/30 bg-allow/10 text-allow",
      "Thank you. We received your request and will get back to you shortly.");
  } catch {
    pilotFallback(form);
  } finally {
    button.disabled = false;
    sending.classList.add("hidden");
  }
}

document.getElementById("pilot-form")?.addEventListener("submit", submitPilot);

// ───────────────────── How it works: gateway traffic ─────────────────────
// Sample requests flow agent → Cardea Gateway → provider. Denied calls stop at the OPA stage.
(() => {
  const root = document.getElementById("hiw");
  if (!root) return;
  const svg = root.querySelector("svg");
  const layer = root.querySelector("[data-hiw-packets]");
  const log = root.querySelector("[data-hiw-log]");
  const verdict = root.querySelector("[data-hiw-verdict]");
  const ruleEl = root.querySelector("[data-hiw-rule]");
  const counts = { allow: root.querySelector('[data-hiw-count="allow"]'), deny: root.querySelector('[data-hiw-count="deny"]') };
  const tally = { allow: 0, deny: 0 };
  const tracesEl = root.querySelector("[data-hiw-traces]");
  const cloudWire = { path: root.querySelector('[data-hiw-wire="cloud"]') };
  let traces = 1284;
  const showTraces = () => (tracesEl.textContent = traces.toLocaleString("en"));
  const NS = "http://www.w3.org/2000/svg";
  const node = (k) => root.querySelector(`[data-hiw-node="${k}"]`);
  const stage = (k) => root.querySelector(`[data-hiw-stage="${k}"]`);

  const AGENT = ["claude-code", "support-bot", "build-bot"];
  const PROVIDER = ["Mistral AI", "Anthropic", "OpenRouter"];
  const SCENARIOS = [
    { a: 0, p: 1, model: "claude-opus-5" },
    { a: 1, p: 0, model: "mistral-large-latest", pii: ["email", "phone"] },
    { a: 1, p: 1, model: "claude-sonnet-5", pii: ["name", "IBAN"] },
    { a: 0, p: 2, model: "qwen/qwen3-coder", pii: ["email"] },
    { a: 2, p: 2, model: "qwen/qwen3-coder" },
    { a: 1, p: 1, model: "claude-sonnet-5" },
    { a: 0, p: 0, model: "codestral-latest" },
    { a: 1, p: 1, model: "claude-sonnet-5", deny: { status: 403, rule: "cardea.tools.allowed", reason: "tool shell_exec not allowed" } },
    { a: 2, p: 2, model: "openai/gpt-5", deny: { status: 403, rule: "cardea.models.allowed", reason: "model not approved for build-bot" } },
    { a: 0, p: 1, model: "claude-opus-5", deny: { status: 403, rule: "cardea.secrets.deny", reason: "tool result contains an AWS access key" } },
    { a: 2, p: 0, model: "mistral-medium-latest", deny: { status: 429, rule: "cardea.limits.budget", reason: "daily token budget exceeded" } },
  ];
  const allowed = SCENARIOS.filter((s) => !s.deny);
  const denied = SCENARIOS.filter((s) => s.deny);
  let lastDeny = -1;
  const nextScenario = () => {
    if (Math.random() < 0.28) {
      let i; do i = (Math.random() * denied.length) | 0; while (i === lastDeny && denied.length > 1);
      lastDeny = i;
      return denied[i];
    }
    return allowed[(Math.random() * allowed.length) | 0];
  };

  // Full route per agent/provider pair, for measuring packet positions.
  const GW_IN = 320, GW_OUT = 680, STAGE_X = { authorize: 372, identify: 444, policy: 516, redact: 588, audit: 660 };
  const routes = {};
  const route = (a, p) => {
    const key = `${a}${p}`;
    if (routes[key]) return routes[key];
    const aD = root.querySelector(`[data-hiw-wire="a${a}"]`).getAttribute("d");
    const pD = root.querySelector(`[data-hiw-wire="p${p}"]`).getAttribute("d").replace(/^M[\d.,\s]+/, "");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", `${aD} L${GW_OUT},200 ${pD}`);
    path.setAttribute("fill", "none");
    layer.appendChild(path);
    const lenA = root.querySelector(`[data-hiw-wire="a${a}"]`).getTotalLength();
    return (routes[key] = { path, lenA, total: path.getTotalLength(), at: (x) => lenA + (x - GW_IN) });
  };

  // A clock that only runs while the diagram is on screen and the tab is visible.
  let onScreen = false, clock = 0, last = 0;
  const tasks = new Set();
  const frame = (t) => {
    const dt = Math.min(t - last, 64);
    last = t;
    if (onScreen && !document.hidden) {
      clock += dt;
      for (const task of [...tasks]) {
        const k = Math.min((clock - task.start) / task.dur, 1);
        task.fn?.(k);
        if (k >= 1) { tasks.delete(task); task.done(); }
      }
    }
    requestAnimationFrame(frame);
  };
  const run = (dur, fn) => new Promise((done) => tasks.add({ start: clock, dur, fn, done }));
  const wait = (ms) => run(ms);

  const flash = (el, cls, ms) => { el.classList.add(cls); wait(ms).then(() => el.classList.remove(cls)); };
  const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);

  function packet(cls) {
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("r", "5");
    c.setAttribute("class", `hiw-pkt ${cls}`);
    layer.appendChild(c);
    return c;
  }
  function move(c, r, from, to, speed, onLen) {
    const dur = Math.abs(to - from) / speed;
    return run(dur, (k) => {
      const len = from + (to - from) * ease(k);
      const pt = r.path.getPointAtLength(len);
      c.setAttribute("cx", pt.x);
      c.setAttribute("cy", pt.y);
      onLen?.(len);
    });
  }

  const time = () => new Date().toTimeString().slice(0, 8);
  function addLog(s, ts = time()) {
    const d = s.deny;
    const li = document.createElement("li");
    li.className = `hiw-row${d ? " is-deny" : ""}`;
    li.innerHTML = `<span class="text-ink-500">${ts}</span>`
      + `<span class="text-ink-100">${AGENT[s.a]}</span>`
      + (d
        ? `<span class="truncate text-ink-300"><span class="text-deny">blocked</span> · ${d.reason} <span class="text-ink-500">· ${d.rule}</span></span>`
        : `<span class="truncate text-ink-300">→ ${PROVIDER[s.p]} <span class="text-ink-500">· ${s.model}</span>`
          + (s.pii ? ` <span class="text-alert">· PII redacted: ${s.pii.join(", ")}</span>` : "") + `</span>`)
      + `<span class="text-right ${d ? "text-deny" : "text-allow"}">${d ? d.status + " deny" : "200 allow"}</span>`;
    if (!reducedMotion) li.classList.add("rec-new");
    log.prepend(li);
    while (log.children.length > 5) log.lastElementChild.remove();
  }
  function decide(s) {
    const d = s.deny;
    tally[d ? "deny" : "allow"]++;
    counts.allow.textContent = tally.allow;
    counts.deny.textContent = tally.deny;
    verdict.textContent = d ? `${d.status} deny · ${AGENT[s.a]}` : `allow · ${AGENT[s.a]} → ${PROVIDER[s.p]}`;
    verdict.setAttribute("class", d ? "fill-deny" : "fill-allow");
    ruleEl.textContent = d ? `rule ${d.rule}` : s.pii ? `rules passed · ${s.pii.length} PII redacted` : `rules passed · ${s.model}`;
    addLog(s);
    if (s.deny) trace(s);
  }

  // Every decision, allowed or denied, is traced to Cardea Cloud.
  async function trace(s) {
    flash(stage("audit"), s.deny ? "is-deny" : "is-on", 450);
    const c = packet(`is-trace${s.deny ? " is-deny" : ""}`);
    c.setAttribute("r", "3.5");
    await move(c, cloudWire, 0, cloudWire.path.getTotalLength(), 0.3);
    c.remove();
    traces++;
    showTraces();
    flash(node("cloud"), s.deny ? "is-deny" : "is-allow", 500);
  }

  // PII is removed at the redaction stage, after the OPA rules: the packet turns clean and a "−n PII" tag floats off.
  function redact(req, n) {
    req.classList.remove("is-pii");
    const tag = document.createElementNS(NS, "text");
    tag.setAttribute("x", STAGE_X.redact);
    tag.setAttribute("y", 184);
    tag.setAttribute("text-anchor", "middle");
    tag.setAttribute("class", "hiw-redact text-[11px]");
    tag.textContent = `−${n} PII`;
    layer.appendChild(tag);
    wait(1100).then(() => tag.remove());
  }

  async function send(s) {
    const r = route(s.a, s.p);
    const speed = 0.34; // px per ms
    const req = packet(s.pii ? "is-pii" : "");
    flash(node(`a${s.a}`), "is-allow", 500);
    const fired = new Set();
    const lightStages = (len) => {
      for (const [k, x] of Object.entries(STAGE_X)) {
        if (s.deny && (k === "redact" || k === "audit")) continue;
        if (fired.has(k) || len < r.at(x)) continue;
        fired.add(k);
        const scrub = k === "redact" && s.pii;
        if (k !== "audit") flash(stage(k), scrub ? "is-pii" : "is-on", scrub ? 900 : 450);
        if (scrub) redact(req, s.pii.length);
        if (k === "audit") trace(s);
      }
    };
    if (s.deny) {
      const stop = r.at(STAGE_X.policy);
      await move(req, r, 0, stop, speed, lightStages);
      req.classList.add("is-deny");
      flash(stage("policy"), "is-deny", 1400);
      flash(node("gw"), "is-deny", 1400);
      const burst = document.createElementNS(NS, "circle");
      burst.setAttribute("cx", STAGE_X.policy); burst.setAttribute("cy", 200); burst.setAttribute("r", "8");
      burst.setAttribute("class", "hiw-burst");
      layer.appendChild(burst);
      wait(800).then(() => burst.remove());
      decide(s);
      await wait(500);
      await move(req, r, stop, 0, speed * 1.2);
      flash(node(`a${s.a}`), "is-deny", 900);
      req.remove();
      return;
    }
    await move(req, r, 0, r.total, speed, lightStages);
    flash(node(`p${s.p}`), "is-allow", 700);
    req.remove();
    decide(s);
    await wait(350);
    const res = packet("is-resp");
    await move(res, r, r.total, 0, speed * 1.2);
    flash(node(`a${s.a}`), "is-allow", 500);
    res.remove();
  }

  // Seed the log so the panel is never empty.
  const seed = [allowed[0], denied[0], allowed[1]];
  const now = Date.now();
  seed.forEach((s, i) => {
    tally[s.deny ? "deny" : "allow"]++;
    addLog(s, new Date(now - (seed.length - i) * 4000).toTimeString().slice(0, 8));
  });
  log.querySelectorAll(".rec-new").forEach((li) => li.classList.remove("rec-new"));
  counts.allow.textContent = tally.allow;
  counts.deny.textContent = tally.deny;
  showTraces();

  if (reducedMotion) {
    const d = denied[0];
    verdict.textContent = `${d.deny.status} deny · ${AGENT[d.a]}`;
    verdict.setAttribute("class", "fill-deny");
    ruleEl.textContent = `rule ${d.deny.rule}`;
    stage("policy").classList.add("is-deny");
    return;
  }

  new IntersectionObserver(([e]) => (onScreen = e.isIntersecting)).observe(svg);
  requestAnimationFrame((t) => { last = t; frame(t); });
  (async function loop() {
    send(nextScenario());
    await wait(1300 + Math.random() * 900);
    loop();
  })();
})();
