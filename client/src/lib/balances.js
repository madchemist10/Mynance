import { accountTypeInfo, isInvestmentType } from '@shared/accountTypes.js';
import { monthRange, monthEnd, addMonthKey, monthKey, daysBetween } from './dates.js';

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

// Activity categories that are investment returns, not money moved in or out.
const INTERNAL_FLOW = /^(interest|dividends?|fees?|capital gains?|reinvest(ed|ment)?)$/i;

// Monthly investment performance for a set of investment accounts. Flows come from
// the change in recorded "contributed" totals; when an account has no contributed
// data, account activity (deposits / withdrawals) is used instead.
// Return uses the Modified Dietz approximation: gain / (start + flows / 2).
export function monthlyInvestmentReturns(accounts, index, activity, startKey, endKey, today) {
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
    const s = monthEnd(addMonthKey(k, -1));
    let e = monthEnd(k);
    if (today && e > today) e = today;
    let start = 0;
    let end = 0;
    let flows = 0;
    let n = 0;
    for (const acc of inv) {
      const a0 = valueAsOf(index, acc.name, s);
      const a1 = valueAsOf(index, acc.name, e);
      if (!a0 || !a1) continue; // account wasn't tracked at the start of the month
      n++;
      start += a0.balance;
      end += a1.balance;
      if (a0.contributed !== null && a1.contributed !== null) {
        flows += a1.contributed - a0.contributed;
      } else {
        for (const act of activityByAccount.get(lower(acc.name)) || []) {
          if (act.date > s && act.date <= e) flows += act.amount || 0;
        }
      }
    }
    if (n === 0) continue;
    const gain = end - start - flows;
    const denom = start + flows / 2;
    out.push({ month: k, start, end, flows, gain, return: denom > 0 ? gain / denom : null });
  }
  return out;
}


export function dailyInvestmentReturns(accounts, index, activity, startKey, endKey, today) {
  const inv = accounts.filter((a) => isInvestmentType(a.type));
  const out = [];

  for (const k of monthRange(startKey, endKey)) {
    const startDate = monthEnd(addMonthKey(k, -1));
    const endDate = today && monthEnd(k) > today ? today : monthEnd(k);

    // Include only accounts with valuations at both period boundaries.
    const eligible = inv.filter((acc) => {
      const a0 = valueAsOf(index, acc.name, startDate);
      const a1 = valueAsOf(index, acc.name, endDate);
      return a0 && a1;
    });

    if (!eligible.length) continue;

    const portfolioValue = (date) => {
      let balance = 0;
      let contributed = 0;

      for (const acc of eligible) {
        const v = valueAsOf(index, acc.name, date);

        if (!v || v.contributed === null) {
          return null;
        }

        balance += v.balance;
        contributed += v.contributed;
      }

      return { balance, contributed };
    };

    const first = portfolioValue(startDate);
    const last = portfolioValue(endDate);

    if (!first || !last) continue;

    // All valuation dates within the measurement period.
    const dates = new Set([endDate]);

    for (const acc of eligible) {
      const snapshots = index.get(lower(acc.name)) || [];

      for (const snapshot of snapshots) {
        if (snapshot.date > startDate && snapshot.date <= endDate) {
          dates.add(snapshot.date);
        }
      }
    }

    const sortedDates = [...dates].sort();

    let previous = first;
    let linkedReturn = 1;
    let valid = true;

    for (const date of sortedDates) {
      const current = portfolioValue(date);

      if (!current) {
        valid = false;
        break;
      }

      const flow = current.contributed - previous.contributed;

      if (previous.balance <= 0) {
        valid = false;
        break;
      }

      const periodReturn =
        (current.balance - previous.balance - flow) / previous.balance;

      // Cannot geometrically link a return below -100%.
      if (periodReturn < -1) {
        valid = false;
        break;
      }

      linkedReturn *= 1 + periodReturn;
      previous = current;
    }

    const flows = last.contributed - first.contributed;
    const gain = last.balance - first.balance - flows;

    out.push({
      month: k,
      start: first.balance,
      end: last.balance,
      flows,
      gain,
      return: valid ? linkedReturn - 1 : null
    });
  }
  return out;
}

// Chain monthly returns into an annualized (time-weighted) rate.
export function annualizeReturns(monthly) {
  const valid = monthly.filter(
    (m) => m.return !== null && Number.isFinite(m.return)
  );

  if (!valid.length) return null;

  const growth = valid.reduce(
    (g, m) => g * (1 + m.return),
    1
  );

  if (growth <= 0) return -1;

  // Number of calendar months represented by the series.
  const firstMonth = valid[0].month;
  const lastMonth = valid[valid.length - 1].month;

  const [firstYear, firstM] = firstMonth.split("-").map(Number);
  const [lastYear, lastM] = lastMonth.split("-").map(Number);

  const months =
    (lastYear - firstYear) * 12 + (lastM - firstM) + 1;

  if (months <= 0) return null;

  return growth ** (12 / months) - 1;
}

export function cumulativeReturn(monthly) {
  const valid = monthly.filter((m) => m.return !== null && Number.isFinite(m.return));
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
