import { useMemo, useState } from 'react';
import { useData, useToast } from '../store.jsx';
import { Card, Empty, Field, MoneyInput } from '../components/ui.jsx';
import { money } from '../lib/format.js';
import { IconPlus, IconTrash, IconEdit, IconSwap } from '../components/icons.jsx';

const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const addMonths = (key, n) => {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return monthKey(d);
};
const labelMonth = (key) => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1)
  .toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
const uid = () => `transfer-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

const blank = () => ({ id: '', name: '', from: '', to: '', amount: '', day: 1, startMonth: monthKey(new Date()), endMonth: '', active: true });

export default function AutomaticTransfers() {
  const { data, saveConfig } = useData();
  const toast = useToast();
  const accounts = data.config.accounts.filter((a) => !a.archived);
  const transfers = data.config.automaticTransfers || [];
  const [editing, setEditing] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState(blank);
  const [selectedMonth, setSelectedMonth] = useState(monthKey(new Date()));
  const [saving, setSaving] = useState(false);

  const months = useMemo(() => Array.from({ length: 12 }, (_, i) => addMonths(monthKey(new Date()), i)), []);
  const activeNames = new Set(accounts.map((a) => a.name.toLowerCase()));
  const monthTransfers = (key) => transfers.filter((t) => t.active && activeNames.has(t.from.toLowerCase()) && activeNames.has(t.to.toLowerCase()) && t.startMonth <= key && (!t.endMonth || t.endMonth >= key));
  const activeMonthTransfers = monthTransfers(selectedMonth);
  const total = activeMonthTransfers.reduce((sum, t) => sum + Number(t.amount || 0), 0);

  const openNew = () => {
    const first = accounts[0]?.name || '';
    setEditing(null);
    setFormOpen(true);
    setDraft({ ...blank(), from: first, to: accounts.find((a) => a.name !== first)?.name || '' });
  };
  const openEdit = (t) => { setEditing(t.id); setFormOpen(true); setDraft({ ...t }); };
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const item = { ...draft, id: editing || uid(), amount: Number(draft.amount), day: Number(draft.day) };
      const next = editing ? transfers.map((t) => t.id === editing ? item : t) : [...transfers, item];
      await saveConfig('automaticTransfers', next);
      setEditing(null);
      setFormOpen(false);
      toast(editing ? 'Transfer updated' : 'Automatic transfer added');
    } catch (err) { toast(err.message, 'error'); }
    finally { setSaving(false); }
  };
  const remove = async (id) => {
    try { await saveConfig('automaticTransfers', transfers.filter((t) => t.id !== id)); toast('Transfer removed'); }
    catch (err) { toast(err.message, 'error'); }
  };
  const toggle = async (t) => {
    try { await saveConfig('automaticTransfers', transfers.map((x) => x.id === t.id ? { ...x, active: !x.active } : x)); }
    catch (err) { toast(err.message, 'error'); }
  };

  const accountNames = accounts.filter((a) => ['roth_ira', 'checking', 'brokerage'].includes((a.type || '').toLowerCase())).map((a) => a.name);
  const routes = activeMonthTransfers.map((t) => ({ ...t, sourceIndex: Math.max(0, accountNames.indexOf(t.from)), targetIndex: Math.max(0, accountNames.indexOf(t.to)) }));
  const height = Math.max(150, accountNames.length * 74 + 24);
  const width = 760;

  return <div className="stack">
    <div className="page-intro">
      <p className="small ink-2">Schedule recurring transfers between your active accounts. Changes are saved with your Mynance data and included in automatic backups.</p>
      <button className="btn primary" onClick={openNew} disabled={accounts.length < 2}><IconPlus /> New transfer</button>
    </div>

    {formOpen ? (
      <Card title={editing ? 'Edit automatic transfer' : 'New automatic transfer'}>
        <form className="form" onSubmit={save}>
          <div className="form-grid">
            <Field label="Name"><input className="input" required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Monthly savings" /></Field>
            <Field label="Amount"><MoneyInput value={draft.amount} onChange={(v) => setDraft({ ...draft, amount: v })} /></Field>
            <Field label="From account"><select className="select" required value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })}>{accounts.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}</select></Field>
            <Field label="To account"><select className="select" required value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })}>{accounts.filter((a) => a.name !== draft.from).map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}</select></Field>
            <Field label="Day of month" hint="Uses the same day each month; capped at the 28th to work in every month."><input className="input" type="number" min="1" max="28" value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} /></Field>
            <Field label="Starts"><input className="input" type="month" required value={draft.startMonth} onChange={(e) => setDraft({ ...draft, startMonth: e.target.value })} /></Field>
            <Field label="Ends (optional)"><input className="input" type="month" value={draft.endMonth} onChange={(e) => setDraft({ ...draft, endMonth: e.target.value })} /></Field>
          </div>
          <div className="form-actions">
            <button className="btn primary" type="submit" disabled={saving || !draft.name.trim() || !draft.from || !draft.to || draft.from === draft.to || !(Number(draft.amount) > 0)}>{saving ? 'Saving…' : 'Save transfer'}</button>
            <button className="btn" type="button" onClick={() => { setEditing(null); setFormOpen(false); setDraft(blank()); }}>Cancel</button>
          </div>
        </form>
      </Card>
    ) : null}

    {accounts.length < 2 && <Card><Empty title="Add another active account">Automatic transfers need at least two active accounts. Add or restore accounts in Settings.</Empty></Card>}

    <Card title="Monthly money flow" subtitle="Select a month to see every scheduled movement and its direction.">
      <div className="month-strip">
        {months.map((m) => <button key={m} className={`month-chip ${m === selectedMonth ? 'selected' : ''}`} onClick={() => setSelectedMonth(m)}>{labelMonth(m)}</button>)}
      </div>
      <div className="flow-summary">
        <div><span className="stat-label">Scheduled outflows</span><strong>{money(total)}</strong></div>
        <div><span className="stat-label">Transfers this month</span><strong>{activeMonthTransfers.length}</strong></div>
      </div>
      {accountNames.length ? <div className="transfer-visual" role="img" aria-label={`Money flow for ${labelMonth(selectedMonth)}`}>
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMin meet">
          {accountNames.map((name, i) => <g key={name}>
            <rect x="12" y={12 + i * 74} width="180" height="48" rx="10" className="flow-node" />
            <text x="26" y={41 + i * 74} className="flow-label">{name}</text>
            <rect x="568" y={12 + i * 74} width="180" height="48" rx="10" className="flow-node" />
            <text x="582" y={41 + i * 74} className="flow-label">{name}</text>
          </g>)}
          {routes.map((t, i) => {
            const y1 = 36 + t.sourceIndex * 74, y2 = 36 + t.targetIndex * 74;
            const x1 = 192, x2 = 568, mid = (x1 + x2) / 2;
            const bend = Math.max(20, Math.abs(y2 - y1) * .34);
            const path = `M ${x1} ${y1} C ${mid} ${y1 + (y2 > y1 ? bend : -bend)}, ${mid} ${y2 - (y2 > y1 ? bend : -bend)}, ${x2} ${y2}`;
            return <g key={t.id}>
              <path d={path} className="flow-line" />
              <path d={`M ${x2 - 10} ${y2 - 6} L ${x2} ${y2} L ${x2 - 10} ${y2 + 6}`} className="flow-arrow" />
              <rect x={330} y={(y1 + y2) / 2 - 18 + (i % 2) * 25} width="150" height="34" rx="17" className="flow-tag" />
              <text x={405} y={(y1 + y2) / 2 + 4 + (i % 2) * 25} textAnchor="middle" className="flow-amount">{money(t.amount)}</text>
            </g>;
          })}
          {routes.length === 0 && <text x="230" y="48" className="flow-empty">No transfers scheduled for {labelMonth(selectedMonth)}</text>}
        </svg>
      </div> : <Empty title="No active accounts yet">Add accounts in Settings to configure money movement.</Empty>}
      <div className="flow-legend"><span><i className="flow-dot" /> Money moves from left to right</span><span>Amounts are planned, not executed by Mynance.</span></div>
      {activeMonthTransfers.length > 0 && <div className="flow-list">
        {activeMonthTransfers.map((t) => <div className="flow-list-row" key={t.id}><span><strong>{t.from}</strong><span className="flow-chevron"> → </span><strong>{t.to}</strong><small>{t.name} · day {t.day}</small></span><b>{money(t.amount)}</b></div>)}
      </div>}
    </Card>

    <Card title="Configured transfers" subtitle={`${transfers.length} saved rule${transfers.length === 1 ? '' : 's'}`}>
      {transfers.length === 0 ? <Empty title="No automatic transfers configured">Create a rule to see how money will move from account to account each month.</Empty> :
        <div className="table-wrap"><table className="table"><thead><tr><th>Transfer</th><th>Route</th><th>Amount</th><th>Schedule</th><th>Status</th><th /></tr></thead><tbody>
          {transfers.map((t) => {
            const available = activeNames.has(t.from.toLowerCase()) && activeNames.has(t.to.toLowerCase());
            return <tr key={t.id}><td><strong>{t.name}</strong></td><td>{t.from} → {t.to}</td><td className="tabular">{money(t.amount)}</td><td>Day {t.day} · {labelMonth(t.startMonth)}{t.endMonth ? ` – ${labelMonth(t.endMonth)}` : ' onward'}</td><td><button className={`status-toggle ${t.active && available ? 'on' : ''}`} disabled={!available} onClick={() => toggle(t)}>{available ? (t.active ? 'Active' : 'Paused') : 'Account unavailable'}</button></td><td><div className="row"><button className="btn ghost icon sm" disabled={!available} onClick={() => openEdit(t)} aria-label={`Edit ${t.name}`}><IconEdit /></button><button className="btn ghost icon sm" onClick={() => remove(t.id)} aria-label={`Delete ${t.name}`}><IconTrash /></button></div></td></tr>;
          })}
        </tbody></table></div>}
    </Card>
  </div>;
}
