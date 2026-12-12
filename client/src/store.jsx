import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { setLocale } from './lib/format.js';
import { todayISO } from './lib/dates.js';
import { readOffline, writeOffline } from './lib/offline.js';

const DataContext = createContext(null);
const ToastContext = createContext(() => {});

function sortByDate(list) {
  return list
    .map((r, i) => [r, i])
    .sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]))
    .map(([r]) => r);
}

const CACHE_KEY = 'data';
const QUEUE_KEY = 'queue';
const localId = () => `iphone-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;

export function DataProvider({ children }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [today, setToday] = useState(todayISO());
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const loading = useRef(false);
  const queueRef = useRef([]);

  const persist = useCallback((next) => {
    setData(next);
    if (next) writeOffline(CACHE_KEY, next);
  }, []);
  const enqueue = useCallback((change) => {
    queueRef.current = [...queueRef.current, change];
    writeOffline(QUEUE_KEY, queueRef.current);
    setPendingCount(queueRef.current.length);
  }, []);

  const load = useCallback(async () => {
    if (loading.current) return;
    if (queueRef.current.length) { setError(null); return; }
    loading.current = true;
    try {
      const next = await api.get('/api/data');
      setLocale(next.config.settings);
      persist(next);
      setError(null);
    } catch (err) {
      setError(err);
      const cached = await readOffline(CACHE_KEY, null); if (cached) { setLocale(cached.config.settings); setData(cached); } else throw err;
    } finally { loading.current = false; }
  }, [persist]);

  const sync = useCallback(async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const changes = queueRef.current;
      const result = await api.post('/api/sync', { changes });
      queueRef.current = [];
      writeOffline(QUEUE_KEY, []);
      setPendingCount(0);
      setLocale(result.config.settings);
      persist(result);
      setError(null);
      return { applied: result.applied };
    } catch (err) {
      setError(err);
      throw err;
    } finally { setSyncing(false); }
  }, [persist, syncing]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [cached, queued] = await Promise.all([readOffline(CACHE_KEY, null), readOffline(QUEUE_KEY, [])]);
      if (cancelled) return;
      queueRef.current = queued || [];
      setPendingCount(queueRef.current.length);
      if (cached) { setLocale(cached.config.settings); setData(cached); }
      if (!queueRef.current.length) load().catch(() => {});
    })();
    
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setToday(todayISO());
        if (queueRef.current.length === 0) load().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  const actions = useMemo(() => {
    const patchRecords = (collection, fn) => setData((d) => {
      const next = { ...d, records: { ...d.records, [collection]: fn(d.records[collection]) } };
      writeOffline(CACHE_KEY, next);
      return next;
    });
    const saveOffline = (change) => enqueue(change);
    return {
      reload: load, sync,
      async create(collection, rec) {
        const local = { ...rec, id: localId() };
        try {
          if (queueRef.current.length) throw new Error('Pending local changes');
          const saved = await api.post(`/api/records/${collection}`, rec);
          patchRecords(collection, (list) => sortByDate([...list, saved]));
          return saved;
        } catch (err) {
          if (err.status) throw err;
          patchRecords(collection, (list) => sortByDate([...list, local]));
          saveOffline({ type: 'record', collection, action: 'upsert', id: local.id, record: local });
          return local;
        }
      },
      async update(collection, id, rec) {
        const updated = { ...rec, id };
        try {
          if (queueRef.current.length) throw new Error('Pending local changes');
          const saved = await api.put(`/api/records/${collection}/${id}`, rec);
          patchRecords(collection, (list) => sortByDate(list.map((r) => r.id === id ? saved : r)));
          return saved;
        } catch (err) {
          if (err.status) throw err;
          patchRecords(collection, (list) => sortByDate(list.map((r) => r.id === id ? updated : r)));
          saveOffline({ type: 'record', collection, action: 'upsert', id, record: updated });
          return updated;
        }
      },
      async remove(collection, id) {
        try { if (queueRef.current.length) throw new Error('Pending local changes'); await api.del(`/api/records/${collection}/${id}`); }
        catch (err) { if (err.status) throw err; saveOffline({ type: 'record', collection, action: 'delete', id }); }
        patchRecords(collection, (list) => list.filter((r) => r.id !== id));
      },
      async saveBalances(records) {
        try {
          if (queueRef.current.length) throw new Error('Pending local changes');
          const res = await api.post('/api/records/balances/batch', { records });
          const byId = new Map(res.records.map((r) => [r.id, r]));
          patchRecords('balances', (list) => sortByDate([...list.filter((r) => !byId.has(r.id)), ...res.records]));
          return res.records;
        } catch (err) {
          if (err.status) throw err;
          const saved = records.map((r) => ({ ...r, id: r.id || localId() }));
          patchRecords('balances', (list) => sortByDate([...list, ...saved]));
          saved.forEach((r) => saveOffline({ type: 'record', collection: 'balances', action: 'upsert', id: r.id, record: r }));
          return saved;
        }
      },
      async saveConfig(name, value) {
        try {
          if (queueRef.current.length) throw new Error('Pending local changes');
          const saved = await api.put(`/api/config/${name}`, value);
          if (name === 'settings') setLocale(saved);
          setData((d) => { const next = { ...d, config: { ...d.config, [name]: saved } }; writeOffline(CACHE_KEY, next); return next; });
          return saved;
        } catch (err) {
          if (err.status) throw err;
          saveOffline({ type: 'config', name, value });
          setData((d) => { const next = { ...d, config: { ...d.config, [name]: value } }; writeOffline(CACHE_KEY, next); return next; });
          return value;
        }
      },
      async rename(body) {
        const res = await api.post('/api/rename', body);
        setData((d) => { const next = { ...d, config: res.config, records: res.records }; writeOffline(CACHE_KEY, next); return next; });
        return res;
      },
    };
  }, [load, sync, enqueue]);

  const value = useMemo(() => ({ data, error, today, pendingCount, syncing, ...actions }), [data, error, today, pendingCount, syncing, actions]);
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  return useContext(DataContext);
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const toast = useCallback((message, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 5000 : 2500);
  }, []);
  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

// ---- tiny hash router ----
function parseHash() {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = h.split('?');
  return { page: path || 'dashboard', params: Object.fromEntries(new URLSearchParams(query)) };
}

export function useRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(page, params) {
  const q = params ? `?${new URLSearchParams(params)}` : '';
  window.location.hash = `/${page}${q}`;
}

// localStorage helpers (per-browser conveniences only; never data of record)
export function usePref(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(`mynance:${key}`);
      return raw === null ? initial : JSON.parse(raw);
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v) => {
      setValue((prev) => {
        const next = typeof v === 'function' ? v(prev) : v;
        try {
          localStorage.setItem(`mynance:${key}`, JSON.stringify(next));
        } catch {
          /* storage unavailable */
        }
        return next;
      });
    },
    [key],
  );
  return [value, set];
}
