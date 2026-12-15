/* =============================================================================
   The calculation layer. Takes the raw inputs from data.js and returns the
   figures the board draws. Nothing here is stored — change an input and every
   number that depends on it moves. This is what makes the edit panel work.
   ========================================================================== */

const Model = (() => {
  const sum = (xs, f) => xs.reduce((a, x) => a + (f ? f(x) : x), 0);
  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const div = (a, b) => (b ? a / b : null);

  /* Runs a set of months through the distribution policy: savings takes
     whatever is still needed to reach the target, then the split divides what
     is left. Used for the live projection and for any what-if scenario, so the
     two can never drift apart. */
  function allocate(months, opts) {
    const { adcFor, revenueFor, monthlyCost, reserveTarget, startingReserve, startingDebt,
            split, perDiem, ongoingSavings } = opts;
    let reserve = startingReserve, debt = startingDebt;
    return months.map((x) => {
      const adc = adcFor ? adcFor(x) : x.adc;
      const revenue = revenueFor ? revenueFor(x) : adc * x.opDays * perDiem;
      const net = revenue - monthlyCost;
      let toSavings = 0, toDebt = 0, toOwners = 0;
      if (net <= 0) {
        toSavings = net;                                  // a loss comes out of the reserve
      } else {
        // Close any remaining gap to the target first, then keep putting the
        // ongoing share of whatever is left into savings.
        const gap = Math.max(0, reserveTarget - reserve);
        const toClose = Math.min(net, gap);
        const afterGap = net - toClose;
        toSavings = toClose + afterGap * (ongoingSavings || 0);
        const rest = net - toSavings;
        toDebt = Math.min(rest * (split.debt || 0), Math.max(0, debt));
        toOwners = rest - toDebt;                         // the rest is distributed
      }
      reserve += toSavings;
      debt -= toDebt;
      return { ...x, adc, revenue, net, toSavings, toDebt, toOwners, reserve, debt };
    });
  }

  function build(raw) {
    const m = { raw };

    /* -- monthly actuals -------------------------------------------------- */
    m.months = (raw.months || []).map((x) => {
      const adc = div(x.childDays, x.opDays);
      const net = num(x.revenue) !== null && num(x.cost) !== null ? x.revenue - x.cost : null;
      return {
        ...x,
        adc,
        dormant: x.onReport - x.enrolled,
        attendance: div(adc, x.enrolled),
        net,
        margin: net === null ? null : div(net, x.revenue),
        revenuePerChildDay: num(x.revenue) === null ? null : div(x.revenue, x.childDays)
      };
    });
    m.moneyMonths = m.months.filter((x) => x.net !== null);
    /* The two series run to different months: the books close faster than the
       attendance report arrives. Keeping them apart stops a month with
       financials but no census from reading as a census of zero. */
    m.censusMonths = m.months.filter((x) => num(x.childDays) !== null);
    m.latest = m.censusMonths[m.censusMonths.length - 1] || null;
    m.prior = m.censusMonths[m.censusMonths.length - 2] || null;
    m.latestMoney = m.moneyMonths[m.moneyMonths.length - 1] || null;
    m.priorMoney = m.moneyMonths[m.moneyMonths.length - 2] || null;
    m.censusBehind = m.latest && m.latestMoney && m.latest.label !== m.latestMoney.label
      ? { census: m.latest.full, money: m.latestMoney.full } : null;

    /* Realized rate: what the centre has actually collected per child-day.
       Calculated, never typed in — it is the honest check on the day rate.
       Only months that have both halves can answer it; a month with revenue
       but no child-days would otherwise inflate the rate. */
    const rateMonths = m.moneyMonths.filter((x) => num(x.childDays) !== null);
    const rateRev = sum(rateMonths, (x) => x.revenue);
    const rateDays = sum(rateMonths, (x) => x.childDays);
    /* What those child-days would have billed at the rate in force each month.
       Comparing a blend of two rates against either one alone would read a rate
       rise as a change in collections. */
    const billed = sum(rateMonths,
      (x) => x.childDays * (x.rate || raw.perDiemPrior || raw.perDiem));
    m.ytd = {
      revenue: sum(m.moneyMonths, (x) => x.revenue),
      cost: sum(m.moneyMonths, (x) => x.cost),
      net: sum(m.moneyMonths, (x) => x.net),
      childDays: rateDays,
      rateMonthCount: rateMonths.length,
      rateThrough: rateMonths.length ? rateMonths[rateMonths.length - 1].full : null,
      perChildDay: div(rateRev, rateDays),
      billed
    };
    /* Against the rate that was actually billed over those months. Dividing by a
       newly raised rate would read a rate rise as a collapse in collections. */
    m.ytd.realization = div(rateRev, billed);

    /* -- pace ---------------------------------------------------------------
       A single month answers "did we hit it"; a trailing average answers "are
       we on pace", which is a different and usually fairer question. One strong
       or weak month swings the first and barely moves the second. */
    const PACE_MONTHS = 3;
    if (m.moneyMonths.length) {
      const win = m.moneyMonths.slice(-PACE_MONTHS);
      const avg = (f) => div(sum(win, f), win.length);
      m.pace = {
        months: win.length,
        from: win[0].full, to: win[win.length - 1].full,
        revenue: avg((x) => x.revenue),
        cost: avg((x) => x.cost),
        net: avg((x) => x.net),
        margin: div(sum(win, (x) => x.net), sum(win, (x) => x.revenue))
      };
      /* Census runs on its own window: it can reach further back, or not as
         far, as the books. Averaged over child-days rather than over the
         monthly averages, so a short month does not count as a full one. */
      const cwin = m.censusMonths.slice(-PACE_MONTHS);
      if (cwin.length) {
        m.pace.censusMonths = cwin.length;
        m.pace.censusFrom = cwin[0].full;
        m.pace.censusTo = cwin[cwin.length - 1].full;
        m.pace.adc = div(sum(cwin, (x) => x.childDays), sum(cwin, (x) => x.opDays));
        m.pace.attendance = div(m.pace.adc, div(sum(cwin, (x) => x.enrolled), cwin.length));
        m.pace.started = div(sum(cwin, (x) => x.started || 0), cwin.length);
      }
    }

    /* -- projection ------------------------------------------------------- */
    const p = raw.projection;
    if (p && p.months && p.months.length) {
      const rate = p.attendanceRate, perDiem = raw.perDiem;
      const all = p.months.map((x) => {
        const opDays = x.weekdays - x.closures;
        const adc = x.enrolled * rate;
        /* A month billed at a different rate keeps it, so a rate change never
           rewrites what an earlier month was projected — or judged — against. */
        const monthRate = x.rate || perDiem;
        return { ...x, opDays, adc, monthRate, revenue: adc * opDays * monthRate };
      });
      /* A closed month keeps its inputs so its plan can still be recomputed and
         held against what happened, but it is no longer part of the forecast:
         everything forward-looking runs on the months still to come. */
      const closed = all.filter((x) => x.closed);
      const months = all.filter((x) => !x.closed);
      const totalOpDays = sum(months, (x) => x.opDays);
      const pendingMonths = months.filter((x) => x.enrolled > (raw.roster ? raw.roster.enrolled : 0));
      m.projection = {
        ...p, months, closed, all, totalOpDays,
        totalWeekdays: sum(months, (x) => x.weekdays),
        totalClosures: sum(months, (x) => x.closures),
        totalRevenue: sum(months, (x) => x.revenue),
        avgOpDays: Math.round(totalOpDays / months.length),
        perChildPerMonth: rate * Math.round(totalOpDays / months.length) * perDiem,
        pendingValue: raw.roster
          ? raw.roster.pending * rate * sum(pendingMonths, (x) => x.opDays) * perDiem : null,
        pendingMonthCount: pendingMonths.length,
        /* Read off the first open month that assumes them, so it cannot go on
           naming a month that has already closed. */
        pendingStartLabel: pendingMonths.length ? pendingMonths[0].full : null
      };
      m.projection.atRealizedRate = m.ytd.realization
        ? m.projection.totalRevenue * m.ytd.realization : null;
    }

    /* -- rooms ------------------------------------------------------------ */
    if (raw.rooms && raw.rooms.list) {
      const opDays = m.latest ? m.latest.opDays : null;
      m.rooms = {
        ...raw.rooms,
        list: raw.rooms.list.map((r) => ({ ...r, adc: div(r.childDays, opDays) })),
        attending: sum(raw.rooms.list, (r) => r.attending),
        onReport: sum(raw.rooms.list, (r) => r.onReport)
      };
      m.rooms.adc = sum(m.rooms.list, (r) => r.adc || 0);
    }

    /* -- cost structure --------------------------------------------------- */
    if (raw.costLines && raw.costLines.lines) {
      const lines = raw.costLines.lines.slice().sort((a, b) => b.current - a.current);
      const totalCurrent = sum(lines, (l) => l.current);
      m.costLines = {
        ...raw.costLines,
        lines: lines.map((l) => ({ ...l, change: l.current - l.prior, share: div(l.current, totalCurrent) })),
        totalCurrent, totalPrior: sum(lines, (l) => l.prior),
        overTarget: raw.targets ? totalCurrent - raw.targets.monthlyCost : null
      };
      m.costLines.change = m.costLines.totalCurrent - m.costLines.totalPrior;
    }

    /* -- cash ------------------------------------------------------------- */
    if (raw.cash && raw.cash.lines) {
      const cashLine = raw.cash.lines.find((l) => l.value > 0);
      m.cash = {
        ...raw.cash,
        inBank: cashLine ? cashLine.value : 0,
        obligations: -sum(raw.cash.lines.filter((l) => l.value < 0), (l) => l.value),
        net: sum(raw.cash.lines, (l) => l.value)
      };
    }

    /* -- staffing --------------------------------------------------------- */
    if (raw.staffing && raw.staffing.roles) {
      const byType = (t) => sum(raw.staffing.roles.filter((r) => r.type === t), (r) => r.count);
      const dm = raw.staffing.dailyModel;
      m.staffing = {
        ...raw.staffing,
        fullTime: byType("Full time"), partTime: byType("Part time"), perDiem: byType("Per diem"),
        total: sum(raw.staffing.roles, (r) => r.count)
      };
      if (dm && dm.lines) {
        const perDay = sum(dm.lines, (l) => l.perDay);
        m.staffing.dailyModel = {
          ...dm, perDay,
          lines: dm.lines.map((l) => ({ ...l, spare: l.roster - l.perDay })),
          scheduled: m.staffing.fullTime + m.staffing.partTime,
          childrenPerStaff: div(dm.supports, perDay),
          atProjected: m.projection && m.projection.months.length
            ? div(m.projection.months[m.projection.months.length - 1].adc, perDay) : null
        };
      }
    }

    /* -- marketing -------------------------------------------------------- */
    if (raw.adSpend && raw.adSpend.months) {
      const ytd = sum(raw.adSpend.months, (x) => x.value);
      m.adSpend = { ...raw.adSpend, ytd, vsPrior: div(ytd, raw.adSpend.ytdPrior),
                    latest: raw.adSpend.months[raw.adSpend.months.length - 1] };
    }

    /* -- roster ----------------------------------------------------------- */
    if (raw.roster) {
      m.roster = {
        ...raw.roster,
        awaitingApproval: raw.roster.enrolled - raw.roster.medicaidApproved,
        approvedShare: div(raw.roster.medicaidApproved, raw.roster.enrolled),
        shortOfTarget: raw.targets ? raw.targets.enrollment - raw.roster.enrolled : null,
        withPending: raw.roster.enrolled + raw.roster.pending
      };
    }


    /* -- distributions & reserve ------------------------------------------
       Reserve first: each month savings takes whatever is still needed to reach
       the target, then the split applies to what is left. A loss draws the
       reserve down rather than being distributed. */
    const d = raw.distributions;
    const closedMonths = (m.projection && m.projection.closed) || [];

    /* The schedule starts where the bank actually is, not where the plan assumed
       it would be. Every closed month moves the opening reserve and the debt by
       what really happened, so a month that came in light shows up as a later
       target date rather than quietly disappearing. The scenario runs off the
       same opening, or it would answer a question about a different company. */
    const opening = !d ? null : closedMonths.reduce((acc, x) => {
      const a = x.actual || {};
      return {
        reserve: a.closingCash !== undefined && a.closingCash !== null
          ? a.closingCash : acc.reserve + (a.moneyIn - a.moneyOut),
        /* A balance sheet beats an inferred paydown: cash debt service includes
           interest and misses new card spending, so the closing balance is the
           truth when it is available. */
        debt: a.closingDebt !== undefined && a.closingDebt !== null
          ? a.closingDebt : acc.debt - (a.debtService || 0)
      };
    }, { reserve: d.startingReserve, debt: d.startingDebt });

    if (d && m.projection) {
      const split = d.split || { debt: 0, owners: 1 };
      const schedule = allocate(m.projection.months, {
        revenueFor: (x) => x.revenue, monthlyCost: d.assumedMonthlyCost,
        reserveTarget: d.reserveTarget, startingReserve: opening.reserve,
        startingDebt: opening.debt, split, perDiem: raw.perDiem,
        ongoingSavings: d.ongoingSavings
      }).map((x) => ({
        ...x,
        // "Building" while the month still closes part of the gap; "funded"
        // once savings is only taking its ongoing share.
        stage: x.reserve - x.toSavings < d.reserveTarget ? "Building the reserve" : "Reserve funded"
      }));

      const tot = (k) => sum(schedule, (x) => x[k]);
      const owners = tot("toOwners");
      // Ownership comes from the agreed share, not from the capital accounts.
      const shareTotal = sum(d.members || [], (x) => x.share || 0);
      const funded = schedule.find((x) => x.reserve >= d.reserveTarget);

      /* What it takes to fund the reserve, in money and then in children.
         The gap is the only thing savings has to cover, so the revenue needed
         is that gap plus the cost of running the months it is earned over. */
      const gap = Math.max(0, d.reserveTarget - opening.reserve);
      const n = m.projection.months.length;
      const requiredRevenue = gap + n * d.assumedMonthlyCost;
      const perDiem = raw.perDiem, rate = m.projection.attendanceRate;
      const requiredChildDays = div(requiredRevenue, perDiem);
      const requiredAdc = div(requiredChildDays, m.projection.totalOpDays);
      const breakEvenRevenue = n * d.assumedMonthlyCost;
      const breakEvenAdc = div(div(breakEvenRevenue, perDiem), m.projection.totalOpDays);

      m.distributions = {
        ...d, schedule, split,
        /* Overrides the raw input: "today" is after every closed month. */
        startingReserve: opening.reserve, startingDebt: opening.debt,
        anchorReserve: d.startingReserve,
        totals: { net: tot("net"), savings: tot("toSavings"), debt: tot("toDebt"), owners },
        endReserve: schedule.length ? schedule[schedule.length - 1].reserve : opening.reserve,
        endDebt: schedule.length ? schedule[schedule.length - 1].debt : opening.debt,
        targetMonth: funded ? funded.full : null,
        shareTotal,
        shareBalanced: Math.abs(shareTotal - 1) < 0.0005,
        members: (d.members || []).map((x) => ({
          ...x, amount: owners * (x.share || 0)
        })),
        stages: ["Building the reserve", "Reserve funded"].map((name) => {
          const rows = schedule.filter((x) => x.stage === name);
          const t = (k) => sum(rows, (x) => x[k]);
          return rows.length ? {
            name, months: rows.length,
            from: rows[0].label, to: rows[rows.length - 1].label,
            net: t("net"), savings: t("toSavings"), debt: t("toDebt"), owners: t("toOwners"),
            endReserve: rows[rows.length - 1].reserve
          } : null;
        }).filter(Boolean),
        monthsCovered: div(d.reserveTarget, d.assumedMonthlyCost),
        ongoingSavings: d.ongoingSavings,
        /* Where the ongoing contribution takes the reserve after the target:
           two months of cost was the original rule of thumb. */
        growth: (() => {
          const funded = schedule.filter((x) => x.reserve >= d.reserveTarget && x.toSavings > 0
            && x.reserve - x.toSavings >= d.reserveTarget);
          const perMonth = funded.length ? sum(funded, (x) => x.toSavings) / funded.length : null;
          const twoMonths = 2 * d.assumedMonthlyCost;
          const end = schedule.length ? schedule[schedule.length - 1].reserve : opening.reserve;
          return { perMonth, twoMonths,
                   monthsToTwoMonths: perMonth && end < twoMonths
                     ? Math.ceil((twoMonths - end) / perMonth) : (end >= twoMonths ? 0 : null) };
        })(),
        required: {
          gap, months: n,
          revenue: requiredRevenue,
          monthlyRevenue: div(requiredRevenue, n),
          childDays: requiredChildDays,
          adc: requiredAdc,
          enrolled: div(requiredAdc, rate),
          surplus: m.projection.totalRevenue - requiredRevenue,
          breakEvenRevenue,
          breakEvenMonthly: d.assumedMonthlyCost,
          breakEvenAdc,
          breakEvenEnrolled: div(breakEvenAdc, rate)
        },
        downside: m.ytd.realization
          ? sum(m.projection.months, (x) => x.revenue * m.ytd.realization - d.assumedMonthlyCost) : null
      };
    }


    /* -- plan against actual ----------------------------------------------
       For every month that has closed since the projection was published: what
       the board said would happen, and what the bank says did. The plan is
       recomputed from the same inputs rather than stored, so it cannot drift
       away from the projection it is supposed to be judged against.

       Revenue is compared twice. The plan bills the posted day rate; the bank
       receives what Medicaid actually pays, which year to date has been about
       fifteen percent less. Holding cash against the gross rate reads as a miss
       every single month, so the realized rate is shown beside it — that is the
       comparison that tells you whether the month was good. */
    if (d && closedMonths.length && m.projection) {
      const planRows = allocate(closedMonths, {
        revenueFor: (x) => x.revenue, monthlyCost: d.assumedMonthlyCost,
        reserveTarget: d.reserveTarget, startingReserve: d.startingReserve,
        startingDebt: d.startingDebt, split: d.split || { debt: 0, owners: 1 },
        perDiem: raw.perDiem, ongoingSavings: d.ongoingSavings
      });

      m.planVsActual = closedMonths.map((x, i) => {
        const plan = planRows[i], a = x.actual || {};
        const actualNet = a.moneyIn - a.moneyOut;
        const atRealized = m.ytd.realization ? plan.revenue * m.ytd.realization : null;
        const row = (name, planV, actualV, lowerIsBetter) => ({
          name, plan: planV, actual: actualV, lowerIsBetter: !!lowerIsBetter,
          delta: actualV - planV, pct: div(actualV - planV, Math.abs(planV))
        });
        return {
          label: x.label, full: x.full, source: a.source, rate: x.monthRate,
          atRealized,
          /* The honest headline: the month against the rate the centre collects. */
          vsRealized: atRealized === null ? null : a.moneyIn - atRealized,
          vsRealizedPct: atRealized ? div(a.moneyIn - atRealized, atRealized) : null,
          rows: [
            row("Money in", plan.revenue, a.moneyIn),
            row("Money out", d.assumedMonthlyCost, a.moneyOut, true),
            row("Net for the month", plan.net, actualNet),
            row("Cash at month end", plan.reserve, a.closingCash),
            row("Paid to owners", plan.toOwners, a.toOwners || 0)
          ]
        };
      });

      /* How far behind the reserve is, in money and then in time — the only
         form of "off schedule" that matters for when distributions start. */
      const last = m.planVsActual[m.planVsActual.length - 1];
      const cashRow = last.rows.find((r) => r.name === "Cash at month end");
      const nextNet = m.distributions && m.distributions.schedule.length
        ? m.distributions.schedule[0].net : null;
      m.planGap = {
        period: last.full,
        behindBy: -cashRow.delta,
        onPlanAtRealized: last.vsRealizedPct !== null && Math.abs(last.vsRealizedPct) < 0.05,
        weeksBehind: nextNet && nextNet > 0 ? (-cashRow.delta) / (nextNet / 4.33) : null,
        targetMonth: m.distributions ? m.distributions.targetMonth : null
      };
    }

    /* -- the distribution goal ---------------------------------------------
       What the owners set, what it costs, and what has to be true for it to be
       paid. The last part is arithmetic and is not softened: a net income floor
       below the pool cannot fund the pool, whatever the split policy says. */
    if (d && d.goal && d.members && d.members.length) {
      const g = d.goal;
      const perMember = d.members.map((mem) => ({
        ...mem, amount: div(mem.share, g.fullShare) * g.perFullShare
      }));
      const monthly = sum(perMember, (x) => x.amount);
      const cost = raw.targets && raw.targets.monthlyCost ? raw.targets.monthlyCost : d.assumedMonthlyCost;
      const rate = raw.perDiem, realized = m.ytd.realization || null;
      const opDays = raw.revenueBasis ? raw.revenueBasis.opDaysPerMonth : null;

      /* Two routes to the same pool. Under the standing policy savings and debt
         take their share first, so net has to be bigger than the pool; if every
         dollar of net is distributed instead, net only has to equal it. */
      const keep = (1 - (d.ongoingSavings || 0)) * ((d.split && d.split.owners) || 1);
      const route = (netNeeded) => {
        const revenue = netNeeded + cost;
        return {
          net: netNeeded, revenue,
          censusPosted: opDays ? div(revenue, opDays * rate) : null,
          censusCollected: opDays && realized ? div(revenue, opDays * rate * realized) : null
        };
      };
      const underPolicy = route(div(monthly, keep));
      const everyDollar = route(monthly);

      /* The floor the owners set, measured against the pool it is meant to fund. */
      const floor = raw.targets ? raw.targets.monthlyNet : null;
      const floorYields = floor === null ? null : {
        underPolicy: floor * keep, everyDollar: floor,
        gapUnderPolicy: floor * keep - monthly, gapEveryDollar: floor - monthly
      };

      m.distributionGoal = {
        ...g, monthly, annual: monthly * 12, perMember, cost, keep,
        underPolicy, everyDollar, floor, floorYields,
        /* True when the stated floor cannot reach the pool by any route — a
           statement about arithmetic, not about the plan's ambition. */
        floorShort: floorYields ? floorYields.gapEveryDollar < 0 : false,
        /* Goal against what was actually drawn, per member. The totals hide the
           thing worth seeing, which is that a shortfall can be one member. */
        paidDetail: (() => {
          const pd = d.paid;
          if (!pd || !pd.byMember || !pd.months) return null;
          const rows = perMember.map((mem) => {
            const rec = pd.byMember.find((x) => x.name === mem.name);
            const perMonth = rec ? div(rec.toDate, pd.months) : 0;
            return { ...mem, toDate: rec ? rec.toDate : 0, perMonth,
                     gap: perMonth - mem.amount, short: perMonth < mem.amount - 0.005 };
          });
          const paidMonthly = sum(rows, (x) => x.perMonth);
          return {
            ...pd, rows, paidMonthly, paidToDate: sum(rows, (x) => x.toDate),
            gap: paidMonthly - monthly,
            shortMembers: rows.filter((x) => x.short),
            onGoal: rows.every((x) => !x.short)
          };
        })(),
        paidSoFar: (m.planVsActual || []).reduce(
          (a, x) => a + ((x.rows.find((r) => r.name === "Paid to owners") || {}).actual || 0), 0),
        projectedMonthly: d.schedule && d.schedule.length ? null : null
      };
      if (m.distributions && m.distributions.schedule.length) {
        m.distributionGoal.projectedMonthly =
          m.distributions.totals.owners / m.distributions.schedule.length;
        m.distributionGoal.projectedGap = m.distributionGoal.projectedMonthly - monthly;
      }
    }

    /* -- what-if scenario -------------------------------------------------- */
    const sc = raw.scenario;
    if (sc && m.projection && d) {
      const split = d.split || { debt: 0, owners: 1 };
      const base = {
        monthlyCost: sc.monthlyCost, reserveTarget: d.reserveTarget,
        startingReserve: opening.reserve, startingDebt: opening.debt,
        split, perDiem: raw.perDiem, ongoingSavings: d.ongoingSavings
      };
      const run = (perDay) => {
        const rows = allocate(m.projection.months, { ...base, adcFor: () => perDay });
        const t = (k) => sum(rows, (x) => x[k]);
        const funded = rows.find((x) => x.reserve >= d.reserveTarget);
        return {
          perDay, rows,
          revenue: t("revenue"), net: t("net"), savings: t("toSavings"),
          debt: t("toDebt"), owners: t("toOwners"),
          endReserve: rows.length ? rows[rows.length - 1].reserve : opening.reserve,
          fundedMonth: funded ? funded.full : null,
          worstMonth: rows.reduce((a, x) => (a === null || x.net < a.net ? x : a), null)
        };
      };
      const main = run(sc.childrenPerDay);
      m.scenario = {
        ...sc, ...main,
        members: m.distributions
          ? m.distributions.members.map((x) => ({ ...x, amount: main.owners * (x.share || 0) })) : [],
        // Children a day needed to cover cost, and to cover cost plus the gap.
        breakEvenPerDay: div(sc.monthlyCost, m.projection.avgOpDays * raw.perDiem),
        sensitivity: (sc.sensitivity || []).map((n) => {
          const r = run(n);
          return { perDay: n, revenue: r.revenue, monthlyRevenue: r.revenue / m.projection.months.length,
                   net: r.net, savings: r.savings, debt: r.debt, owners: r.owners,
                   endReserve: r.endReserve, fundedMonth: r.fundedMonth };
        })
      };
    }


    /* -- other ventures ----------------------------------------------------
       A line only produces revenue when every part of it is filled in. A null
       rate is not a zero: it means nobody has supplied the figure yet. */
    if (raw.ventures && raw.ventures.list) {
      const ppecAnnual = m.moneyMonths.length
        ? (m.ytd.revenue / m.moneyMonths.length) * 12 : null;
      const list = raw.ventures.list.map((v) => {
        const lines = v.lines.map((l) => {
          const ready = l.children != null && l.unitsPerPeriod != null && l.rate != null;
          const annual = ready ? l.children * l.unitsPerPeriod * l.periodsPerYear * l.rate : null;
          const missing = [];
          if (l.children == null) missing.push("children");
          if (l.unitsPerPeriod == null) missing.push(l.unitLabel);
          if (l.rate == null) missing.push("rate");
          return { ...l, ready, annual, monthly: annual === null ? null : annual / 12, missing };
        });
        const priced = lines.filter((l) => l.annual !== null);
        const annual = priced.length ? sum(priced, (l) => l.annual) : null;
        return {
          ...v, lines, annual,
          monthly: annual === null ? null : annual / 12,
          linesReady: priced.length, linesTotal: lines.length,
          shareOfPpec: annual !== null && ppecAnnual ? annual / ppecAnnual : null,
          status: priced.length === 0 ? "Rates needed"
                : priced.length < lines.length ? "Partly priced" : "Priced"
        };
      });
      const priced = list.filter((v) => v.annual !== null);
      m.ventures = {
        ...raw.ventures, list, ppecAnnual,
        annual: priced.length ? sum(priced, (v) => v.annual) : null,
        readyCount: priced.length, total: list.length
      };
    }


    /* -- revenue by census -------------------------------------------------
       What a day of census is worth, weekly, monthly and annually. Shown at the
       posted rate and at the rate actually collected, because the difference
       between them is the difference between the goal looking met and being
       met. */
    const rb = raw.revenueBasis;
    if (rb && raw.perDiem) {
      const rate = raw.perDiem, realized = m.ytd.realization || null;
      const row = (c) => {
        const at = (days) => c * days * rate;
        return {
          census: c,
          weekly: at(rb.daysPerWeek), monthly: at(rb.opDaysPerMonth), annual: at(rb.opDaysPerYear),
          weeklyNet: realized ? at(rb.daysPerWeek) * realized : null,
          monthlyNet: realized ? at(rb.opDaysPerMonth) * realized : null,
          annualNet: realized ? at(rb.opDaysPerYear) * realized : null
        };
      };
      const goalCensus = raw.targets ? raw.targets.census : null;
      const now = m.latest ? m.latest.adc : null;
      m.revenueByCensus = {
        ...rb, rate, realized,
        rows: rb.levels.map(row),
        /* The two rows that matter are where the centre is and where it is
           trying to be, so they are computed exactly rather than rounded to a
           level in the table. */
        current: now === null ? null : { ...row(now), label: "Running today" },
        goal: goalCensus === null ? null : { ...row(goalCensus), label: "The goal" },
        /* The census a $100K month needs, at each rate. */
        censusForRevenue: raw.targets && raw.targets.monthlyRevenue
          ? { posted: div(raw.targets.monthlyRevenue, rb.opDaysPerMonth * rate),
              collected: realized ? div(raw.targets.monthlyRevenue, rb.opDaysPerMonth * rate * realized) : null }
          : null
      };
    }

    /* -- budget -------------------------------------------------------------
       On budget or off, for the last closed month, in the three terms the
       owners set: revenue, cost and what is left. */
    if (m.latestMoney && raw.targets) {
      const t = raw.targets, lm = m.latestMoney;
      const line = (name, actual, target, lowerIsBetter) => {
        if (target === null || target === undefined) return null;
        const delta = actual - target;
        const good = lowerIsBetter ? delta <= 0 : delta >= 0;
        return { name, actual, target, delta, lowerIsBetter: !!lowerIsBetter, good,
                 pct: div(actual, target) };
      };
      /* Same comparison against the trailing average, so a month that missed
         and a run rate that is fine can both be seen at once. */
      const paceOf = { Revenue: "revenue", "Operating cost": "cost", "Net income": "net" };
      /* Net income is measured against the floor set for it, not against the
         distribution pool — the two are different numbers, and conflating them
         hid the fact that the floor does not reach the pool. */
      const netTarget = t.monthlyNet;
      m.budget = {
        month: lm.full,
        lines: [
          line("Revenue", lm.revenue, t.monthlyRevenue, false),
          line("Operating cost", lm.cost, t.monthlyCost, true),
          line("Net income", lm.net, netTarget === undefined ? null : netTarget, false)
        ].filter(Boolean)
      };
      m.budget.lines = m.budget.lines.map((l) => {
        const key = paceOf[l.name];
        const paceVal = m.pace && key ? m.pace[key] : null;
        if (paceVal === null || paceVal === undefined) return l;
        const paceDelta = paceVal - l.target;
        return { ...l, pace: paceVal, paceDelta,
                 paceGood: l.lowerIsBetter ? paceDelta <= 0 : paceDelta >= 0 };
      });
      m.budget.pace = m.pace || null;
      m.budget.onBudget = m.budget.lines.every((l) => l.good);
      m.budget.offCount = m.budget.lines.filter((l) => !l.good).length;
      m.budget.onPace = m.budget.lines.every((l) => l.paceGood !== false);
      m.budget.offPaceCount = m.budget.lines.filter((l) => l.paceGood === false).length;
    }

    /* -- goals --------------------------------------------------------------
       Each goal reads a number this board already computes, or the status of a
       task already on the board, so there is one place to update and the goals
       cannot drift from what they measure. */
    if (raw.goals && raw.goals.list) {
      const tasks = raw.tasks || [];
      const lm = m.latestMoney, lc = m.latest, d = m.distributions;
      const pace = m.pace;
      /* Every goal here is stated per month, so every actual must be per month
         too. Summing draws across months and holding the total against a
         monthly target reads two months of paying exactly 90% of the goal as
         having beaten it. */
      const pd = raw.distributions && raw.distributions.paid;
      const paidPerMonth = pd && pd.months
        ? div(sum(pd.byMember || [], (x) => x.toDate), pd.months) : null;
      const projectedOwners = d && d.schedule.length
        ? d.totals.owners / d.schedule.length : null;
      const paceWhen = pace
        ? `${pace.months} months to ${pace.to}` : (lm ? lm.full : null);
      const censusWhen = pace && pace.censusMonths
        ? `${pace.censusMonths} months to ${pace.censusTo}` : (lc ? lc.full : null);

      /* `actual` is what the goal is scored on; `monthly` is the last closed
         month, shown beside it. Where a trailing average exists it is the
         fairer score, which is what "on pace" means. */
      const read = {
        revenue:      lm ? { actual: pace ? pace.revenue : lm.revenue, monthly: lm.revenue,
                             paced: !!pace, when: paceWhen } : null,
        cost:         lm ? { actual: pace ? pace.cost : lm.cost, monthly: lm.cost,
                             paced: !!pace, when: paceWhen } : null,
        adc:          lc ? { actual: pace && pace.adc != null ? pace.adc : lc.adc,
                             monthly: lc.adc, paced: !!(pace && pace.adc != null),
                             when: censusWhen } : null,
        started:      lc ? { actual: pace && pace.started != null ? pace.started : lc.started,
                             monthly: lc.started, paced: !!(pace && pace.started != null),
                             when: censusWhen } : null,
        distribution: paidPerMonth === null
          ? { actual: 0, monthly: 0, when: lm ? lm.full : null, projected: projectedOwners }
          : { actual: paidPerMonth, monthly: paidPerMonth, paced: true,
              when: `${pd.months} month${pd.months === 1 ? "" : "s"} from ${pd.firstMonth}`,
              projected: projectedOwners }
      };

      /* A goal that keeps its own copy of a target will eventually disagree with
         the target. Where both exist, the target wins and there is one number. */
      const FROM_TARGET = { revenue: "monthlyRevenue", cost: "monthlyCost", adc: "census" };
      const t = raw.targets || {};

      m.goals = {
        ...raw.goals,
        list: raw.goals.list.map((raw_g) => {
          const key = FROM_TARGET[raw_g.metric];
          const g = key && t[key] !== undefined && t[key] !== null
            ? { ...raw_g, target: t[key] } : raw_g;
          if (g.kind === "milestone") {
            const t = tasks.find((x) => x.id === g.task);
            const status = t ? t.status : "Not started";
            return { ...g, isMilestone: true, taskStatus: status, taskTitle: t ? t.title : null,
              state: status === "Done" ? "good" : status === "In progress" ? "warning" : "",
              label: status };
          }
          const r = read[g.metric] || {};
          const actual = r.actual === undefined ? null : r.actual;
          if (actual === null) return { ...g, actual: null, state: "", label: "No data yet" };
          const hit = g.lowerIsBetter ? actual <= g.target : actual >= g.target;
          /* Within a tenth of the target is "close", not "failed" — a goal that
             reads red at 99% teaches people to ignore the colour. */
          const near = g.lowerIsBetter
            ? actual <= g.target * 1.1 : actual >= g.target * 0.9;
          return { ...g, actual, monthly: r.monthly, paced: !!r.paced, when: r.when,
            projected: r.projected,
            pct: div(actual, g.target), delta: actual - g.target,
            state: hit ? "good" : near ? "warning" : "critical",
            label: hit ? "Met" : near ? "Close" : "Behind" };
        })
      };
      m.goals.met = m.goals.list.filter((g) => g.state === "good").length;
      m.goals.total = m.goals.list.length;
    }

    /* -- billing mix -------------------------------------------------------
       Shares of child-days, plus what each is worth at the posted rate, so the
       question "is this worth chasing" has a number attached to it. */
    if (raw.billingMix && raw.billingMix.childDays) {
      const b = raw.billingMix, total = b.childDays, rate = raw.perDiem;
      const part = (x) => x && { ...x, share: div(x.childDays, total), atRate: x.childDays * rate };
      m.billingMix = {
        ...b,
        fullDay: part(b.fullDay), shortDay: part(b.shortDay),
        pendingAdmission: part(b.pendingAdmission),
        /* The collection shortfall the realization rate implies, for the same
           month — the thing the two groups above are candidates to explain. */
        gapShare: m.ytd.realization ? 1 - m.ytd.realization : null,
        gapAtRate: m.ytd.realization ? total * rate * (1 - m.ytd.realization) : null
      };
    }

    /* -- latest bank statement ---------------------------------------------- */
    const bk = raw.bankMonth;
    if (bk) {
      const target = raw.targets ? raw.targets.monthlyCost : null;
      const julyCost = m.latestMoney ? m.latestMoney.cost : null;
      const pr = bk.prior;
      m.bankMonth = {
        ...bk,
        net: bk.moneyIn - bk.moneyOut,
        movement: bk.closing - bk.opening,
        vsTarget: target === null ? null : bk.moneyOut - target,
        vsPlan: raw.distributions ? bk.moneyOut - raw.distributions.assumedMonthlyCost : null,
        vsPriorCost: julyCost === null ? null : bk.moneyOut - julyCost,
        /* Against the month before, which is the comparison the statement itself
           supports — unlike the P&L, which has not been shared since July. */
        vsPriorIn: pr ? bk.moneyIn - pr.moneyIn : null,
        vsPriorOut: pr ? bk.moneyOut - pr.moneyOut : null,
        priorNet: pr ? pr.moneyIn - pr.moneyOut : null,
        largestShare: bk.largest.map((x) => ({ ...x, share: div(x.amount, bk.moneyOut) }))
      };
      m.bankMonth.reconciles = Math.abs(m.bankMonth.net - m.bankMonth.movement) < 0.01;
    }

    return m;
  }

  return { build };
})();
