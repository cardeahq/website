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

// ───────────────────── Platform preview: audit log ─────────────────────
// Sample audit records for the design preview: one per request through cardea-proxy.

const AGENTS = {
  "build-bot": {
    trigger: "github webhook",
    calls: [
      { kind: "LLM",  dest: "api.anthropic.com", what: "claude-opus-5",          key: "anthropic/prod" },
      { kind: "MCP",  dest: "github-mcp",        what: "create_pull_request",    key: "github/build-bot" },
      { kind: "MCP",  dest: "github-mcp",        what: "get_file_contents",      key: "github/build-bot" },
      { kind: "HTTP", dest: "pypi.org",          what: "GET /simple/requests/",  key: null },
    ],
  },
  "support-bot": {
    trigger: "slack #support",
    calls: [
      { kind: "LLM", dest: "api.mistral.ai", what: "mistral-large-latest", key: "mistral/prod" },
      { kind: "MCP", dest: "zendesk-mcp",    what: "search_tickets",       key: "zendesk/support" },
      { kind: "MCP", dest: "zendesk-mcp",    what: "draft_reply",          key: "zendesk/support" },
    ],
  },
  "claims-triage": {
    trigger: "api",
    calls: [
      { kind: "LLM",  dest: "api.anthropic.com", what: "claude-haiku-4-5",   key: "anthropic/claims" },
      { kind: "HTTP", dest: "policies.internal", what: "GET /v2/policies/…", key: "internal/claims-api" },
      { kind: "MCP",  dest: "docs-mcp",          what: "ocr_document",       key: "docs/claims" },
    ],
  },
};
const STAGES = ["session", "rules", "key", "audit"];
const STAGE_LABEL = { session: "session token", rules: "OPA rules", key: "add API key", audit: "audit" };
const DENIALS = [
  { agent: "build-bot",     kind: "MCP",  dest: "github-mcp",        what: "delete_repository",    status: 403, stage: "rules",   rule: "cardea.tools.allowed",   reason: "tool not allowed for build-bot" },
  { agent: "build-bot",     kind: "HTTP", dest: "paste.example.net", what: "POST /",               status: 403, stage: "rules",   rule: "cardea.egress.domains",  reason: "domain not in allowlist" },
  { agent: "support-bot",   kind: "LLM",  dest: "api.openai.com",    what: "gpt-5",                status: 403, stage: "rules",   rule: "cardea.models.allowed",  reason: "model not approved for support-bot" },
  { agent: "claims-triage", kind: "MCP",  dest: "docs-mcp",          what: "export_all",           status: 403, stage: "rules",   rule: "cardea.tools.allowed",   reason: "tool not allowed for claims-triage" },
  { agent: "support-bot",   kind: "LLM",  dest: "api.mistral.ai",    what: "mistral-large-latest", status: 401, stage: "session", rule: null,                     reason: "session token revoked: the session has ended" },
];

const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[(Math.random() * 16) | 0]).join("");
const pick = (a) => a[(Math.random() * a.length) | 0];
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a));
const sessions = {};
const sessionFor = (agent) => {
  if (!sessions[agent] || Math.random() < 0.04) sessions[agent] = { id: hex(6), vm: `vm-${hex(6)}` };
  return sessions[agent];
};

function makeRecord(t) {
  if (Math.random() < 0.12) {
    const d = pick(DENIALS);
    const idx = STAGES.indexOf(d.stage);
    return {
      t, id: `req_${hex(12)}`, agent: d.agent, session: sessionFor(d.agent), trigger: AGENTS[d.agent].trigger,
      kind: d.kind, dest: d.dest, what: d.what, key: null, tokens: null, duration_us: rnd(180, 900),
      outcome: { result: "denied", status: d.status, stage: d.stage, rule: d.rule, reason: d.reason },
      stages: STAGES.map((name, i) => ({ name, decision: name === "audit" ? "allowed" : i < idx ? "allowed" : i === idx ? "denied" : "not_run" })),
    };
  }
  const agent = pick(Object.keys(AGENTS));
  const c = pick(AGENTS[agent].calls);
  return {
    t, id: `req_${hex(12)}`, agent, session: sessionFor(agent), trigger: AGENTS[agent].trigger,
    kind: c.kind, dest: c.dest, what: c.what, key: c.key,
    tokens: c.kind === "LLM" ? { sent: rnd(2000, 90000), received: rnd(40, 2400) } : null,
    duration_us: c.kind === "LLM" ? rnd(600000, 9000000) : rnd(40000, 900000),
    outcome: { result: "allowed", status: 200 },
    stages: STAGES.map((name) => ({ name, decision: name === "key" && !c.key ? "not_run" : "allowed" })),
  };
}

const fmtTime = (d) => d.toISOString().slice(11, 23);
const fmtDur = (us) => (us >= 1e6 ? `${(us / 1e6).toFixed(2)} s` : us >= 1000 ? `${(us / 1000).toFixed(1)} ms` : `${us} µs`);
const fmtNum = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const isDenied = (r) => r.outcome.result === "denied";
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function rowHTML(r) {
  const outcome = isDenied(r)
    ? `<span class="text-deny">✕ ${r.outcome.status}</span> <span class="text-ink-400">${r.outcome.stage === "rules" ? "rule" : "token"}</span>`
    : `<span class="text-allow">✓ ${r.outcome.status}</span> <span class="text-ink-500">sent</span>`;
  return `<tr class="rec-row ${isDenied(r) ? "bg-deny/[0.04]" : ""}" data-id="${r.id}" tabindex="0">
    <td class="px-5 py-2 text-ink-500">${fmtTime(r.t)}</td>
    <td class="truncate py-2 text-ink-100">${r.agent}</td>
    <td class="py-2"><span class="${r.kind === "LLM" ? "text-keeper-300" : "text-ink-300"}">${r.kind}</span></td>
    <td class="truncate py-2"><span class="text-ink-200">${esc(r.dest)}</span> <span class="text-ink-500">${esc(r.what)}</span></td>
    <td class="truncate py-2 text-ink-400">${r.key ? esc(r.key) : `<span class="text-ink-600">—</span>`}</td>
    <td class="py-2 text-right text-ink-300">${fmtDur(r.duration_us)}</td>
    <td class="truncate py-2 pr-5 pl-4">${outcome}</td>
  </tr>`;
}

function detailHTML(r) {
  const row = (k, v) => `<div class="flex justify-between gap-3 py-1"><dt class="text-ink-500">${k}</dt><dd class="truncate text-right text-ink-100">${v}</dd></div>`;
  const stageColor = { allowed: "bg-allow", denied: "bg-deny", not_run: "bg-ink-700" };
  const stages = r.stages.map((s) => `<li class="flex items-center justify-between gap-2 py-1">
      <span class="flex items-center gap-2"><span class="size-1.5 rounded-full ${stageColor[s.decision]}"></span><span class="${s.decision === "not_run" ? "text-ink-500" : "text-ink-200"}">${STAGE_LABEL[s.name]}</span></span>
      <span class="${s.decision === "denied" ? "text-deny" : "text-ink-500"}">${{ allowed: "passed", denied: "blocked", not_run: "skipped" }[s.decision]}</span></li>`).join("");
  const reason = isDenied(r)
    ? `<div class="mt-4 rounded border border-deny/30 bg-deny/10 p-2.5"><p class="text-[10px] tracking-widest text-deny uppercase">reason · operators only</p><p class="mt-1 text-ink-100">${esc(r.outcome.reason)}</p>${r.outcome.rule ? `<p class="mt-1 text-ink-400">rule ${r.outcome.rule}</p>` : ""}</div>`
    : "";
  return `<div class="font-mono text-[11px]">
    <div class="flex items-center justify-between"><span class="text-ink-500">${r.kind} request</span>
      <span class="${isDenied(r) ? "text-deny" : "text-allow"}">${isDenied(r) ? "denied" : "allowed"}</span></div>
    <p class="mt-1 truncate text-[13px] text-ink-50">${r.id}</p>
    ${reason}
    <dl class="mt-4 divide-y divide-ink-800">
      ${row("agent", r.agent)}
      ${row("session", r.session.id)}
      ${row("vm", r.session.vm)}
      ${row("started from", esc(r.trigger))}
      ${row("destination", esc(r.dest))}
      ${row(r.kind === "MCP" ? "tool" : r.kind === "LLM" ? "model" : "request", esc(r.what))}
      ${row("key added", r.key ? `vault: ${esc(r.key)}` : '<span class="text-ink-500">none</span>')}
      ${r.tokens ? row("tokens", `${r.tokens.sent.toLocaleString("en")} → ${r.tokens.received.toLocaleString("en")}`) : ""}
      ${row("time", fmtTime(r.t))}
    </dl>
    <p class="mt-5 text-[10px] tracking-widest text-ink-500 uppercase">checks</p>
    <ul class="mt-1">${stages}</ul>
    <p class="mt-5 text-[10px]/4 text-ink-600">No prompt, argument or result content is recorded.</p>
  </div>`;
}

function initLiveRecords(root) {
  const tbody = root.querySelector("[data-rows]");
  const detail = root.querySelector("[data-detail]");
  const records = [];
  const agents = new Set(Object.keys(AGENTS));
  let filter = "all";
  let live = true;
  let selected = null;

  const visible = (r) => agents.has(r.agent) &&
    (filter === "all" || (filter === "denied") === isDenied(r));

  function render() {
    const shown = records.filter(visible).slice(0, 16);
    tbody.innerHTML = shown.map(rowHTML).join("");
    if (selected) tbody.querySelector(`[data-id="${selected}"]`)?.setAttribute("aria-selected", "true");
    const inAgents = records.filter((r) => agents.has(r.agent));
    root.querySelector('[data-count="all"]').textContent = inAgents.length;
    root.querySelector('[data-count="allowed"]').textContent = inAgents.filter((r) => !isDenied(r)).length;
    root.querySelector('[data-count="denied"]').textContent = inAgents.filter(isDenied).length;
  }

  function select(id) {
    const r = records.find((x) => x.id === id);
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
  select(firstDenied.id);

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

// ───────────────────── Platform preview: token usage ─────────────────────

const USAGE_SOURCES = [
  { agent: "claude-code",   base: 5.2e6, weekend: 0.12, triggers: ["chat ui", "slack #eng-help", "slack #platform", "api"] },
  { agent: "opencode",      base: 1.8e6, weekend: 0.1,  triggers: ["chat ui", "slack #eng-help"] },
  { agent: "build-bot",     base: 4.4e6, weekend: 0.45, triggers: ["github: api-server", "github: web-app", "github: infra", "github: mobile"] },
  { agent: "review-bot",    base: 1.4e6, weekend: 0.3,  triggers: ["github: api-server", "github: web-app"] },
  { agent: "support-bot",   base: 1.6e6, weekend: 0.6,  triggers: ["slack #support", "zendesk webhook"] },
  { agent: "claims-triage", base: 1.3e6, weekend: 0.15, triggers: ["api"] },
  { agent: "intake-bot",    base: 0.18e6, weekend: 0.5, triggers: ["chat ui"] },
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
    for (const src of USAGE_SOURCES) for (const trigger of src.triggers) {
      const input = Math.round(src.base * trend * (weekend ? src.weekend : 1) * (0.5 + rand()));
      const output = Math.round(input * (0.02 + rand() * 0.03));
      rows.push({ d, agent: src.agent, trigger, input, output, calls: Math.max(1, Math.round(input / 28000)) });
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
  let sel = null; // { kind: "agent" | "trigger", id }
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
    const agentRows = sel?.kind === "trigger" ? shown : inRange;
    const agents = sumBy(agentRows, "agent");
    const agentTotal = agents.reduce((a, [, v]) => a + v, 0);
    root.querySelector("[data-usage-agents]").innerHTML = agents
      .map(([id, v]) => usageRowHTML("agent", id, v, agentTotal, agents[0][1], sel?.kind === "agent" && sel.id === id)).join("");

    const triggerRows = sel?.kind === "agent" ? shown : inRange;
    const triggers = sumBy(triggerRows, "trigger");
    const triggerTotal = triggers.reduce((a, [, v]) => a + v, 0);
    const top = triggers.slice(0, 9);
    const rest = triggers.slice(9);
    root.querySelector("[data-usage-triggers]").innerHTML = top
      .map(([id, v]) => usageRowHTML("trigger", id, v, triggerTotal, triggers[0][1], sel?.kind === "trigger" && sel.id === id)).join("")
      + (rest.length ? `<li class="px-2 py-1 text-ink-500">+ ${rest.length} more · ${fmtTok(rest.reduce((a, [, v]) => a + v, 0))}</li>` : "");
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
  const usage = e.detail.target.querySelector("[data-usage]");
  if (usage) initUsage(usage);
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

// ───────────────────── Hero: one sandboxed session ─────────────────────
// Sample requests leave the microVM through cardea-proxy only. Direct connections, host
// file reads and secret lookups fail inside the VM; requests that break a rule stop at the proxy.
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
  const wire = (k) => ({ path: root.querySelector(`[data-hiw-wire="${k}"]`) });
  const cloudWire = wire("cloud");
  const vaultWire = wire("vault");
  let traces = 1284;
  const showTraces = () => (tracesEl.textContent = traces.toLocaleString("en"));
  const NS = "http://www.w3.org/2000/svg";
  const node = (k) => root.querySelector(`[data-hiw-node="${k}"]`);

  const DEST = ["Anthropic", "GitHub", "pypi.org"];
  const CLIENTS = 3;
  const SCENARIOS = [
    { kind: "llm",      p: 0, what: "POST /v1/messages · claude-opus-5",   key: "anthropic/prod" },
    { kind: "mcp tool", p: 1, what: "create_pull_request",                 key: "github/build-bot" },
    { kind: "http",     p: 2, what: "GET /simple/requests/" },
    { kind: "llm",      p: 0, what: "POST /v1/messages · claude-sonnet-5", key: "anthropic/prod" },
    { kind: "mcp tool", p: 1, what: "get_file_contents",                   key: "github/build-bot" },
    { kind: "mcp tool", p: 1, what: "delete_repository",          deny: { status: 403, rule: "cardea.tools.allowed",  reason: "tool not allowed" } },
    { kind: "http",     p: 1, what: "POST paste.example.net",     deny: { status: 403, rule: "cardea.egress.domains", reason: "domain not in allowlist" } },
    { kind: "llm",      p: 1, what: "api.openai.com · gpt-5",     deny: { status: 403, rule: "cardea.models.allowed", reason: "model not approved" } },
    { kind: "network",  vm: "net", what: "connect 203.0.113.7:443", reason: "no route except cardea-proxy" },
    { kind: "file",     vm: "fs",  what: "open ~/.aws/credentials", reason: "host file system not mounted" },
    { kind: "secret",   vm: "env", what: "read $ANTHROPIC_API_KEY",  reason: "not set: keys stay outside the VM" },
  ];
  const allowed = SCENARIOS.filter((s) => !s.deny && !s.vm);
  const blocked = SCENARIOS.filter((s) => s.deny || s.vm);
  let lastBlocked = -1;
  const nextScenario = () => {
    if (Math.random() < 0.34) {
      let i; do i = (Math.random() * blocked.length) | 0; while (i === lastBlocked && blocked.length > 1);
      lastBlocked = i;
      return blocked[i];
    }
    return allowed[(Math.random() * allowed.length) | 0];
  };

  // Full route per destination, from the agent through the proxy, for measuring packet positions.
  const AGENT_OUT = 460, PROXY_IN = 720, KEY_AT = 785, PROXY_OUT = 862;
  const routes = {};
  const route = (p) => {
    if (routes[p]) return routes[p];
    const pD = root.querySelector(`[data-hiw-wire="p${p}"]`).getAttribute("d").replace(/^M[\d.,\s]+/, "");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", `M${AGENT_OUT},200 L${PROXY_OUT},200 ${pD}`);
    path.setAttribute("fill", "none");
    layer.appendChild(path);
    return (routes[p] = { path, total: path.getTotalLength(), at: (x) => x - AGENT_OUT });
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
  function burst(x, y) {
    const b = document.createElementNS(NS, "circle");
    b.setAttribute("cx", x); b.setAttribute("cy", y); b.setAttribute("r", "8");
    b.setAttribute("class", "hiw-burst");
    layer.appendChild(b);
    wait(800).then(() => b.remove());
  }
  function tag(x, y, text) {
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", x);
    t.setAttribute("y", y);
    t.setAttribute("text-anchor", "middle");
    t.setAttribute("class", "hiw-tag text-[11px]");
    t.textContent = text;
    layer.appendChild(t);
    wait(1100).then(() => t.remove());
  }

  const time = () => new Date().toTimeString().slice(0, 8);
  function addLog(s, ts = time()) {
    const bad = s.deny || s.vm;
    const li = document.createElement("li");
    li.className = `hiw-row${bad ? " is-deny" : ""}`;
    const body = s.vm
      ? `<span class="text-deny">failed in the VM</span> · ${s.what} <span class="text-ink-500">· ${s.reason}</span>`
      : s.deny
        ? `<span class="text-deny">blocked</span> · ${s.what} <span class="text-ink-500">· ${s.deny.reason} · ${s.deny.rule}</span>`
        : `→ ${DEST[s.p]} · ${s.what}` + (s.key ? ` <span class="text-alert">· key ${s.key}</span>` : ` <span class="text-ink-500">· no key</span>`);
    const status = s.vm ? { fs: "ENOENT", env: "unset", net: "dropped" }[s.vm] : s.deny ? `${s.deny.status} deny` : "200 allow";
    li.innerHTML = `<span class="text-ink-500">${ts}</span>`
      + `<span class="text-ink-100">${s.kind}</span>`
      + `<span class="truncate text-ink-300">${body}</span>`
      + `<span class="text-right ${bad ? "text-deny" : "text-allow"}">${status}</span>`;
    if (!reducedMotion) li.classList.add("rec-new");
    log.prepend(li);
    while (log.children.length > 5) log.lastElementChild.remove();
  }
  function count(s) {
    tally[s.deny || s.vm ? "deny" : "allow"]++;
    counts.allow.textContent = tally.allow;
    counts.deny.textContent = tally.deny;
  }
  function decide(s) {
    count(s);
    if (!s.vm) {
      const d = s.deny;
      verdict.textContent = d ? `${d.status} deny` : `allow → ${DEST[s.p]}`;
      verdict.setAttribute("class", d ? "fill-deny" : "fill-allow");
      ruleEl.textContent = d ? d.rule : s.key ? `key: ${s.key}` : "no key needed";
    }
    addLog(s);
  }

  // Every request the proxy sees, allowed or denied, is sent to Cardea Cloud as an audit event.
  async function trace(s) {
    const c = packet(`is-trace${s.deny ? " is-deny" : ""}`);
    c.setAttribute("r", "3.5");
    await move(c, cloudWire, 0, cloudWire.path.getTotalLength(), 0.3);
    c.remove();
    traces++;
    showTraces();
    flash(node("cloud"), s.deny ? "is-deny" : "is-allow", 500);
  }

  // The key comes up from the vault and joins the request at the inject stage, outside the VM.
  async function fetchKey() {
    flash(node("vault"), "is-allow", 600);
    const k = packet("is-key");
    k.setAttribute("r", "3.5");
    await move(k, vaultWire, 0, vaultWire.path.getTotalLength(), 0.9);
    k.remove();
  }

  // Attempts that never reach the proxy: the VM has no other route and no host files.
  async function failInVM(s) {
    const w = wire(s.vm);
    const len = w.path.getTotalLength();
    const req = packet("");
    flash(node("a0"), "is-allow", 400);
    await move(req, w, 0, len, 0.22);
    req.classList.add("is-deny");
    const end = w.path.getPointAtLength(len);
    burst(end.x, end.y);
    flash(node(s.vm === "net" ? "vm" : s.vm), "is-deny", 1200);
    decide(s);
    await wait(400);
    await move(req, w, len, 0, 0.3);
    flash(node("a0"), "is-deny", 900);
    req.remove();
  }

  async function send(s) {
    if (s.vm) return failInVM(s);
    const r = route(s.p);
    const speed = 0.3; // px per ms
    const req = packet("");
    flash(node(`c${(Math.random() * CLIENTS) | 0}`), "is-allow", 600);
    flash(node("a0"), "is-allow", 500);
    let entered = false, keyed = false;
    const atProxy = (len) => {
      if (!entered && len >= r.at(PROXY_IN)) {
        entered = true;
        flash(node("gw"), "is-allow", 600);
        if (s.key) fetchKey();
      }
      if (s.key && !keyed && len >= r.at(KEY_AT)) {
        keyed = true;
        req.classList.add("is-key");
        tag(KEY_AT, 160, "+ key");
        trace(s);
      }
    };
    if (s.deny) {
      const stop = r.at(KEY_AT - 20);
      await move(req, r, 0, stop, speed, atProxy);
      req.classList.add("is-deny");
      flash(node("gw"), "is-deny", 1400);
      burst(KEY_AT - 20, 200);
      decide(s);
      trace(s);
      await wait(500);
      await move(req, r, stop, 0, speed * 1.2);
      flash(node("a0"), "is-deny", 900);
      req.remove();
      return;
    }
    await move(req, r, 0, r.total, speed, atProxy);
    if (!s.key) trace(s);
    flash(node(`p${s.p}`), "is-allow", 700);
    req.remove();
    decide(s);
    await wait(350);
    const res = packet("is-resp");
    await move(res, r, r.total, 0, speed * 1.2);
    flash(node("a0"), "is-allow", 500);
    res.remove();
  }

  // Seed the log so the panel is never empty.
  const seed = [allowed[0], blocked[0], blocked[blocked.length - 1], allowed[1]];
  const now = Date.now();
  seed.forEach((s, i) => {
    count(s);
    addLog(s, new Date(now - (seed.length - i) * 4000).toTimeString().slice(0, 8));
  });
  log.querySelectorAll(".rec-new").forEach((li) => li.classList.remove("rec-new"));
  showTraces();

  if (reducedMotion) {
    const d = blocked[0];
    verdict.textContent = `${d.deny.status} deny`;
    verdict.setAttribute("class", "fill-deny");
    ruleEl.textContent = d.deny.rule;
    return;
  }

  new IntersectionObserver(([e]) => (onScreen = e.isIntersecting)).observe(svg);
  requestAnimationFrame((t) => { last = t; frame(t); });
  (async function loop() {
    send(nextScenario());
    await wait(1500 + Math.random() * 900);
    loop();
  })();
})();

/* ── Demo video: play muted while on screen, pause when it leaves ── */
(function () {
  const video = document.querySelector("[data-demo-video]");
  if (!video || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let userPaused = false;
  video.addEventListener("pause", () => { if (!video.dataset.auto) userPaused = true; delete video.dataset.auto; });
  video.addEventListener("play", () => { userPaused = false; });
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) {
      if (!userPaused && video.paused) video.play().catch(() => {});
    } else if (!video.paused) {
      video.dataset.auto = "1";
      video.pause();
    }
  }, { threshold: 0.5 }).observe(video);
})();
