const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
async function request(method, url, body, { raw = false } = {}) {
  const opts = { method, headers: {} };
  if (body instanceof Blob || body instanceof ArrayBuffer) {
    opts.body = body;
    opts.headers['Content-Type'] = 'application/zip';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }
  const target = `${API_BASE}${url}`;
  let auth = '';
  try { auth = localStorage.getItem('mynance:server-auth') || ''; } catch {}
  if (auth) opts.headers.Authorization = `Basic ${auth}`;
  let res = await fetch(target, { ...opts, credentials: 'omit' });
  if (res.status === 401 && !auth && typeof window !== 'undefined') {
    const username = window.prompt('Mynance server username (cancel if no server password):');
    if (username !== null) {
      const password = window.prompt('Mynance server password:');
      if (password !== null) {
        auth = btoa(`${username}:${password}`);
        try { localStorage.setItem('mynance:server-auth', auth); } catch {}
        opts.headers.Authorization = `Basic ${auth}`;
        res = await fetch(target, { ...opts, credentials: 'omit' });
      }
    }
  }
  if (raw) return res;
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error || (typeof data === 'string' && data) || `Request failed (${res.status})`);
    err.details = data?.details;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body),
  put: (url, body) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
};
