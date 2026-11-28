import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { post, qs } from '../api.js';
import { BadgeConformite, Chargement, D, Erreur, Formulaire, Modal } from '../components/ui.jsx';
import { peut, useApp } from '../contexte.js';
import { useApi } from '../hooks.js';
import { champsSalarie, versSalarie } from './champs.js';

export default function Salaries() {
  const { user, refs } = useApp();
  const [params, setParams] = useSearchParams();
  const filtres = Object.fromEntries(['site_id', 'poste_id', 'statut', 'conformite'].map((k) => [k, params.get(k) || '']));
  const { data, erreur, chargement, recharger } = useApi(`/api/rh/salaries${qs(filtres)}`);
  const [creation, setCreation] = useState(false);
  const [recherche, setRecherche] = useState('');
  const nav = useNavigate();
  const nom = (liste, id) => liste.find((x) => x.id === id)?.nom || '—';
  const setFiltre = (k, v) => { const p = new URLSearchParams(params); v ? p.set(k, v) : p.delete(k); setParams(p); };
  const lignes = (data || []).filter((s) => `${s.nom} ${s.prenom} ${s.matricule}`.toLowerCase().includes(recherche.toLowerCase()));

  return (
    <>
      <div className="titre-page">
        <h1>Salariés</h1>
        {peut(user, 'dossiers', 'ecriture') && <button type="button" onClick={() => setCreation(true)}>+ Nouveau salarié</button>}
      </div>
      <div className="filtres">
        <input type="search" placeholder="Rechercher (nom, matricule)" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        <select value={filtres.site_id} onChange={(e) => setFiltre('site_id', e.target.value)} aria-label="Site">
          <option value="">Tous les sites</option>
          {refs.sites.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
        </select>
        <select value={filtres.poste_id} onChange={(e) => setFiltre('poste_id', e.target.value)} aria-label="Poste">
          <option value="">Tous les postes</option>
          {refs.postes.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
        </select>
        <select value={filtres.conformite} onChange={(e) => setFiltre('conformite', e.target.value)} aria-label="Conformité">
          <option value="">Toutes situations</option>
          <option value="autorise">Autorisés</option>
          <option value="maintien_droits">Maintien des droits</option>
          <option value="bloque">Bloqués</option>
        </select>
        <select value={filtres.statut} onChange={(e) => setFiltre('statut', e.target.value)} aria-label="Statut">
          <option value="">Présents (hors sortis)</option>
          <option value="actif">Actifs</option>
          <option value="essai">En période d'essai</option>
          <option value="suspendu">Suspendus</option>
          <option value="sorti">Sortis</option>
        </select>
      </div>
      <Erreur erreur={erreur} />
      {chargement && !data ? <Chargement /> : (
        <div className="panneau">
          <table>
            <thead><tr><th>Matricule</th><th>Nom</th><th>Poste</th><th>Site</th><th>Situation</th><th>Date limite</th></tr></thead>
            <tbody>
              {lignes.map((s) => (
                <tr key={s.id} className={s.conformite.statut === 'bloque' ? 'ligne-bloquee' : ''}>
                  <td>{s.matricule}</td>
                  <td><Link to={`/salaries/${s.id}`}>{s.nom.toUpperCase()} {s.prenom}</Link></td>
                  <td>{nom(refs.postes, s.poste_id)}</td>
                  <td>{nom(refs.sites, s.site_id)}</td>
                  <td><BadgeConformite conformite={s.conformite} /></td>
                  <td>{D(s.conformite.date_limite)}</td>
                </tr>
              ))}
              {!lignes.length && <tr><td colSpan={6} className="muted">Aucun salarié.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {creation && (
        <Modal titre="Nouveau salarié" onClose={() => setCreation(false)} large>
          <FormulaireSalarie refs={refs} onAnnuler={() => setCreation(false)} onSubmit={async (v) => {
            const s = await post('/api/rh/salaries', versSalarie(v));
            recharger();
            nav(`/salaries/${s.id}`);
          }} />
        </Modal>
      )}
    </>
  );
}

export function FormulaireSalarie({ refs, initial, onSubmit, onAnnuler, identite = true, nir = true }) {
  return <Formulaire champs={champsSalarie(refs, { identite, nir })} initial={initial || { nationalite: 'FR', statut: 'actif' }} onSubmit={onSubmit} onAnnuler={onAnnuler} />;
}
