import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { post, put, qs } from '../api.js';
import { Chargement, D, Erreur, Formulaire, Modal } from '../components/ui.jsx';
import { useApp } from '../contexte.js';
import { useApi } from '../hooks.js';

export default function Admin() {
  const { onglet } = useParams();
  if (onglet === 'sites') return <SitesPostes />;
  if (onglet === 'parametres') return <Parametres />;
  if (onglet === 'utilisateurs') return <Utilisateurs />;
  if (onglet === 'alertes') return <Alertes />;
  if (onglet === 'journal') return <Journal />;
  return <p>Page introuvable.</p>;
}

function Liste({ titre, chemin, colonnes, champs, cle = 'id', apres }) {
  const { data, erreur, recharger } = useApi(chemin);
  const [modal, setModal] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  const enregistrer = async (v) => {
    if (modal.ligne) await put(`${chemin}/${modal.ligne[cle]}`, v);
    else await post(chemin, v);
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
              <td><button type="button" className="btn-lien" onClick={() => setModal({ ligne: l })}>Modifier</button></td>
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
