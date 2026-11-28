import { useState } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { api, envoyerFichier, post, put } from '../api.js';
import { Chargement, D, Erreur, Formulaire, Modal } from '../components/ui.jsx';
import { useApi } from '../hooks.js';

const JOURS = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'];
const ajouterJours = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const ETATS = { valide: ['ok', 'Valide'], expire: ['rouge', 'Expiré'], a_verifier: ['orange', 'En attente de vérification'] };
const Etat = ({ etat }) => <span className={`badge badge-${ETATS[etat][0]}`}>{ETATS[etat][1]}</span>;

/** Application complète d'un compte sous-traitant : accès limité à sa session (§ 2 et 6.6). */
export default function EspaceST({ user, onDeconnexion }) {
  const { data: moi, recharger } = useApi('/api/st/moi');
  return (
    <div className="appli">
      <nav className="menu" aria-label="Navigation principale">
        <div className="marque">Win<span>Fleet</span></div>
        <div className="menu-section">Espace sous-traitant</div>
        <NavLink to="/" end>Mon planning</NavLink>
        <NavLink to="/offres">Offres de tournées</NavLink>
        <NavLink to="/chauffeurs">Mes chauffeurs</NavLink>
        <NavLink to="/documents">Documents de la société</NavLink>
        <NavLink to="/demandes">Demandes de modification</NavLink>
        <div className="menu-pied">
          <div>{moi?.sous_traitant.raison_sociale}</div>
          <div className="muted">{user.email}</div>
          <button type="button" className="btn-lien" onClick={onDeconnexion}>Se déconnecter</button>
        </div>
      </nav>
      <main className="contenu">
        {moi?.eligibilite_documents.length > 0 && (
          <p className="alerte alerte-erreur">Vous ne recevez plus d'offres de tournées : {moi.eligibilite_documents.join(' ; ')}. Déposez un document à jour.</p>
        )}
        <Routes>
          <Route path="/" element={<PlanningST />} />
          <Route path="/offres" element={<OffresST />} />
          <Route path="/chauffeurs" element={<ChauffeursST />} />
          <Route path="/documents" element={moi ? <DocumentsST moi={moi} onChange={recharger} /> : <Chargement />} />
          <Route path="/demandes" element={<DemandesST />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}

function PlanningST() {
  const [debut, setDebut] = useState(() => {
    const n = new Date();
    const iso = new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())).toISOString().slice(0, 10);
    return ajouterJours(iso, -new Date(`${iso}T00:00:00Z`).getUTCDay() + 7);
  });
  const { data: p, erreur, recharger } = useApi(`/api/st/planning?debut=${debut}`);
  const [err, setErr] = useState(null);
  const [demande, setDemande] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!p) return <Chargement />;
  const agir = async (fn) => { setErr(null); try { await fn(); recharger(); } catch (e) { setErr(e); } };
  const aConfirmer = p.tournees.filter((t) => t.statut === 'a_confirmer');
  return (
    <>
      <div className="titre-page">
        <h1>Mon planning</h1>
        <div className="semaine-nav">
          <button type="button" className="btn-secondaire" onClick={() => setDebut(ajouterJours(debut, -7))} aria-label="Semaine précédente">‹</button>
          <span>Semaine du {D(p.debut)} au {D(p.fin)}</span>
          <button type="button" className="btn-secondaire" onClick={() => setDebut(ajouterJours(debut, 7))} aria-label="Semaine suivante">›</button>
        </div>
      </div>
      <p className={p.verrouillee ? 'alerte alerte-orange' : 'muted'}>
        {p.verrouillee
          ? 'Planning verrouillé : en cas d\'imprévu, envoyez une demande de modification. Seules les tournées confiées après le verrouillage restent modifiables jusqu\'à leur validation.'
          : `Affectez vos chauffeurs avant le verrouillage, le ${new Date(p.verrouillage).toLocaleString('fr-FR')}.`}
      </p>
      <Erreur erreur={err} />
      {aConfirmer.length > 0 && (
        <section className="panneau alerte-orange">
          <h2>{aConfirmer.length} tournée(s) supplémentaire(s) à confirmer</h2>
          <p>{aConfirmer.map((t) => `${D(t.date)} · ${t.donneur} — ${t.site}`).join(' ; ')}</p>
          <div className="actions actions-gauche">
            <button type="button" onClick={() => agir(() => post('/api/st/tournees/confirmer', { ids: aConfirmer.map((t) => t.id), accepte: true }))}>Accepter</button>
            <button type="button" className="btn-secondaire" onClick={() => agir(() => post('/api/st/tournees/confirmer', { ids: aConfirmer.map((t) => t.id), accepte: false }))}>Refuser</button>
          </div>
        </section>
      )}
      <section className="panneau">
        <h2>Tournées confiées / pourvues</h2>
        <table>
          <thead><tr><th>Donneur d'ordre — site</th>{p.jours.map((d, i) => <th key={d}>{JOURS[i]} {D(d).slice(0, 5)}</th>)}</tr></thead>
          <tbody>
            {Object.entries(p.lignes).map(([k, jours]) => (
              <tr key={k}>
                <td>{k}</td>
                {p.jours.map((d) => {
                  const j = jours[d];
                  if (!j) return <td key={d} />;
                  const c = j.pourvues === j.confiees ? 'vert' : j.pourvues < j.confiees ? 'rouge' : 'orange';
                  return <td key={d}><span className={`prevision prevision-${c}`}><strong>{j.confiees} / {j.pourvues}</strong></span></td>;
                })}
              </tr>
            ))}
            {!Object.keys(p.lignes).length && <tr><td colSpan={8} className="muted">Aucune tournée confiée cette semaine.</td></tr>}
          </tbody>
        </table>
      </section>
      <section className="panneau">
        <h2>Affectation des chauffeurs</h2>
        <table>
          <thead><tr><th>Jour</th><th>Tournée</th><th>Chauffeur</th><th /></tr></thead>
          <tbody>
            {p.tournees.filter((t) => t.statut === 'confiee').map((t) => (
              <tr key={t.id}>
                <td>{D(t.date)}{t.heure_debut ? ` · ${t.heure_debut}` : ''}</td>
                <td>{t.donneur} — {t.site}{t.cycle ? ` · ${t.cycle}` : ''}{t.tournee ? ` · ${t.tournee}` : ''}{t.prix != null ? ` · ${t.prix} €` : ''}</td>
                <td>
                  <select value={t.chauffeur_id || ''} disabled={!t.modifiable} aria-label="Chauffeur"
                    onChange={(e) => agir(() => put(`/api/st/tournees/${t.id}/chauffeur`, { chauffeur_id: e.target.value ? Number(e.target.value) : null }))}>
                    <option value="">— à pourvoir —</option>
                    {p.chauffeurs.map((c) => <option key={c.id} value={c.id} disabled={!c.affectable}>{c.prenom} {c.nom}{c.affectable ? '' : ` (${c.motif})`}</option>)}
                  </select>
                </td>
                <td className="actions-ligne">
                  {Boolean(t.apres_verrouillage) && !t.chauffeur_valide && t.chauffeur_id && (
                    <button type="button" className="btn-petit" onClick={() => agir(() => post(`/api/st/tournees/${t.id}/valider`))}>Valider</button>
                  )}
                  {t.modifiable && <button type="button" className="btn-lien danger" onClick={() => window.confirm('Annuler cette tournée ? L\'annulation sera enregistrée dans votre fiche.') && agir(() => post(`/api/st/tournees/${t.id}/annuler`))}>Annuler</button>}
                  {!t.modifiable && <button type="button" className="btn-lien" onClick={() => setDemande(t)}>Demander une modification</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {demande && (
        <Modal titre={`Demande de modification — ${D(demande.date)}`} onClose={() => setDemande(null)}>
          <Formulaire
            champs={[
              { nom: 'message', label: 'Motif (chauffeur malade, véhicule en panne…)', type: 'textarea', requis: true },
              { nom: 'chauffeur_propose_id', label: 'Chauffeur remplaçant proposé (sinon la tournée vous sera retirée)', type: 'select', options: p.chauffeurs.filter((c) => c.affectable).map((c) => [c.id, `${c.prenom} ${c.nom}`]) },
            ]}
            onAnnuler={() => setDemande(null)}
            onSubmit={async (v) => {
              await post('/api/st/demandes', { st_tournee_id: demande.id, message: v.message, chauffeur_propose_id: v.chauffeur_propose_id ? Number(v.chauffeur_propose_id) : null });
              setDemande(null);
            }}
          />
        </Modal>
      )}
    </>
  );
}

function OffresST() {
  const { data, erreur, recharger } = useApi('/api/st/offres');
  const [err, setErr] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  const repondre = async (o, oui) => { setErr(null); try { await post(`/api/offres/${o.jeton}/${oui ? 'accepter' : 'refuser'}`); recharger(); } catch (e) { setErr(e); recharger(); } };
  return (
    <>
      <h1>Offres de tournées</h1>
      <p className="muted">Une tournée est attribuée au premier sous-traitant qui l'accepte.</p>
      <Erreur erreur={err} />
      <section className="panneau">
        <table>
          <thead><tr><th>Date</th><th>Tournée</th><th>Prise en charge</th><th>Prix</th><th>Statut</th><th /></tr></thead>
          <tbody>
            {data.map((o) => (
              <tr key={o.id}>
                <td>{D(o.date)}</td><td>{o.donneur}{o.tournee ? ` · ${o.tournee}` : ''}{o.colis ? ` · ${o.colis} colis` : ''}</td>
                <td>{o.lieu} à {o.heure_prise_en_charge}</td><td>{o.prix_propose} € HT</td>
                <td>{o.gagne ? <span className="badge badge-ok">Obtenue</span> : o.statut === 'attribuee' ? <span className="badge badge-neutre">Attribuée à un autre</span>
                  : o.statut === 'ouverte' ? (o.reponse === 'refuse' ? 'Refusée' : <span className="badge badge-orange">Ouverte jusqu'au {new Date(o.expire_le).toLocaleString('fr-FR')}</span>) : 'Close'}</td>
                <td className="actions-ligne">
                  {o.statut === 'ouverte' && !o.reponse && (
                    <>
                      <button type="button" className="btn-petit" onClick={() => repondre(o, true)}>J'accepte</button>{' '}
                      <button type="button" className="btn-lien" onClick={() => repondre(o, false)}>Je refuse</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!data.length && <tr><td colSpan={6} className="muted">Aucune offre reçue.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

const CHAMPS_DOC = (types, chauffeur) => [
  { nom: 'type', label: 'Document', type: 'select', requis: true, options: Object.entries(types).filter(([k]) => (chauffeur ? ['permis', 'autre'] : ['kbis', 'licence', 'urssaf', 'assurance', 'autre']).includes(k)) },
  { nom: 'numero', label: 'Numéro' }, { nom: 'date_debut', label: 'Début de validité', type: 'date' }, { nom: 'date_fin', label: 'Fin de validité', type: 'date' },
  { nom: 'scan', label: 'Scan (PDF ou photo)', type: 'file', large: true },
];

async function deposer(v, chauffeurId = null) {
  if (!(v.scan instanceof File)) throw new Error('Joignez le scan du document');
  const f = await envoyerFichier(v.scan, '/api/st/fichiers');
  await post('/api/st/documents', { type: v.type, numero: v.numero, date_debut: v.date_debut, date_fin: v.date_fin, fichier_id: f.id, chauffeur_id: chauffeurId });
}

function ChauffeursST() {
  const { data, erreur, recharger } = useApi('/api/st/chauffeurs');
  const { data: moi } = useApi('/api/st/moi');
  const [modal, setModal] = useState(null);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data || !moi) return <Chargement />;
  return (
    <>
      <div className="titre-page"><h1>Mes chauffeurs</h1><button type="button" onClick={() => setModal({ type: 'chauffeur' })}>+ Nouveau chauffeur</button></div>
      <p className="muted">Un chauffeur n'est affectable qu'une fois son permis déposé et vérifié par le transporteur.</p>
      <section className="panneau">
        <table>
          <thead><tr><th>Chauffeur</th><th>Permis</th><th>Véhicule habituel</th><th>Documents</th><th>Affectable</th><th /></tr></thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.id} className={c.actif ? '' : 'ligne-grisee'}>
                <td>{c.prenom} {c.nom}<div className="muted">{c.telephone}</div></td><td>{c.categories_permis || '—'}</td><td>{c.immatriculation || '—'}</td>
                <td>{c.documents.map((d) => <div key={d.id}>{d.libelle} {D(d.date_fin)} <Etat etat={d.etat} /></div>)}</td>
                <td>{c.affectable ? <span className="badge badge-ok">Oui</span> : <span className="badge badge-rouge">{c.motif}</span>}</td>
                <td className="actions-ligne">
                  <button type="button" className="btn-lien" onClick={() => setModal({ type: 'document', chauffeur: c })}>Déposer un document</button>
                  <button type="button" className="btn-lien" onClick={() => setModal({ type: 'chauffeur', chauffeur: c })}>Modifier</button>
                </td>
              </tr>
            ))}
            {!data.length && <tr><td colSpan={6} className="muted">Aucun chauffeur.</td></tr>}
          </tbody>
        </table>
      </section>
      {modal?.type === 'chauffeur' && (
        <Modal titre={modal.chauffeur ? 'Modifier le chauffeur' : 'Nouveau chauffeur'} onClose={() => setModal(null)}>
          <Formulaire
            initial={modal.chauffeur || { actif: true }}
            champs={[
              { nom: 'prenom', label: 'Prénom', requis: true }, { nom: 'nom', label: 'Nom', requis: true }, { nom: 'telephone', label: 'Téléphone' },
              { nom: 'categories_permis', label: 'Catégories de permis' }, { nom: 'immatriculation', label: 'Immatriculation du véhicule habituel' },
              { nom: 'actif', label: 'Actif (décocher pour désactiver : son historique est conservé)', type: 'checkbox' },
            ]}
            onAnnuler={() => setModal(null)}
            onSubmit={async (v) => {
              const corps = { nom: v.nom, prenom: v.prenom, telephone: v.telephone, categories_permis: v.categories_permis, immatriculation: v.immatriculation, actif: v.actif };
              if (modal.chauffeur) await put(`/api/st/chauffeurs/${modal.chauffeur.id}`, corps);
              else await post('/api/st/chauffeurs', corps);
              setModal(null);
              recharger();
            }}
          />
        </Modal>
      )}
      {modal?.type === 'document' && (
        <Modal titre={`Document de ${modal.chauffeur.prenom} ${modal.chauffeur.nom}`} onClose={() => setModal(null)}>
          <Formulaire champs={CHAMPS_DOC(moi.types_document, true)} initial={{ type: 'permis' }} onAnnuler={() => setModal(null)}
            onSubmit={async (v) => { await deposer(v, modal.chauffeur.id); setModal(null); recharger(); }} />
        </Modal>
      )}
    </>
  );
}

function DocumentsST({ moi, onChange }) {
  const [modal, setModal] = useState(false);
  return (
    <>
      <div className="titre-page"><h1>Documents de la société</h1><button type="button" onClick={() => setModal(true)}>+ Déposer un document</button></div>
      <p className="muted">Un nouveau document n'est pris en compte qu'après vérification par le transporteur. Un Kbis, une licence, une attestation URSSAF ou d'assurance expirés suspendent la réception des offres.</p>
      <section className="panneau">
        <table>
          <thead><tr><th>Document</th><th>Numéro</th><th>Début</th><th>Fin</th><th>État</th></tr></thead>
          <tbody>
            {moi.documents.map((d) => <tr key={d.id}><td>{d.libelle}</td><td>{d.numero || '—'}</td><td>{D(d.date_debut)}</td><td>{D(d.date_fin)}</td><td><Etat etat={d.etat} /></td></tr>)}
            {!moi.documents.length && <tr><td colSpan={5} className="muted">Aucun document.</td></tr>}
          </tbody>
        </table>
      </section>
      {modal && (
        <Modal titre="Déposer un document" onClose={() => setModal(false)}>
          <Formulaire champs={CHAMPS_DOC(moi.types_document, false)} initial={{ type: 'urssaf' }} onAnnuler={() => setModal(false)}
            onSubmit={async (v) => { await deposer(v); setModal(false); onChange(); }} />
        </Modal>
      )}
    </>
  );
}

function DemandesST() {
  const { data, erreur } = useApi('/api/st/demandes');
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  return (
    <>
      <h1>Demandes de modification</h1>
      <p className="muted">Après le verrouillage, seul le dispatcher ou le manager du transporteur peut appliquer une modification.</p>
      <section className="panneau">
        <table>
          <thead><tr><th>Envoyée le</th><th>Demande</th><th>Statut</th><th>Réponse</th></tr></thead>
          <tbody>
            {data.map((d) => <tr key={d.id}><td>{d.cree_le}</td><td>{d.message}</td><td>{{ ouverte: 'En attente', appliquee: 'Appliquée', refusee: 'Refusée' }[d.statut]}</td><td>{d.reponse || '—'}</td></tr>)}
            {!data.length && <tr><td colSpan={4} className="muted">Aucune demande.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

/** Page ouverte depuis le lien sécurisé reçu par e-mail ou SMS : aucune connexion nécessaire. */
export function OffrePublique() {
  const { jeton } = useParams();
  const { data, erreur, recharger } = useApi(`/api/offres/${jeton}`);
  const [resultat, setResultat] = useState(null);
  const [err, setErr] = useState(null);
  const repondre = async (oui) => {
    setErr(null);
    try { setResultat((await api('POST', `/api/offres/${jeton}/${oui ? 'accepter' : 'refuser'}`, {})).statut); recharger(); } catch (e) { setErr(e); recharger(); }
  };
  return (
    <div className="connexion">
      <div className="carte offre-publique">
        <div className="marque grande">Win<span>Fleet</span></div>
        {erreur ? <Erreur erreur={erreur} /> : !data ? <Chargement /> : (
          <>
            <h1>Tournée proposée</h1>
            <dl className="fiche">
              <div><dt>Donneur d'ordre</dt><dd>{data.offre.donneur}</dd></div>
              <div><dt>Date</dt><dd>{D(data.offre.date)}</dd></div>
              <div><dt>Prise en charge</dt><dd>{data.offre.lieu} à {data.offre.heure_prise_en_charge}</dd></div>
              {data.offre.tournee && <div><dt>Tournée</dt><dd>{data.offre.tournee}</dd></div>}
              {data.offre.colis && <div><dt>Colis prévus</dt><dd>{data.offre.colis}</dd></div>}
              <div><dt>Prix proposé</dt><dd><strong>{data.offre.prix_propose} € HT</strong></dd></div>
            </dl>
            <Erreur erreur={err} />
            {data.gagnant || resultat === 'attribuee' ? <p className="alerte alerte-ok">La tournée vous est attribuée. Affectez un chauffeur depuis votre espace WinFleet.</p>
              : data.reponse === 'refuse' || resultat === 'refusee' ? <p className="alerte">Vous avez refusé cette tournée.</p>
                : data.offre.statut === 'attribuee' ? <p className="alerte">Tournée déjà attribuée.</p>
                  : data.offre.statut !== 'ouverte' ? <p className="alerte">Cette offre est close.</p> : (
                    <>
                      <p className="muted">La tournée est attribuée au premier qui accepte. Réponse attendue avant le {new Date(data.offre.expire_le).toLocaleString('fr-FR')}.</p>
                      <div className="boutons-offre">
                        <button type="button" onClick={() => repondre(true)}>J'accepte</button>
                        <button type="button" className="btn-secondaire" onClick={() => repondre(false)}>Je refuse</button>
                      </div>
                    </>
                  )}
          </>
        )}
      </div>
    </div>
  );
}
