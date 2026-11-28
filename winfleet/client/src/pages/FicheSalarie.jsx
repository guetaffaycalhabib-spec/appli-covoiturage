import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { del, envoyerFichier, get, post, put } from '../api.js';
import { BadgeConformite, Chargement, D, Erreur, Formulaire, Jours, Modal } from '../components/ui.jsx';
import { useApp } from '../contexte.js';
import { useApi } from '../hooks.js';
import { champsContrat, champsDocument, depuisContrat, versContrat, versSalarie } from './champs.js';
import { FormulaireSalarie } from './Salaries.jsx';

const GRAVITE = { blocage: 'rouge', blocage_tournees: 'rouge-clair', alerte: 'orange' };

export default function FicheSalarie() {
  const { id } = useParams();
  const { refs, user } = useApp();
  const { data, erreur, chargement, recharger } = useApi(`/api/rh/salaries/${id}`);
  const [onglet, setOnglet] = useState('documents');
  const [modal, setModal] = useState(null);
  const [actionErreur, setActionErreur] = useState(null);

  if (erreur) return <Erreur erreur={erreur} />;
  if (chargement && !data) return <Chargement />;
  const { salarie: s, conformite: c, contrats, documents, echeances, acces } = data;
  const nom = (l, x) => l.find((y) => y.id === x)?.nom || '—';
  const typeContrat = (code) => refs.types_contrat.find((t) => t.code === code)?.nom || code;
  const fermer = () => setModal(null);
  const action = async (fn) => {
    setActionErreur(null);
    try { await fn(); recharger(); } catch (e) { setActionErreur(e); }
  };

  async function enregistrerDocument(v, existant) {
    const corps = { ...v };
    delete corps.scan;
    delete corps.preuve;
    if (v.scan instanceof File) corps.fichier_id = (await envoyerFichier(v.scan)).id;
    if (v.preuve instanceof File) corps.renouvellement_preuve_id = (await envoyerFichier(v.preuve)).id;
    for (const k of ['id', 'salarie_id', 'verifie_le', 'verifie_par', 'cree_le', 'cree_par']) delete corps[k];
    if (existant) await put(`/api/rh/documents/${existant.id}`, corps);
    else await post(`/api/rh/salaries/${s.id}/documents`, corps);
    fermer();
    recharger();
  }

  async function voirScan(doc, champ = 'fichier') {
    const { url } = await get(`/api/rh/documents/${doc.id}/lien?champ=${champ}`);
    window.open(url, '_blank', 'noopener');
  }

  return (
    <>
      <p><Link to="/salaries">← Salariés</Link></p>
      <div className="titre-page">
        <div>
          <h1>{s.prenom} {s.nom.toUpperCase()}</h1>
          <p className="muted">Matricule {s.matricule} · {nom(refs.postes, s.poste_id)} · {nom(refs.sites, s.site_id)} · statut {s.statut}</p>
        </div>
        <div className="actions">
          {(acces.identite || user.salarie_id === s.id) && <a className="btn btn-secondaire" href="#export" onClick={(e) => { e.preventDefault(); get(`/api/rh/salaries/${s.id}/export`).then((d) => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
            a.download = `donnees-${s.matricule}.json`;
            a.click();
          }); }}>Exporter les données</a>}
          {acces.ecriture && <button type="button" onClick={() => setModal({ type: 'salarie' })}>Modifier le dossier</button>}
        </div>
      </div>

      <section className={`panneau conformite conformite-${c.statut}`}>
        <div className="conformite-entete">
          <BadgeConformite conformite={{ ...c, plafond: c.plafond_etudiant }} />
          <span>{c.statut === 'bloque' ? 'Ne peut pas être planifié' : `Planifiable${c.date_limite ? ` jusqu'au ${D(c.date_limite)}` : ''}`}</span>
          {c.date_limite_tournees && c.tournees_autorisees && c.date_limite_tournees !== c.date_limite && <span className="muted">Tournées jusqu'au {D(c.date_limite_tournees)}</span>}
        </div>
        {c.maintien && (
          <p className="alerte alerte-orange">
            Maintien des droits : titre expiré, renouvellement demandé. Autorisé jusqu'au <strong>{D(c.maintien.jusqu_au)}</strong> — encore <strong>{c.maintien.jours_restants} jour(s)</strong>.
          </p>
        )}
        {c.plafond_etudiant && (
          <div className="plafond">
            <div>Plafond étudiant : <strong>{c.plafond_etudiant.utilise_h} h / {c.plafond_etudiant.plafond_h} h</strong> ({c.plafond_etudiant.restant_h} h restantes) — période du {D(c.plafond_etudiant.periode.debut)} au {D(c.plafond_etudiant.periode.fin)}</div>
            <div className="jauge"><div className={`jauge-${c.plafond_etudiant.niveau}`} style={{ width: `${Math.min(100, c.plafond_etudiant.pct)}%` }} /></div>
          </div>
        )}
        {c.motifs.length > 0 && (
          <ul className="motifs">
            {c.motifs.map((m, i) => <li key={i}><span className={`badge badge-${GRAVITE[m.gravite]}`}>{m.gravite === 'alerte' ? 'Alerte' : m.gravite === 'blocage' ? 'Bloquant' : 'Tournées'}</span> {m.message}</li>)}
          </ul>
        )}
      </section>

      <div className="onglets" role="tablist">
        {[['documents', 'Documents'], ['contrats', 'Contrats'], ['identite', 'Identité'], ['echeances', 'Échéances'], ...(acces.identite && acces.complet && user.salarie_id !== s.id ? [['alertes', 'Alertes envoyées']] : [])].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={onglet === k} className={onglet === k ? 'actif' : ''} onClick={() => setOnglet(k)}>{l}</button>
        ))}
      </div>
      <Erreur erreur={actionErreur} />

      {onglet === 'documents' && (
        <section className="panneau">
          <div className="titre-section">
            <h2>Documents</h2>
            {(acces.ecriture || user.salarie_id === s.id) && <button type="button" onClick={() => setModal({ type: 'document' })}>+ Ajouter un document</button>}
          </div>
          {!acces.identite && acces.complet && <p className="muted">Les documents d'identité et de séjour ne sont visibles que par la DRH, l'administrateur et le salarié.</p>}
          <table>
            <thead><tr><th>Type</th><th>Numéro</th><th>Début</th><th>Fin</th><th>Vérification DRH</th><th /></tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <td>
                    {refs.types_document[d.type]}
                    {d.titre_type && <div className="muted">{refs.types_titre[d.titre_type]}{d.titre_duree_ans ? ` (${d.titre_duree_ans} ans)` : ''}{d.titre_mention ? ` — ${d.titre_mention}` : ''}</div>}
                    {d.renouvellement_depose_le && <div className="muted">Renouvellement déposé le {D(d.renouvellement_depose_le)}</div>}
                    {d.apt_volume_heures != null && <div className="muted">{d.apt_volume_heures} h autorisées</div>}
                  </td>
                  <td>{d.numero || '—'}</td>
                  <td>{D(d.date_debut)}</td>
                  <td>{D(d.date_fin)}</td>
                  <td>{d.verifie_le ? <span className="badge badge-ok">Vérifié le {D(d.verifie_le)}</span> : <span className="badge badge-orange">À vérifier</span>}</td>
                  <td className="actions-ligne">
                    {d.fichier_id && <button type="button" className="btn-lien" onClick={() => action(() => voirScan(d))}>Scan</button>}
                    {d.renouvellement_preuve_id && <button type="button" className="btn-lien" onClick={() => action(() => voirScan(d, 'preuve'))}>Preuve</button>}
                    {acces.verification && !d.verifie_le && <button type="button" className="btn-petit" onClick={() => action(() => post(`/api/rh/documents/${d.id}/verifier`))}>Vérifier</button>}
                    {(acces.ecriture || (user.salarie_id === s.id && !d.verifie_le)) && <button type="button" className="btn-lien" onClick={() => setModal({ type: 'document', doc: d })}>Modifier</button>}
                    {acces.verification && <button type="button" className="btn-lien danger" onClick={() => window.confirm('Supprimer ce document ?') && action(() => del(`/api/rh/documents/${d.id}`))}>Supprimer</button>}
                  </td>
                </tr>
              ))}
              {!documents.length && <tr><td colSpan={6} className="muted">Aucun document.</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {onglet === 'contrats' && (
        <section className="panneau">
          <div className="titre-section">
            <h2>Contrats</h2>
            {acces.ecriture && <button type="button" onClick={() => setModal({ type: 'contrat' })}>+ Nouveau contrat ou avenant</button>}
          </div>
          <table>
            <thead><tr><th>Type</th><th>Début</th><th>Fin</th><th>Fin d'essai</th><th>Durée</th><th>Détails</th><th /></tr></thead>
            <tbody>
              {contrats.map((k) => (
                <tr key={k.id} className={c.contrat_actif?.id === k.id ? 'ligne-active' : ''}>
                  <td>{typeContrat(k.type_code)}{c.contrat_actif?.id === k.id && <span className="badge badge-ok">en cours</span>}{k.avenant_de && <div className="muted">Avenant</div>}</td>
                  <td>{D(k.date_debut)}</td><td>{D(k.date_fin)}</td><td>{D(k.fin_periode_essai)}</td>
                  <td>{k.duree_hebdo_h ? `${k.duree_hebdo_h} h/sem.` : k.duree_mensuelle_h ? `${k.duree_mensuelle_h} h/mois` : '—'}</td>
                  <td className="muted">{Object.entries(k.details || {}).filter(([, v]) => v !== '' && v != null).map(([x, v]) => `${x.replace(/_/g, ' ')} : ${v === true ? 'oui' : v}`).join(' · ')}</td>
                  <td className="actions-ligne">
                    {acces.ecriture && <button type="button" className="btn-lien" onClick={() => setModal({ type: 'contrat', contrat: k })}>Modifier</button>}
                    {acces.ecriture && <button type="button" className="btn-lien danger" onClick={() => window.confirm('Supprimer ce contrat ?') && action(() => del(`/api/rh/contrats/${k.id}`))}>Supprimer</button>}
                  </td>
                </tr>
              ))}
              {!contrats.length && <tr><td colSpan={7} className="muted">{acces.complet ? 'Aucun contrat.' : 'Non visible avec vos droits.'}</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {onglet === 'identite' && (
        <section className="panneau">
          <h2>Identité et rattachement</h2>
          <dl className="fiche">
            {[
              ['Date de naissance', D(s.date_naissance)], ['Nationalité', s.nationalite], ['Département', s.departement],
              ['N° de sécurité sociale', s.nir], ['E-mail', s.email], ['Téléphone', s.telephone], ['Adresse', s.adresse],
              ['Site principal', nom(refs.sites, s.site_id)], ['Sites autorisés', s.sites.map((x) => nom(refs.sites, x)).join(', ') || '—'],
              ["Chef d'équipe", refs.salaries.find((x) => x.id === s.chef_equipe_id)?.nom], ['Manager', refs.salaries.find((x) => x.id === s.manager_id)?.nom],
              ['Permis', s.categories_permis], ["Donneurs d'ordre", s.donneurs_ordre],
              ['Étudiant', s.etudiant ? 'Oui' : 'Non'], ['Vérification préfecture', s.verif_prefecture_demande_le ? `Demandée le ${D(s.verif_prefecture_demande_le)}${s.verif_prefecture_reponse ? ` — ${s.verif_prefecture_reponse.replace('_', ' ')}` : ''}` : undefined],
            ].filter(([, v]) => v !== undefined).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '—'}</dd></div>)}
          </dl>
        </section>
      )}

      {onglet === 'echeances' && (
        <section className="panneau">
          <h2>Échéances suivies</h2>
          <table>
            <thead><tr><th>Échéance</th><th>Date</th><th>Délai</th><th>Effet</th></tr></thead>
            <tbody>
              {echeances.map((e) => <tr key={e.cle}><td>{e.libelle}</td><td>{D(e.date)}</td><td><Jours jours={e.jours} /></td><td className="muted">{e.effet}</td></tr>)}
              {!echeances.length && <tr><td colSpan={4} className="muted">Aucune échéance (seuls les documents vérifiés sont suivis).</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      {onglet === 'alertes' && <AlertesSalarie id={s.id} />}

      {modal?.type === 'salarie' && (
        <Modal titre="Modifier le dossier" onClose={fermer} large>
          <FormulaireSalarie
            refs={refs} identite={acces.identite} nir={'nir' in s}
            initial={{ ...s, sites: undefined, sites_autorises: s.sites }}
            onAnnuler={fermer}
            onSubmit={async (v) => {
              const { sites_autorises: _sa, conformite_statut: _cs, conformite_calculee_le: _cc, cree_le: _c, id: _i, ...corps } = v;
              await put(`/api/rh/salaries/${s.id}`, versSalarie(corps));
              fermer();
              recharger();
            }}
          />
          <SitesAutorises s={s} refs={refs} onChange={recharger} />
        </Modal>
      )}
      {modal?.type === 'contrat' && (
        <Modal titre={modal.contrat ? 'Modifier le contrat' : 'Nouveau contrat'} onClose={fermer} large>
          <Formulaire
            champs={champsContrat(refs)} initial={modal.contrat ? depuisContrat(modal.contrat) : {}} onAnnuler={fermer}
            onSubmit={async (v) => {
              const { id: _i, salarie_id: _s, cree_le: _c, ...corps } = versContrat(v);
              if (modal.contrat) await put(`/api/rh/contrats/${modal.contrat.id}`, corps);
              else await post(`/api/rh/salaries/${s.id}/contrats`, corps);
              fermer();
              recharger();
            }}
          />
        </Modal>
      )}
      {modal?.type === 'document' && (
        <Modal titre={modal.doc ? 'Modifier le document' : 'Ajouter un document'} onClose={fermer} large>
          {modal.doc?.verifie_le && <p className="alerte alerte-orange">Modifier ce document annulera sa vérification : la DRH devra le vérifier à nouveau.</p>}
          <Formulaire champs={champsDocument(refs, { identite: acces.identite })} initial={modal.doc || {}} onAnnuler={fermer} onSubmit={(v) => enregistrerDocument(v, modal.doc)} />
        </Modal>
      )}
    </>
  );
}

function SitesAutorises({ s, refs, onChange }) {
  const [sites, setSites] = useState(s.sites);
  const [erreur, setErreur] = useState(null);
  const basculer = async (id) => {
    const nouveaux = sites.includes(id) ? sites.filter((x) => x !== id) : [...sites, id];
    try {
      await put(`/api/rh/salaries/${s.id}`, { sites: nouveaux });
      setSites(nouveaux);
      onChange();
    } catch (e) { setErreur(e); }
  };
  return (
    <fieldset className="sites-autorises">
      <legend>Autres sites autorisés</legend>
      {refs.sites.filter((x) => x.id !== s.site_id).map((x) => (
        <label key={x.id} className="champ-case"><input type="checkbox" checked={sites.includes(x.id)} onChange={() => basculer(x.id)} /> {x.nom}</label>
      ))}
      <Erreur erreur={erreur} />
    </fieldset>
  );
}

function AlertesSalarie({ id }) {
  const { data, erreur } = useApi(`/api/rh/salaries/${id}/alertes`);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  return (
    <section className="panneau">
      <h2>Alertes envoyées</h2>
      <p className="muted">Historique conservé pour prouver que l'entreprise a fait le nécessaire.</p>
      <table>
        <thead><tr><th>Envoyée le</th><th>Palier</th><th>Destinataire</th><th>Rôle</th><th>Canal</th><th>Objet</th></tr></thead>
        <tbody>
          {data.map((a) => <tr key={a.id}><td>{a.envoye_le}</td><td>{a.palier}</td><td>{a.destinataire}</td><td>{a.role}</td><td>{a.canal}</td><td>{a.sujet}</td></tr>)}
          {!data.length && <tr><td colSpan={6} className="muted">Aucune alerte envoyée.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
