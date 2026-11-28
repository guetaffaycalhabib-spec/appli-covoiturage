import { useState } from 'react';
import { get, post, put } from '../api.js';
import { Chargement, D, Erreur, Formulaire, Modal } from '../components/ui.jsx';
import { peut, useApp } from '../contexte.js';
import { useApi } from '../hooks.js';

const ETATS = { valide: ['ok', 'Valide'], expire: ['rouge', 'Expiré'], a_verifier: ['orange', 'À vérifier'] };
const Etat = ({ etat }) => <span className={`badge badge-${ETATS[etat][0]}`}>{ETATS[etat][1]}</span>;

const CHAMPS_ST = [
  { nom: 'raison_sociale', label: 'Raison sociale', requis: true }, { nom: 'siret', label: 'SIRET' },
  { nom: 'email', label: 'E-mail (offres et notifications)', type: 'email', requis: true }, { nom: 'telephone', label: 'Téléphone (SMS)' },
  { nom: 'adresse', label: 'Adresse', large: true },
  { nom: 'statut', label: 'Statut', type: 'select', options: [['actif', 'Actif'], ['inactif', 'Inactif']] },
  { nom: 'prefere', label: 'Sous-traitant préféré (reçoit les offres en premier)', type: 'checkbox' },
  { nom: 'delai_annulation_h', label: "Délai d'annulation d'une tournée acceptée (h)", type: 'number' },
  { nom: 'delai_prevenance_baisse_h', label: 'Délai de prévenance en cas de baisse (h)', type: 'number' },
];

export default function SousTraitants() {
  const { user } = useApp();
  const { data, erreur, recharger } = useApi('/api/sous-traitance/sous-traitants');
  const { data: demandes, recharger: rechargerDemandes } = useApi('/api/sous-traitance/demandes');
  const [modal, setModal] = useState(null);
  const admin = peut(user, 'parametrer', 'ecriture');
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  const ouvertes = (demandes || []).filter((d) => d.statut === 'ouverte');
  return (
    <>
      <div className="titre-page">
        <h1>Sous-traitants</h1>
        {admin && <button type="button" onClick={() => setModal({ type: 'creation' })}>+ Nouveau sous-traitant</button>}
      </div>
      {ouvertes.length > 0 && (
        <section className="panneau">
          <h2>Demandes de modification à traiter</h2>
          <DemandesOuvertes demandes={ouvertes} onChange={rechargerDemandes} />
        </section>
      )}
      <section className="panneau">
        <table>
          <thead><tr><th>Sous-traitant</th><th>Statut</th><th>Documents</th><th>Habilitations</th><th>Pourvues au verrouillage</th><th>Annulations</th><th>Offres acceptées</th></tr></thead>
          <tbody>
            {data.map((s) => (
              <tr key={s.id}>
                <td><button type="button" className="btn-lien" onClick={() => setModal({ type: 'fiche', id: s.id })}>{s.raison_sociale}</button>{s.prefere ? ' ★' : ''}</td>
                <td><span className={`badge badge-${s.statut === 'actif' ? 'ok' : 'neutre'}`}>{s.statut}</span></td>
                <td>{s.documents_manquants.length ? <span className="badge badge-rouge" title={s.documents_manquants.join('\n')}>Offres suspendues</span> : <span className="badge badge-ok">À jour</span>}</td>
                <td>{s.habilitations.length}</td>
                <td>{s.stats.taux_pourvues == null ? '—' : `${String(s.stats.taux_pourvues).replace('.', ',')} %`}</td>
                <td>{s.stats.annulations + s.stats.refus_hausses}</td>
                <td>{s.stats.offres_acceptees} / {s.stats.offres_recues}</td>
              </tr>
            ))}
            {!data.length && <tr><td colSpan={7} className="muted">Aucun sous-traitant.</td></tr>}
          </tbody>
        </table>
      </section>
      {modal?.type === 'creation' && (
        <Modal titre="Nouveau sous-traitant" onClose={() => setModal(null)} large>
          <Formulaire champs={CHAMPS_ST} initial={{ statut: 'actif', delai_annulation_h: 24, delai_prevenance_baisse_h: 24 }} onAnnuler={() => setModal(null)}
            onSubmit={async (v) => { const s = await post('/api/sous-traitance/sous-traitants', v); recharger(); setModal({ type: 'fiche', id: s.id }); }} />
        </Modal>
      )}
      {modal?.type === 'fiche' && <FicheSousTraitant id={modal.id} admin={admin} onClose={() => { setModal(null); recharger(); }} />}
    </>
  );
}

function DemandesOuvertes({ demandes, onChange }) {
  const [erreur, setErreur] = useState(null);
  const traiter = async (d, action) => {
    setErreur(null);
    const reponse = action === 'refuser' ? window.prompt('Motif du refus (transmis au sous-traitant)') : null;
    if (action === 'refuser' && reponse === null) return;
    try { await post(`/api/sous-traitance/demandes/${d.id}/traiter`, { action, reponse }); onChange(); } catch (e) { setErreur(e); }
  };
  return (
    <>
      <Erreur erreur={erreur} />
      <ul className="liste-anomalies">
        {demandes.map((d) => (
          <li key={d.id}>
            <strong>{d.raison_sociale}</strong> · {d.date ? D(d.date) : ''}{d.tournee ? ` · ${d.tournee}` : ''} — « {d.message} »
            {d.chauffeur_propose && ` · remplaçant proposé : ${d.chauffeur_propose}`}
            <span className="actions-ligne">
              <button type="button" className="btn-petit" onClick={() => traiter(d, 'appliquer')}>{d.chauffeur_propose ? 'Appliquer' : 'Retirer la tournée'}</button>{' '}
              <button type="button" className="btn-lien danger" onClick={() => traiter(d, 'refuser')}>Refuser</button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function FicheSousTraitant({ id, admin, onClose }) {
  const { refs, user } = useApp();
  const { data, erreur, recharger } = useApi(`/api/sous-traitance/sous-traitants/${id}`);
  const { data: pref } = useApi('/api/planning/referentiels');
  const [edition, setEdition] = useState(false);
  const [err, setErr] = useState(null);
  const [compte, setCompte] = useState({ email: '', mot_de_passe: '' });
  const verificateur = peut(user, 'documents_identite', 'ecriture') || admin;
  if (erreur) return <Modal titre="Sous-traitant" onClose={onClose}><Erreur erreur={erreur} /></Modal>;
  if (!data || !pref) return <Modal titre="Sous-traitant" onClose={onClose}><Chargement /></Modal>;
  const st = data.sous_traitant;
  const agir = async (fn) => { setErr(null); try { await fn(); recharger(); } catch (e) { setErr(e); } };
  const habilite = (e) => data.habilitations.some((h) => h.donneur_ordre_id === e.donneur_ordre_id && h.site_id === e.site_id);
  const basculer = (e) => agir(() => put(`/api/sous-traitance/sous-traitants/${st.id}`, {
    habilitations: habilite(e) ? data.habilitations.filter((h) => !(h.donneur_ordre_id === e.donneur_ordre_id && h.site_id === e.site_id))
      : [...data.habilitations, { donneur_ordre_id: e.donneur_ordre_id, site_id: e.site_id }],
  }));
  const voir = (doc) => agir(async () => { const { url } = await get(`/api/sous-traitance/documents/${doc.id}/lien`); window.open(url, '_blank', 'noopener'); });
  const LigneDoc = ({ d }) => (
    <tr>
      <td>{d.libelle}</td><td>{d.numero || '—'}</td><td>{D(d.date_fin)}</td><td><Etat etat={d.etat} /></td>
      <td className="actions-ligne">
        {d.fichier_id && <button type="button" className="btn-lien" onClick={() => voir(d)}>Scan</button>}
        {verificateur && !d.verifie_le && <button type="button" className="btn-petit" onClick={() => agir(() => post(`/api/sous-traitance/documents/${d.id}/verifier`))}>Vérifier</button>}
      </td>
    </tr>
  );
  return (
    <Modal titre={st.raison_sociale} onClose={onClose} large>
      <Erreur erreur={err} />
      {edition ? (
        <Formulaire champs={CHAMPS_ST} initial={st} onAnnuler={() => setEdition(false)}
          onSubmit={async (v) => { await put(`/api/sous-traitance/sous-traitants/${st.id}`, v); setEdition(false); recharger(); }} />
      ) : (
        <div className="titre-section">
          <p className="muted">{st.email} · {st.telephone || '—'} · SIRET {st.siret || '—'} · annulation jusqu'à {st.delai_annulation_h} h avant · prévenance {st.delai_prevenance_baisse_h} h</p>
          {admin && <button type="button" className="btn-secondaire" onClick={() => setEdition(true)}>Modifier</button>}
        </div>
      )}
      <h3>Habilitations (donneur d'ordre × zone)</h3>
      <div className="sites-autorises">
        {pref.entrepots.map((e) => (
          <label key={e.id} className="champ-case">
            <input type="checkbox" disabled={!admin} checked={habilite(e)} onChange={() => basculer(e)} />
            {pref.donneurs_ordre.find((d) => d.id === e.donneur_ordre_id)?.nom} — {refs.sites.find((s) => s.id === e.site_id)?.nom}
          </label>
        ))}
      </div>
      <h3>Documents de la société</h3>
      <table>
        <thead><tr><th>Document</th><th>Numéro</th><th>Fin</th><th>État</th><th /></tr></thead>
        <tbody>
          {data.documents.map((d) => <LigneDoc key={d.id} d={d} />)}
          {!data.documents.length && <tr><td colSpan={5} className="muted">Aucun document déposé.</td></tr>}
        </tbody>
      </table>
      <h3>Chauffeurs</h3>
      <table>
        <thead><tr><th>Chauffeur</th><th>Permis</th><th>Véhicule</th><th>Affectable</th><th>Documents</th></tr></thead>
        <tbody>
          {data.chauffeurs.map((c) => (
            <tr key={c.id} className={c.actif ? '' : 'ligne-grisee'}>
              <td>{c.prenom} {c.nom}<div className="muted">{c.telephone}</div></td><td>{c.categories_permis || '—'}</td><td>{c.immatriculation || '—'}</td>
              <td>{c.affectable ? <span className="badge badge-ok">Oui</span> : <span className="badge badge-rouge" title={c.motif}>Non</span>}</td>
              <td>{c.documents.map((d) => (
                <div key={d.id}>{d.libelle} <Etat etat={d.etat} />{' '}
                  {d.fichier_id && <button type="button" className="btn-lien" onClick={() => voir(d)}>Scan</button>}
                  {verificateur && !d.verifie_le && <button type="button" className="btn-petit" onClick={() => agir(() => post(`/api/sous-traitance/documents/${d.id}/verifier`))}>Vérifier</button>}
                </div>
              ))}</td>
            </tr>
          ))}
          {!data.chauffeurs.length && <tr><td colSpan={5} className="muted">Le sous-traitant n'a pas encore déclaré de chauffeur.</td></tr>}
        </tbody>
      </table>
      <h3>Suivi</h3>
      <p>Tournées pourvues au verrouillage : <strong>{data.stats.taux_pourvues == null ? '—' : `${data.stats.taux_pourvues} %`}</strong> ·
        annulations : <strong>{data.stats.annulations}</strong> · hausses refusées ou sans réponse : <strong>{data.stats.refus_hausses}</strong> ·
        offres acceptées : <strong>{data.stats.offres_acceptees} / {data.stats.offres_recues}</strong></p>
      {data.revisions.length > 0 && (
        <table>
          <thead><tr><th>Le</th><th>Jour</th><th>Avant</th><th>Après</th><th>Réponse</th></tr></thead>
          <tbody>{data.revisions.map((r) => <tr key={r.id}><td>{r.le}</td><td>{D(r.date)}</td><td>{r.ancienne}</td><td>{r.nouvelle}</td><td>{r.reponse || '—'}</td></tr>)}</tbody>
        </table>
      )}
      <h3>Accès à l'espace sous-traitant</h3>
      <ul>{data.comptes.map((c) => <li key={c.id}>{c.email}{c.actif ? '' : ' (désactivé)'}</li>)}</ul>
      {admin && (
        <div className="filtres">
          <input type="email" placeholder="E-mail" value={compte.email} onChange={(e) => setCompte({ ...compte, email: e.target.value })} />
          <input type="password" placeholder="Mot de passe (10 car. min.)" value={compte.mot_de_passe} onChange={(e) => setCompte({ ...compte, mot_de_passe: e.target.value })} />
          <button type="button" onClick={() => agir(async () => { await post(`/api/sous-traitance/sous-traitants/${st.id}/comptes`, compte); setCompte({ email: '', mot_de_passe: '' }); })}>Créer le compte</button>
        </div>
      )}
    </Modal>
  );
}
