import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { del, post, put, qs } from '../api.js';
import { Chargement, D, Erreur, Formulaire, Modal } from '../components/ui.jsx';
import { useApp } from '../contexte.js';
import { useApi } from '../hooks.js';

export default function Admin() {
  const { onglet } = useParams();
  if (onglet === 'sites') return <SitesPostes />;
  if (onglet === 'parametres') return <Parametres />;
  if (onglet === 'planning') return <AdminPlanning />;
  if (onglet === 'utilisateurs') return <Utilisateurs />;
  if (onglet === 'alertes') return <Alertes />;
  if (onglet === 'journal') return <Journal />;
  return <p>Page introuvable.</p>;
}

function Liste({ titre, chemin, colonnes, champs, cle = 'id', apres, suppression = false }) {
  const { data, erreur, recharger } = useApi(chemin);
  const [modal, setModal] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  const enregistrer = async (v) => {
    const corps = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, champs.find((c) => c.nom === k)?.type === 'select' && /_id$/.test(k) && x !== '' && x != null ? Number(x) : x]));
    if (modal.ligne) await put(`${chemin}/${modal.ligne[cle]}`, corps);
    else await post(chemin, corps);
    setModal(null);
    recharger();
    apres?.();
  };
  return (
    <section className="panneau">
      <div className="titre-section">
        <h2>{titre}</h2>
        <button type="button" onClick={() => setModal({})}>+ Ajouter</button>
      </div>
      <table>
        <thead><tr>{colonnes.map(([, l]) => <th key={l}>{l}</th>)}<th /></tr></thead>
        <tbody>
          {data.map((l) => (
            <tr key={l[cle]}>
              {colonnes.map(([k, lib, f]) => <td key={lib}>{f ? f(l[k], l) : l[k] ?? '—'}</td>)}
              <td className="actions-ligne">
                <button type="button" className="btn-lien" onClick={() => setModal({ ligne: l })}>Modifier</button>
                {suppression && <button type="button" className="btn-lien danger" onClick={() => window.confirm('Supprimer ?') && del(`${chemin}/${l[cle]}`).then(() => { recharger(); apres?.(); })}>Supprimer</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {modal && (
        <Modal titre={modal.ligne ? 'Modifier' : 'Ajouter'} onClose={() => setModal(null)}>
          <Formulaire champs={champs} initial={modal.ligne || {}} onSubmit={enregistrer} onAnnuler={() => setModal(null)} />
        </Modal>
      )}
    </section>
  );
}

const oui = (v) => (v ? 'Oui' : 'Non');

function SitesPostes() {
  const { rechargerRefs } = useApp();
  return (
    <>
      <h1>Sites et postes</h1>
      <Liste
        titre="Sites" chemin="/api/admin/sites" apres={rechargerRefs}
        colonnes={[['nom', 'Nom'], ['adresse', 'Adresse'], ['latitude', 'GPS', (v, l) => (v != null ? `${v}, ${l.longitude}` : '—')], ['rayon_pointage_m', 'Rayon de pointage', (v) => `${v} m`], ['actif', 'Actif', oui]]}
        champs={[
          { nom: 'nom', label: 'Nom', requis: true }, { nom: 'adresse', label: 'Adresse', large: true },
          { nom: 'latitude', label: 'Latitude', type: 'number' }, { nom: 'longitude', label: 'Longitude', type: 'number' },
          { nom: 'rayon_pointage_m', label: 'Rayon de pointage (m)', type: 'number', aide: '500 m par défaut' },
          { nom: 'actif', label: 'Site actif', type: 'checkbox' },
        ]}
      />
      <Liste
        titre="Postes" chemin="/api/admin/postes" apres={rechargerRefs}
        colonnes={[['nom', 'Poste'], ['fait_tournees', 'Fait des tournées', oui], ['pointage_geolocalise', 'Pointage géolocalisé', oui], ['note_classement', 'Noté et classé', oui]]}
        champs={[
          { nom: 'nom', label: 'Nom', requis: true }, { nom: 'fait_tournees', label: 'Fait des tournées', type: 'checkbox' },
          { nom: 'pointage_geolocalise', label: 'Pointage géolocalisé', type: 'checkbox' }, { nom: 'note_classement', label: 'Noté et classé', type: 'checkbox' },
        ]}
      />
      <Liste
        titre="Types de contrat" chemin="/api/admin/types_contrat" cle="code" apres={rechargerRefs}
        colonnes={[['code', 'Code'], ['nom', 'Nom'], ['temps_partiel', 'Temps partiel', oui], ['a_date_fin', 'Date de fin obligatoire', oui], ['champs', 'Champs spécifiques', (v) => JSON.parse(v || '[]').join(', ')]]}
        champs={[
          { nom: 'code', label: 'Code', requis: true }, { nom: 'nom', label: 'Nom', requis: true },
          { nom: 'temps_partiel', label: 'Temps partiel', type: 'checkbox' }, { nom: 'a_date_fin', label: 'Date de fin obligatoire', type: 'checkbox' },
          { nom: 'champs', label: 'Champs spécifiques (JSON)', aide: 'Ex. ["motif", "tuteur"]', large: true },
        ]}
      />
    </>
  );
}

const LIBELLES_PARAMETRES = {
  pays_sans_titre: 'Pays sans titre de séjour (UE, EEE, Suisse) — codes ISO',
  maintien_droits_mois: 'Maintien des droits après expiration (mois)',
  departements_maintien_pluriannuelle: 'Départements appliquant le maintien aux autres cartes pluriannuelles',
  etudiant_plafond_annuel_h: 'Plafond annuel étudiant (h)',
  etudiant_algerien_part_duree_reference: 'Étudiant algérien : part de la durée de référence',
  duree_annuelle_reference_branche_h: 'Durée annuelle de référence de la branche (h)',
  nationalites_apt_etudiant: 'Nationalités étudiantes soumises à APT',
  etudiant_periode_decompte: 'Période de décompte du plafond étudiant',
  etudiant_seuils_pct: "Seuils d'alerte du plafond étudiant (%)",
  paliers_alertes: "Paliers d'alerte par type d'échéance (jours avant)",
  recapitulatif_horizon_jours: 'Horizon du récapitulatif quotidien (jours)',
  heure_envoi_alertes: "Heure d'envoi des alertes",
  heure_recalcul_nuit: 'Heure du recalcul de nuit',
};

function Parametres() {
  const { data, erreur, recharger } = useApi('/api/admin/parametres');
  const [edition, setEdition] = useState(null);
  const [err, setErr] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  const meta = Object.fromEntries(data.meta.map((m) => [m.cle, m]));
  const enregistrer = async () => {
    setErr(null);
    try {
      const valeur = typeof data.defaut[edition.cle] === 'string' ? edition.texte : JSON.parse(edition.texte);
      await put(`/api/admin/parametres/${edition.cle}`, { valeur });
      setEdition(null);
      recharger();
    } catch (e) { setErr(e); }
  };
  return (
    <>
      <h1>Règles et paramètres</h1>
      <p className="alerte alerte-orange">Valeurs de départ du cahier des charges, à faire valider par le conseil de l'entreprise (section 17). Chaque modification est historisée et relance le calcul des blocages.</p>
      <section className="panneau">
        <table>
          <thead><tr><th>Paramètre</th><th>Valeur</th><th>Modifié le</th><th /></tr></thead>
          <tbody>
            {Object.entries(data.valeurs).map(([cle, v]) => (
              <tr key={cle}>
                <td>{LIBELLES_PARAMETRES[cle] || cle}<div className="muted"><code>{cle}</code></div></td>
                <td><code className="valeur">{typeof v === 'string' ? v : JSON.stringify(v)}</code></td>
                <td>{meta[cle]?.date_effet ? D(meta[cle].date_effet) : 'valeur initiale'}</td>
                <td><button type="button" className="btn-lien" onClick={() => setEdition({ cle, texte: typeof v === 'string' ? v : JSON.stringify(v, null, 2) })}>Modifier</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {edition && (
        <Modal titre={LIBELLES_PARAMETRES[edition.cle] || edition.cle} onClose={() => setEdition(null)}>
          <label className="champ"><span>Valeur {typeof data.defaut[edition.cle] === 'string' ? '' : '(JSON)'}</span>
            <textarea rows={8} value={edition.texte} onChange={(e) => setEdition({ ...edition, texte: e.target.value })} />
          </label>
          <Erreur erreur={err} />
          <div className="actions"><button type="button" onClick={enregistrer}>Enregistrer</button></div>
        </Modal>
      )}
    </>
  );
}

function Utilisateurs() {
  const { refs } = useApp();
  const { data: profils, recharger: rechargerProfils } = useApi('/api/admin/profils');
  const { data, erreur, recharger } = useApi('/api/admin/utilisateurs');
  const [modal, setModal] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data || !profils) return <Chargement />;
  const options = profils.map((p) => [p.code, p.nom]);
  return (
    <>
      <h1>Utilisateurs et droits</h1>
      <section className="panneau">
        <div className="titre-section"><h2>Comptes</h2><button type="button" onClick={() => setModal({})}>+ Nouveau compte</button></div>
        <table>
          <thead><tr><th>E-mail</th><th>Profil</th><th>Salarié</th><th>Double auth.</th><th>Actif</th><th /></tr></thead>
          <tbody>
            {data.map((u) => (
              <tr key={u.id}>
                <td>{u.email}</td><td>{profils.find((p) => p.code === u.profil_code)?.nom}</td>
                <td>{refs.salaries.find((s) => s.id === u.salarie_id)?.nom || '—'}</td>
                <td>{u.totp_actif ? 'Configurée' : '—'}</td><td>{oui(u.actif)}</td>
                <td className="actions-ligne">
                  <button type="button" className="btn-lien" onClick={() => setModal({ u })}>Modifier</button>
                  {u.totp_actif ? <button type="button" className="btn-lien" onClick={() => window.confirm('Réinitialiser la double authentification ?') && put(`/api/admin/utilisateurs/${u.id}`, { reinitialiser_mfa: true }).then(recharger)}>Réinit. 2FA</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <MatriceDroits profils={profils} refs={refs} onChange={rechargerProfils} />
      {modal && (
        <Modal titre={modal.u ? 'Modifier le compte' : 'Nouveau compte'} onClose={() => setModal(null)}>
          <Formulaire
            initial={modal.u ? { ...modal.u, mot_de_passe: '', droits_specifiques: JSON.stringify(modal.u.droits_specifiques) } : { profil_code: 'salarie', droits_specifiques: '{}' }}
            champs={[
              { nom: 'email', label: 'E-mail', type: 'email', requis: true },
              { nom: 'mot_de_passe', label: modal.u ? 'Nouveau mot de passe (laisser vide)' : 'Mot de passe', type: 'password', requis: !modal.u, aide: '10 caractères minimum' },
              { nom: 'profil_code', label: 'Profil', type: 'select', options, requis: true },
              { nom: 'salarie_id', label: 'Salarié associé', type: 'select', options: refs.salaries.map((s) => [s.id, `${s.nom} ${s.prenom}`]) },
              { nom: 'droits_specifiques', label: 'Droits spécifiques à la personne (JSON)', type: 'textarea', aide: 'Ex. {"dossiers": {"niveau": "lecture", "perimetre": "site"}}' },
              ...(modal.u ? [{ nom: 'actif', label: 'Compte actif', type: 'checkbox' }] : []),
            ]}
            onAnnuler={() => setModal(null)}
            onSubmit={async (v) => {
              const corps = { email: v.email, profil_code: v.profil_code, salarie_id: v.salarie_id ? Number(v.salarie_id) : null, droits_specifiques: v.droits_specifiques || '{}' };
              if (v.mot_de_passe) corps.mot_de_passe = v.mot_de_passe;
              if (modal.u) await put(`/api/admin/utilisateurs/${modal.u.id}`, { ...corps, actif: v.actif });
              else await post('/api/admin/utilisateurs', corps);
              setModal(null);
              recharger();
            }}
          />
        </Modal>
      )}
    </>
  );
}

const PERIMETRES = [['', 'Non'], ['soi', 'Soi-même'], ['equipe', 'Son équipe'], ['site', 'Son site'], ['tous', 'Tous les sites']];

function MatriceDroits({ profils, refs, onChange }) {
  const [erreur, setErreur] = useState(null);
  const fonctions = { ...refs.fonctions, documents_identite: "Documents d'identité et de séjour", voir_nir: 'N° de sécurité sociale' };
  const changer = async (p, f, champ, valeur) => {
    const droits = { ...p.droits };
    const actuel = droits[f] || { niveau: 'lecture', perimetre: 'soi' };
    if (champ === 'perimetre' && !valeur) delete droits[f];
    else droits[f] = { ...actuel, [champ]: valeur };
    try { await put(`/api/admin/profils/${p.code}`, { droits }); onChange(); } catch (e) { setErreur(e); }
  };
  return (
    <section className="panneau">
      <h2>Droits par profil</h2>
      <p className="muted">Fonction × périmètre. « L » = lecture seule, « É » = écriture.</p>
      <Erreur erreur={erreur} />
      <div className="defilement">
        <table className="matrice">
          <thead><tr><th>Fonction</th>{profils.map((p) => <th key={p.code}>{p.nom}</th>)}</tr></thead>
          <tbody>
            {Object.entries(fonctions).map(([f, l]) => (
              <tr key={f}>
                <td>{l}</td>
                {profils.map((p) => {
                  const d = p.droits[f];
                  return (
                    <td key={p.code}>
                      <select value={d?.perimetre || ''} onChange={(e) => changer(p, f, 'perimetre', e.target.value)} aria-label={`${l} — ${p.nom}`}>
                        {PERIMETRES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                      </select>
                      {d && (
                        <button type="button" className="btn-niveau" title="Basculer lecture / écriture" onClick={() => changer(p, f, 'niveau', d.niveau === 'ecriture' ? 'lecture' : 'ecriture')}>
                          {d.niveau === 'ecriture' ? 'É' : 'L'}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Alertes() {
  const { data, erreur } = useApi('/api/admin/alertes');
  const [vue, setVue] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  return (
    <>
      <h1>Alertes envoyées</h1>
      <section className="panneau">
        <table>
          <thead><tr><th>Envoyée le</th><th>Échéance</th><th>Palier</th><th>Destinataire</th><th>Rôle</th><th>Canal</th><th>Objet</th></tr></thead>
          <tbody>
            {data.map((a) => (
              <tr key={a.id}>
                <td>{a.envoye_le}</td><td className="muted">{a.echeance_cle}</td><td>{a.palier}</td><td>{a.destinataire}</td><td>{a.role}</td><td>{a.canal}</td>
                <td><button type="button" className="btn-lien" onClick={() => setVue(a)}>{a.sujet}</button></td>
              </tr>
            ))}
            {!data.length && <tr><td colSpan={7} className="muted">Aucune alerte envoyée.</td></tr>}
          </tbody>
        </table>
      </section>
      {vue && <Modal titre={vue.sujet} onClose={() => setVue(null)}><pre className="courriel">{vue.corps}</pre></Modal>}
    </>
  );
}

function Journal() {
  const [filtre, setFiltre] = useState({ objet: '', action: '' });
  const { data, erreur } = useApi(`/api/admin/journal${qs(filtre)}`);
  const [vue, setVue] = useState(null);
  return (
    <>
      <h1>Journal des actions</h1>
      <div className="filtres">
        <select value={filtre.objet} onChange={(e) => setFiltre({ ...filtre, objet: e.target.value })} aria-label="Objet">
          <option value="">Tous les objets</option>
          {['salarie', 'contrat', 'document', 'documents_identite', 'fichier', 'utilisateur', 'sites', 'postes'].map((o) => <option key={o}>{o}</option>)}
        </select>
        <select value={filtre.action} onChange={(e) => setFiltre({ ...filtre, action: e.target.value })} aria-label="Action">
          <option value="">Toutes les actions</option>
          {['creation', 'modification', 'suppression', 'verification', 'consultation', 'consultation_scan', 'telechargement', 'connexion', 'export_rgpd'].map((o) => <option key={o}>{o}</option>)}
        </select>
      </div>
      <Erreur erreur={erreur} />
      {!data ? <Chargement /> : (
        <section className="panneau">
          <table>
            <thead><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Objet</th><th /></tr></thead>
            <tbody>
              {data.map((j) => (
                <tr key={j.id}>
                  <td>{j.le}</td><td>{j.utilisateur || `#${j.utilisateur_id ?? '—'}`}</td><td>{j.action}</td><td>{j.objet}{j.objet_id ? ` #${j.objet_id}` : ''}</td>
                  <td>{(j.avant || j.apres) && <button type="button" className="btn-lien" onClick={() => setVue(j)}>Avant / après</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {vue && (
        <Modal titre={`${vue.action} — ${vue.objet}`} onClose={() => setVue(null)} large>
          <div className="avant-apres">
            <div><h3>Avant</h3><pre>{vue.avant ? JSON.stringify(JSON.parse(vue.avant), null, 2) : '—'}</pre></div>
            <div><h3>Après</h3><pre>{vue.apres ? JSON.stringify(JSON.parse(vue.apres), null, 2) : '—'}</pre></div>
          </div>
        </Modal>
      )}
    </>
  );
}

function AdminPlanning() {
  const { refs } = useApp();
  const { data: donneurs, recharger: r1 } = useApi('/api/planning/admin/donneurs_ordre');
  const { data: entrepots, recharger: r2 } = useApi('/api/planning/admin/entrepots');
  const { data: trajets, recharger: r3 } = useApi('/api/planning/admin/trajets');
  const [trajet, setTrajet] = useState({ site_a: '', site_b: '', minutes: 30 });
  const [err, setErr] = useState(null);
  if (!donneurs || !entrepots || !trajets) return <Chargement />;
  const nomSite = (id) => refs.sites.find((s) => s.id === id)?.nom || id;
  const nomDonneur = (id) => donneurs.find((d) => d.id === id)?.nom || id;
  const optEntrepots = entrepots.map((e) => [e.id, `${nomDonneur(e.donneur_ordre_id)} — ${nomSite(e.site_id)}`]);
  return (
    <>
      <h1>Donneurs d'ordre, entrepôts et cycles</h1>
      <Liste
        titre="Donneurs d'ordre" chemin="/api/planning/admin/donneurs_ordre" apres={r1}
        colonnes={[['nom', 'Nom'], ['taux_max_sous_traitance', 'Plafond de sous-traitance', (v) => `${v} %`], ['contacts', 'Contacts'], ['actif', 'Actif', oui]]}
        champs={[
          { nom: 'nom', label: 'Nom', requis: true }, { nom: 'taux_max_sous_traitance', label: 'Taux maximal de sous-traitance (%)', type: 'number' },
          { nom: 'contacts', label: 'Contacts', large: true }, { nom: 'actif', label: 'Actif', type: 'checkbox' },
        ]}
      />
      <Liste
        titre="Entrepôts (donneur d'ordre × site)" chemin="/api/planning/admin/entrepots" apres={r2} suppression
        colonnes={[['donneur_ordre_id', "Donneur d'ordre", nomDonneur], ['site_id', 'Site', nomSite]]}
        champs={[
          { nom: 'donneur_ordre_id', label: "Donneur d'ordre", type: 'select', requis: true, options: donneurs.map((d) => [d.id, d.nom]) },
          { nom: 'site_id', label: 'Site', type: 'select', requis: true, options: refs.sites.map((s) => [s.id, s.nom]) },
        ]}
      />
      <Liste
        titre="Cycles" chemin="/api/planning/admin/cycles" suppression
        colonnes={[['entrepot_id', 'Entrepôt', (v) => optEntrepots.find(([id]) => id === v)?.[1] || v], ['nom', 'Cycle'], ['heure_debut', 'Prise en charge'], ['heure_fin', 'Fin'], ['ordre', 'Ordre']]}
        champs={[
          { nom: 'entrepot_id', label: 'Entrepôt', type: 'select', requis: true, options: optEntrepots, large: true },
          { nom: 'nom', label: 'Nom', requis: true }, { nom: 'heure_debut', label: 'Heure de prise en charge', type: 'time', requis: true },
          { nom: 'heure_fin', label: 'Heure de fin', type: 'time', requis: true }, { nom: 'ordre', label: "Ordre d'affichage", type: 'number' },
        ]}
      />
      <Liste
        titre="Modèles d'horaires" chemin="/api/planning/admin/modeles_horaires" suppression
        colonnes={[['nom', 'Nom'], ['type', 'Type'], ['heure_debut', 'Début'], ['heure_fin', 'Fin'], ['pause_min', 'Pause (min)'], ['poste_libelle', 'Poste']]}
        champs={[
          { nom: 'nom', label: 'Nom', requis: true }, { nom: 'type', label: 'Type', type: 'select', options: [['poste', 'Poste fixe'], ['tournee', 'Tournée']] },
          { nom: 'heure_debut', label: 'Début', type: 'time', requis: true }, { nom: 'heure_fin', label: 'Fin', type: 'time', requis: true },
          { nom: 'pause_min', label: 'Pause (min)', type: 'number' }, { nom: 'poste_libelle', label: 'Poste occupé' },
        ]}
      />
      <section className="panneau">
        <h2>Temps de trajet entre sites</h2>
        <p className="muted">Temps minimal imposé entre deux créneaux le même jour sur deux sites différents (sinon la valeur par défaut des paramètres).</p>
        <table>
          <thead><tr><th>Site</th><th>Site</th><th>Minutes</th></tr></thead>
          <tbody>{trajets.map((t) => <tr key={`${t.site_a}-${t.site_b}`}><td>{nomSite(t.site_a)}</td><td>{nomSite(t.site_b)}</td><td>{t.minutes}</td></tr>)}</tbody>
        </table>
        <div className="filtres">
          {['site_a', 'site_b'].map((k) => (
            <select key={k} value={trajet[k]} onChange={(e) => setTrajet({ ...trajet, [k]: e.target.value })} aria-label="Site">
              <option value="">Site…</option>
              {refs.sites.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
            </select>
          ))}
          <input type="number" min="0" value={trajet.minutes} onChange={(e) => setTrajet({ ...trajet, minutes: e.target.value })} aria-label="Minutes" />
          <button type="button" onClick={async () => {
            setErr(null);
            try { await put('/api/planning/admin/trajets', { site_a: Number(trajet.site_a), site_b: Number(trajet.site_b), minutes: Number(trajet.minutes) }); r3(); } catch (e) { setErr(e); }
          }}>Enregistrer</button>
        </div>
        <Erreur erreur={err} />
      </section>
      <ImportPrevisions />
    </>
  );
}

function ImportPrevisions() {
  const { refs } = useApp();
  const [site, setSite] = useState('');
  const [csv, setCsv] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState(null);
  return (
    <section className="panneau">
      <h2>Importer des prévisions (CSV)</h2>
      <p className="muted">Une ligne par prévision : <code>date;donneur d'ordre;cycle;tournées;colis</code> (le cycle et les colis sont facultatifs).</p>
      <div className="filtres">
        <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Site">
          <option value="">Site…</option>
          {refs.sites.map((s) => <option key={s.id} value={s.id}>{s.nom}</option>)}
        </select>
        <input type="file" accept=".csv,text/csv,text/plain" onChange={async (e) => setCsv(await e.target.files[0]?.text() || '')} />
      </div>
      <textarea rows={5} className="pleine-largeur" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder="2026-12-07;Colis Express;Cycle 1;12;1800" />
      <div className="actions">
        <button type="button" disabled={!site || !csv} onClick={async () => {
          setErr(null);
          try { setRes(await post('/api/planning/previsions/import', { site_id: Number(site), csv })); } catch (e) { setErr(e); }
        }}>Importer</button>
      </div>
      <Erreur erreur={err} />
      {res && <p>{res.importees} prévision(s) importée(s).{res.erreurs.length ? ` ${res.erreurs.join(' ')}` : ''}</p>}
    </section>
  );
}
