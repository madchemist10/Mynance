import { useMemo, useState } from 'react';
import { useData, useToast, usePref } from '../store.jsx';
import { useForms } from '../App.jsx';
import { Card, Select, Empty, Stat, Field, MoneyInput, useSaving } from '../components/ui.jsx';
import { IconPlus, IconDownload, IconSearch } from '../components/icons.jsx';
import { money, dollars } from '../lib/format.js';
import { monthKey, monthLabelLong, formatDate, addMonthKey, monthEnd } from '../lib/dates.js';
import { paymentMethodOptions, subcategoryOptions, expenseCategoryOptions } from '../lib/options.js';

const lower = (s) => String(s ?? '').toLowerCase();

export function periodRange(period, today) {
  const y = today.slice(0, 4);
  const thisMonth = monthKey(today);
  switch (period) {
    case 'month':
      return [`${thisMonth}-01`, monthEnd(thisMonth)];
    case 'last-month': {
      const k = addMonthKey(thisMonth, -1);
      return [`${k}-01`, monthEnd(k)];
    }
    case 'ytd':
      return [`${y}-01-01`, `${y}-12-31`];
    case '12m':
      return [`${addMonthKey(thisMonth, -11)}-01`, monthEnd(thisMonth)];
    case 'all':
      return [null, null];
    default:
      if (/^\d{4}-\d{2}$/.test(period)) return [`${period}-01`, monthEnd(period)];
      if (/^\d{4}$/.test(period)) return [`${period}-01-01`, `${period}-12-31`];
      return [null, null];
  }
}

export function periodOptions(records) {
  const years = [...new Set(records.map((r) => r.date?.slice(0, 4)).filter(Boolean))].sort().reverse();
  const months = [...new Set(records.map((r) => r.date?.slice(0, 7)).filter(Boolean))].sort().reverse();
  return [
    { value: 'month', label: 'This month' },
    { value: 'last-month', label: 'Last month' },
    { value: 'ytd', label: 'Year to date' },
    { value: '12m', label: 'Last 12 months' },
    { value: 'all', label: 'All time' },
    ...years.map((y) => ({ value: y, label: y })),
    ...months.map((m) => ({ value: m, label: monthLabelLong(m) })),
  ];
}

const PAGE = 150;

const MONTHS = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1).padStart(2, '0'), label: new Date(2000, i, 1).toLocaleString('en-US', { month: 'long' }) }));

function ExpensePresets({ data, today, saveConfig, create }) {
  const toast = useToast();
  const { saving, error, setError, run } = useSaving();
  const presets = data.config.expensePresets || {};
  const currentYear = Number(today.slice(0, 4));
  const [month, setMonth] = useState(today.slice(5, 7));
  const [year, setYear] = useState(String(currentYear));
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [editing, setEditing] = useState(-1);
  const [form, setForm] = useState({ amount: '', vendor: '', payment_method: '', category: '', subcategory: '', notes: '', day: 1 });
  const items = presets[month]?.items || [];
  const methods = paymentMethodOptions(data.config).flatMap((g) => g.options);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const reset = () => { setForm({ amount: '', vendor: '', payment_method: '', category: '', subcategory: '', notes: '', day: 1 }); setEditing(-1); };
  const saveItem = async (e) => {
    e.preventDefault();
    if (form.amount === '' || !form.vendor.trim() || !form.payment_method || !form.category) return setError('Amount, vendor, payment method and category are required.');
    const next = items.slice();
    const item = { ...form, amount: Number(form.amount), day: Number(form.day) || 1 };
    if (editing >= 0) next[editing] = item; else next.push(item);
    const ok = await run(() => saveConfig('expensePresets', { ...presets, [month]: { items: next } })).catch(() => false);
    if (ok) { toast('Monthly preset saved'); reset(); }
  };
  const removeItem = async (index) => {
    const next = items.filter((_, i) => i !== index);
    await saveConfig('expensePresets', { ...presets, [month]: { items: next } });
    toast('Preset entry removed');
  };
  const createTransactions = async () => {
    if (!items.length) return setError('Add at least one expense to this month’s preset.');
    const ok = await run(async () => {
      for (const item of items) {
        const lastDay = new Date(Number(year), Number(month), 0).getDate();
        const day = Math.min(item.day || 1, lastDay);
        const date = `${year}-${month}-${String(day).padStart(2, '0')}`;
        if (date <= today) throw new Error(`The ${MONTHS[Number(month)-1].label} ${year} preset includes a date that is not in the future. Choose a future month/year to create pending transactions.`);
        await create('expenses', { date, amount: item.amount, vendor: item.vendor, payment_method: item.payment_method, category: item.category, subcategory: item.subcategory || '', notes: item.notes || '' });
      }
      return true;
    }).catch(() => false);
    if (ok) toast(`Created ${items.length} expense${items.length === 1 ? '' : 's'} for ${MONTHS[Number(month)-1].label} ${year}`);
  };
  const filtered = items.filter((x) => (!category || lower(x.category) === lower(category)) && (!subcategory || lower(x.subcategory) === lower(subcategory)));
  const total = filtered.reduce((sum, x) => sum + Number(x.amount || 0), 0);
  const subs = form.category ? subcategoryOptions(data.config, form.category) : [];
  return <div className="stack">
    <div className="filter-bar">
      <Select small value={month} onChange={(v) => { setMonth(v); reset(); }} options={MONTHS} aria-label="Preset month" />
      <Select small value={year} onChange={setYear} options={[{ value: String(currentYear), label: String(currentYear) }, { value: String(currentYear + 1), label: String(currentYear + 1) }]} aria-label="Target year" />
      <Select small value={category} onChange={(v) => { setCategory(v); setSubcategory(''); }} options={data.config.categories.expense.filter((c) => !c.archived).map((c) => ({ value: c.name, label: c.name }))} placeholder="All categories" />
      <Select small value={subcategory} onChange={setSubcategory} options={category ? subcategoryOptions(data.config, category) : []} placeholder="All subcategories" disabled={!category} />
      <span className="spacer" />
      <button className="btn primary sm" onClick={createTransactions} disabled={!items.length || saving}>Create pending transactions</button>
    </div>
    <div className="tiles"><Stat label="Preset total" value={dollars(total)} sub={`${filtered.length} entries · ${MONTHS[Number(month)-1].label}`} /></div>
    <Card title={`${MONTHS[Number(month)-1].label} preset`} subtitle="One preset per calendar month. Entries are reusable for any selected year.">
      {filtered.length ? filtered.map((item) => {
        const index = items.indexOf(item);
        return <div className="list-item" key={`${item.vendor}-${index}`}><div className="grow"><div className="title">{item.vendor}</div><div className="sub">{item.category}{item.subcategory ? ` › ${item.subcategory}` : ''} · {item.payment_method} · Day {item.day}{item.notes ? ` · ${item.notes}` : ''}</div></div><strong className="amount">{money(item.amount)}</strong><button className="btn sm" onClick={() => { setEditing(index); setForm({ ...item }); }}>Edit</button><button className="btn sm danger" onClick={() => removeItem(index)}>Delete</button></div>;
      }) : <Empty title="No preset entries" >Add recurring expenses below to build this month’s preset.</Empty>}
      <form className="form" onSubmit={saveItem}>
        <h3>{editing >= 0 ? 'Edit preset entry' : 'Add preset entry'}</h3>
        <div className="form-grid">
          <Field label="Amount"><MoneyInput value={form.amount} onChange={(v) => set('amount', v)} allowNegative /></Field>
          <Field label="Vendor"><input className="input" value={form.vendor} onChange={(e) => set('vendor', e.target.value)} /></Field>
          <Field label="Category"><Select value={form.category} onChange={(v) => setForm((f) => ({ ...f, category: v, subcategory: '' }))} options={expenseCategoryOptions(data.config)} placeholder="Choose…" /></Field>
          <Field label="Subcategory"><Select value={form.subcategory} onChange={(v) => set('subcategory', v)} options={subs} placeholder="Choose…" disabled={!subs.length} /></Field>
          <Field label="Payment method"><Select value={form.payment_method} onChange={(v) => set('payment_method', v)} options={methods} placeholder="Choose…" /></Field>
          <Field label="Day of month"><input className="input" type="number" min="1" max="31" value={form.day} onChange={(e) => set('day', e.target.value)} /></Field>
          <Field label="Notes" className="full"><input className="input" value={form.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="form-actions"><button className="btn primary" type="submit" disabled={saving}>{editing >= 0 ? 'Save entry' : 'Add entry'}</button>{editing >= 0 && <button className="btn" type="button" onClick={reset}>Cancel edit</button>}</div>
      </form>
    </Card>
  </div>;
}


export default function Expenses() {
  const { data, today, saveConfig, create } = useData();
  const openForm = useForms();
  const [period, setPeriod] = usePref('expenses.period', 'month');
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [method, setMethod] = useState('');
  const [q, setQ] = useState('');
  const [showPending, setShowPending] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [tab, setTab] = useState('expenses');

  const [start, end] = periodRange(period, today);
  const filtered = useMemo(() => {
    const query = lower(q.trim());
    return data.records.expenses
      .filter((a) => showPending || a.date <= today)
      .filter((e) => (!start || e.date >= start) && (!end || e.date <= end))
      .filter((e) => !category || lower(e.category) === lower(category))
      .filter((e) => !subcategory || lower(e.subcategory) === lower(subcategory))
      .filter((e) => !method || lower(e.payment_method) === lower(method))
      .filter((e) => !query || [e.vendor, e.notes, e.category, e.subcategory, e.payment_method].some((v) => lower(v).includes(query)) || String(e.amount).includes(query))
      .slice()
      .reverse();
  }, [data.records.expenses, start, end, category, subcategory, showPending, method, q]);

  const reimbursementCats = new Set(data.config.categories.expense.filter((c) => c.excludeFromReimbursements).map((c) => lower(c.name)));
  const counted = filtered.filter((e) => e.date <= today && !reimbursementCats.has(lower(e.category)));
  const total = counted.reduce((s, e) => s + (e.amount || 0), 0);
  const byCat = useMemo(() => {
    const m = new Map();
    for (const e of counted) m.set(e.category, (m.get(e.category) || 0) + (e.amount || 0));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [filtered, today, data.config.categories.expense]);

  const groups = useMemo(() => {
    const out = [];
    for (const e of filtered.slice(0, limit)) {
      const k = monthKey(e.date);
      let g = out[out.length - 1];
      if (!g || g.key !== k) {
        g = { key: k, items: [], total: 0 };
        out.push(g);
      }
      g.items.push(e);
    }
    const totals = new Map();
    for (const e of counted) totals.set(monthKey(e.date), (totals.get(monthKey(e.date)) || 0) + (e.amount || 0));
    for (const g of out) g.total = totals.get(g.key);
    return out;
  }, [filtered, limit, counted]);

  const cats = data.config.categories.expense.filter((c) => !c.archived || lower(c.name) === lower(category)).map((c) => ({ value: c.name, label: c.name }));
  const subs = category ? subcategoryOptions(data.config, category) : [];
  const methods = paymentMethodOptions(data.config).flatMap((group) => group.options).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="stack">
      <div className="tabs" role="tablist"><button className={`tab ${tab === 'expenses' ? 'on' : ''}`} onClick={() => setTab('expenses')}>Expenses</button><button className={`tab ${tab === 'presets' ? 'on' : ''}`} onClick={() => setTab('presets')}>Monthly presets</button></div>
      {tab === 'presets' ? <ExpensePresets data={data} today={today} saveConfig={saveConfig} create={create} /> : <>
      <div className="filter-bar">
        <Select small value={period} onChange={(v) => { setPeriod(v); setLimit(PAGE); }} options={periodOptions(data.records.expenses)} aria-label="Period" style={{ width: 'auto' }} />
        <Select small value={category} onChange={(v) => { setCategory(v); setSubcategory(''); }} options={cats} placeholder="All categories" aria-label="Category" style={{ width: 'auto' }} />
        <Select small value={subcategory} onChange={setSubcategory} options={subs} placeholder="All subcategories" aria-label="Subcategory" disabled={!category || subs.length === 0} style={{ width: 'auto' }} />
        <Select small value={method} onChange={setMethod} options={methods} placeholder="All payment methods" aria-label="Payment method" style={{ width: 'auto' }} />
        <div className="input-prefix" style={{ flex: '1 1 180px', maxWidth: 320 }}>
          <span style={{ display: 'flex' }}>
            <IconSearch width={15} height={15} />
          </span>
          <input className="input sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vendor, notes…" aria-label="Search" />
        </div>
        <span className="spacer" />
        <button
          className={`btn sm ${showPending ? 'primary' : 'ghost'}`}
          onClick={() => setShowPending((v) => !v)}
          aria-pressed={showPending}
        >
          {showPending ? 'Hide pending' : 'Show pending'}
        </button>
        <a className="btn sm ghost" href="/api/export/expenses.csv" download>
          <IconDownload /> CSV
        </a>
        <button className="btn primary sm" onClick={() => openForm('expense')}>
          <IconPlus /> Add expense
        </button>
      </div>

      <div className="tiles">
        <Stat label="Total" value={dollars(total)} sub={`${filtered.length} expense${filtered.length === 1 ? '' : 's'}`} />
        {byCat.slice(0, 3).map(([name, v]) => (
          <Stat key={name} label={name} value={dollars(v)} sub={total ? `${((v / total) * 100).toFixed(0)}% of total` : ''} onClick={() => { setCategory(name); setSubcategory(''); }} />
        ))}
      </div>

      <Card flush>
        {filtered.length === 0 ? (
          <Empty title="No expenses here" action={<button className="btn primary" onClick={() => openForm('expense')}>Add an expense</button>}>
            {data.records.expenses.length ? 'Try a different period or filter.' : 'Log your first expense to start tracking spending.'}
          </Empty>
        ) : (
          <div style={{ padding: '0 20px 8px' }}>
            {groups.map((g) => (
              <div key={g.key}>
                <div className="list-group-head">
                  <span>{monthLabelLong(g.key)}</span>
                  <span className="tabular">{g.total === undefined ? '—' : money(g.total)}</span>
                </div>
                {g.items.map((e) => (
                  <div className="list-item clickable" key={e.id} onClick={() => openForm('expense', e)} role="button" tabIndex={0} onKeyDown={(ev) => ev.key === 'Enter' && openForm('expense', e)}>
                    <div className="grow">
                      <div className="title">{e.vendor} {e.date > today && <span className="badge warn">Pending</span>} {reimbursementCats.has(lower(e.category)) && <span className="badge">Reimbursement</span>}</div>
                      <div className="sub">
                        {formatDate(e.date, { year: false })} · {e.category}{e.date > today ? ' · PENDING' : ''}
                        {e.subcategory ? ` › ${e.subcategory}` : ''} · {e.payment_method}
                        {e.notes ? ` · ${e.notes}` : ''}
                      </div>
                    </div>
                    <div className={`amount ${e.amount < 0 ? 'good' : ''}`}>{money(e.amount)}</div>
                  </div>
                ))}
              </div>
            ))}
            {filtered.length > limit && (
              <div style={{ padding: 12, textAlign: 'center' }}>
                <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
                  Show more ({filtered.length - limit} left)
                </button>
              </div>
            )}
          </div>
        )}
      </Card>
      </>}
    </div>
  );
}
