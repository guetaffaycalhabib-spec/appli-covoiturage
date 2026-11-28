import { Link, useSearchParams } from 'react-router-dom';
import { qs } from '../api.js';
import { Chargement, D, Erreur, Jours } from '../components/ui.jsx';
import { useApp } from '../contexte.js';
import { useApi } from '../hooks.js';

export default function Echeances() {
  const { refs } = useApp();
  const [params, setParams] = useSearchParams();
  const f = Object.fromEntries(['site_id', 'poste_id', 'type', 'statut', 'horizon'].map((k) => [k, params.get(k) || '']));
  if (!f.horizon) f.horizon = '60';
  const { data, erreur, chargement } = useApi(`/api/rh/echeances${qs(f)}`);
  const set = (k, v) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setParams(p); };
  const nom = (l, id) => l.find((x) => x.id === id)?.nom || '—';

  return (
    <>
      <h1>Échéances</h1>
      <div className="filtres">
        <select value={f.site_id} onChange={(e) => set('site_id', e.target.value)} aria-label="Site">
          <option value="">Tous les sites</option>
          {refs.sites.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
        </select>
        <select value={f.poste_id} onChange={(e) => set('poste_id', e.target.value)} aria-label="Poste">
          <option value="">Tous les postes</option>
          {refs.postes.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
        </select>
        <select value={f.type} onChange={(e) => set('type', e.target.value)} aria-label="Type">
          <option value="">Tous les types</option>
          {Object.entries(refs.echeances).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select value={f.statut} onChange={(e) => set('statut', e.target.value)} aria-label="Statut">
          <option value="">Tous statuts</option>
          <option value="autorise">Autorisés</option>
          <option value="maintien_droits">Maintien des droits</option>
          <option value="bloque">Bloqués</option>
        </select>
        <select value={f.horizon} onChange={(e) => set('horizon', e.target.value)} aria-label="Horizon">
          {[30, 60, 90, 180, 365].map((n) => <option key={n} value={n}>{n} prochains jours</option>)}
        </select>
      </div>
      <Erreur erreur={erreur} />
      {chargement && !data ? <Chargement /> : (
        <div className="panneau">
          <table>
            <thead><tr><th>Date</th><th>Délai</th><th>Salarié</th><th>Site</th><th>Poste</th><th>Échéance</th><th>Effet</th></tr></thead>
            <tbody>
              {data.map((e) => (
                <tr key={e.cle}>
                  <td>{D(e.date)}</td><td><Jours jours={e.jours} /></td>
                  <td><Link to={`/salaries/${e.salarie_id}`}>{e.salarie}</Link></td>
                  <td>{nom(refs.sites, e.site_id)}</td><td>{nom(refs.postes, e.poste_id)}</td>
                  <td>{e.libelle}</td><td className="muted">{e.effet}</td>
                </tr>
              ))}
              {!data.length && <tr><td colSpan={7} className="muted">Aucune échéance.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
