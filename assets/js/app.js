/* =============================================================================
   Amazing Kids PPEC — Operations Board
   Renders the board from the computed model, and — when the page is running as
   a published Artifact — lets an editor change the inputs and save a new
   version that everyone sees.
   ========================================================================== */

(() => {
  "use strict";

  /* Data comes from the JSON island in the published page, or from data.js in
     the working copy. RAW is the inputs; M is everything calculated from them. */
  const island = document.getElementById("app-data");
  let RAW = island ? JSON.parse(island.textContent) : window.AKP_DATA;
  let M = Model.build(RAW);

  const F = Charts.fmt;
  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  const have = (v) => {
    if (v === null || v === undefined) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "object") return Object.keys(v).length > 0;
    if (typeof v === "string") return v.trim() !== "";
    return true;
  };
  let AWAITING = [];
  function need(cardId, label, ...values) {
    if (values.every(have)) return true;
    const card = document.getElementById(cardId);
    if (card) card.hidden = true;
    if (label && !AWAITING.includes(label)) AWAITING.push(label);
    return false;
  }

  const AS_OF = new Date("2026-09-30T00:00:00");
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const chip = (text, state = "", plain = false) =>
    `<span class="chip ${state}${plain ? " plain" : ""}">${esc(text)}</span>`;
  const signed = (v, d = 1) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(d);
  const signedUsd = (v) => (v >= 0 ? "+" : "−") + F.usd(Math.abs(v));
  const pctDelta = (now, was) => (was ? signed(((now - was) / Math.abs(was)) * 100, 0) + "%" : "—");
  const shortDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "2-digit" });
  const stats = (items) => items.map((s) =>
    `<div class="stat"><span class="v num">${esc(s.v)}</span><span class="k">${esc(s.k)}</span></div>`).join("");
  const usd2 = (v) => "$" + v.toFixed(2);
  const div = (a, b) => (b ? a / b : null);
  const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
  /* The projection shrinks as months close, so nothing may say "four months". */
  const spanWords = () => {
    const n = M.projection ? M.projection.months.length : 0;
    return `${WORDS[n] || n} month${n === 1 ? "" : "s"}`;
  };
  /* With one month left, naming it beats counting it: "Dec 2026", not
     "one month". */
  const spanLabel = () => {
    const ms = M.projection ? M.projection.months : [];
    if (!ms.length) return spanWords();
    if (ms.length === 1) return ms[0].full;
    return `${ms[0].label}–${ms[ms.length - 1].label}`;
  };

  function twin(node, headers, rows) {
    $$(".table-wrap", node).forEach((n) => n.remove());
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    wrap.innerHTML =
      `<table class="data"><thead><tr>${headers
        .map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((r) => `<tr>${r
        .map((c, i) => `<td${i ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
    node.appendChild(wrap);
  }

  /* ======================= Top-level tabs =============================== */
  const TABS = [
    { id: "overview",    name: "Overview" },
    { id: "goals",       name: "Goals" },
    { id: "projections", name: "Projections" },
    { id: "distributions", name: "Distributions" },
    { id: "operations",  name: "Operations" },
    { id: "tasks",       name: "Tasks" }
  ];
  let activeTab = "overview";

  function renderTabs() {
    const bar = $("#toptabs");
    if (!bar) return;
    /* A badge only earns its place when it says something the tab name does
       not: goals met, tasks open. */
    const badge = (id) => {
      if (id === "goals" && M.goals) return { text: `${M.goals.met}/${M.goals.total}`, warn: M.goals.met < M.goals.total };
      if (id === "tasks" && RAW.tasks) {
        const done = readDone();
        const open = RAW.tasks.filter((t) => !isDone(t, done));
        return { text: String(open.length), warn: open.some((t) => isOverdue(t, done)) };
      }
      return null;
    };
    bar.innerHTML = TABS.map((t) => {
      const b = badge(t.id);
      return `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${t.id === activeTab}">` +
        `${esc(t.name)}${b ? `<span class="tab-badge${b.warn ? " warn" : ""}">${esc(b.text)}</span>` : ""}</button>`;
    }).join("");
    bar.querySelectorAll("button").forEach((btn) =>
      btn.addEventListener("click", () => showTab(btn.dataset.tab)));
    syncPanels();
  }

  function syncPanels() {
    $$(".tab-panel").forEach((p) => { p.hidden = p.dataset.tab !== activeTab; });
    $$("#toptabs button").forEach((b) =>
      b.setAttribute("aria-selected", String(b.dataset.tab === activeTab)));
  }

  function showTab(id) {
    if (!TABS.some((t) => t.id === id)) return;
    activeTab = id;
    syncPanels();
    /* Charts in a hidden panel were laid out at zero width, so they are drawn
       again now that the panel has one. */
    renderAll();
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  /* ======================= The distribution goal ======================== */
  function renderDistributionGoal() {
    const g = M.distributionGoal;
    if (!need("card-distgoal", null, g && g.perMember && g.perMember.length)) {
      const r = document.getElementById("card-distreq"); if (r) r.hidden = true;
      return;
    }
    $("#dg-head").textContent =
      `${F.usd(g.perFullShare)} a month for every ${F.pct0(g.fullShare)} held`;
    $("#dg-eyebrow").textContent = `${g.year} · ${g.cadence}`;
    $("#dg-chip").textContent = `${F.usdk(g.monthly)} a month`;

    $("#dg-stats").innerHTML = stats([
      { v: F.usdk(g.monthly), k: "The pool, every month" },
      { v: F.usdk(g.annual), k: `Across ${g.year}` },
      { v: F.usd(g.perFullShare), k: `Each ${F.pct0(g.fullShare)} holder` },
      { v: F.usd(g.perFullShare / 2), k: `Each ${F.pct0(g.fullShare / 2)} holder` }
    ]);

    $("#tbl-distgoal tbody").innerHTML = g.perMember.map((x) =>
      `<tr><td>${esc(x.name)}</td><td class="n">${F.pct1(x.share)}</td>` +
      `<td class="n">${F.usd(x.amount)}</td><td class="n">${F.usd(x.amount * 12)}</td></tr>`).join("");
    $("#tbl-distgoal tfoot").innerHTML =
      `<tr><td>The pool</td><td class="n">100.0%</td>` +
      `<td class="n">${F.usd(g.monthly)}</td><td class="n">${F.usd(g.annual)}</td></tr>`;
    $("#dg-note").textContent = g.note +
      ` Stated per share rather than as a total, so the pool stays right if the share register changes.`;

    renderDistributionRequirement(g);
    renderDistributionPaid(g);
  }

  function renderDistributionPaid(g) {
    const p = g.paidDetail;
    if (!need("card-distpaid", null, p && p.rows && p.rows.length)) return;
    $("#dp-eyebrow").textContent = `${p.source}`;
    $("#dp-title").textContent =
      `What has actually been drawn, ${p.firstMonth} onward`;

    $("#dp-stats").innerHTML = stats([
      { v: F.usd(p.paidToDate), k: `Drawn in total, over ${p.months} month${p.months === 1 ? "" : "s"}` },
      { v: F.usd(p.paidMonthly), k: "A month, against the goal of " + F.usdk(g.monthly) },
      { v: (p.gap >= 0 ? "+" : "−") + F.usd(Math.abs(p.gap)), k: "A month, against the goal" },
      { v: F.pct0(div(p.paidMonthly, g.monthly) || 0), k: "Of the goal being paid" }
    ]);

    $("#tbl-distpaid tbody").innerHTML = p.rows.map((x) =>
      `<tr${x.short ? ' class="row-now"' : ""}><td>${esc(x.name)}</td>` +
      `<td class="n">${F.pct1(x.share)}</td>` +
      `<td class="n">${F.usd(x.amount)}</td>` +
      `<td class="n">${F.usd(x.perMonth)}</td>` +
      `<td class="n">${Math.abs(x.gap) < 0.005 ? chip("on goal", "good", true)
        : chip(signedUsd(x.gap), "critical", true)}</td>` +
      `<td class="n">${F.usd(x.toDate)}</td></tr>`).join("");
    $("#tbl-distpaid tfoot").innerHTML =
      `<tr><td>The pool</td><td class="n">100.0%</td><td class="n">${F.usd(g.monthly)}</td>` +
      `<td class="n">${F.usd(p.paidMonthly)}</td>` +
      `<td class="n">${Math.abs(p.gap) < 0.005 ? "" : signedUsd(p.gap)}</td>` +
      `<td class="n">${F.usd(p.paidToDate)}</td></tr>`;

    const warn = $("#dp-warning");
    if (p.shortMembers.length) {
      const names = p.shortMembers.map((x) => x.name).join(", ");
      const owed = p.shortMembers.reduce((a, x) => a + (x.amount - x.perMonth) * p.months, 0);
      warn.hidden = false;
      warn.textContent =
        `The whole ${F.usd(-p.gap)} a month gap is ${names}. ` +
        `${p.shortMembers.length === 1 ? "That member holds" : "Those members hold"} ` +
        `${p.shortMembers.map((x) => F.pct0(x.share)).join(", ")} but ` +
        `${p.shortMembers.length === 1 ? "is being drawn" : "are being drawn"} at the ` +
        `${F.pct0(g.fullShare / 2)} rate — ${F.usd(owed)} less than the agreed share over ` +
        `${p.months} month${p.months === 1 ? "" : "s"}. Either the share register is wrong on this ` +
        `board, or the draw is. Everyone else is exactly on goal, which is why this is worth asking about.`;
      $("#card-distpaid").dataset.state = "critical";
    } else {
      warn.hidden = true;
      delete $("#card-distpaid").dataset.state;
    }

    const ch = $("#dp-chip");
    ch.textContent = p.onGoal ? "On goal" : `${F.usd(-p.gap)} a month short`;
    ch.className = "chip " + (p.onGoal ? "good" : "critical");

    $("#dp-note").textContent =
      `Drawn figures are the balance sheet's draws accounts divided by the ${p.months} months ` +
      `distributions have run, so they are an average rather than a schedule. Distributions began in ` +
      `${p.firstMonth}; nothing was drawn before that.`;
  }

  function renderDistributionRequirement(g) {
    const card = document.getElementById("card-distreq");
    if (!card) return;
    card.hidden = false;
    $("#dr-title").textContent = `What has to be true to pay ${F.usdk(g.monthly)} a month`;

    const routes = [
      { name: `Under the current policy — ${F.pct0(1 - (RAW.distributions.ongoingSavings || 0))} after savings, ` +
              `then ${F.pct0(RAW.distributions.split.owners)} of what is left`, r: g.underPolicy },
      { name: "If every dollar of net income is paid out", r: g.everyDollar }
    ];
    $("#tbl-distreq tbody").innerHTML = routes.map(({ name, r }) =>
      `<tr><td>${esc(name)}</td><td class="n">${F.usd(r.net)}</td>` +
      `<td class="n">${F.usd(r.revenue)}</td>` +
      `<td class="n">${r.censusCollected === null ? "—" : F.dec1(r.censusCollected)}</td></tr>`).join("") +
      (g.floor === null ? "" :
        `<tr class="row-now"><td>The stated floor of ${F.usdk(g.floor)} net, if every dollar is paid</td>` +
        `<td class="n">${F.usd(g.floor)}</td><td class="n">${F.usd(g.floor + g.cost)}</td>` +
        `<td class="n">${M.revenueByCensus && M.revenueByCensus.realized
          ? F.dec1((g.floor + g.cost) / (RAW.revenueBasis.opDaysPerMonth * RAW.perDiem * M.revenueByCensus.realized))
          : "—"}</td></tr>`);

    const warn = $("#dr-warning");
    if (g.floorShort) {
      warn.hidden = false;
      warn.textContent =
        `${F.usdk(g.floor)} of net income a month cannot pay ${F.usdk(g.monthly)} of distributions. ` +
        `Paying every dollar of it out still leaves the pool ${F.usd(-g.floorYields.gapEveryDollar)} short, ` +
        `and under the current savings-and-debt policy it leaves ${F.usd(g.floorYields.underPolicy)} for ` +
        `owners — ${F.usd(-g.floorYields.gapUnderPolicy)} short. The floor and the pool need to agree: ` +
        `either net has to reach ${F.usd(g.underPolicy.net)}, or the policy has to stop taking its share ` +
        `once the reserve is full.`;
      card.dataset.state = "warning";
    } else {
      warn.hidden = true;
      delete card.dataset.state;
    }

    const ch = $("#dr-chip");
    if (g.projectedMonthly !== null && g.projectedMonthly !== undefined) {
      const ok = g.projectedGap >= 0;
      ch.textContent = `${F.usdk(g.projectedMonthly)} a month projected`;
      ch.className = "chip " + (ok ? "good" : "warning");
    } else { ch.textContent = "—"; ch.className = "chip"; }

    $("#dr-note").textContent =
      `Revenue needed is the net plus the ${F.usdk(g.cost)} budget. The census column is at the rate ` +
      `actually collected, not the posted rate — at the posted rate every figure here looks about ` +
      `three children a day easier than it is. ` +
      (g.projectedMonthly
        ? `The schedule for ${spanLabel()} projects ${F.usd(g.projectedMonthly)} a month, ` +
          `${g.projectedGap >= 0 ? `${F.usd(g.projectedGap)} above` : `${F.usd(-g.projectedGap)} below`} the goal. `
        : "") +
      (g.paidDetail && g.paidDetail.paidToDate
        ? `${F.usd(g.paidDetail.paidToDate)} has been drawn so far, from ${g.paidDetail.firstMonth}.`
        : `Nothing has been distributed yet this year.`);
  }

  /* ======================= Budget ======================================= */
  function renderBudget() {
    const b = M.budget;
    if (!need("card-budget", null, b && b.lines && b.lines.length)) return;
    $("#budget-month").textContent = b.pace
      ? `${b.month} alone, and the ${b.pace.months} months to ${b.pace.to}`
      : `${b.month}, the last closed month`;
    $("#budget-title").textContent = b.pace ? `On pace through ${b.pace.to}` : b.month;
    const mh = $("#bud-month-head"); if (mh) mh.textContent = b.month;
    const ph = $("#bud-pace-head"); if (ph && b.pace) ph.textContent = `${b.pace.months}-month pace`;

    $("#tbl-budget tbody").innerHTML = b.lines.map((l) => {
      const hasPace = l.pace !== undefined && l.pace !== null;
      const sev = l.paceGood ? "good" : Math.abs(l.paceDelta) <= l.target * 0.1 ? "warning" : "critical";
      return `<tr><td>${esc(l.name)}</td>` +
        `<td class="n">${F.usd(l.actual)}${l.good ? "" : ` <span class="delta down">·</span>`}</td>` +
        `<td class="n">${hasPace ? F.usd(l.pace) : "—"}</td>` +
        `<td class="n">${F.usd(l.target)}</td>` +
        `<td class="n">${hasPace ? chip(signedUsd(l.paceDelta), sev, true) : "—"}</td></tr>`;
    }).join("");

    /* The headline is the pace, not the single month: one strong or weak month
       swings a month-on-month read and barely moves a run rate. */
    const chipEl = $("#budget-chip");
    chipEl.textContent = b.onPace ? "On pace" : `${b.offPaceCount} of ${b.lines.length} off pace`;
    chipEl.className = "chip " + (b.onPace ? "good" : "warning");
    $("#card-budget").dataset.state = b.onPace ? "good" : "warning";

    const cost = b.lines.find((l) => l.name === "Operating cost");
    const rev = b.lines.find((l) => l.name === "Revenue");
    const net = b.lines.find((l) => l.name === "Net income");
    const onPaceNames = b.lines.filter((l) => l.paceGood).map((l) => l.name.toLowerCase());
    $("#budget-note").textContent =
      (b.pace ? `The pace column averages ${b.pace.from} to ${b.pace.to}. ` : "") +
      (onPaceNames.length ? `On pace: ${onPaceNames.join(" and ")}. ` : "") +
      (rev && !rev.paceGood
        ? `Revenue is the one off pace — ${F.usd(-rev.paceDelta)} a month short of ${F.usdk(rev.target)}. `
        : "") +
      (net && !net.good && net.paceGood
        ? `${b.month} missed the net floor on its own, but the run rate clears it.`
        : "");
  }

  /* ======================= Revenue by census ============================ */
  function renderRevenueByCensus() {
    const r = M.revenueByCensus;
    if (!need("card-revcensus", null, r && r.rows && r.rows.length)) return;
    $("#revc-eyebrow").textContent =
      `${usd2(r.rate)} a child-day · ${r.daysPerWeek} days a week · ${r.opDaysPerMonth} a month · ${r.opDaysPerYear} a year`;

    const need100 = r.censusForRevenue;
    $("#revc-stats").innerHTML = stats([
      { v: F.dec1(r.current.census), k: "Children a day today" },
      { v: F.usdk(r.current.monthly), k: "A month at the posted rate" },
      { v: F.usdk(r.current.monthlyNet), k: "A month, at what is collected" },
      need100 && need100.collected
        ? { v: F.dec1(need100.collected), k: `Children a day for a ${F.usdk(RAW.targets.monthlyRevenue)} month` }
        : { v: "—", k: "" }
    ]);

    /* Today and the goal sit above the ladder, so the two rows anyone actually
       looks for are not buried in it. */
    const special = [
      { ...r.current, cls: "row-now", name: `${F.dec1(r.current.census)} — running today` },
      { ...r.goal, cls: "row-goal", name: `${F.int(r.goal.census)} — the goal` }
    ];
    const row = (x, cls, name) =>
      `<tr${cls ? ` class="${cls}"` : ""}><td>${esc(name)}</td>` +
      `<td class="n">${F.usd(x.weekly)}</td><td class="n">${F.usd(x.monthly)}</td>` +
      `<td class="n">${F.usd(x.annual)}</td>` +
      `<td class="n">${x.monthlyNet === null ? "—" : F.usd(x.monthlyNet)}</td></tr>`;
    $("#tbl-revcensus tbody").innerHTML =
      special.map((x) => row(x, x.cls, x.name)).join("") +
      r.rows.map((x) => row(x, "", `${F.int(x.census)} a day`)).join("");

    const ch = $("#revc-chip");
    ch.textContent = `${F.usdk(r.current.weekly)} a week today`;

    $("#revc-note").textContent =
      `${r.note} ` +
      (need100 && need100.collected
        ? `The ${F.usdk(RAW.targets.monthlyRevenue)} revenue goal needs ${F.dec1(need100.posted)} children a day ` +
          `at the posted rate, but ${F.dec1(need100.collected)} at the rate actually collected — ` +
          `so the ${F.int(r.goal.census)}-a-day census goal and the ${F.usdk(RAW.targets.monthlyRevenue)} ` +
          `revenue goal do not currently agree. Closing the collection gap is worth more than ` +
          `${F.dec1(need100.collected - need100.posted)} children a day.`
        : "");
  }

  /* ======================= Goals ======================================== */
  function renderGoals() {
    const g = M.goals;
    if (!need("card-goals", null, g && g.list && g.list.length)) return;
    $("#goals-eyebrow").textContent = M.pace
      ? `${g.period} · scored on the ${M.pace.months} months to ${M.pace.to} where there is a run rate`
      : `${g.period} · measured against ${M.latestMoney ? M.latestMoney.full : "the latest closed month"}`;
    const gmh = $("#goals-month-head");
    if (gmh && M.latestMoney) gmh.textContent = M.latestMoney.label + " alone";

    const fmt = (v, kind) =>
      v === null || v === undefined ? "—"
      : kind === "money" ? F.usd(v)
      : kind === "census" ? F.dec1(v)
      : F.int(v);

    $("#tbl-goals tbody").innerHTML = g.list.map((x) => {
      const target = x.targetMax ? `${fmt(x.target, x.kind)}–${fmt(x.targetMax, x.kind)}` : fmt(x.target, x.kind);
      const pct = x.isMilestone ? null
        : x.lowerIsBetter ? Math.min(1, div(x.target, x.actual) || 0) : Math.min(1, x.pct || 0);
      const bar = pct === null ? ""
        : `<div class="goal-track"><div class="goal-fill ${x.state}" style="width:${(pct * 100).toFixed(1)}%"></div></div>`;
      return `<tr><td class="goal-name">${esc(x.name)}` +
        (x.taskTitle ? `<span class="sub">Task ${esc(x.task)} — ${esc(x.taskTitle)}</span>` : "") +
        (x.paced && x.when ? `<span class="sub">Scored on the ${esc(x.when)}</span>` : "") +
        `</td>` +
        `<td class="n">${x.isMilestone ? "—" : fmt(x.monthly, x.kind)}</td>` +
        `<td class="n">${x.isMilestone ? "—" : fmt(x.actual, x.kind)}</td>` +
        `<td class="n">${x.isMilestone ? "—" : target}</td>` +
        `<td>${bar}</td>` +
        `<td class="n">${chip(x.label, x.state, true)}</td></tr>`;
    }).join("");

    const ch = $("#goals-chip");
    ch.textContent = `${g.met} of ${g.total} met`;
    ch.className = "chip " + (g.met === g.total ? "good" : g.met >= g.total / 2 ? "warning" : "critical");

    const milestones = g.list.filter((x) => x.isMilestone);
    $("#goals-note").textContent =
      `Every goal here is stated per month, so every figure is per month — a total drawn over ` +
      `several months is never held against a monthly target. Where a run rate exists the goal is ` +
      `scored on it rather than on one month, which is what being on pace means; the single month ` +
      `sits beside it. Nothing is typed in twice: ` +
      (milestones.length
        ? `the ${milestones.length} programme goals track their task on the Tasks tab, and the rest read the months.`
        : `every goal reads the months. Programme work lives on the Tasks tab, where it can carry an ` +
          `owner and a date — this list is for the numbers.`);
  }

  /* ======================= Lead band ==================================== */
  function tiles() {
    const t = [], r = M.roster, tg = RAW.targets, l = M.latest, pr = M.prior,
          lm = M.latestMoney, pm = M.priorMoney, p = M.projection;
    if (r) {
      t.push({ label: "Enrolled now", v: F.int(r.enrolled),
        sub: `current roster · ${l ? l.enrolled + " attended in " + l.label : "—"}`,
        delta: l ? `${signed(r.enrolled - l.enrolled, 0)} vs. ${l.label}` : "",
        good: l ? r.enrolled >= l.enrolled : true,
        target: tg ? `${tg.enrollment} by ${tg.enrollmentHorizon.split("–").pop()}` : "—",
        state: !tg || r.enrolled >= tg.enrollment ? "good" : "warning" });
      t.push({ label: "Medicaid approved", v: F.int(r.medicaidApproved),
        sub: `of ${r.enrolled} enrolled · ${r.awaitingApproval} awaiting approval`,
        delta: `${F.pct0(r.approvedShare)} of the roster`, good: r.awaitingApproval === 0,
        target: "—", state: r.awaitingApproval === 0 ? "good" : "warning" });
      t.push({ label: "Pending enrollment", v: F.int(r.pending),
        sub: p ? `assumed to start in ${p.pendingStartLabel}` : "not yet started",
        delta: p && p.pendingValue ? `+${F.usdk(p.pendingValue)} if all start` : "",
        good: true, target: "—", state: "good" });
    }
    if (l) {
      t.push({ label: "Attendance rate", v: F.pct1(l.attendance),
        sub: `${l.label} · daily census ÷ enrolled`,
        delta: pr ? `${signed((l.attendance - pr.attendance) * 100)} pts vs. ${pr.label}` : "",
        good: pr ? l.attendance >= pr.attendance : true,
        target: p ? F.pct0(p.attendanceRate) + " assumed" : "—", state: "" });
      t.push({ label: "Child-days delivered", v: F.int(l.childDays),
        sub: `${l.label} · the billable unit`,
        delta: pr ? `${signed(l.childDays - pr.childDays, 0)} vs. ${pr.label}` : "",
        good: pr ? l.childDays >= pr.childDays : true, target: "—",
        state: pr && l.childDays < pr.childDays ? "warning" : "" });
    }
    if (lm) {
      t.push({ label: "Revenue", v: F.usd(lm.revenue), sub: `${lm.label} · cash basis`,
        delta: pm ? `${pctDelta(lm.revenue, pm.revenue)} vs. ${pm.label}` : "",
        good: pm ? lm.revenue >= pm.revenue : true, target: "—", state: "" });
      t.push({ label: "Operating cost", v: F.usd(lm.cost), sub: `${lm.label} · total spend`,
        delta: pm ? `${pctDelta(lm.cost, pm.cost)} vs. ${pm.label}` : "",
        good: pm ? lm.cost <= pm.cost : true,
        target: RAW.targets ? "≤ " + F.usdk(RAW.targets.monthlyCost) : "—",
        state: RAW.targets && lm.cost > RAW.targets.monthlyCost ? "critical" : "good" });
      t.push({ label: "Net income", v: F.usd(lm.net),
        sub: `${lm.label} · ${F.pct1(lm.margin)} margin`,
        delta: pm ? `${pctDelta(lm.net, pm.net)} vs. ${pm.label}` : "",
        good: pm ? lm.net >= pm.net : true, target: "—",
        state: lm.net < 0 ? "critical" : lm.margin < 0.10 ? "warning" : "good" });
    }
    if (M.cash) {
      const prior = M.cash.lines.find((x) => x.value > 0);
      t.push({ label: "Cash in bank", v: F.usd(M.cash.inBank), sub: `as of ${M.cash.asOf}`,
        delta: prior && prior.prior ? `${signedUsd(M.cash.inBank - prior.prior)} vs. ${M.cash.priorLabel}` : "",
        good: true, target: "—", state: "good" });
    }
    if (p) {
      t.push({ label: "Operating days left", v: F.int(p.totalOpDays),
        sub: "after assumed closures", delta: `of ${p.totalWeekdays} weekdays`, good: true,
        target: "—", state: "" });
      t.push({ label: "Projected revenue", v: F.usd(p.totalRevenue),
        sub: `at ${F.pct0(p.attendanceRate)} attendance`, delta: `${usd2(RAW.perDiem)} per child-day`,
        good: true, target: "—", state: "good" });
    }
    return t;
  }

  /* The overview answers three questions: how full is the centre, are we on
     budget, and what is a day worth. Tiles that answer none of them live on
     the Operations tab, where the detail belongs. */
  const OVERVIEW_TILES = ["Enrolled now", "Pending enrollment", "Attendance rate",
    "Revenue", "Operating cost", "Net income", "Cash in bank"];

  function renderLead() {
    const lead = $("#lead");
    const l = M.latest;
    if (!l) { lead.hidden = true; return; }
    lead.hidden = false;
    const spark = M.censusMonths.map((x) => x.adc);
    lead.innerHTML =
      `<article class="card hero-card">
         <div class="card-head"><div class="titles">
           <div class="eyebrow">${esc(l.full)}</div>
           <h3>Average daily census</h3>
         </div></div>
         <div class="hero-figure">${l.adc.toFixed(1)}<span class="unit">children/day</span></div>
         <div class="hero-row">
           <span class="delta ${M.prior && l.adc >= M.prior.adc ? "up" : "down"}">${
             M.prior ? signed(l.adc - M.prior.adc, 2) + " vs. " + M.prior.label : ""}</span>
           ${RAW.targets && RAW.targets.census
             ? chip("Goal " + RAW.targets.census + " a day",
                    l.adc >= RAW.targets.census ? "good" : "warning")
             : ""}
         </div>
         <div class="chart" id="hero-spark" style="margin:-4px 0 -2px"></div>
         <p class="card-note">${l.childDays} child-days across ${l.opDays} operating days.
           ${l.enrolled} children attended at least once; ${l.dormant} more sit on the report with
           no attendance.${M.censusBehind
             ? ` The books run to ${esc(M.censusBehind.money)}, but the attendance report has not
                 been updated since, so census stops at ${esc(M.censusBehind.census)}.` : ""}</p>
       </article>` +
      tiles().filter((k) => OVERVIEW_TILES.includes(k.label)).map((k) =>
        `<article class="card tile"${k.state ? ` data-state="${k.state}"` : ""}>
          <div class="eyebrow">${esc(k.label)}</div>
          <div class="tile-value">${esc(k.v)}</div>
          <div class="tile-sub">${esc(k.sub)}</div>
          <div class="tile-foot">
            <span class="delta ${k.good ? "up" : "down"}">${esc(k.delta)}</span>
            ${k.target !== "—" ? chip("Target " + k.target, "", true) : ""}
          </div>
        </article>`).join("");
    if (spark.length > 1) Charts.sparkline($("#hero-spark"), spark, { height: 44 });
  }

  /* ======================= Targets ====================================== */
  function renderTargets() {
    const tg = RAW.targets;
    /* The targets scorecard moved to the Goals tab, which says the same thing
       against a longer list. The renderer stays harmless if the card is gone. */
    if (!document.getElementById("card-targets")) return;
    if (!need("card-targets", "Targets", tg) || !M.roster || !M.latestMoney) return;
    const rows = [
      { name: "Children enrolled", actual: M.roster.enrolled, target: tg.enrollment,
        fmt: F.int, owner: tg.enrollmentOwner, horizon: tg.enrollmentHorizon, dir: "up" },
      { name: "Monthly operating cost", actual: M.latestMoney.cost, target: tg.monthlyCost,
        fmt: F.usd, owner: tg.costOwner, horizon: tg.costHorizon, dir: "down" }
    ];
    let onTarget = 0;
    $("#meters").innerHTML = rows.map((t) => {
      const ratio = t.dir === "up" ? t.actual / t.target : t.target / t.actual;
      if (ratio >= 1) onTarget++;
      const state = ratio >= 1 ? "good" : ratio >= 0.92 ? "warning" : ratio >= 0.6 ? "serious" : "critical";
      const aim = t.dir === "up" ? "≥" : "≤";
      return `<div class="meter-row">
        <div class="meter-head">
          <span class="name">${esc(t.name)}</span>
          <span class="who">${esc(t.owner)} · ${esc(t.horizon)}</span>
          <span class="vals"><span class="actual">${esc(t.fmt(t.actual))}</span> / ${esc(aim + t.fmt(t.target))}</span>
        </div>
        <div class="meter-track" role="img" aria-label="${esc(t.name)}: ${esc(t.fmt(t.actual))} against ${esc(aim + t.fmt(t.target))}">
          <div class="meter-fill ${state}" style="width:${Math.max(3, Math.min(100, ratio * 100)).toFixed(1)}%"></div>
        </div>
      </div>`;
    }).join("");
    if (have(tg.note)) $("#targets-note").textContent = tg.note;
    const el = $("#targets-summary");
    el.textContent = `${onTarget} of ${rows.length} on target`;
    el.className = "chip " + (onTarget === rows.length ? "good" : onTarget ? "warning" : "serious");
  }

  /* ======================= Trends ======================================= */
  const view = { range: 99 };
  const slice = (rows) => (view.range >= rows.length ? rows : rows.slice(-view.range));
  const yearLabels = (rows) => rows.map((x, i) => {
    const yr = x.full.slice(-2);
    return i === 0 || x.label === "Jan" ? `${x.label} '${yr}` : x.label;
  });
  function legend(node, keys) {
    node.innerHTML = keys.map((k) =>
      `<span class="key"><span class="swatch" style="background:var(${k.varName})"></span>${esc(k.name)}</span>`).join("");
  }

  function renderTrends() {
    const pg = $("#proj-group"); if (pg) pg.hidden = true;
    if (M.censusMonths.length <= 6 && M.moneyMonths.length <= 6) { const c = $("#controls"); if (c) c.hidden = true; }

    if (need("card-census", "Census", M.censusMonths)) {
      const rows = slice(M.censusMonths), labels = yearLabels(rows);
      legend($("#legend-census"), [
        { name: "Children enrolled", varName: "--series-1" },
        { name: "Average daily census", varName: "--series-2" }
      ]);
      Charts.line($("#chart-census"), {
        labels,
        series: [
          { name: "Enrolled", colorVar: "--series-1", values: rows.map((x) => x.enrolled) },
          { name: "Avg daily census", colorVar: "--series-2", values: rows.map((x) => x.adc),
            endFormat: F.dec1, tipFormat: F.dec1 }
        ],
        format: F.int,
        target: RAW.targets ? { value: RAW.targets.enrollment, label: `TARGET ${RAW.targets.enrollment}` } : null,
        tipTitle: (i) => rows[i].full,
        tipNote: (i) => `${F.pct1(rows[i].attendance)} attendance · ${rows[i].childDays} child-days over ${rows[i].opDays} days`
      });
      twin($("#twin-census"), ["Month", "Enrolled", "On report", "No attendance", "Operating days", "Child-days", "Daily census"],
        rows.map((x) => [x.full, F.int(x.enrolled), F.int(x.onReport), F.int(x.dormant),
          F.int(x.opDays), F.int(x.childDays), F.dec1(x.adc)]));
      const gap = $("#census-gap");
      if (RAW.targets && M.roster) {
        gap.hidden = false;
        gap.textContent = M.roster.shortOfTarget > 0
          ? `${M.roster.enrolled} enrolled today · ${M.roster.shortOfTarget} short of ${RAW.targets.enrollment}`
          : `${M.roster.enrolled} enrolled today · target of ${RAW.targets.enrollment} met`;
      } else gap.hidden = true;
    }

    if (!need("card-finance", "Revenue and cost", M.moneyMonths)) {
      const mg = document.getElementById("card-margin"); if (mg) mg.hidden = true;
      return;
    }
    const rows = slice(M.moneyMonths), labels = yearLabels(rows);
    legend($("#legend-finance"), [
      { name: "Revenue", varName: "--series-1" },
      { name: "Operating cost", varName: "--series-2" }
    ]);
    Charts.line($("#chart-finance"), {
      labels,
      series: [
        { name: "Revenue", colorVar: "--series-1", values: rows.map((x) => x.revenue), endFormat: F.usdk, tipFormat: F.usd },
        { name: "Operating cost", colorVar: "--series-2", values: rows.map((x) => x.cost), endFormat: F.usdk, tipFormat: F.usd }
      ],
      format: F.usdk, yZero: true,
      target: RAW.targets ? { value: RAW.targets.monthlyCost, label: `COST TARGET ${F.usdk(RAW.targets.monthlyCost)}` } : null,
      tipTitle: (i) => rows[i].full,
      tipNote: (i) => `Net ${F.usd(rows[i].net)} · ${F.pct1(rows[i].margin)} margin · ${F.usd(rows[i].revenuePerChildDay)} per child-day`
    });
    twin($("#twin-finance"), ["Month", "Revenue", "Operating cost", "Net", "Margin", "Per child-day"],
      rows.map((x) => [x.full, F.usd(x.revenue), F.usd(x.cost), F.usd(x.net), F.pct1(x.margin), F.usd(x.revenuePerChildDay)]));
    $("#finance-note").textContent =
      `${M.latestMoney.full}: ${F.usdk(M.latestMoney.revenue)} in, ${F.usdk(M.latestMoney.net)} net`;
    if (have(RAW.financeNote)) {
      $("#finance-caveat").textContent = RAW.financeNote +
        ` Year to date, revenue works out to ${F.usd(M.ytd.perChildDay)} per child-day across ${F.int(M.ytd.childDays)} child-days.`;
    }

    Charts.line($("#chart-margin"), {
      labels,
      series: [{ name: "Net margin", colorVar: "--series-1", values: rows.map((x) => x.margin),
                 endFormat: F.pct1, tipFormat: F.pct1 }],
      format: F.pct0, height: 196,
      tipTitle: (i) => rows[i].full,
      tipNote: (i) => `${F.usd(rows[i].net)} on ${F.usd(rows[i].revenue)}`
    });
    twin($("#twin-margin"), ["Month", "Net", "Margin"],
      rows.map((x) => [x.full, F.usd(x.net), F.pct1(x.margin)]));
    const mv = M.latestMoney.margin, pv = M.priorMoney ? M.priorMoney.margin : null;
    const mc = $("#margin-chip");
    mc.textContent = `${F.pct1(mv)} in ${M.latestMoney.label}` +
      (pv === null ? "" : ` · ${signed((mv - pv) * 100)} pts vs. ${M.priorMoney.label}`);
    mc.className = "chip " + (mv >= 0.15 ? "good" : mv >= 0.05 ? "warning" : mv >= 0 ? "serious" : "critical");
  }

  /* ======================= Plan against actual ========================== */
  function renderPlanActual() {
    const list = M.planVsActual;
    if (!need("card-plan-actual", null, list && list.length)) return;
    const pva = list[list.length - 1];
    const g = M.planGap;

    $("#pva-eyebrow").textContent = pva.source || "Plan against actual";
    $("#pva-title").textContent = `${pva.full} against what the board projected`;

    $("#tbl-plan-actual tbody").innerHTML = pva.rows.map((r) => {
      /* A cost under plan is good news; everything else reads the other way. */
      const good = r.lowerIsBetter ? r.delta <= 0 : r.delta >= 0;
      const sev = Math.abs(r.pct) < 0.02 ? "" : good ? "good" : "critical";
      return `<tr><td>${r.name}</td>` +
        `<td class="n">${F.usd(r.plan)}</td>` +
        `<td class="n">${F.usd(r.actual)}</td>` +
        `<td class="n">${chip(signedUsd(r.delta), sev, true)}</td>` +
        `<td class="n">${signed(r.pct * 100, 1)}%</td></tr>`;
    }).join("");

    const onPlan = g && g.onPlanAtRealized;
    $("#pva-lead").textContent = pva.atRealized === null
      ? `Against the plan as published, money in came ${signedUsd(pva.rows[0].delta)} from forecast.`
      : `The plan bills the ${usd2(pva.rate || RAW.perDiem)} day rate in force that month. Medicaid has actually paid ` +
        `${F.pct0(M.ytd.realization)} of that year to date, and at that rate the plan for ${pva.label} was ` +
        `${F.usd(pva.atRealized)}. The bank took in ${F.usd(pva.rows[0].actual)} — ` +
        `${signedUsd(pva.vsRealized)}, or ${signed(pva.vsRealizedPct * 100, 1)}%. ` +
        (onPlan ? "On plan, once the plan is read at the rate the centre collects."
                : "That is the gap worth explaining.");

    $("#pva-stats").innerHTML = stats([
      { v: signedUsd(pva.vsRealized), k: `Money in vs. plan at the collected rate` },
      { v: signedUsd(-pva.rows[1].delta), k: "Cost under the $70K assumption" },
      { v: F.usd(g.behindBy), k: "Cash behind the plan's month end" },
      { v: g.targetMonth || "—", k: `Reserve now reaches ${F.usdk(M.distributions.reserveTarget)}` }
    ]);

    const chipEl = $("#pva-chip");
    chipEl.textContent = onPlan ? "On schedule" : "Off schedule";
    chipEl.className = "chip " + (onPlan ? "good" : "warning");
    $("#card-plan-actual").dataset.state = onPlan ? "good" : "warning";

    const weeks = g.weeksBehind;
    $("#pva-note").textContent =
      `Plan and actual are not the same kind of number. The plan is billed revenue against a flat ` +
      `${F.usdk(M.distributions.assumedMonthlyCost)} cost assumption; the actual is cash through the ` +
      `bank, which lags billing by the claim cycle and excludes anything still sitting on the credit ` +
      `card. Read the direction and the size, not the second decimal. ` +
      (weeks !== null && weeks > 0
        ? `At the run rate the next month projects, the ${F.usd(g.behindBy)} shortfall is about ` +
          `${weeks < 1 ? "half a week" : Math.round(weeks) + " week" + (Math.round(weeks) === 1 ? "" : "s")} of earnings.`
        : "");
  }

  /* ======================= Projection =================================== */
  function renderProjection() {
    const p = M.projection;
    if (!need("card-projection", "Projection", p && p.months)) {
      const a = document.getElementById("card-assumptions"); if (a) a.hidden = true;
      return;
    }
    /* The span shrinks as months close, so it is read off the months, not typed. */
    const span = $("#proj-span");
    if (span) span.textContent = p.months.length === 1 ? p.months[0].full
      : `${p.months[0].label}–${p.months[p.months.length - 1].label} ${(p.months[0].full.match(/\d{4}/) || [""])[0]}`;
    Charts.columns($("#chart-projection"), {
      labels: p.months.map((x) => x.label),
      sublabels: p.months.map((x) => x.full.slice(-4)),
      values: p.months.map((x) => x.revenue),
      format: F.usd, yFormat: F.usdk, height: 186, seriesName: "Projected revenue",
      tipTitle: (i) => p.months[i].full,
      tipNote: (i) => `${F.dec1(p.months[i].adc)} children/day × ${p.months[i].opDays} days × ${usd2(RAW.perDiem)}`
    });
    $("#tbl-projection tbody").innerHTML = p.months.map((x) =>
      `<tr>
        <td>${esc(x.full)}<span class="sub">${esc(x.closureNote || "")}</span></td>
        <td class="n">${x.weekdays}</td><td class="n">${x.closures || "—"}</td>
        <td class="n">${x.opDays}</td><td class="n">${x.enrolled}</td>
        <td class="n">${esc(F.dec1(x.adc))}</td><td class="n">${esc(F.usd(x.revenue))}</td>
      </tr>`).join("");
    $("#tbl-projection tfoot").innerHTML =
      `<tr><td>Total, ${esc(p.months[0].full)} to ${esc(p.months[p.months.length - 1].full)}</td>
       <td class="n">${p.totalWeekdays}</td><td class="n">${p.totalClosures}</td>
       <td class="n">${p.totalOpDays}</td><td class="n"></td><td class="n"></td>
       <td class="n">${esc(F.usd(p.totalRevenue))}</td></tr>`;
    $("#projection-chip").textContent = `${F.usdk(p.totalRevenue)} over ${p.totalOpDays} operating days`;

    if (!need("card-assumptions", null, p.assumptions)) return;
    $("#projection-stats").innerHTML = stats([
      { v: F.pct0(p.attendanceRate), k: "Attendance assumed" },
      { v: usd2(RAW.perDiem), k: "Per child-day" },
      { v: F.usdk(p.perChildPerMonth), k: "Per child, per month" },
      { v: F.usdk(p.pendingValue), k: `The ${M.roster.pending} pending, ${p.pendingMonthCount} months` }
    ]);
    $("#assumptions").innerHTML = p.assumptions.map((a) => `<li>${esc(a)}</li>`).join("");
    $("#projection-caveat").textContent = p.caveat +
      ` At ${F.usd(M.ytd.perChildDay)} the same projection lands at ${F.usdk(p.atRealizedRate)} instead of ${F.usdk(p.totalRevenue)}.`;
  }

  /* ======================= Distributions ================================ */
  function renderDistributions() {
    const d = M.distributions;
    if (!need("card-distributions", "Distributions", d && d.schedule)) {
      const x = document.getElementById("card-reserve"); if (x) x.hidden = true;
      return;
    }
    $("#dist-policy").innerHTML = stats([
      { v: "First", k: `To savings, until ${F.usdk(d.reserveTarget)} is banked` },
      { v: F.pct0(d.ongoingSavings), k: "Of net after that, still to savings" },
      { v: F.pct0(d.split.debt), k: "Of the rest, to paying down debt" },
      { v: F.pct0(d.split.owners), k: "Of the rest, to distributions" }
    ]);
    // Where each month's net actually goes, stacked.
    const parts = [
      { name: "Savings", colorVar: "--series-1", values: d.schedule.map((x) => x.toSavings) },
      { name: "Debt paydown", colorVar: "--series-2", values: d.schedule.map((x) => x.toDebt) },
      { name: "Distributions", colorVar: "--series-3", values: d.schedule.map((x) => x.toOwners) }
    ];
    $("#legend-split").innerHTML = parts.map((p) =>
      `<span class="key"><span class="swatch dot" style="background:var(${p.colorVar})"></span>${esc(p.name)}</span>`).join("");
    Charts.stacked($("#chart-split"), {
      labels: d.schedule.map((x) => x.label),
      sublabels: d.schedule.map((x) => x.full.slice(-4)),
      series: parts,
      format: F.usd, yFormat: F.usdk, height: 210,
      tipTitle: (i) => `${d.schedule[i].full} · ${d.schedule[i].stage.toLowerCase()}`,
      emptyNote: (i) => `net loss of ${F.usd(-d.schedule[i].net)}, drawn from the reserve`
    });

    // Stage subtotals sit in the table as their own rows, so the split is
    // readable as two phases rather than four unrelated months.
    let rows = "";
    d.stages.forEach((st) => {
      rows += `<tr class="stage-row"><td colspan="2">${esc(st.name)} · ${esc(st.from)}–${esc(st.to)}</td>
        <td class="n">${esc(F.usd(st.net))}</td><td class="n">${esc(F.usd(st.savings))}</td>
        <td class="n">${esc(F.usd(st.debt))}</td><td class="n">${esc(F.usd(st.owners))}</td>
        <td class="n">${esc(F.usd(st.endReserve))}</td></tr>`;
      d.schedule.filter((x) => x.stage === st.name).forEach((x) => {
        rows += `<tr>
          <td>${esc(x.full)}</td>
          <td>${chip(x.stage === "Reserve funded" ? "funded" : "building", x.stage === "Reserve funded" ? "good" : "", x.stage !== "Reserve funded")}</td>
          <td class="n">${esc(F.usd(x.net))}</td>
          <td class="n">${esc(F.usd(x.toSavings))}</td>
          <td class="n">${esc(F.usd(x.toDebt))}</td>
          <td class="n">${esc(F.usd(x.toOwners))}</td>
          <td class="n">${esc(F.usd(x.reserve))}</td>
        </tr>`;
      });
    });
    $("#tbl-distributions tbody").innerHTML = rows;
    $("#tbl-distributions tfoot").innerHTML =
      `<tr><td colspan="2">Total, ${esc(d.schedule[0].full)} to ${esc(d.schedule[d.schedule.length - 1].full)}</td>
       <td class="n">${esc(F.usd(d.totals.net))}</td>
       <td class="n">${esc(F.usd(d.totals.savings))}</td>
       <td class="n">${esc(F.usd(d.totals.debt))}</td>
       <td class="n">${esc(F.usd(d.totals.owners))}</td>
       <td class="n">${esc(F.usd(d.endReserve))}</td></tr>`;
    const chipEl = $("#dist-chip");
    chipEl.textContent = `${F.usdk(d.totals.owners)} to owners over ${d.schedule.length} months`;
    chipEl.className = "chip accent";
    $("#dist-note").textContent = d.note + " " + d.caveat +
      ` At the realized rate the ${spanWords()} net about ${F.usdk(d.downside)} rather than ${F.usdk(d.totals.net)}, which funds the reserve later and leaves less to distribute.`;

    if (!need("card-reserve", null, d.reserveTarget)) return;
    const pctFunded = d.startingReserve / d.reserveTarget;
    $("#reserve-stats").innerHTML = stats([
      { v: F.usdk(d.reserveTarget), k: `Savings target · ${d.monthsCovered.toFixed(1)} months of cost` },
      { v: F.usdk(d.startingReserve), k: `In the bank today · ${F.pct0(pctFunded)} of target` },
      { v: F.usdk(d.endReserve), k: "Projected at year end" },
      { v: F.usdk(d.endDebt), k: "Revolving debt still owed" }
    ]);
    const track = $("#reserve-meter");
    track.innerHTML =
      `<div class="meter-fill ${pctFunded >= 1 ? "good" : pctFunded >= 0.5 ? "warning" : "serious"}"
        style="width:${Math.max(3, Math.min(100, pctFunded * 100)).toFixed(1)}%"></div>`;
    $("#reserve-caption").textContent =
      `${F.usd(d.startingReserve)} of ${F.usd(d.reserveTarget)} today` +
      (d.targetMonth ? ` · reaches the target in ${d.targetMonth}, then keeps growing at ${F.pct0(d.ongoingSavings)} of net`
                     : " · the schedule does not reach the target");
    const rc = $("#reserve-chip");
    rc.textContent = d.targetMonth ? `funded by ${d.targetMonth}` : "target not reached";
    rc.className = "chip " + (d.targetMonth ? "good" : "warning");

    const R = d.required;
    $("#required-stats").innerHTML = stats([
      { v: F.usdk(R.revenue), k: `Revenue needed over ${R.months} months` },
      { v: F.usdk(R.monthlyRevenue), k: "Per month" },
      { v: R.adc.toFixed(1), k: "Children a day it takes" },
      { v: R.enrolled.toFixed(0), k: `Enrolled at ${F.pct0(M.projection.attendanceRate)} attendance` }
    ]);
    const g = d.growth;
    $("#reserve-growth").textContent = g && g.perMonth
      ? `${F.usdk(d.reserveTarget)} is ${d.monthsCovered.toFixed(1)} months of cost, short of the two-month rule. ` +
        `The ongoing ${F.pct0(d.ongoingSavings)} adds about ${F.usd(g.perMonth)} a month once the target is met, ` +
        `taking the reserve to ${F.usdk(d.endReserve)} by year end` +
        (g.monthsToTwoMonths ? ` and to two months of cost, ${F.usdk(g.twoMonths)}, about ${g.monthsToTwoMonths} months after that.` : ".")
      : "";
    $("#required-note").textContent =
      `The gap is ${F.usd(R.gap)}; the rest of that revenue just covers running the months it is earned over. ` +
      (R.surplus >= 0
        ? `The projection makes ${F.usdk(M.projection.totalRevenue)}, ${F.usdk(R.surplus)} more than needed. `
        : `The projection makes ${F.usdk(M.projection.totalRevenue)}, ${F.usdk(-R.surplus)} short. `) +
      `Break-even alone is ${F.usdk(R.breakEvenMonthly)} a month — about ${R.breakEvenAdc.toFixed(1)} children a day.`;

    const members = $("#tbl-members");
    if (d.showMembers && have(d.members)) {
      members.closest(".table-wrap").hidden = false;
      $("#members-head").hidden = false;
      $("#tbl-members tbody").innerHTML = d.members.map((x) =>
        `<tr><td>${esc(x.name)}</td><td class="n">${esc(F.pct1(x.share))}</td>
         <td class="n">${esc(F.usd(x.amount))}</td></tr>`).join("");
      $("#tbl-members tfoot").innerHTML =
        `<tr><td>Distribution pool</td>
         <td class="n">${d.shareBalanced ? "100.0%" : chip(F.pct1(d.shareTotal), "critical")}</td>
         <td class="n">${esc(F.usd(d.totals.owners))}</td></tr>`;
    } else {
      members.closest(".table-wrap").hidden = true;
      $("#members-head").hidden = true;
    }
  }


  /* ======================= Scenario ===================================== */
  function renderScenario() {
    const s = M.scenario;
    if (!need("card-scenario", null, s && s.rows)) return;
    // Don't fight someone mid-keystroke.
    const perDay = $("#sc-per-day"), cost = $("#sc-cost");
    if (document.activeElement !== perDay) perDay.value = s.childrenPerDay;
    if (document.activeElement !== cost) cost.value = s.monthlyCost;

    $("#scenario-title").textContent =
      `${s.childrenPerDay} children a day, cost at ${F.usdk(s.monthlyCost)} a month`;
    $("#scenario-stats").innerHTML = stats([
      { v: F.usdk(s.revenue), k: `Revenue over ${s.rows.length} months` },
      { v: F.usdk(s.net), k: "Net income" },
      { v: F.usdk(s.savings), k: "To the reserve" },
      { v: F.usdk(s.owners), k: "To distributions" },
      { v: s.fundedMonth || "—", k: "Reserve funded" },
      { v: s.breakEvenPerDay.toFixed(1), k: "Break-even, children a day" }
    ]);
    $("#tbl-scenario tbody").innerHTML = s.rows.map((x) =>
      `<tr><td>${esc(x.full)}</td><td class="n">${x.opDays}</td>
       <td class="n">${esc(F.usd(x.revenue))}</td><td class="n">${esc(F.usd(x.net))}</td>
       <td class="n">${esc(F.usd(x.toSavings))}</td><td class="n">${esc(F.usd(x.toDebt))}</td>
       <td class="n">${esc(F.usd(x.toOwners))}</td><td class="n">${esc(F.usd(x.reserve))}</td></tr>`).join("");
    $("#tbl-scenario tfoot").innerHTML =
      `<tr><td>Total</td><td class="n">${M.projection.totalOpDays}</td>
       <td class="n">${esc(F.usd(s.revenue))}</td><td class="n">${esc(F.usd(s.net))}</td>
       <td class="n">${esc(F.usd(s.savings))}</td><td class="n">${esc(F.usd(s.debt))}</td>
       <td class="n">${esc(F.usd(s.owners))}</td><td class="n">${esc(F.usd(s.endReserve))}</td></tr>`;

    const ch = $("#scenario-chip");
    ch.textContent = s.owners > 0
      ? `${F.usdk(s.owners)} distributable` : "nothing left to distribute";
    ch.className = "chip " + (s.owners <= 0 ? "critical" : s.owners < 25000 ? "warning" : "good");
    if (s.owners <= 0) $("#card-scenario").dataset.state = "critical";
    else if (s.owners < 25000) $("#card-scenario").dataset.state = "warning";
    else delete $("#card-scenario").dataset.state;

    const perOwner = s.members.length ? s.members[s.members.length - 1].amount : null;
    $("#scenario-note").textContent = s.fundedMonth
      ? `The reserve absorbs the first ${F.usd(s.savings)}, so distributions only start once it is full — ` +
        `in ${s.fundedMonth} here. ${F.usd(s.owners)} is left to distribute` +
        (perOwner !== null ? `, from ${F.usd(perOwner)} to ${F.usd(s.members[0].amount)} a member.` : ".") +
        ` The thinnest month is ${s.worstMonth.full} at ${F.usd(s.worstMonth.net)} net, on ${s.worstMonth.opDays} operating days.`
      : `At this level the reserve never reaches ${F.usd(M.distributions.reserveTarget)}, so nothing is distributed. ` +
        `Break-even alone is ${s.breakEvenPerDay.toFixed(1)} children a day.`;

  }


  /* ======================= Census levels ================================ */
  function renderLevels() {
    const s = M.scenario;
    if (!need("card-levels", null, s && s.sensitivity)) return;
    const today = M.latest ? M.latest.adc : null;
    /* The census goal is a census, set directly. Deriving one from the
       enrolment target instead would mark a different number as "the goal"
       than the Goals tab does. */
    const goal = RAW.targets && RAW.targets.census ? RAW.targets.census
      : (RAW.targets && M.projection ? RAW.targets.enrollment * M.projection.attendanceRate : null);
    const nearest = (v) => v === null ? null
      : s.sensitivity.reduce((a, x) => (Math.abs(x.perDay - v) < Math.abs(a.perDay - v) ? x : a)).perDay;
    const todayLevel = nearest(today), goalLevel = nearest(goal);

    Charts.columns($("#chart-levels"), {
      labels: s.sensitivity.map((x) => String(x.perDay)),
      sublabels: s.sensitivity.map((x) => (x.perDay === todayLevel ? "today" : x.perDay === goalLevel ? "goal" : "a day")),
      values: s.sensitivity.map((x) => x.revenue),
      states: s.sensitivity.map((x) => (x.perDay === todayLevel || x.perDay === goalLevel ? "--series-1" : "--ord-2")),
      format: F.usd, yFormat: F.usdk, height: 210, seriesName: `Revenue, ${spanLabel()}`,
      tipTitle: (i) => `${s.sensitivity[i].perDay} children a day`,
      tipNote: (i) => `${F.usd(s.sensitivity[i].monthlyRevenue)} a month · ${F.usd(s.sensitivity[i].owners)} distributable`
    });

    const revHead = document.querySelector("#tbl-levels thead th:nth-child(2)");
    if (revHead) revHead.textContent = `Revenue, ${spanLabel()}`;
    $("#tbl-levels tbody").innerHTML = s.sensitivity.map((x) => {
      const mark = x.perDay === todayLevel ? chip("today", "accent")
                 : x.perDay === goalLevel ? chip("the goal", "good") : "";
      return `<tr>
        <td><strong>${x.perDay}</strong> ${mark}</td>
        <td class="n">${esc(F.usd(x.revenue))}</td>
        <td class="n">${esc(F.usd(x.monthlyRevenue))}</td>
        <td class="n">${esc(F.usd(x.net))}</td>
        <td class="n">${esc(F.usd(x.savings))}</td>
        <td class="n">${esc(F.usd(x.debt))}</td>
        <td class="n">${x.owners > 0 ? esc(F.usd(x.owners)) : chip("nothing", "warning")}</td>
        <td class="n">${x.fundedMonth ? esc(x.fundedMonth) : chip("never", "critical")}</td>
      </tr>`;
    }).join("");

    const ch = $("#levels-chip");
    ch.textContent = `${s.childrenPerDay} a day at ${F.usdk(s.monthlyCost)} cost`;
    ch.className = "chip";
    const a = s.sensitivity[0], b = s.sensitivity[s.sensitivity.length - 1];
    const perChild = (b.revenue - a.revenue) / (b.perDay - a.perDay);
    $("#levels-note").textContent =
      `Every line is the same ${spanWords()} — ${M.projection.totalOpDays} operating days at ` +
      `${usd2(RAW.perDiem)} a child-day — with cost held at ${F.usdk(s.monthlyCost)} a month. ` +
      `One more child a day is worth ${F.usd(perChild)} of revenue over the ${spanWords()}, ` +
      `${F.usd(perChild / s.rows.length)} a month. ` +
      (todayLevel ? `The centre is running about ${F.dec1(today)} a day today. ` : "") +
      (goalLevel ? `The census goal is ${F.dec1(goal)} a day; the enrolment goal of ` +
        `${RAW.targets.enrollment} at ${F.pct0(M.projection.attendanceRate)} attendance would be ` +
        `${F.dec1(RAW.targets.enrollment * M.projection.attendanceRate)} a day.` : "");
  }

  /* ======================= Cost structure & mix ========================= */
  function renderCosts() {
    const c = M.costLines;
    if (!need("card-costs", "Cost structure", c && c.lines)) {
      const mix = document.getElementById("card-mix"); if (mix) mix.hidden = true;
      return;
    }
    $("#costs-title").textContent = `Where the cost went — ${c.current}`;
    $("#th-prior").textContent = c.prior;
    $("#th-current").textContent = c.current;
    $("#tbl-costs tbody").innerHTML = c.lines.map((l) => {
      const big = Math.abs(l.change) >= c.totalCurrent * 0.02;
      const sev = !big ? "" : l.change > 0 ? "serious" : "good";
      return `<tr><td>${esc(l.name)}</td>
        <td class="n">${esc(F.usd(l.prior))}</td>
        <td class="n">${esc(F.usd(l.current))}</td>
        <td class="n">${Math.abs(l.change) < 1 ? chip("flat", "", true) : chip(signedUsd(l.change), sev, !big)}</td></tr>`;
    }).join("");
    $("#tbl-costs tfoot").innerHTML =
      `<tr><td>Total operating cost</td><td class="n">${esc(F.usd(c.totalPrior))}</td>
       <td class="n">${esc(F.usd(c.totalCurrent))}</td>
       <td class="n">${chip(signedUsd(c.change), c.change > 0 ? "serious" : "good")}</td></tr>`;
    const cc = $("#costs-chip");
    if (c.overTarget !== null) {
      cc.textContent = c.overTarget > 0
        ? `${F.usdk(c.overTarget)} over the ${F.usdk(RAW.targets.monthlyCost)} target`
        : `${F.usdk(-c.overTarget)} under the ${F.usdk(RAW.targets.monthlyCost)} target`;
      cc.className = "chip " + (c.overTarget > 0 ? "critical" : "good");
      if (c.overTarget > 0) $("#card-costs").dataset.state = "critical";
      else delete $("#card-costs").dataset.state;
    }
    const top = c.lines.slice(0, 8);
    const rest = c.lines.slice(8).reduce((a, l) => a + l.current, 0);
    $("#mix-title").textContent = `Share of ${c.current} cost`;
    Charts.bars($("#chart-mix"), {
      rows: top.map((l) => ({ label: l.name, value: l.share, note: F.usd(l.current) }))
        .concat(rest > 0 ? [{ label: "Everything else", value: rest / c.totalCurrent, note: F.usd(rest) }] : []),
      format: F.pct0, seriesName: "Share of cost"
    });
  }

  /* ======================= Billing mix ================================== */
  function renderBillingMix() {
    const b = M.billingMix;
    if (!need("card-billing-mix", null, b && b.childDays)) return;
    $("#bmx-eyebrow").textContent = `${b.month} · ${F.int(b.childDays)} child-days`;
    const t = $("#bmx-title");
    if (t && b.gapShare !== null) t.textContent = `Where the uncollected ${F.pct0(b.gapShare)} could be`;

    /* Both groups are candidates for the same gap, and they may overlap, so
       they are shown side by side against it rather than stacked into a total
       that would double-count. */
    const rows = [
      { ...b.fullDay, name: b.fullDay.label, sev: "" },
      { ...b.shortDay, name: b.shortDay.label, sev: "warning" },
      { ...b.pendingAdmission, name: b.pendingAdmission.label, sev: "warning" }
    ];
    Charts.bars($("#chart-bmx"), {
      rows: rows.map((r) => ({ label: r.name, value: r.share, note: `${F.int(r.childDays)} days` })),
      format: F.pct0, seriesName: "Share of child-days"
    });

    $("#tbl-bmx tbody").innerHTML = rows.map((r) =>
      `<tr><td>${esc(r.name)}</td><td class="n">${F.int(r.children)}</td>` +
      `<td class="n">${F.int(r.childDays)}</td>` +
      `<td class="n">${r.sev ? chip(F.pct0(r.share), r.sev, true) : F.pct0(r.share)}</td>` +
      `<td class="n">${F.usd(r.atRate)}</td></tr>`).join("");
    $("#tbl-bmx tfoot").innerHTML = b.gapAtRate === null ? "" :
      `<tr><td>The gap to explain — ${F.pct0(b.gapShare)} of billed, uncollected</td>` +
      `<td class="n"></td><td class="n"></td><td class="n"></td>` +
      `<td class="n">${F.usd(b.gapAtRate)}</td></tr>`;

    const chipEl = $("#bmx-chip");
    const flagged = b.shortDay.share + b.pendingAdmission.share;
    chipEl.textContent = `${F.pct0(flagged)} of days flagged`;
    chipEl.className = "chip warning";
    $("#card-billing-mix").dataset.state = "warning";
    $("#bmx-note").textContent = b.note +
      ` Day length is each child's average across the month; the report carries no day-by-day detail,` +
      ` so a child who is usually full day and occasionally short counts here as full day.` +
      ` The two groups can overlap, so they are not added together.`;
  }

  /* The money section's subtitle names the period the P&L actually covers. */
  function renderMoneyNote() {
    const n = $("#money-note");
    if (n && M.latestMoney) n.textContent = `Management report, cash basis, through ${M.latestMoney.full}`;
  }

  /* ======================= Cash ========================================= */
  function renderCash() {
    const c = M.cash;
    if (!need("card-cash", "Cash position", c && c.lines)) return;
    $("#cash-title").textContent = `Cash and obligations — ${c.asOf}`;
    $("#cash-stats").innerHTML = stats([
      { v: F.usdk(c.inBank), k: "Cash in bank" },
      { v: F.usdk(c.obligations), k: "Current obligations" },
      { v: F.usdk(c.net), k: "Cash net of obligations" },
      { v: F.usdk(c.ytdNet), k: "Net income, year to date" },
      { v: F.usdk(c.ytdNetPrior), k: "Same period last year" },
      { v: F.usdk(c.totalEquity), k: "Total equity" }
    ]);
    $("#tbl-cash tbody").innerHTML = c.lines.map((l) =>
      `<tr><td>${esc(l.name)}${l.asOf ? `<span class="sub">as of ${esc(l.asOf)}</span>` : ""}</td>
       <td class="n">${esc(F.usd(l.value))}</td>
       <td>${l.prior != null ? chip(`${F.usd(l.prior)} ${c.priorLabel}`, "", true) : ""}</td></tr>`).join("");
    $("#tbl-cash tfoot").innerHTML =
      `<tr><td>Cash net of current obligations</td><td class="n">${esc(F.usd(c.net))}</td><td></td></tr>`;
    const chipEl = $("#cash-chip");
    chipEl.textContent = c.net > 0 ? `${F.usdk(c.net)} net of obligations` : `${F.usdk(c.net)} short of obligations`;
    chipEl.className = "chip " + (c.net > 0 ? "good" : "critical");
    if (have(c.note)) $("#cash-note").textContent = c.note;
  }


  /* ======================= Latest bank statement ======================== */
  function renderBank() {
    const b = M.bankMonth;
    if (!need("card-bank", null, b)) return;
    $("#bank-eyebrow").textContent = b.source;
    $("#bank-title").textContent = `${b.period} cash movement`;
    $("#bank-stats").innerHTML = stats([
      { v: F.usdk(b.moneyIn), k: `Money in · ${b.moneyInNote}` },
      { v: F.usdk(b.moneyOut), k: "Money out" },
      { v: F.usdk(b.net), k: "Net for the month" },
      { v: F.usdk(b.closing), k: "Cash at the close" }
    ]);
    $("#tbl-bank tbody").innerHTML = b.largestShare.map((x) =>
      `<tr><td>${esc(x.name)}<span class="sub">${esc(x.note)}</span></td>
       <td class="n">${esc(F.usd(x.amount))}</td>
       <td class="n">${esc(F.pct0(x.share))}</td></tr>`).join("");
    $("#tbl-bank tfoot").innerHTML =
      `<tr><td>Total out</td><td class="n">${esc(F.usd(b.moneyOut))}</td><td class="n">100%</td></tr>`;

    const ch = $("#bank-chip");
    const over = b.vsPlan;
    ch.textContent = over === null ? F.usdk(b.moneyOut)
      : over > 0 ? `${F.usd(over)} over the ${F.usdk(RAW.distributions.assumedMonthlyCost)} plan`
                 : `${F.usd(-over)} under the ${F.usdk(RAW.distributions.assumedMonthlyCost)} plan`;
    ch.className = "chip " + (over === null ? "" : over <= 0 ? "good" : over < 2000 ? "warning" : "serious");
    if (over !== null && over > 2000) $("#card-bank").dataset.state = "warning";
    else delete $("#card-bank").dataset.state;

    /* Both comparisons name their month and their direction. Hardcoding either
       is how a note ends up calling September "July" and an underspend "over". */
    const dir = (v) => (v >= 0 ? "over" : "under");
    $("#bank-note").textContent =
      (b.vsPriorCost !== null
        ? `Against ${M.latestMoney.label}'s ${F.usd(M.latestMoney.cost)} of operating cost on the ` +
          `P&L, cash out is ${F.usd(Math.abs(b.vsPriorCost))} ${dir(b.vsPriorCost)}. `
        : "") +
      (b.vsTarget !== null
        ? `Against the ${F.usdk(RAW.targets.monthlyCost)} budget on the scorecard it is ` +
          `${F.usd(Math.abs(b.vsTarget))} ${dir(b.vsTarget)}. `
        : "") + b.caveat;
  }

  /* ======================= Attendance & rooms =========================== */
  function renderAttendance() {
    renderBillingMix();
    renderRooms();
    if (!need("card-attendance", "Attendance", M.censusMonths)) return;
    const a = M.censusMonths;
    Charts.columns($("#chart-attendance"), {
      labels: a.map((x) => x.label), sublabels: a.map((x) => x.full.slice(-4)),
      values: a.map((x) => x.attendance),
      format: F.pct1, yFormat: F.pct0, height: 214,
      target: have(RAW.attendanceTargetRate)
        ? { value: RAW.attendanceTargetRate, label: "TARGET " + F.pct0(RAW.attendanceTargetRate) } : null,
      seriesName: "Attendance",
      tipTitle: (i) => a[i].full,
      tipNote: (i) => `${F.dec1(a[i].adc)} of ${a[i].enrolled} enrolled · ${a[i].childDays} child-days`
    });
    twin($("#twin-attendance"), ["Month", "Enrolled", "Operating days", "Child-days", "Daily census", "Attendance rate"],
      a.map((x) => [x.full, F.int(x.enrolled), F.int(x.opDays), F.int(x.childDays), F.dec1(x.adc), F.pct1(x.attendance)]));
    const cur = M.latest, prev = M.prior;
    const ac = $("#attendance-chip");
    ac.textContent = `${F.pct1(cur.attendance)} in ${cur.label}` +
      (prev ? ` · ${signed((cur.attendance - prev.attendance) * 100)} pts vs. ${prev.label}` : "");
    ac.className = "chip " + (cur.attendance >= 0.85 ? "good" : cur.attendance >= 0.75 ? "warning" : "serious");
  }

  function renderRooms() {
    const r = M.rooms;
    if (!need("card-rooms", null, r && r.list)) return;
    $("#rooms-eyebrow").textContent = r.month;
    Charts.bars($("#chart-rooms"), {
      rows: r.list.map((x) => ({ label: x.name, value: x.adc,
        note: `${x.attending} attending of ${x.onReport} on the report` })),
      format: F.dec1, seriesName: "Daily census"
    });
    $("#rooms-stats").innerHTML = stats([
      { v: F.int(r.attending), k: "Children attending" },
      { v: F.int(r.list.length), k: "Rooms in use" }
    ].concat(have(r.partnerSchool) ? [{ v: F.int(r.partnerSchool.children), k: "At the partner school" }] : []));
    if (have(r.partnerSchool)) {
      $("#rooms-note").textContent =
        `${r.partnerSchool.children} of the children are enrolled at ${r.partnerSchool.name}. ` +
        `Bars are average daily census, so they add to the centre's ${F.dec1(r.adc)}.`;
    }
  }

  /* ======================= Roster movement ============================== */
  function renderRoster() {
    if (need("card-dormant", "Roster hygiene", M.censusMonths)) {
      Charts.columns($("#chart-dormant"), {
        labels: M.censusMonths.map((x) => x.label), sublabels: M.censusMonths.map((x) => x.full.slice(-4)),
        values: M.censusMonths.map((x) => x.dormant),
        format: F.int, height: 196, seriesName: "No attendance",
        tipTitle: (i) => M.censusMonths[i].full,
        tipNote: (i) => `${M.censusMonths[i].onReport} on the report, ${M.censusMonths[i].enrolled} attended`
      });
      const dc = $("#dormant-chip");
      dc.textContent = `${M.latest.dormant} of ${M.latest.onReport} on the report in ${M.latest.label}`;
      dc.className = "chip " + (M.latest.dormant <= 2 ? "good" : M.latest.dormant <= 5 ? "warning" : "serious");
    }
    const moved = M.months.filter((x) => x.started != null);
    if (!need("card-movement", null, moved)) return;
    $("#tbl-movement tbody").innerHTML = moved.map((x) => {
      const net = x.started - x.stopped;
      return `<tr><td>${esc(x.full)}</td>
        <td class="n">${x.started || "—"}</td><td class="n">${x.stopped || "—"}</td>
        <td class="n">${net === 0 ? chip("flat", "", true) : chip(signed(net, 0), net > 0 ? "good" : "serious")}</td>
        <td class="n">${F.int(x.enrolled)}</td></tr>`;
    }).join("");
    $("#movement-chip").textContent =
      `${moved.reduce((a, x) => a + x.started, 0)} started, ${moved.reduce((a, x) => a + x.stopped, 0)} stopped since ${moved[0].label}`;
  }

  /* ======================= Staffing ===================================== */
  function renderStaffing() {
    const s = M.staffing;
    if (!need("card-staff", "Staffing", s && s.roles)) {
      const x = document.getElementById("card-staff-model"); if (x) x.hidden = true;
      return;
    }
    if (have(s.asOf)) $("#staff-eyebrow").textContent = "As of " + s.asOf;
    $("#staff-stats").innerHTML = stats([
      { v: F.int(s.fullTime), k: "Full time" }, { v: F.int(s.partTime), k: "Part time" },
      { v: F.int(s.perDiem), k: "Per diem" }, { v: F.int(s.total), k: "On the team" }
    ]);
    Charts.bars($("#chart-staff"), {
      rows: s.roles.map((r) => ({ label: r.role, value: r.count, note: r.type })),
      format: F.int, seriesName: "Staff"
    });
    twin($("#twin-staff"), ["Role", "Employment", "Staff"],
      s.roles.map((r) => [r.role, r.type, F.int(r.count)]));
    $("#staff-chip").textContent = `${s.total} on the team`;
    $("#staff-chip").className = "chip";
    if (have(s.discrepancy)) {
      $("#staff-note").textContent = s.discrepancy;
      $("#card-staff").dataset.state = "warning";
    }
    const dm = s.dailyModel;
    if (!need("card-staff-model", null, dm && dm.lines)) return;
    $("#model-title").textContent = `Daily staffing for ${dm.supports} children`;
    $("#tbl-staff-model tbody").innerHTML = dm.lines.map((l) => {
      const state = l.spare <= 0 ? "critical" : l.spare === 1 ? "warning" : "good";
      const label = l.spare <= 0 ? "no spare" : l.spare === 1 ? "1 spare" : `${l.spare} spare`;
      return `<tr><td>${esc(l.role)}</td><td class="n">${l.perDay}</td>
        <td class="n">${l.roster}<span class="sub">${esc(l.have)}</span></td>
        <td>${chip(label, state)}</td></tr>`;
    }).join("");
    $("#tbl-staff-model tfoot").innerHTML =
      `<tr><td>On the floor each day</td><td class="n">${dm.perDay}</td>
       <td class="n">${dm.scheduled}</td>
       <td>${chip(`1 staff per ${dm.childrenPerStaff.toFixed(1)} children at ${dm.supports}`, "", true)}</td></tr>`;
    $("#model-chip").textContent = `${dm.perDay} on the floor supports ${dm.supports} children`;
    $("#model-note").textContent = [dm.excludes, dm.note].filter(have).join(" ") +
      (dm.atProjected ? ` At the projection's closing census, about ${F.dec1(M.projection.months[M.projection.months.length - 1].adc)} children a day, it is one per ${dm.atProjected.toFixed(1)}.` : "");
  }

  /* ======================= Marketing ==================================== */
  function renderMarketing() {
    const a = M.adSpend;
    if (!need("card-adspend", "Marketing", a && a.months)) return;
    Charts.columns($("#chart-adspend"), {
      labels: a.months.map((x) => x.label), values: a.months.map((x) => x.value),
      format: F.usd, yFormat: F.usdk, height: 190, seriesName: "Spend",
      tipTitle: (i) => a.months[i].label
    });
    $("#adspend-stats").innerHTML = stats([
      { v: F.usdk(a.ytd), k: "Year to date" },
      { v: F.usdk(a.ytdPrior), k: "Same period last year" },
      { v: F.usd(a.latest.value), k: "Latest month" }
    ]);
    const ch = $("#adspend-chip");
    ch.textContent = `${F.pct0(a.vsPrior)} of last year's spend`;
    ch.className = "chip";
    if (have(a.note)) $("#adspend-note").textContent = a.note;
  }


  /* ======================= Other ventures =============================== */
  let ventureTab = "all";

  function renderVentures() {
    const v = M.ventures;
    if (!need("card-ventures", null, v && v.list)) return;
    const tabs = [{ id: "all", name: "All ventures" }].concat(v.list.map((x) => ({ id: x.id, name: x.name })));
    if (!tabs.some((t) => t.id === ventureTab)) ventureTab = "all";

    $("#venture-tabs").innerHTML = tabs.map((t) => {
      const ven = v.list.find((x) => x.id === t.id);
      const count = ven ? `${ven.linesReady}/${ven.linesTotal}` : `${v.readyCount}/${v.total}`;
      return `<button role="tab" type="button" data-venture="${esc(t.id)}"
        aria-selected="${t.id === ventureTab}" tabindex="${t.id === ventureTab ? 0 : -1}">
        ${esc(t.name)} <span class="tab-count">${count}</span></button>`;
    }).join("");

    $("#venture-panel").innerHTML = ventureTab === "all" ? allPanel(v) : venturePanel(v.list.find((x) => x.id === ventureTab));

    $$("#venture-tabs button").forEach((b, i, all) => {
      b.addEventListener("click", () => { ventureTab = b.dataset.venture; renderVentures(); });
      b.addEventListener("keydown", (e) => {
        const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const next = all[(i + d + all.length) % all.length];
        ventureTab = next.dataset.venture;
        renderVentures();
        $(`#venture-tabs button[data-venture="${ventureTab}"]`).focus();
      });
    });
  }

  function allPanel(v) {
    return `<div class="venture-head">
        <div><h3>What the other ventures could add</h3></div>
        <div class="card-meta">${chip(
          v.annual === null ? "no rates entered yet" : `${F.usdk(v.annual)} a year`,
          v.annual === null ? "warning" : "good")}</div>
      </div>
      <p class="venture-basis">Each venture is priced as children × units × periods × rate. The volumes come
        from the census; the rates are blank until someone supplies them, and a blank rate is not a zero.</p>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Venture</th><th>Billing basis</th><th class="n">Lines priced</th><th class="n">Annual</th><th class="n">Against PPEC</th></tr></thead>
        <tbody>${v.list.map((x) => `<tr>
          <td>${esc(x.name)}</td>
          <td><span class="sub" style="display:block">${esc(x.basis)}</span></td>
          <td class="n">${x.linesReady} of ${x.linesTotal}</td>
          <td class="n">${x.annual === null ? chip("rate needed", "warning") : esc(F.usd(x.annual))}</td>
          <td class="n">${x.shareOfPpec === null ? "—" : esc(F.pct0(x.shareOfPpec))}</td>
        </tr>`).join("")}</tbody>
        <tfoot><tr><td colspan="3">Total, once the rates are in</td>
          <td class="n">${v.annual === null ? "—" : esc(F.usd(v.annual))}</td><td class="n"></td></tr></tfoot>
      </table></div>
      <p class="card-note">For scale, PPEC itself is running at about ${F.usd(v.ppecAnnual)} a year
        (${esc(v.ppecAnnualBasis)}). Open a tab to see what each venture needs before it can be priced.</p>`;
  }

  function venturePanel(x) {
    const rows = x.lines.map((l) => `<tr>
      <td>${esc(l.name)}${l.assumed && l.children != null ? " " + chip("assumed", "warning") : ""}
        <span class="sub">${esc(l.childrenBasis)}</span></td>
      <td class="n">${l.children == null ? chip("count needed", "warning") : F.int(l.children)}</td>
      <td class="n">${l.unitsPerPeriod == null ? chip("needed", "warning") : F.dec1(l.unitsPerPeriod)}
        <span class="sub">${esc(l.unitLabel)}</span></td>
      <td class="n">${F.int(l.periodsPerYear)}<span class="sub">${esc(l.periodLabel)}</span></td>
      <td class="n">${l.rate == null ? chip("rate needed", "warning") : esc(F.usd(l.rate))}</td>
      <td class="n">${l.annual === null ? "—" : esc(F.usd(l.annual))}</td>
    </tr>`).join("");
    return `<div class="venture-head">
        <div><h3>${esc(x.name)}</h3></div>
        <div class="card-meta">${chip(
          x.annual === null ? x.status : `${F.usdk(x.annual)} a year`,
          x.annual === null ? "warning" : "good")}</div>
      </div>
      <p class="venture-basis">${esc(x.basis)}</p>
      <div class="table-wrap"><table class="data">
        <thead><tr><th>Line</th><th class="n">Children</th><th class="n">Units</th><th class="n">Periods</th><th class="n">Rate</th><th class="n">Annual</th></tr></thead>
        <tbody>${rows}</tbody>
        ${x.annual === null ? "" : `<tfoot><tr><td colspan="5">Annual, at these volumes</td>
          <td class="n">${esc(F.usd(x.annual))}</td></tr></tfoot>`}
      </table></div>
      ${x.annual === null ? "" : `<div class="stat-strip">${stats([
        { v: F.usdk(x.annual), k: "A year" },
        { v: F.usdk(x.monthly), k: "A month" },
        { v: x.shareOfPpec === null ? "—" : F.pct0(x.shareOfPpec), k: "Against PPEC revenue" }
      ])}</div>`}
      <div class="eyebrow needs-head">What this needs before it is a number</div>
      <ul class="needs">${x.needs.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`;
  }

  /* ======================= Task board =================================== */
  const DONE_KEY = "akp.tasks.done";
  const readDone = () => { try { return new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]")); } catch { return new Set(); } };
  const writeDone = (s) => { try { localStorage.setItem(DONE_KEY, JSON.stringify([...s])); } catch { /* private mode */ } };
  let taskFilter = "open";
  const isDone = (t, done) => t.status === "Done" || done.has(t.id);
  /* Overdue is measured against the real date, not the board's as-of. The
     financial as-of is the last closed statement and will always be in the
     past, so using it would mean nothing on this list ever came due. */
  const today = () => { const n = new Date(); n.setHours(0, 0, 0, 0); return n; };
  const isOverdue = (t, done) => !!t.due && !isDone(t, done) && new Date(t.due + "T00:00:00") < today();

  function renderTasks() {
    if (!need("card-tasks", "Task board", RAW.tasks)) return;
    const done = readDone();
    const all = RAW.tasks.slice().sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    const rows = all.filter((t) => {
      if (taskFilter === "all") return true;
      if (taskFilter === "open") return !isDone(t, done);
      if (taskFilter === "blocked") return t.status === "Blocked";
      if (taskFilter === "overdue") return isOverdue(t, done);
      return true;
    });
    $("#tbl-tasks tbody").innerHTML = rows.map((t) => {
      const d = isDone(t, done), over = isOverdue(t, done);
      const st = d ? "good" : t.status === "Blocked" ? "critical" : t.status === "In progress" ? "accent" : "";
      return `<tr class="${d ? "is-done" : ""}">
        <td class="check"><input type="checkbox" data-task="${esc(t.id)}" ${d ? "checked" : ""}
             ${t.status === "Done" ? "disabled" : ""} aria-label="Mark ${esc(t.id)} complete"></td>
        <td class="title">${esc(t.title)}${t.note ? `<span class="note">${esc(t.note)}</span>` : ""}</td>
        <td>${esc(t.area)}</td><td>${esc(t.owner)}</td>
        <td><span class="pri ${esc(t.priority)}">${esc(t.priority)}</span></td>
        <td class="n">${t.due ? esc(shortDate(t.due)) : `<span class="chip plain">no date</span>`}${over ? ` ${chip("overdue", "critical")}` : ""}</td>
        <td>${chip(d ? "Done" : t.status, st, !st)}</td></tr>`;
    }).join("") || `<tr><td colspan="7" style="color:var(--ink-3);padding:14px 0">Nothing in this view.</td></tr>`;
    const open = all.filter((t) => !isDone(t, done)).length;
    const overdue = all.filter((t) => isOverdue(t, done)).length;
    const blocked = all.filter((t) => t.status === "Blocked").length;
    const undated = all.filter((t) => !t.due && !isDone(t, done)).length;
    $("#task-count").textContent = `${rows.length} shown · ${open} open · ${overdue} overdue · ${undated} with no date`;
    const tc = $("#tasks-chip");
    tc.textContent = overdue ? `${overdue} overdue` : blocked ? `${blocked} blocked` : `${open} open`;
    tc.className = "chip " + (overdue ? "critical" : blocked || undated ? "warning" : "good");
    if (overdue) $("#card-tasks").dataset.state = "critical"; else delete $("#card-tasks").dataset.state;
    if (have(RAW.tasksNote)) $("#tasks-note").textContent = RAW.tasksNote;
    $$("#tbl-tasks input[type=checkbox]").forEach((box) => {
      box.addEventListener("change", () => {
        const s = readDone();
        box.checked ? s.add(box.dataset.task) : s.delete(box.dataset.task);
        writeDone(s); renderTasks();
      });
    });
  }

  /* ======================= Chrome ======================================= */
  function renderBrand() {
    const img = $("#brand-logo"), mark = $("#brand-mark"), text = $("#facility-name");
    if (!img || !have(RAW.meta.logo)) return;
    img.addEventListener("load", () => { img.hidden = false; if (mark) mark.hidden = true; if (text) text.hidden = true; });
    img.addEventListener("error", () => { img.hidden = true; if (mark) mark.hidden = false; if (text) text.hidden = false; });
    img.alt = RAW.meta.logoAlt || RAW.meta.facility;
    img.src = RAW.meta.logo;
  }

  function renderChrome() {
    $("#facility-name").textContent = RAW.meta.facility;
    $("#foot-facility").textContent = RAW.meta.facility;
    $("#board-name").textContent = RAW.meta.boardName;
    $("#as-of").textContent = RAW.meta.asOf;
    $("#period-label").textContent = RAW.meta.period;
    $("#demo-chip").hidden = !RAW.meta.sampleData;
    if (have(RAW.meta.sourceNote)) $("#foot-source").textContent = RAW.meta.sourceNote;
  }

  function pruneEmptySections() {
    $$("section.section").forEach((sec) => {
      const cards = $$(".card", sec);
      sec.hidden = cards.length > 0 && cards.every((c) => c.hidden);
    });
    const note = $("#coverage-note");
    if (!note) return;
    if (!AWAITING.length) { note.hidden = true; return; }
    note.hidden = false;
    note.innerHTML = "Waiting on data: <strong>" + AWAITING.map(esc).join("</strong>, <strong>") +
      "</strong>. Those sections stay hidden until their numbers are entered.";
  }

  /* Full re-render. Every card is un-hidden first so a card that was hidden for
     want of data comes back the moment the data is entered. */
  function renderAll() {
    M = Model.build(RAW);
    AWAITING = [];
    $$(".card").forEach((c) => { c.hidden = false; });
    $$("section.section").forEach((s) => { s.hidden = false; });
    renderChrome();
    renderTabs();
    renderLead();
    renderBudget();
    renderRevenueByCensus();
    renderGoals();
    renderDistributionGoal();
    renderTargets();
    renderTrends();
    renderPlanActual();
    renderProjection();
    renderLevels();
    renderDistributions();
    renderScenario();
    renderCosts();
    renderMoneyNote();
    renderCash();
    renderBank();
    renderAttendance();
    renderRoster();
    renderStaffing();
    renderMarketing();
    renderVentures();
    renderTasks();
    pruneEmptySections();
  }
  window.AKP_RENDER = renderAll;
  window.AKP_STATE = { get raw() { return RAW; }, set raw(v) { RAW = v; } };

  /* ======================= Boot ========================================= */
  function boot() {
    const tpl = document.getElementById("board-template");
    const mount = document.getElementById("app");
    if (tpl && mount && !mount.childElementCount) mount.appendChild(tpl.content.cloneNode(true));

    renderBrand();
    renderAll();

    $$(".segmented button[data-range]").forEach((b) => {
      b.addEventListener("click", () => {
        view.range = Number(b.dataset.range);
        $$(".segmented button[data-range]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        renderTrends();
      });
    });
    $$("[data-task-filter]").forEach((b) => {
      b.addEventListener("click", () => {
        taskFilter = b.dataset.taskFilter;
        $$("[data-task-filter]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        renderTasks();
      });
    });

    const root = document.documentElement;
    try { const saved = localStorage.getItem("akp.theme"); if (saved) root.setAttribute("data-theme", saved); } catch { /* private mode */ }
    $("#theme-toggle").addEventListener("click", () => {
      const dark = root.getAttribute("data-theme") === "dark" ||
        (!root.hasAttribute("data-theme") && window.matchMedia("(prefers-color-scheme: dark)").matches);
      const next = dark ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("akp.theme", next); } catch { /* private mode */ }
      document.dispatchEvent(new Event("akp:theme"));
    });

    $$(".inline-inputs input[data-path]").forEach((input) => {
      input.addEventListener("input", () => {
        const keys = input.dataset.path.split("."), last = keys.pop();
        const target = keys.reduce((a, k) => (a == null ? a : a[k]), RAW);
        const n = Number(input.value);
        if (target && isFinite(n)) { target[last] = n; renderAll(); }
      });
    });

    if (typeof Editor !== "undefined" && Editor && Editor.init) Editor.init();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => document.dispatchEvent(new Event("akp:theme")));
    }
  }

  document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", boot) : boot();
})();
