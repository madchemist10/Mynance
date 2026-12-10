import { addMonthKey, addDays, addMonths, daysBetween } from './dates.js';
import { paycheckTotals, currentSalary, otherIncome } from './spending.js';
import { budgetVsActual } from './budget.js';

const monthlyRate = (annualPct) => (1 + (annualPct || 0) / 100) ** (1 / 12) - 1;

// Month-by-month net worth projection from current totals.
//  - investments grow at expectedReturn and receive monthlyInvestment
//  - cash grows at cashReturn and receives monthlyCash
//  - home value appreciates; mortgage is paid down by mortgagePaydown per month
//  - other assets and other debts stay flat
export function projectNetWorth(start, { startMonth, months, expectedReturn, homeAppreciation, cashReturn = 0, monthlyInvestment = 0, monthlyCash = 0, mortgagePaydown = 0 }) {
  let inv = start.investments;
  let cash = start.cash;
  let home = start.home;
  let mort = start.mortgage;
  const other = start.asset;
  const debt = start.credit + start.loan;
  const ri = monthlyRate(expectedReturn);
  const rh = monthlyRate(homeAppreciation);
  const rc = monthlyRate(cashReturn);
  const out = [];
  for (let i = 1; i <= months; i++) {
    inv = inv * (1 + ri) + monthlyInvestment;
    cash = cash * (1 + rc) + monthlyCash;
    home *= 1 + rh;
    mort = Math.max(0, mort - mortgagePaydown);
    out.push({
      month: addMonthKey(startMonth, i),
      investments: inv,
      cash,
      home,
      mortgage: mort,
      homeEquity: home - mort,
      netWorth: inv + cash + home + other - mort - debt,
    });
  }
  return out;
}

// Future value of investments under several return scenarios (yearly points).
export function projectInvestments({ value, contributed, years, rate, monthlyContribution = 0, spread = 2, startYear }) {
  const scenarios = [
    { key: 'low', rate: rate - spread },
    { key: 'expected', rate },
    { key: 'high', rate: rate + spread },
  ];
  const state = Object.fromEntries(scenarios.map((s) => [s.key, value]));
  let contrib = contributed;
  const rows = [{ year: startYear, low: value, expected: value, high: value, contributed: contrib }];
  for (let y = 1; y <= years; y++) {
    for (let m = 0; m < 12; m++) {
      for (const s of scenarios) state[s.key] = state[s.key] * (1 + monthlyRate(s.rate)) + monthlyContribution;
      contrib += monthlyContribution;
    }
    rows.push({ year: startYear + y, ...state, contributed: contrib });
  }
  return { scenarios, rows };
}

function simulate(p, annualSpending) {
  const rb = (p.returnBefore || 0) / 100;
  const ra = (p.returnAfter || 0) / 100;
  const inf = (p.inflation || 0) / 100;
  let bal = p.startBalance;
  let depletionAge = null;
  let atRetirement = p.currentAge >= p.retirementAge ? bal : null;
  const rows = [];
  for (let age = p.currentAge; age <= p.endAge; age++) {
    const t = age - p.currentAge;
    const infl = (1 + inf) ** t;
    const retired = age >= p.retirementAge;
    if (age === p.retirementAge) atRetirement = bal;
    const row = { age, year: p.startYear + t, balance: bal, real: bal / infl, retired, contribution: 0, withdrawal: 0, spending: 0, otherIncome: 0 };
    if (!retired) {
      row.contribution = p.annualContribution || 0;
      bal = bal * (1 + rb) + row.contribution;
    } else {
      row.spending = annualSpending * infl;
      row.otherIncome = age >= p.otherIncomeStartAge ? (p.otherIncome || 0) * infl : 0;
      row.withdrawal = Math.max(0, row.spending - row.otherIncome);
      bal -= row.withdrawal;
      if (bal < -0.005) {
        if (depletionAge === null && row.withdrawal > 0) depletionAge = age;
        bal = 0;
      } else bal = Math.max(0, bal) * (1 + ra);
    }
    rows.push(row);
  }
  return { rows, depletionAge, atRetirement };
}

// Retirement burn-down: grow investments until retirement, then withdraw spending
// (inflation-adjusted, net of other income such as social security) each year.
export function retirementPlan(p) {
  const params = { endAge: 95, withdrawalRate: 4, ...p };
  const { rows, depletionAge, atRetirement } = simulate(params, params.annualSpending);
  const yearsToRetire = Math.max(0, params.retirementAge - params.currentAge);
  const inflAtRet = (1 + (params.inflation || 0) / 100) ** yearsToRetire;
  const atRetirementReal = atRetirement !== null ? atRetirement / inflAtRet : null;
  const wr = (params.withdrawalRate || 4) / 100;

  // Highest spending (today's dollars) that still lasts through endAge.
  let lo = 0;
  let hi = Math.max(1000, (params.startBalance + (params.annualContribution || 0) * yearsToRetire) * 0.5 + (params.otherIncome || 0) * 2);
  for (let i = 0; i < 50 && simulate(params, hi).depletionAge === null; i++) hi *= 2;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (simulate(params, mid).depletionAge === null) lo = mid;
    else hi = mid;
  }

  return {
    rows,
    depletionAge,
    atRetirement,
    atRetirementReal,
    sustainableSpending: atRetirementReal !== null ? atRetirementReal * wr + (params.otherIncome || 0) : null,
    neededAtRetirement: Math.max(0, params.annualSpending - (params.otherIncome || 0)) / wr,
    maxSpending: lo,
  };
}

const lower = (s) => String(s ?? '').toLowerCase();
const isReimbursement = (name) => /reimburs/i.test(String(name ?? ''));

// Estimate remaining paychecks from `today` through Dec 31 of `year` using
// existing paychecks (minimum net excluding reimbursements, adjusted for raises)
// and active salary records.

function estimateRemainingPaycheckIncome({
  paychecks,
  salary,
  today,
  year,
  bonusPaycheckNet = 0,
}) {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const activeSalary = currentSalary(salary, today).total;

  const received = [...paychecks]
    .filter((p) => p.date && p.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const yearReceived = received.filter(
    (p) => p.date >= yearStart && p.date <= yearEnd
  );

  // Regular pay dates: 15th and last day of each month.
  const futureDates = [];

  for (let month = 1; month <= 12; month++) {
    const monthString = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();

    const dates = [
      `${year}-${monthString}-15`,
      `${year}-${monthString}-${String(lastDay).padStart(2, "0")}`,
    ];

    for (const date of dates) {
      if (date > today && date <= yearEnd) {
        futureDates.push(date);
      }
    }
  }

  if (!futureDates.length) {
    return {
      remainingPaychecks: 0,
      perPaycheckNet: 0,
      amount: 0,
      bonusAmount: Math.max(0, bonusPaycheckNet),
      basis: "none",
    };
  }

  // Exclude bonus-only paychecks where gross income is 0.00.
  const regularPaychecks = yearReceived.filter((p) => {
    const totals = paycheckTotals(p);
    return Number(totals.gross) > 0;
  });

  // Use current-year regular paychecks when available.
  // Otherwise, use regular paychecks from previous years.
  const samplePool = regularPaychecks.length
    ? regularPaychecks
    : received.filter((p) => {
        const totals = paycheckTotals(p);
        return Number(totals.gross) > 0;
      });

  if (samplePool.length) {
    const adjustedNets = samplePool.map((p) => {
      const totals = paycheckTotals(p);

      const cleanNet = Math.max(
        0,
        totals.net - totals.reimbursements
      );

      const salaryAtDate = currentSalary(salary, p.date).total;

      const raiseScale =
        salaryAtDate > 0 && activeSalary > salaryAtDate
          ? activeSalary / salaryAtDate
          : 1;

      return cleanNet * raiseScale;
    });

    const minNet = Math.min(...adjustedNets);

    return {
      remainingPaychecks: futureDates.length,
      perPaycheckNet: minNet,
      amount: minNet * futureDates.length,
      bonusAmount: Math.max(0, bonusPaycheckNet),
      basis: "min-paycheck",
    };
  }

  // Fallback when no historical regular paychecks exist.
  if (activeSalary > 0) {
    const periodsPerYear = 24;
    const estimatedNetPerCheck =
      (activeSalary / periodsPerYear) * 0.72;

    return {
      remainingPaychecks: futureDates.length,
      perPaycheckNet: estimatedNetPerCheck,
      amount: estimatedNetPerCheck * futureDates.length,
      bonusAmount: Math.max(0, bonusPaycheckNet),
      basis: "salary",
    };
  }

  return {
    remainingPaychecks: 0,
    perPaycheckNet: 0,
    amount: 0,
    bonusAmount: Math.max(0, bonusPaycheckNet),
    basis: "none",
  };
}

// Estimated Dec 31 cash position assuming:
// 1. All remaining annual budget (excluding reimbursement categories) is spent.
// 2. All non-received income (projected from salary & min received paychecks, plus
//    any scheduled non-reimbursement other income) is received.
export function endOfYearCashPosition({ currentCash, budgets, expenses, paychecks, salary, activity, categories, today }) {
  const year = Number(today.slice(0, 4));
  const yearEnd = `${year}-12-31`;
  const excludedCats = new Set(
    (categories?.expense || [])
      .filter((c) => c.excludeFromReimbursements || isReimbursement(c.name))
      .map((c) => lower(c.name)),
  );

  const rawBudget = budgets?.[year] ?? budgets?.[String(year)];
  const budgetList = Array.isArray(rawBudget) ? rawBudget : Array.isArray(rawBudget?.items) ? rawBudget.items : [];
  const yearBudgetItems = budgetList.filter((it) => !excludedCats.has(lower(it.category)));
   
  const yearExpenses = (expenses || []).filter((e) => !excludedCats.has(lower(e.category)));
  const bva = budgetVsActual(yearBudgetItems, yearExpenses, { year, month: null, today });
  const remainingBudget = bva.rows.reduce((sum, r) => sum + Math.max(0, r.remaining), 0);

  const paycheckEst = estimateRemainingPaycheckIncome({ paychecks: paychecks || [], salary: salary || [], today, year });
  const scheduledOtherIncome = otherIncome(activity || [], categories || { activity: [] })
    .filter((a) => a.date > today && a.date <= yearEnd && !isReimbursement(a.category))
    .reduce((sum, a) => sum + (a.amount || 0), 0);

  const unreceivedIncome = paycheckEst.amount + scheduledOtherIncome;
  const estimatedCash = currentCash + unreceivedIncome - remainingBudget;

  return {
    year,
    currentCash,
    remainingBudget,
    unreceivedIncome,
    paycheckEst,
    scheduledOtherIncome,
    estimatedCash,
    netChange: estimatedCash - currentCash,
  };
}

// Estimated annual net income:
// 1. Actual net income received this year.
// 2. Estimated net income from remaining paychecks.
export function estimatedAnnualNetIncome({
  paychecks = [],
  salary = [],
  today,
}) {
  const year = Number(today.slice(0, 4));
  const yearStart = `${year}-01-01`;

  const receivedNet = paychecks
    .filter((p) => p.date >= yearStart && p.date <= today)
    .reduce((sum, p) => {
      const totals = paycheckTotals(p);
      return sum + Math.max(0, totals.net - totals.reimbursements);
    }, 0);

  const remaining = estimateRemainingPaycheckIncome({
    paychecks,
    salary,
    today,
    year,
  });

  return {
    year,
    receivedNet,
    remainingNet: remaining.amount,
    remainingPaychecks: remaining.remainingPaychecks,
    total: receivedNet + remaining.amount,
  };
}
