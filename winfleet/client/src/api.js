// Client de l'API WinFleet.
const CLE = 'winfleet.token';

export const session = {
  get token() {
    try { return sessionStorage.getItem(CLE); } catch { return null; }
  },
  set token(v) {
    try { v ? sessionStorage.setItem(CLE, v) : sessionStorage.removeItem(CLE); } catch { /* stockage indisponible */ }
  },
};

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api(method, path, body, { brut = false, headers = {} } = {}) {
  const h = { ...headers };
  if (session.token) h.authorization = `Bearer ${session.token}`;
  if (body !== undefined && !brut) h['content-type'] = 'application/json';
  const res = await fetch(path, { method, headers: h, body: body === undefined ? undefined : brut ? body : JSON.stringify(body) });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/connexion') window.dispatchEvent(new CustomEvent('winfleet:401', { detail: data.code }));
    throw new ApiError(res.status, data.error || `Erreur ${res.status}`, data.code);
  }
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b ?? {});
export const put = (p, b) => api('PUT', p, b);
export const del = (p) => api('DELETE', p);

export function envoyerFichier(file, chemin = '/api/rh/fichiers') {
  return api('POST', chemin, file, {
    brut: true, headers: { 'content-type': file.type || 'application/octet-stream', 'x-nom-fichier': encodeURIComponent(file.name) },
  });
}

export const fmtDate = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
export const qs = (o) => {
  const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null));
  const s = p.toString();
  return s ? `?${s}` : '';
};
