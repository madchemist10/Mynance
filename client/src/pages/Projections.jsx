import { useEffect, useMemo, useState } from 'react';
import { useData, useToast } from '../store.jsx';
import { Card, Stat, Field, MoneyInput, PercentInput, Segmented, useSaving } from '../components/ui.jsx';
import { ChartCard, TimeChart } from '../components/charts.jsx';
import { computeCore, projectionInputs, netWorthProjection, windowFor, ledger } from '../lib/metrics.js';
import { projectInvestments, retirementPlan, endOfYearCashPosition } from '../lib/projections.js';
import { averages } from '../lib/spending.js';
import { dollars, pct, signedDollars } from '../lib/format.js';
import { monthLabel, monthLabelLong } from '../lib/dates.js';
import { itemMonthAmount } from '../lib/budget.js';
import { paycheckTotals } from '../lib/spending.js';

const numOr = (v, d) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? d : Number(v));

function Assumptions({ draft, setDraft, auto, dirty, onSave, saving }) {
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Card title="Assumptions" subtitle="Used by the dashboard roadmap, end-of-year estimate and the projections below">
      <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
        <Field label="Investment return / yr">
          <PercentInput value={draft.expectedReturn} onChange={(v) => set('expectedReturn', v)} />
        </Field>
        <Field label="Home appreciation / yr">
          <PercentInput value={draft.homeAppreciation} onChange={(v) => set('homeAppreciation', v)} />
        </Field>
        <Field label="Cash return / yr">
          <PercentInput value={draft.cashReturn} onChange={(v) => set('cashReturn', v)} />
        </Field>
        <Field label="Inflation / yr">
          <PercentInput value={draft.inflation} onChange={(v) => set('inflation', v)} />
        </Field>
        <Field label="Invested per month" hint={`Blank = auto (${dollars(auto.autoInvestment)}, from ${auto.autoSource === 'contributions' ? 'recorded contributions' : auto.autoSource === 'savings' ? 'income − spending' : 'no data'})`}>
          <MoneyInput value={draft.monthlyInvestment ?? ''} onChange={(v) => set('monthlyInvestment', v === '' ? null : v)} placeholder={String(Math.round(auto.autoInvestment))} />
        </Field>
        <Field label="Added to cash per month">
          <MoneyInput value={draft.monthlyCash ?? ''} onChange={(v) => set('monthlyCash', v === '' ? null : v)} placeholder="0" allowNegative />
        </Field>
        <Field label="Years to project">
          <input className="input" type="number" min="1" max="60" value={draft.years} onChange={(e) => set('years', e.target.value)} />
        </Field>
      </div>
      <div className="form-actions" style={{ marginTop: 14 }}>
        <button className="btn primary" disabled={!dirty || saving} onClick={onSave}>
          {saving ? 'Saving…' : 'Save assumptions'}
        </button>
        {dirty && <span className="small muted">Charts below already show your changes.</span>}
        {auto.mortgagePaydown > 0 && <span className="small muted">Mortgage paydown: {dollars(auto.mortgagePaydown)}/mo (from recorded balances).</span>}
      </div>
    </Card>
  );
}

function Retirement({ core, inputs }) {
  const { data, today, saveConfig } = useData();
  const toast = useToast();
  const { saving, run } = useSaving();
  const r = data.config.settings.retirement;
  const [d, setD] = useState(r);
  const [view, setView] = useState('real');
  useEffect(() => setD(r), [r]);
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(d) !== JSON.stringify(r);

  const year = Number(today.slice(0, 4));
  const spendAvg = useMemo(() => {
    const w = windowFor(12, today);
    return averages(ledger(data), w.start, w.end).spending.monthlyAll;
  }, [data, today]);
  const autoSpending = spendAvg ? Math.round(spendAvg * 12) : 0;
  const t = core.current.totals;
  const birthYear = numOr(d.birthYear, null);
  const currentAge = birthYear ? year - birthYear : null;

  const plan = useMemo(() => {
    if (currentAge === null) return null;
    return retirementPlan({
      currentAge,
      retirementAge: numOr(d.retirementAge, 60),
      endAge: numOr(d.endAge, 95),
      startBalance: t.investments + (d.includeCash ? t.cash : 0),
      annualContribution: (inputs.monthlyInvestment + (d.includeCash ? inputs.monthlyCash : 0)) * 12,
      annualSpending: numOr(d.annualSpending, autoSpending),
      returnBefore: numOr(d.returnBeforeRetirement, 7),
      returnAfter: numOr(d.returnInRetirement, 5),
      inflation: numOr(d.inflation, 3),
      otherIncome: numOr(d.otherIncome, 0),
      otherIncomeStartAge: numOr(d.otherIncomeStartAge, 67),
      withdrawalRate: numOr(d.withdrawalRate, 4),
      startYear: year,
    });
  }, [currentAge, d, t, inputs, autoSpending, year]);

  const save = async () => {
    const clean = { ...d };
    for (const k of ['birthYear', 'retirementAge', 'endAge', 'annualSpending', 'returnBeforeRetirement', 'returnInRetirement', 'inflation', 'otherIncome', 'otherIncomeStartAge', 'withdrawalRate']) {
      clean[k] = d[k] === '' || d[k] === null ? (k === 'birthYear' || k === 'annualSpending' ? null : r[k]) : Number(d[k]);
    }
    const ok = await run(() => saveConfig('settings', { ...data.config.settings, retirement: clean })).catch(() => false);
    if (ok) toast('Retirement plan saved');
  };

  const retAge = numOr(d.retirementAge, 60);
  const chart = plan?.rows.map((row) => ({ age: row.age, balance: view === 'real' ? row.real : row.balance })) || [];

  return (
    <div className="stack">
      <Card title="Retirement burn-down" subtitle="Grows your investments until retirement, then withdraws your spending each year (rising with inflation, minus other income like Social Security)">
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
          <Field label="Birth year">
            <input className="input" type="number" value={d.birthYear ?? ''} onChange={(e) => set('birthYear', e.target.value)} placeholder="e.g. 1988" />
          </Field>
          <Field label="Retire at age">
            <input className="input" type="number" value={d.retirementAge ?? ''} onChange={(e) => set('retirementAge', e.target.value)} />
          </Field>
          <Field label="Plan through age">
            <input className="input" type="number" value={d.endAge ?? ''} onChange={(e) => set('endAge', e.target.value)} />
          </Field>
          <Field label="Spending / yr (today's $)" hint={`Blank = last 12 months (${dollars(autoSpending)})`}>
            <MoneyInput value={d.annualSpending ?? ''} onChange={(v) => set('annualSpending', v === '' ? null : v)} placeholder={String(autoSpending)} />
          </Field>
          <Field label="Return before retiring">
            <PercentInput value={d.returnBeforeRetirement ?? ''} onChange={(v) => set('returnBeforeRetirement', v)} />
          </Field>
          <Field label="Return in retirement">
            <PercentInput value={d.returnInRetirement ?? ''} onChange={(v) => set('returnInRetirement', v)} />
          </Field>
          <Field label="Inflation">
            <PercentInput value={d.inflation ?? ''} onChange={(v) => set('inflation', v)} />
          </Field>
          <Field label="Other income / yr (today's $)" hint="Social Security, pension…">
            <MoneyInput value={d.otherIncome ?? ''} onChange={(v) => set('otherIncome', v)} />
          </Field>
          <Field label="Other income starts at age">
            <input className="input" type="number" value={d.otherIncomeStartAge ?? ''} onChange={(e) => set('otherIncomeStartAge', e.target.value)} />
          </Field>
          <Field label="Safe withdrawal rate">
            <PercentInput value={d.withdrawalRate ?? ''} onChange={(v) => set('withdrawalRate', v)} />
          </Field>
          <Field label="Include cash">
            <label className="check" style={{ height: 40 }}>
              <input type="checkbox" checked={!!d.includeCash} onChange={(e) => set('includeCash', e.target.checked)} /> Count cash savings too
            </label>
          </Field>
        </div>
        <div className="form-actions" style={{ marginTop: 14 }}>
          <button className="btn primary" disabled={!dirty || saving} onClick={save}>
            Save plan
          </button>
          <span className="small muted">
            Starting from {dollars(t.investments + (d.includeCash ? t.cash : 0))} and adding {dollars((inputs.monthlyInvestment + (d.includeCash ? inputs.monthlyCash : 0)) * 12)}/yr until retirement.
          </span>
        </div>
      </Card>

      {!plan ? (
        <Card>
          <p className="ink-2">Enter your birth year to see the retirement burn-down.</p>
        </Card>
      ) : (
        <>
          <div className="tiles">
            <Stat label={`Portfolio at ${retAge}`} value={dollars(plan.atRetirementReal)} sub={`${dollars(plan.atRetirement)} in future dollars`} />
            <Stat
              label="Money lasts"
              value={plan.depletionAge === null ? `Past ${numOr(d.endAge, 95)}` : `Until ${plan.depletionAge}`}
              sub={plan.depletionAge === null ? 'Funds remain through the plan' : `${plan.depletionAge - retAge} years of retirement`}
              delta={plan.depletionAge === null ? 1 : -1}
            />
            <Stat label={`${numOr(d.withdrawalRate, 4)}% rule income`} value={`${dollars(plan.sustainableSpending)}/yr`} sub="today's dollars, incl. other income" />
            <Stat label="Max spending to last" value={`${dollars(plan.maxSpending)}/yr`} sub={`through age ${numOr(d.endAge, 95)}, today's dollars`} />
            <Stat label="Nest egg needed" value={dollars(plan.neededAtRetirement)} sub={`for ${dollars(numOr(d.annualSpending, autoSpending))}/yr at ${numOr(d.withdrawalRate, 4)}%`} />
          </div>
          <ChartCard
            title="Portfolio by age"
            subtitle={plan.depletionAge ? `Runs out at ${plan.depletionAge}` : 'Balance at the start of each year'}
            actions={<Segmented value={view} onChange={setView} options={[{ value: 'real', label: "Today's $" }, { value: 'nominal', label: 'Future $' }]} label="Dollars" />}
            table={{
              columns: [
                { key: 'age', label: 'Age' },
                { key: 'year', label: 'Year' },
                { key: 'balance', label: 'Balance', num: true, format: dollars },
                { key: 'real', label: "Today's $", num: true, format: dollars },
                { key: 'contribution', label: 'Added', num: true, format: (v) => (v ? dollars(v) : '') },
                { key: 'withdrawal', label: 'Withdrawn', num: true, format: (v) => (v ? dollars(v) : '') },
              ],
              rows: plan.rows,
            }}
          >
            <TimeChart
              data={chart}
              xKey="age"
              labelFormat={(a) => `Age ${a}`}
              referenceX={retAge}
              referenceLabel="Retire"
              series={[{ key: 'balance', label: 'Portfolio', color: 'var(--s1)', area: true }]}
              height={300}
            />
          </ChartCard>
        </>
      )}
    </div>
  );
}

function ProjectionForecast() {
  const { data, today, saveConfig } = useData();
  const toast = useToast();
  const { saving, run } = useSaving();
  const settings = data.config.settings;
  const core = useMemo(() => computeCore(data, today), [data, today]);
  const auto = useMemo(() => projectionInputs(data, core, today), [data, core, today]);
  const [draft, setDraft] = useState(settings.projection);
  useEffect(() => setDraft(settings.projection), [settings.projection]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings.projection);

  // Annual net-worth goals are stored alongside the existing projection settings.
  const currentYear = Number(today.slice(0, 4));
  const savedGoals = settings.projection?.netWorthGoals || {};
  const [goalYear, setGoalYear] = useState(String(currentYear));
  const [goalDraft, setGoalDraft] = useState(
    savedGoals[String(currentYear)] ?? '',
  );

  useEffect(() => {
    setGoalDraft(savedGoals[goalYear] ?? '');
  }, [goalYear, settings.projection?.netWorthGoals]);

  const goalDirty = String(goalDraft) !== String(savedGoals[goalYear] ?? '');

  const saveGoal = async () => {
    if (goalDraft === '' || !Number.isFinite(Number(goalDraft))) return;

    const netWorthGoals = {
      ...(settings.projection?.netWorthGoals || {}),
      [goalYear]: Number(goalDraft),
    };
    const projection = {
      ...(settings.projection || {}),
      netWorthGoals,
    };
    const ok = await run(() =>
      saveConfig('settings', { ...settings, projection }),
    ).catch(() => false);

    if (ok) toast(`Net worth goal for ${goalYear} saved`);
  };

  const inputs = useMemo(
    () => ({
      ...auto,
      expectedReturn: numOr(draft.expectedReturn, 7),
      homeAppreciation: numOr(draft.homeAppreciation, 3),
      cashReturn: numOr(draft.cashReturn, 0),
      inflation: numOr(draft.inflation, 3),
      monthlyInvestment: numOr(draft.monthlyInvestment, auto.autoInvestment),
      monthlyCash: numOr(draft.monthlyCash, 0),
    }),
    [auto, draft],
  );
  const years = Math.min(60, Math.max(1, numOr(draft.years, 10)));

  const nw = useMemo(() => {
    const past = core.series.map((s) => ({ month: s.month, actual: s.netWorth }));
    const future = netWorthProjection(core, inputs, years * 12).map((p) => ({ month: p.month, projected: p.netWorth, investments: p.investments }));
    if (past.length) {
      past[past.length - 1].projected = past[past.length - 1].actual;
      past[past.length - 1].investments = core.current.totals.investments;
    }
    return { rows: [...past, ...future], future };
  }, [core, inputs, years]);

  const t = core.current.totals;

  // Completed years use the December actual snapshot; the current year uses
  // the latest actual net worth, even when December has not arrived.
  const annualNetWorth = useMemo(() => {
    const actualByYear = {};
    core.series.forEach((point) => {
      if (point.month.endsWith('-12')) {
        actualByYear[point.month.slice(0, 4)] = point.netWorth;
      }
    });
    actualByYear[String(currentYear)] = t.netWorth;

    const yearsAvailable = [
      ...Object.keys(actualByYear),
      ...Object.keys(savedGoals),
    ].map(Number).filter(Number.isFinite);
    const firstYear = Math.min(currentYear, ...yearsAvailable);
    const lastYear = Math.max(currentYear, ...yearsAvailable);

    return Array.from({ length: lastYear - firstYear + 1 }, (_, i) => {
      const year = String(firstYear + i);
      return {
        year,
        actual: actualByYear[year],
        goal: savedGoals[year] === undefined ? undefined : Number(savedGoals[year]),
      };
    });
  }, [core.series, currentYear, t.netWorth, savedGoals]);

  const decIdx = nw.future.findIndex((p) => p.month.endsWith('-12'));
  const eoy = decIdx >= 0 ? nw.future[decIdx].projected : t.netWorth;
  const at = (n) => nw.future[Math.min(nw.future.length - 1, n * 12 - 1)]?.projected;
  const milestone = [250000, 500000, 1000000, 2000000, 5000000].find((m) => m > t.netWorth);
  const hit = milestone ? nw.future.find((p) => p.projected >= milestone) : null;

  const inv = useMemo(
    () => projectInvestments({ value: t.investments, contributed: t.contributed || 0, years, rate: inputs.expectedReturn, monthlyContribution: inputs.monthlyInvestment, startYear: Number(today.slice(0, 4)) }),
    [t.investments, t.contributed, years, inputs.expectedReturn, inputs.monthlyInvestment, today],
  );
  const invEnd = inv.rows[inv.rows.length - 1];
  const eoyCash = useMemo(
    () => endOfYearCashPosition({
      currentCash: t.cash,
      budgets: data.config.budgets,
      expenses: data.records.expenses,
      paychecks: data.records.paychecks,
      salary: data.records.salary,
      activity: data.records.activity,
      categories: data.config.categories,
      today,
    }),
    [t.cash, data.config.budgets, data.records, data.config.categories, today],
  );

  const save = async () => {
    const clean = {
      ...draft,
      years: years,
      expectedReturn: inputs.expectedReturn,
      homeAppreciation: inputs.homeAppreciation,
      cashReturn: inputs.cashReturn,
      inflation: inputs.inflation,
      monthlyInvestment: draft.monthlyInvestment === '' || draft.monthlyInvestment === null ? null : Number(draft.monthlyInvestment),
      monthlyCash: draft.monthlyCash === '' || draft.monthlyCash === null ? null : Number(draft.monthlyCash),
    };
    const ok = await run(() => saveConfig('settings', { ...settings, projection: clean })).catch(() => false);
    if (ok) toast('Assumptions saved');
  };

  return (
    <div className="stack">
      <Assumptions draft={draft} setDraft={setDraft} auto={auto} dirty={dirty} onSave={save} saving={saving} />

      <Card
        title="Annual net worth goals"
        subtitle="Set a target net worth for each year and track actual progress against your goals."
      >
        <div
          className="form-grid"
          style={{
            gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
            alignItems: 'end',
          }}
        >
          <Field label="Goal year">
            <select
              className="input"
              value={goalYear}
              onChange={(e) => setGoalYear(e.target.value)}
            >
              {Array.from({ length: 61 }, (_, i) => String(currentYear - 10 + i)).map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </Field>
          <Field label={`Net worth goal for ${goalYear}`}>
            <MoneyInput
              value={goalDraft}
              onChange={setGoalDraft}
              placeholder="Enter target net worth"
            />
          </Field>
        </div>
        <div className="form-actions" style={{ marginTop: 14 }}>
          <button
            className="btn primary"
            disabled={!goalDirty || saving || goalDraft === '' || !Number.isFinite(Number(goalDraft))}
            onClick={saveGoal}
          >
            {saving ? 'Saving…' : 'Save annual goal'}
          </button>
          {savedGoals[goalYear] !== undefined && (
            <span className="small muted">
              Saved goal: {dollars(savedGoals[goalYear])}
            </span>
          )}
        </div>
      </Card>

      <ChartCard
        title="Annual net worth: actual vs goal"
        subtitle="Completed years use December actual net worth; the current year uses today's net worth."
        legend={[
          { label: 'Actual net worth', color: 'var(--s1)', type: 'line' },
          { label: 'Annual goal', color: 'var(--s2)', type: 'line' },
        ]}
        table={{
          columns: [
            { key: 'year', label: 'Year' },
            { key: 'actual', label: 'Actual net worth', num: true, format: (v) => (v === undefined ? '—' : dollars(v)) },
            { key: 'goal', label: 'Goal', num: true, format: (v) => (v === undefined ? '—' : dollars(v)) },
            { key: 'difference', label: 'Above / below goal', num: true, format: (v) => (v === undefined ? '—' : signedDollars(v)) },
          ],
          rows: annualNetWorth.map((row) => ({
            ...row,
            difference: row.actual !== undefined && row.goal !== undefined
              ? row.actual - row.goal
              : undefined,
          })),
        }}
      >
        <TimeChart
          data={annualNetWorth}
          xKey="year"
          height={320}
          series={[
            { key: 'actual', label: 'Actual net worth', color: 'var(--s1)', area: true },
            { key: 'goal', label: 'Annual goal', color: 'var(--s2)' },
          ]}
        />
      </ChartCard>

      <Card
        title={`Estimated Dec 31, ${eoyCash.year} cash position`}
        subtitle="Assumes all remaining annual budget is spent and all remaining paychecks are received (reimbursements excluded)"
      >
        <div className="tiles">
          <Stat label="Current cash" value={dollars(eoyCash.currentCash)} />
          <Stat
            label="Unreceived income"
            value={signedDollars(eoyCash.unreceivedIncome)}
            sub={
              eoyCash.paycheckEst.remainingPaychecks > 0
                ? `${eoyCash.paycheckEst.remainingPaychecks} paycheck${eoyCash.paycheckEst.remainingPaychecks === 1 ? '' : 's'} × ${dollars(eoyCash.paycheckEst.perPaycheckNet)} min net`
                : 'No remaining paychecks in year'
            }
          />
          <Stat label="Remaining budget" value={signedDollars(-eoyCash.remainingBudget)} sub="Unspent categories (excl. reimbursements)" />
          <Stat label={`Est. Dec 31 cash`} value={dollars(eoyCash.estimatedCash)} sub={signedDollars(eoyCash.netChange)} delta={eoyCash.netChange} />
        </div>
      </Card>

      <div className="tiles">
        <Stat label="Net worth today" value={dollars(t.netWorth)} />
        <Stat label={`Dec 31 ${today.slice(0, 4)}`} value={dollars(eoy)} sub={signedDollars(eoy - t.netWorth)} />
        <Stat label="In 5 years" value={dollars(at(5))} />
        <Stat label={`In ${years} years`} value={dollars(at(years))} sub={`${dollars((at(years) || 0) / (1 + inputs.inflation / 100) ** years)} in today's dollars`} />
        {milestone && <Stat label={`Reach ${dollars(milestone)}`} value={hit ? monthLabelLong(hit.month) : `Beyond ${years} yrs`} />}
      </div>

      <ChartCard
        title="Net worth projection"
        subtitle={`${inputs.expectedReturn}% investment return, ${inputs.homeAppreciation}% home appreciation, ${dollars(inputs.monthlyInvestment)}/mo invested`}
        legend={[
          { label: 'Actual net worth', color: 'var(--s1)', type: 'line' },
          { label: 'Projected net worth', color: 'var(--s1)', type: 'dashed' },
          { label: 'Projected investments', color: 'var(--s2)', type: 'dashed' },
        ]}
        table={{
          columns: [
            { key: 'month', label: 'Month', format: monthLabelLong },
            { key: 'actual', label: 'Actual', num: true, format: (v) => (v === undefined ? '' : dollars(v)) },
            { key: 'projected', label: 'Projected', num: true, format: (v) => (v === undefined ? '' : dollars(v)) },
            { key: 'investments', label: 'Investments', num: true, format: (v) => (v === undefined ? '' : dollars(v)) },
          ],
          rows: nw.rows,
        }}
      >
        <TimeChart
          data={nw.rows}
          xKey="month"
          xFormat={(k) => monthLabel(k)}
          labelFormat={monthLabelLong}
          referenceX={core.endKey}
          referenceLabel="Today"
          height={320}
          series={[
            { key: 'actual', label: 'Actual', color: 'var(--s1)', area: true },
            { key: 'projected', label: 'Projected net worth', color: 'var(--s1)', dashed: true },
            { key: 'investments', label: 'Projected investments', color: 'var(--s2)', dashed: true },
          ]}
        />
      </ChartCard>

      <ChartCard
        title="Investment value projection"
        subtitle={`From ${dollars(t.investments)} today, adding ${dollars(inputs.monthlyInvestment)}/mo · ${inputs.expectedReturn - 2}% / ${inputs.expectedReturn}% / ${inputs.expectedReturn + 2}% returns`}
        legend={[
          { label: `High (${inputs.expectedReturn + 2}%)`, color: 'var(--s3)', type: 'line' },
          { label: `Expected (${inputs.expectedReturn}%)`, color: 'var(--s1)', type: 'line' },
          { label: `Low (${inputs.expectedReturn - 2}%)`, color: 'var(--s2)', type: 'line' },
          { label: 'Contributions only', color: 'var(--neutral-series)', type: 'dashed' },
        ]}
        table={{
          columns: [
            { key: 'year', label: 'Year' },
            { key: 'low', label: 'Low', num: true, format: dollars },
            { key: 'expected', label: 'Expected', num: true, format: dollars },
            { key: 'high', label: 'High', num: true, format: dollars },
            { key: 'contributed', label: 'Contributed', num: true, format: dollars },
          ],
          rows: inv.rows,
        }}
        footer={
          <p className="small muted" style={{ marginTop: 8 }}>
            In {years} years: {dollars(invEnd.low)} – {dollars(invEnd.high)} (expected {dollars(invEnd.expected)}), of which {dollars(invEnd.contributed)} is contributions.
            {t.investments ? ` Retirement accounts are ${pct(t.retirement / t.investments, 0)} of investments today.` : ''}
          </p>
        }
      >
        <TimeChart
          data={inv.rows}
          xKey="year"
          height={300}
          series={[
            { key: 'high', label: 'High', color: 'var(--s3)' },
            { key: 'expected', label: 'Expected', color: 'var(--s1)' },
            { key: 'low', label: 'Low', color: 'var(--s2)' },
            { key: 'contributed', label: 'Contributions only', color: 'var(--neutral-series)', dashed: true },
          ]}
        />
      </ChartCard>

      <Retirement core={core} inputs={inputs} />
    </div>
  );
}


function CashFlowPlan() {
  const { data, today, saveConfig } = useData();
  const toast = useToast();
  const { saving, run } = useSaving();
  const budgets = data.config.budgets || {};
  const years = Object.keys(budgets).filter((y) => budgets[y]).sort((a, b) => Number(a) - Number(b));
  const [year, setYear] = useState(years.includes(today.slice(0, 4)) ? today.slice(0, 4) : years[years.length - 1] || '');
  const [compare, setCompare] = useState(false);
  const savedInputs = data.config.settings.projection?.cashFlowInputs || {};
  const [monthlyPay, setMonthlyPay] = useState(() => savedInputs[year]?.monthlyPay || {});
  const [annualInterest, setAnnualInterest] = useState(() => savedInputs[year]?.annualInterest ?? Object.values(savedInputs[year]?.monthlyInterest || {}).reduce((sum, value) => sum + (Number(value) || 0), 0));
  const [annualRewards, setAnnualRewards] = useState(() => savedInputs[year]?.annualRewards ?? Object.values(savedInputs[year]?.monthlyRewards || {}).reduce((sum, value) => sum + (Number(value) || 0), 0));
  const [bonus, setBonus] = useState(() => savedInputs[year]?.bonus || { month: '12', amount: '' });
  useEffect(() => {
    const saved = data.config.settings.projection?.cashFlowInputs?.[year];
    setMonthlyPay(saved?.monthlyPay || {});
    setAnnualInterest(saved?.annualInterest ?? Object.values(saved?.monthlyInterest || {}).reduce((sum, value) => sum + (Number(value) || 0), 0));
    setAnnualRewards(saved?.annualRewards ?? Object.values(saved?.monthlyRewards || {}).reduce((sum, value) => sum + (Number(value) || 0), 0));
    setBonus(saved?.bonus || { month: '12', amount: '' });
  }, [year, data.config.settings.projection?.cashFlowInputs]);
  useEffect(() => {
    if (!years.includes(year) && years.length) setYear(years.includes(today.slice(0, 4)) ? today.slice(0, 4) : years[years.length - 1]);
  }, [year, years.join(','), today]);

  if (!year) return <Card title="Cash flow plan"><p className="muted">Create a budget to use the cash flow planner.</p></Card>;

  const budget = budgets[year] || {};
  const expenseItems = budget.items || [];
  const investmentItems = budget.investmentItems || [];
  const accountByName = new Map(data.config.accounts.map((a) => [String(a.name).toLowerCase(), a]));
  const core = computeCore(data, today);
  const starting = core.current.totals.cash || 0;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const afterTaxTypes = new Set(['brokerage', 'roth_ira']);
  const planned = months.map((label, i) => {
    const m = i + 1;
    const expense = expenseItems.reduce((sum, item) => sum + itemMonthAmount(item, m), 0);
    const investment = investmentItems.filter((item) => afterTaxTypes.has(item.accountType))
      .reduce((sum, item) => sum + (Number(item.annual) || 0) / 12, 0);
    const monthKey = `${year}-${String(m).padStart(2, '0')}`;
    const actualPay = data.records.paychecks.filter((p) => p.date?.startsWith(monthKey) && p.date <= today)
      .reduce((sum, p) => sum + paycheckTotals(p).net - paycheckTotals(p).reimbursements, 0);
    const actualExpense = data.records.expenses.filter((e) => e.date?.startsWith(monthKey) && e.date <= today)
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const actualInvestment = data.records.activity.filter((a) => a.date?.startsWith(monthKey) && a.date <= today &&
      /^(contribution|contributions)$/i.test(String(a.category || '').trim()) &&
      afterTaxTypes.has(accountByName.get(String(a.account).toLowerCase())?.type))
      .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
    // Annual estimates are spread evenly across the 12 monthly cash-flow rows.
    const interest = (Number(annualInterest) || 0) / 12;
    const rewards = (Number(annualRewards) || 0) / 12;
    const income = Number(monthlyPay[m] || 0) + (Number(bonus.month) === m ? (Number(bonus.amount) || 0) : 0) + interest + rewards;
    return { month: label, expense, investment, income, interest, rewards, actualPay, actualExpense, actualInvestment };
  });
  let running = starting;
  const rows = planned.map((r) => {
    const income = compare ? r.actualPay : r.income;
    const expense = compare ? r.actualExpense : r.expense;
    const investment = compare ? r.actualInvestment : r.investment;
    const start = running;
    running += income - expense - investment;
    return { ...r, start, end: running, net: income - expense - investment };
  });
  const total = rows.reduce((t, r) => ({ income: t.income + (compare ? r.actualPay : r.income), expense: t.expense + (compare ? r.actualExpense : r.expense), investment: t.investment + (compare ? r.actualInvestment : r.investment) }), { income: 0, expense: 0, investment: 0 });
  const money = (v) => dollars(v);
  const saveInputs = async () => {
    const settings = data.config.settings;
    const cashFlowInputs = { ...(settings.projection?.cashFlowInputs || {}), [year]: { monthlyPay, annualInterest, annualRewards, bonus } };
    const projection = { ...(settings.projection || {}), cashFlowInputs };
    const ok = await run(() => saveConfig('settings', { ...settings, projection })).catch(() => false);
    if (ok) toast(`Cash flow inputs for ${year} saved`);
  };
  return (
    <div className="stack">
      <Card title="Cash flow plan" subtitle="Paychecks, annual interest and annual card rewards are received first; annual estimates are spread evenly across each month. Budget expenses and after-tax investment contributions are then deducted. Inputs are saved per budget year.">
        <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', alignItems: 'end' }}>
          <Field label="Budget year">
            <select className="input" value={year} onChange={(e) => setYear(e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
          <Field label="Cash flow view">
            <Segmented value={compare ? 'actual' : 'estimate'} onChange={(v) => setCompare(v === 'actual')} options={[{ value: 'estimate', label: 'Estimate' }, { value: 'actual', label: 'Actual' }]} />
          </Field>
          <Field label="Bonus paycheck month">
            <select className="input" value={bonus.month} onChange={(e) => setBonus((b) => ({ ...b, month: e.target.value }))}>
              {months.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </Field>
          <Field label="Bonus paycheck amount">
            <MoneyInput value={bonus.amount} onChange={(v) => setBonus((b) => ({ ...b, amount: v }))} />
          </Field>
        </div>
        {!compare && <>
          <div className="cashflow-income-grid" style={{ marginTop: 16 }}>
            {months.map((m, i) => <Field key={m} label={`${m} expected net pay`}>
              <MoneyInput value={monthlyPay[i + 1] ?? ''} onChange={(v) => setMonthlyPay((p) => ({ ...p, [i + 1]: v }))} placeholder="0" />
            </Field>)}
          </div>
          <div className="form-grid" style={{ marginTop: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <Field label="Estimated annual interest earnings">
              <MoneyInput value={annualInterest} onChange={setAnnualInterest} placeholder="0" />
            </Field>
            <Field label="Estimated annual credit card rewards">
              <MoneyInput value={annualRewards} onChange={setAnnualRewards} placeholder="0" />
            </Field>
          </div>
          <p className="small muted" style={{ marginTop: 6 }}>Annual estimates are allocated evenly across the 12 monthly cash-flow rows.</p>
        </>}
        <div className="form-actions" style={{ marginTop: 14 }}>
          <button className="btn primary" onClick={saveInputs} disabled={saving}>
            {saving ? 'Saving…' : 'Save cash flow inputs'}
          </button>
          <span className="small muted">Saved per budget year and restored when you return to this tab.</span>
        </div>
        <div className="tiles" style={{ marginTop: 18 }}> 
          <Stat label="Starting cash balance" value={money(starting)} sub="Current checking, savings and cash accounts" />
          <Stat label={compare ? 'Actual net income' : 'Expected net income'} value={money(total.income)} />
          <Stat label="Expenses" value={money(total.expense)} />
          <Stat label="Brokerage + Roth IRA" value={money(total.investment)} sub="401(k) excluded" />
          <Stat label="Ending cash balance" value={money(rows[11].end)} sub={signedDollars(rows[11].end - starting)} delta={rows[11].end - starting} />
        </div>
      </Card>
      <Card title={`${year} monthly cash flow`} subtitle={compare ? 'Recorded transactions for the selected year; months without records remain at zero.' : 'Planned budget, manually entered take-home pay, and one-twelfth of annual interest and rewards estimates.'} flush>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Month</th><th className="num">Starting cash</th><th className="num">Income</th><th className="num">Interest</th><th className="num">Card rewards</th><th className="num">Expenses</th><th className="num">Investments</th><th className="num">Net change</th><th className="num">Ending cash</th></tr></thead>
            <tbody>{rows.map((r, i) => {
              const income = compare ? r.actualPay : r.income;
              const expense = compare ? r.actualExpense : r.expense;
              const investment = compare ? r.actualInvestment : r.investment;
              return <tr key={r.month}>
                <td><strong>{r.month}</strong></td><td className="num">{money(r.start)}</td><td className="num">{money(income)}</td><td className="num">{money(compare ? 0 : r.interest)}</td><td className="num">{money(compare ? 0 : r.rewards)}</td><td className="num">{money(expense)}</td><td className="num">{money(investment)}</td><td className="num">{signedDollars(income - expense - investment)}</td><td className="num"><strong>{money(r.end)}</strong></td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export default function Projections() {
  const [tab, setTab] = useState('projections');
  return (
    <div className="stack">
      <div className="tabs" role="tablist" aria-label="Projection views">
        <button className={`tab ${tab === 'projections' ? 'on' : ''}`} role="tab" aria-selected={tab === 'projections'} onClick={() => setTab('projections')}>Projections</button>
        <button className={`tab ${tab === 'cashflow' ? 'on' : ''}`} role="tab" aria-selected={tab === 'cashflow'} onClick={() => setTab('cashflow')}>Cash flow</button>
      </div>
      {tab === 'projections' ? <ProjectionForecast /> : <CashFlowPlan />}
    </div>
  );
}
