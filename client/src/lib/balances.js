import { accountTypeInfo, isInvestmentType } from '@shared/accountTypes.js';
import { monthRange, monthEnd, monthStart, addMonthKey, monthKey, daysBetween, addDays } from './dates.js';

const lower = (s) => String(s ?? '').toLowerCase();

// Map of account (lower-cased name) -> date-sorted [{ date, balance, contributed }].
// `contributed` is carried forward from the last row that had one.
export function buildBalanceIndex(balances) {
  const idx = new Map();
  for (const b of balances) {
    if (!b.date || b.balance === null || b.balance === undefined) continue;
    const k = lower(b.account);
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push({ date: b.date, balance: b.balance, contributed: b.contributed ?? null });
  }
  for (const list of idx.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let lastContrib = null;
    for (const e of list) {
      if (e.contributed !== null) lastContrib = e.contributed;
      else e.contributed = lastContrib;
    }
  }
  return idx;
}

// Latest entry on or before `date` (binary search), or null.
export function valueAsOf(index, account, date) {
  const list = index.get(lower(account));
  if (!list || !list.length || list[0].date > date) return null;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].date <= date) lo = mid;
    else hi = mid - 1;
  }
  return list[lo];
}


const isCardPayment = (activity) => /credit.?card|card.?payment/i.test(activity?.category || '');

// Credit-card balances are owed amounts: purchases increase the balance and
// payments assigned to target_account reduce it. Future-dated rows are included
// only in `projected`, never in `current`.
export function creditCardBalanceProjection(account, index, expenses, activity, today) {
  const base = valueAsOf(index, account.name, today);
  if (!base) return null;
  const chargesAfterBase = expenses.filter((e) =>
    lower(e.payment_method) === lower(account.name) && e.date > base.date
  );
  const paymentsAfterBase = activity.filter((a) =>
    isCardPayment(a) && lower(a.target_account) === lower(account.name) && a.date > base.date
  );
  const chargeTotal = (rows) => rows.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const paymentTotal = (rows) => rows.reduce((sum, a) => sum + Math.abs(Number(a.amount) || 0), 0);
  const currentCharges = chargeTotal(chargesAfterBase.filter((e) => e.date <= today));
  const currentPayments = paymentTotal(paymentsAfterBase.filter((a) => a.date <= today));
  const futureCharges = chargeTotal(chargesAfterBase.filter((e) => e.date > today));
  const futurePayments = paymentTotal(paymentsAfterBase.filter((a) => a.date > today));
  const current = Math.max(0, Math.round((Number(base.balance || 0) + currentCharges - currentPayments) * 100) / 100);
  const projected = Math.max(0, Math.round((current + futureCharges - futurePayments) * 100) / 100);
  const pending = Math.round((projected - current) * 100) / 100;
  return {
    account: account.name,
    asOf: base.date,
    recorded: Number(base.balance || 0),
    charges: currentCharges,
    payments: currentPayments,
    current,
    pending,
    projected,
  };
}

export function firstBalanceDate(balances) {
  let min = null;
  for (const b of balances) if (b.date && (!min || b.date < min)) min = b.date;
  return min;
}

export function emptyTotals() {
  return { cash: 0, brokerage: 0, retirement: 0, home: 0, asset: 0, credit: 0, mortgage: 0, loan: 0, contributed: 0 };
}

export function deriveTotals(t) {
  const investments = t.brokerage + t.retirement;
  const assets = t.cash + investments + t.home + t.asset;
  const liabilities = t.credit + t.mortgage + t.loan;
  return {
    ...t,
    investments,
    homeEquity: t.home - t.mortgage,
    assets,
    liabilities,
    netWorth: assets - liabilities,
  };
}

// Value of every account as of `date`. Liabilities are stored as amounts owed and
// counted as positive numbers in their group (subtracted in netWorth).
export function snapshot(accounts, index, date) {
  const t = emptyTotals();
  const rows = [];
  for (const acc of accounts) {
    const info = accountTypeInfo(acc.type);
    const v = valueAsOf(index, acc.name, date);
    if (!v) {
      rows.push({ account: acc, info, value: null, contributed: null, asOf: null });
      continue;
    }
    const value = info.liability ? Math.abs(v.balance) : v.balance;
    t[info.group] += value;
    if (info.investment) t.contributed += v.contributed ?? 0;
    rows.push({ account: acc, info, value, contributed: info.investment ? v.contributed : null, asOf: v.date });
  }
  return { date, rows, totals: deriveTotals(t) };
}

// One snapshot per month end from startKey..endKey (the current month uses `today`).
export function monthlySnapshots(accounts, index, startKey, endKey, today) {
  return monthRange(startKey, endKey).map((k) => {
    const end = monthEnd(k);
    const date = today && end > today ? today : end;
    return { month: k, date, ...snapshot(accounts, index, date).totals };
  });
}

// One point per calendar day. Before an account has its first recorded balance it
// contributes zero to the selected portfolio; after that, the latest balance is
// carried forward. This keeps the portfolio timeline continuous without inventing
// observations before an account was first tracked.
export function dailySnapshots(accounts, index, startDate, endDate) {
  const rows = [];
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    const totals = snapshot(accounts, index, date).totals;
    rows.push({ date, value: totals.investments, contributed: totals.contributed ?? null });
  }
  return rows;
}

// Activity categories that are investment returns, not money moved in or out.
const INTERNAL_FLOW = /^(interest|dividends?|fees?|capital gains?|reinvest(ed|ment)?)$/i;


export function monthlyInvestmentReturns(
  accounts,
  index,
  activity,
  startKey,
  endKey,
  today
) {
  const inv = accounts.filter((a) => isInvestmentType(a.type));
  const out = [];

  for (const k of monthRange(startKey, endKey)) {
    const startDate = monthStart(k);
    const endDate =
      today && monthEnd(k) > today ? today : monthEnd(k);

    let start = 0;
    let end = 0;
    let flows = 0;
    let growth = 1;
    let active = 0;

    for (const acc of inv) {
      const history = index.get(lower(acc.name)) || [];
      if (!history.length) continue;

      const firstInPeriod = history.find(
        (v) => v.date >= startDate && v.date <= endDate
      );

      const a0 = valueAsOf(index, acc.name, startDate);
      const a1 = valueAsOf(index, acc.name, endDate);

      if (!a1) continue;

      // First observation is the opening baseline for a newly
      // tracked account. Do not treat its initial transfer as gain.
      const baseline = a0 || firstInPeriod;
      if (!baseline) continue;

      const opening = Number(baseline.balance) || 0;
      const closing = Number(a1.balance) || 0;

      const openingContributed = baseline.contributed;
      const closingContributed = a1.contributed;

      // Without contribution history, we cannot reliably
      // separate investment performance from external flows.
      if (
        openingContributed == null ||
        closingContributed == null
      ) {
        continue;
      }

      const flow = Number(closingContributed) -
        Number(openingContributed);

      start += opening;
      end += closing;
      flows += flow;
      active++;

      // No measurable return before the first invested balance.
      if (opening <= 0) continue;

      const dailyHistory = history.filter(
        (v) =>
          v.date > baseline.date &&
          v.date <= endDate
      );

      let previousValue = opening;
      let previousContributed = Number(openingContributed);

      for (const row of dailyHistory) {
        const currentValue = Number(row.balance) || 0;
        const currentContributed = Number(row.contributed);

        const dailyFlow =
          currentContributed - previousContributed;

        const dailyReturn =
          (currentValue - dailyFlow) / previousValue - 1;

        if (1 + dailyReturn <= 0) {
          growth = 0;
        } else {
          growth *= 1 + dailyReturn;
        }

        previousValue = currentValue;
        previousContributed = currentContributed;

        if (currentValue === 0) break;
      }
    }

    const gain = end - start - flows;

    out.push({
      month: k,
      start,
      end,
      flows,
      gain,
      active: active > 0,
      return: active > 0 ? growth - 1 : null,
    });
  }

  return out;
}


// Daily-weighted Modified Dietz returns. Each external cash flow is weighted by
// the fraction of the measurement period it was invested (actual transaction date).
export function dailyInvestmentReturns(accounts, index, activity, startKey, endKey, today) {
  const inv = accounts.filter((a) => isInvestmentType(a.type));
  const activityByAccount = new Map();
  for (const a of activity) {
    if ((today && a.date > today) || INTERNAL_FLOW.test(a.category || '')) continue;
    const k = lower(a.account);
    if (!activityByAccount.has(k)) activityByAccount.set(k, []);
    activityByAccount.get(k).push(a);
  }
  const out = [];
  for (const k of monthRange(startKey, endKey)) {
    const startDate = monthEnd(addMonthKey(k, -1));
    const endDate = today && monthEnd(k) > today ? today : monthEnd(k);
    const periodDays = Math.max(1, daysBetween(startDate, endDate));
    let start = 0, end = 0, flows = 0, weightedFlows = 0, n = 0;
    for (const acc of inv) {
      const a0 = valueAsOf(index, acc.name, startDate);
      const a1 = valueAsOf(index, acc.name, endDate);
      if (!a0 || !a1) continue;
      n++;
      start += a0.balance;
      end += a1.balance;
      const acts = (activityByAccount.get(lower(acc.name)) || []).filter((a) => a.date > startDate && a.date <= endDate);
      const flow = a0.contributed !== null && a1.contributed !== null
        ? a1.contributed - a0.contributed
        : acts.reduce((sum, a) => sum + (a.amount || 0), 0);
      flows += flow;
      const activityTotal = acts.reduce((sum, a) => sum + (a.amount || 0), 0);
      if (acts.length && Math.abs(activityTotal) > 0.0001 && Math.abs(activityTotal - flow) < Math.max(1, Math.abs(flow) * 0.02)) {
        weightedFlows += acts.reduce((sum, a) => sum + (a.amount || 0) * (daysBetween(a.date, endDate) / periodDays), 0);
      } else {
        // Contribution snapshots lack transaction dates; retain a neutral midpoint
        // weight rather than inventing timing for those flows.
        weightedFlows += flow / 2;
      }
    }
    if (!n) continue;
    const gain = end - start - flows;
    const denom = start + weightedFlows;
    out.push({ month: k, start, end, flows, gain, return: denom > 0 ? gain / denom : null });
  }
  return out;
}

// Chain monthly returns into an annualized (time-weighted) rate.
export function annualizeReturns(monthly) {
  const valid = monthly.filter((m) => m.active !== false && m.return !== null && Number.isFinite(m.return));
  if (!valid.length) return null;
  const growth = valid.reduce((g, m) => g * (1 + m.return), 1);
  if (growth <= 0) return -1;
  return growth ** (12 / valid.length) - 1;
}

export function cumulativeReturn(monthly) {
  const valid = monthly.filter((m) => m.active !== false && m.return !== null && Number.isFinite(m.return));
  if (!valid.length) return null;
  return valid.reduce((g, m) => g * (1 + m.return), 1) - 1;
}

// Average monthly change in a total over the trailing `months` (positive = growing).
export function averageMonthlyChange(series, field, months = 12) {
  if (series.length < 2) return null;
  const last = series[series.length - 1];
  const firstIdx = Math.max(0, series.length - 1 - months);
  const first = series[firstIdx];
  const span = series.length - 1 - firstIdx;
  if (span <= 0) return null;
  return (last[field] - first[field]) / span;
}

export function balanceHistoryStart(balances, today) {
  const first = firstBalanceDate(balances);
  return first ? monthKey(first) : monthKey(today);
}


/**
 * Calculates time-weighted rate of return (TWRR).
 *
 * @param {Array} balances
 *   Daily account balances, one per day.
 *
 * @param {Array} contributions
 *   Cumulative contributions, one per day.
 *   Contributions should be cumulative deposits minus withdrawals.
 *
 * @returns {Object}
 *   Total TWRR, annualized TWRR, and daily returns.
 */
export function calculateTWRR(balances, contributions) {
  if (
    balances.length !== contributions.length ||
    balances.length < 2
  ) {
    throw new Error(
      "Balances and contributions must have equal lengths and at least two entries."
    );
  }

  let twrr = 1;
  let validDays = 0;
  let active = false;

  for (let i = 1; i < balances.length; i++) {
    const previousBalance = balances[i - 1];
    const currentBalance = balances[i];

    const dailyContribution =
      contributions[i] - contributions[i - 1];

    // No invested capital at the start of this period.
    if (previousBalance === 0) {
      // A new investment period begins, but its initial
      // contribution is not itself an investment return.
      if (currentBalance > 0) {
        active = true;
      }
      continue;
    }

    const dailyReturn =
      (currentBalance - dailyContribution) / previousBalance - 1;

    // A complete loss of invested capital.
    if (1 + dailyReturn <= 0) {
      twrr = 0;
      active = false;
      validDays++;
      continue;
    }

    twrr *= 1 + dailyReturn;
    validDays++;

    // Account has been fully liquidated.
    if (currentBalance === 0) {
      active = false;
    }
  }

  const totalTWRR = twrr - 1;

  const annualizedTWRR =
    validDays > 0 && twrr > 0
      ? Math.pow(twrr, 365 / validDays) - 1
      : null;

  return {
    totalTWRR,
    annualizedTWRR,
    validDays,
  };
}
