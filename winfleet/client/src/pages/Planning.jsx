import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, del, post, put, qs } from '../api.js';
import { Chargement, D, Erreur, Modal } from '../components/ui.jsx';
import { useApp } from '../contexte.js';
import { useApi } from '../hooks.js';

const JOURS = ['Dim.', 'Lun.', 'Mar.', 'Mer.', 'Jeu.', 'Ven.', 'Sam.'];
const ajouterJours = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dimanche = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return ajouterJours(iso, -d.getUTCDay());
};
const aujourdhui = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())).toISOString().slice(0, 10);
};
const court = (t) => t.replace(/^0/, '').replace(':00', 'h').replace(':', 'h');
const STATUT_CLASSE = { brouillon: 'neutre', renvoye: 'orange', soumis: 'orange', publie: 'ok', modifie: 'orange' };

export default function Planning() {
  const { refs, user } = useApp();
  const [params, setParams] = useSearchParams();
  const sitesAcces = refs.sites.filter((s) => user.droits?.preparer_planning?.perimetre === 'tous' || user.droits?.publier_planning?.perimetre === 'tous'
    || user.droits?.voir_salaries?.perimetre === 'tous' || user.sites.includes(s.id));
  const siteId = params.get('site_id') || String(sitesAcces[0]?.id || '');
  const debut = dimanche(params.get('debut') || aujourdhui());
  const donneur = params.get('donneur_ordre_id') || '';
  const cycle = params.get('cycle_id') || '';
  const set = (o) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(o)) (v ? p.set(k, v) : p.delete(k));
    setParams(p);
  };
  const { data: pref } = useApi('/api/planning/referentiels');
  const chemin = siteId ? `/api/planning/semaine${qs({ site_id: siteId, debut, donneur_ordre_id: donneur, cycle_id: cycle })}` : null;
  const { data: v, erreur, recharger } = useApi(chemin);
  const [modal, setModal] = useState(null);
  const [err, setErr] = useState(null);

  const anomaliesParCreneau = useMemo(() => {
    const m = new Map();
    for (const l of v?.lignes || []) for (const a of l.anomalies) for (const id of a.creneaux) m.set(id, [...(m.get(id) || []), a]);
    return m;
  }, [v]);

  if (!sitesAcces.length) return <p>Aucun site dans votre périmètre.</p>;
  if (erreur) return <Erreur erreur={erreur} />;
  if (!v || !pref) return <Chargement />;

  const action = async (fn) => {
    setErr(null);
    try { await fn(); recharger(); } catch (e) { setErr(e); }
  };
  const publier = async (confirme = false) => {
    setErr(null);
    try {
      await post(`/api/planning/semaines/${v.semaine.id}/publier`, { confirme_sous_volume: confirme });
      setModal(null);
      recharger();
    } catch (e) {
      if (e.code === 'SOUS_VOLUME') setModal({ type: 'sous_volume' });
      else setErr(e);
    }
  };
  const cyclesDuDonneur = pref.cycles.filter((c) => c.site_id === Number(siteId) && (!donneur || c.donneur_ordre_id === Number(donneur)));
  const donneursDuSite = pref.donneurs_ordre.filter((d) => pref.entrepots.some((e) => e.site_id === Number(siteId) && e.donneur_ordre_id === d.id));
  const s = v.semaine;
  const blocs = [['chauffeurs', 'Chauffeurs de la société'], ['hors_tournee', 'Personnel hors tournée']];
  const enRetard = s.statut !== 'publie' && new Date() > new Date(s.date_limite_publication);

  return (
    <>
      <div className="titre-page">
        <h1>Planning</h1>
        <div className="actions">
          {v.droits.preparer && ['brouillon', 'renvoye', 'modifie'].includes(s.statut) && (
            <button type="button" onClick={() => action(() => post(`/api/planning/semaines/${s.id}/soumettre`))}>Soumettre au manager</button>
          )}
          {v.droits.publier && s.statut === 'soumis' && (
            <button type="button" className="btn-secondaire" onClick={() => setModal({ type: 'renvoi' })}>Renvoyer</button>
          )}
          {v.droits.publier && s.statut !== 'publie' && (
            <button type="button" disabled={v.resume.bloquants > 0} title={v.resume.bloquants ? 'Corrigez les cases rouges avant de publier' : ''} onClick={() => publier(false)}>
              Valider et publier
            </button>
          )}
          {s.version > 0 && <button type="button" className="btn-secondaire" onClick={() => setModal({ type: 'lectures' })}>Lectures</button>}
        </div>
      </div>

      <div className="filtres">
        <select value={siteId} onChange={(e) => set({ site_id: e.target.value, donneur_ordre_id: '', cycle_id: '' })} aria-label="Site">
          {sitesAcces.map((x) => <option key={x.id} value={x.id}>{x.nom}</option>)}
        </select>
        <div className="semaine-nav">
          <button type="button" className="btn-secondaire" onClick={() => set({ debut: ajouterJours(debut, -7) })} aria-label="Semaine précédente">‹</button>
          <span>Semaine du {D(v.debut)} au {D(v.fin)}</span>
          <button type="button" className="btn-secondaire" onClick={() => set({ debut: ajouterJours(debut, 7) })} aria-label="Semaine suivante">›</button>
        </div>
        <select value={donneur} onChange={(e) => set({ donneur_ordre_id: e.target.value, cycle_id: '' })} aria-label="Donneur d'ordre">
          <option value="">Tous les donneurs d'ordre</option>
          {donneursDuSite.map((d) => <option key={d.id} value={d.id}>{d.nom}</option>)}
        </select>
        <select value={cycle} onChange={(e) => set({ cycle_id: e.target.value })} aria-label="Cycle">
          <option value="">Tous les cycles</option>
          {cyclesDuDonneur.map((c) => <option key={c.id} value={c.id}>{c.nom} ({court(c.heure_debut)}-{court(c.heure_fin)})</option>)}
        </select>
      </div>

      <div className="barre-statut">
        <span className={`badge badge-${STATUT_CLASSE[s.statut]}`}>{s.libelle_statut}</span>
        {s.version > 0 && <span className="muted">Version publiée : {s.version}</span>}
        <span className={enRetard ? 'texte-rouge' : 'muted'}>Publication attendue avant le {D(s.date_limite_publication.slice(0, 10))} à {s.date_limite_publication.slice(11)}</span>
        {v.resume.bloquants > 0 && <span className="badge badge-rouge">{v.resume.bloquants} erreur(s) bloquante(s)</span>}
        {v.resume.avertissements > 0 && <span className="badge badge-orange">{v.resume.avertissements} avertissement(s)</span>}
        {s.statut === 'renvoye' && s.commentaire && <span className="alerte alerte-orange">Renvoyé : {s.commentaire}</span>}
      </div>
      <Erreur erreur={err} />

      <div className="panneau planning">
        <table className="grille">
          <thead>
            <tr>
              <th className="col-nom">Salarié</th>
              {v.jours.map((d, i) => <th key={d}>{JOURS[i]} {D(d).slice(0, 5)}</th>)}
            </tr>
          </thead>
          <tbody>
            {v.previsions.length > 0 && <tr className="bloc"><td colSpan={8}>Prévisions des donneurs d'ordre</td></tr>}
            {v.previsions.map((p) => (
              <tr key={p.donneur_ordre_id} className="ligne-prevision">
                <td className="col-nom"><strong>{p.nom}</strong><div className="muted">Prévu / affecté</div></td>
                {v.jours.map((d) => {
                  const j = p.jours[d];
                  return (
                    <td key={d}>
                      <button type="button" className={`prevision prevision-${j.couleur}`} disabled={!v.droits.preparer}
                        onClick={() => setModal({ type: 'prevision', donneur: p, date: d, jour: j })}>
                        {j.prevues == null ? <span className="muted">+ prévision</span> : (
                          <>
                            <span>{j.prevues} prévues{j.revisee && <span title={`Prévision initiale : ${j.initiales}`}> ↗</span>}</span>
                            <span>{j.affectees} affectées</span>
                            <strong>{j.ecart > 0 ? `+${j.ecart}` : j.ecart}</strong>
                          </>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
            {blocs.map(([bloc, titre]) => {
              const lignes = v.lignes.filter((l) => l.bloc === bloc);
              if (!lignes.length) return null;
              return [
                <tr key={bloc} className="bloc">
                  <td>{titre}</td>
                  {v.jours.map((d) => {
                    const n = lignes.reduce((t, l) => t + l.creneaux.filter((c) => c.modifiable && c.date === d && (bloc === 'chauffeurs' ? c.type === 'tournee' : ['poste', 'tournee'].includes(c.type))).length, 0);
                    return <td key={d} className="muted">{n ? `${n} ${bloc === 'chauffeurs' ? 'tournée(s)' : 'poste(s)'}` : ''}</td>;
                  })}
                </tr>,
                ...lignes.map((l) => {
                  const semaineRouge = l.anomalies.filter((a) => !a.creneaux.length || ['REPOS_HEBDO', 'REPOS_35H', 'HEBDO_MAX', 'MOYENNE', 'MENSUEL'].includes(a.code))
                    .filter((a) => a.niveau !== 'information');
                  const info = l.anomalies.filter((a) => a.niveau === 'information');
                  const maintien = Object.values(l.statuts).find((x) => x.jours_maintien != null);
                  return (
                    <tr key={l.salarie.id} className={l.bloque_semaine ? 'ligne-grisee' : ''}>
                      <td className="col-nom">
                        <Link to={`/salaries/${l.salarie.id}`}>{l.salarie.prenom} {l.salarie.nom.toUpperCase()}</Link>
                        <div className="muted">{l.salarie.poste} · {l.heures.planifiees} h{l.heures.contrat ? ` / ${l.heures.contrat} h` : ''}</div>
                        {l.bloque_semaine && <span className="badge badge-rouge">Bloqué</span>}
                        {maintien && <span className="badge badge-orange">Maintien des droits J-{maintien.jours_maintien}</span>}
                        {semaineRouge.map((a, i) => <div key={i} className={`mini-alerte mini-${a.niveau}`}>{a.message}</div>)}
                        {info.map((a, i) => <div key={i} className="mini-alerte mini-information" title="Heures à compléter">ⓘ {a.message}</div>)}
                      </td>
                      {v.jours.map((d) => {
                        const st = l.statuts[d];
                        const cs = l.creneaux.filter((c) => c.date === d);
                        return (
                          <td key={d} className={`case ${st.statut === 'bloque' ? 'case-bloquee' : ''}`}>
                            {cs.map((c) => {
                              const an = anomaliesParCreneau.get(c.id) || [];
                              const niveau = an.some((a) => a.niveau === 'bloquant') ? 'rouge' : an.some((a) => a.niveau === 'avertissement') ? 'orange' : '';
                              const donneurNom = pref.donneurs_ordre.find((x) => x.id === c.donneur_ordre_id)?.nom;
                              return (
                                <button key={c.id} type="button" disabled={!c.modifiable || !v.droits.modifiable}
                                  className={`creneau creneau-${c.modifiable ? c.type : 'autre-site'} ${niveau ? `creneau-${niveau}` : ''}`}
                                  title={[...(c.modifiable ? [] : [`Affecté sur ${c.site_nom} (lecture seule)`]), ...an.map((a) => a.message), c.motif ? `Motif : ${c.motif}` : ''].filter(Boolean).join('\n')}
                                  onClick={() => setModal({ type: 'creneau', ligne: l, date: d, creneau: c })}>
                                  <span>{c.modifiable ? '' : `${c.site_nom} `}{court(c.heure_debut)}-{court(c.heure_fin)}</span>
                                  {c.modifiable && c.type === 'tournee' && <small>{donneurNom}{c.tournee ? ` · ${c.tournee}` : ''}</small>}
                                  {c.modifiable && c.type === 'poste' && c.poste_libelle && <small>{c.poste_libelle}</small>}
                                  {c.modifiable && ['repos', 'ecole'].includes(c.type) && <small>{pref.types_creneau[c.type]}</small>}
                                </button>
                              );
                            })}
                            {v.droits.modifiable && !l.bloque_semaine && (
                              <button type="button" className="ajout" aria-label={`Ajouter un créneau à ${l.salarie.prenom} le ${D(d)}`}
                                onClick={() => setModal({ type: 'creneau', ligne: l, date: d })}>+</button>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                }),
              ];
            })}
            {!v.lignes.length && <tr><td colSpan={8} className="muted">Aucun salarié rattaché ou autorisé sur ce site.</td></tr>}
          </tbody>
        </table>
      </div>

      <Synthese v={v} />

      {modal?.type === 'creneau' && (
        <ModalCreneau v={v} pref={pref} siteId={Number(siteId)} {...modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); recharger(); }} />
      )}
      {modal?.type === 'prevision' && (
        <ModalPrevision v={v} siteId={Number(siteId)} cycleId={cycle} {...modal} onClose={() => setModal(null)} onSaved={() => { setModal(null); recharger(); }} />
      )}
      {modal?.type === 'renvoi' && (
        <ModalRenvoi semaineId={s.id} onClose={() => setModal(null)} onSaved={() => { setModal(null); recharger(); }} />
      )}
      {modal?.type === 'sous_volume' && (
        <Modal titre="Salariés sous leur durée contractuelle" onClose={() => setModal(null)}>
          <p>Ces salariés n'atteignent pas le volume de leur contrat cette semaine. Confirmez que vous avez vu cette liste pour publier.</p>
          <ul>{v.resume.sous_volume.map((x) => <li key={x.salarie_id}>{x.nom} : {x.manque_h} h à compléter</li>)}</ul>
          <Erreur erreur={err} />
          <div className="actions">
            <button type="button" className="btn-secondaire" onClick={() => setModal(null)}>Annuler</button>
            <button type="button" onClick={() => publier(true)}>J'ai vu la liste, publier</button>
          </div>
        </Modal>
      )}
      {modal?.type === 'lectures' && <ModalLectures semaineId={s.id} onClose={() => setModal(null)} />}
    </>
  );
}

function Synthese({ v }) {
  const pb = v.lignes.flatMap((l) => l.anomalies.filter((a) => a.niveau !== 'information').map((a) => ({ ...a, nom: `${l.salarie.prenom} ${l.salarie.nom}` })));
  return (
    <div className="synthese">
      <section className="panneau">
        <h2>Problèmes à traiter</h2>
        {!pb.length ? <p className="muted">Aucun problème : le planning respecte les règles.</p> : (
          <ul className="liste-anomalies">
            {pb.sort((a, b) => (a.niveau === b.niveau ? a.date.localeCompare(b.date) : a.niveau === 'bloquant' ? -1 : 1)).map((a, i) => (
              <li key={i}><span className={`badge badge-${a.niveau === 'bloquant' ? 'rouge' : 'orange'}`}>{a.niveau === 'bloquant' ? 'Bloquant' : 'Avertissement'}</span> {D(a.date)} · <strong>{a.nom}</strong> — {a.message}</li>
            ))}
          </ul>
        )}
      </section>
      <section className="panneau">
        <h2>Heures à compléter</h2>
        {!v.resume.sous_volume.length ? <p className="muted">Tous les contrats sont couverts.</p> : (
          <ul className="liste-anomalies">
            {[...v.resume.sous_volume].sort((a, b) => b.manque_h - a.manque_h).map((x) => <li key={x.salarie_id}><strong>{x.nom}</strong> : {x.manque_h} h à compléter</li>)}
          </ul>
        )}
      </section>
      {v.historique.length > 0 && (
        <section className="panneau">
          <h2>Historique de validation</h2>
          <ul className="liste-anomalies">
            {v.historique.map((h) => <li key={h.id}>{h.le} — {h.action.replace(/_/g, ' ')} par {h.email || '—'}{h.commentaire ? ` : « ${h.commentaire} »` : ''}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

function ModalCreneau({ v, pref, siteId, ligne, date, creneau, onClose, onSaved }) {
  const donneurs = pref.donneurs_ordre.filter((d) => pref.entrepots.some((e) => e.site_id === siteId && e.donneur_ordre_id === d.id));
  const [f, setF] = useState(creneau ? { ...creneau } : {
    type: ligne.bloc === 'chauffeurs' ? 'tournee' : 'poste', heure_debut: '06:00', heure_fin: '13:00', pause_min: 0,
    donneur_ordre_id: donneurs.length === 1 ? donneurs[0].id : '',
  });
  const [motifRequis, setMotifRequis] = useState(null);
  const [motif, setMotif] = useState(creneau?.motif || '');
  const [erreur, setErreur] = useState(null);
  const s = (k, val) => setF((x) => ({ ...x, [k]: val }));
  const cycles = pref.cycles.filter((c) => c.site_id === siteId && c.donneur_ordre_id === Number(f.donneur_ordre_id));
  const modeles = pref.modeles.filter((m) => m.type === f.type);

  async function enregistrer(e) {
    e.preventDefault();
    setErreur(null);
    const corps = {
      salarie_id: ligne.salarie.id, date: f.date || date, heure_debut: f.heure_debut, heure_fin: f.heure_fin, pause_min: Number(f.pause_min) || 0,
      type: f.type, site_id: siteId, donneur_ordre_id: f.type === 'tournee' && f.donneur_ordre_id ? Number(f.donneur_ordre_id) : null,
      cycle_id: f.type === 'tournee' && f.cycle_id ? Number(f.cycle_id) : null, tournee: f.tournee || null, vehicule: f.vehicule || null,
      poste_libelle: f.type === 'poste' ? f.poste_libelle || null : null, motif: motif || undefined,
    };
    try {
      if (creneau) await put(`/api/planning/creneaux/${creneau.id}`, corps);
      else await post('/api/planning/creneaux', corps);
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MOTIF_REQUIS') setMotifRequis(err.message);
      else setErreur(err);
    }
  }

  return (
    <Modal titre={`${creneau ? 'Modifier' : 'Nouveau'} créneau — ${ligne.salarie.prenom} ${ligne.salarie.nom}, ${D(date)}`} onClose={onClose}>
      <form className="formulaire" onSubmit={enregistrer}>
        <div className="grille-champs">
          <label className="champ"><span>Type</span>
            <select value={f.type} onChange={(e) => s('type', e.target.value)}>
              {Object.entries(pref.types_creneau).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          {modeles.length > 0 && (
            <label className="champ"><span>Modèle d'horaires</span>
              <select value="" onChange={(e) => {
                const m = pref.modeles.find((x) => x.id === Number(e.target.value));
                if (m) setF((x) => ({ ...x, heure_debut: m.heure_debut, heure_fin: m.heure_fin, pause_min: m.pause_min, poste_libelle: m.poste_libelle || x.poste_libelle }));
              }}>
                <option value="">Choisir…</option>
                {modeles.map((m) => <option key={m.id} value={m.id}>{m.nom}</option>)}
              </select>
            </label>
          )}
          {f.type === 'tournee' && (
            <>
              <label className="champ"><span>Donneur d'ordre <b className="requis">*</b></span>
                <select value={f.donneur_ordre_id || ''} required onChange={(e) => setF((x) => ({ ...x, donneur_ordre_id: e.target.value, cycle_id: '' }))}>
                  <option value="">—</option>
                  {donneurs.map((d) => <option key={d.id} value={d.id}>{d.nom}</option>)}
                </select>
              </label>
              <label className="champ"><span>Cycle</span>
                <select value={f.cycle_id || ''} onChange={(e) => {
                  const c = cycles.find((x) => x.id === Number(e.target.value));
                  setF((x) => ({ ...x, cycle_id: e.target.value, ...(c ? { heure_debut: c.heure_debut, heure_fin: c.heure_fin } : {}) }));
                }}>
                  <option value="">—</option>
                  {cycles.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
                </select>
              </label>
              <label className="champ"><span>Tournée</span><input value={f.tournee || ''} onChange={(e) => s('tournee', e.target.value)} /></label>
              <label className="champ"><span>Véhicule</span><input value={f.vehicule || ''} onChange={(e) => s('vehicule', e.target.value)} /></label>
            </>
          )}
          {f.type === 'poste' && <label className="champ"><span>Poste occupé</span><input value={f.poste_libelle || ''} onChange={(e) => s('poste_libelle', e.target.value)} placeholder="Quai, bureau…" /></label>}
          <label className="champ"><span>Prise de poste</span><input type="time" required value={f.heure_debut} onChange={(e) => s('heure_debut', e.target.value)} /></label>
          <label className="champ"><span>Fin prévue</span><input type="time" required value={f.heure_fin} onChange={(e) => s('heure_fin', e.target.value)} /></label>
          <label className="champ"><span>Pause (min)</span><input type="number" min="0" value={f.pause_min} onChange={(e) => s('pause_min', e.target.value)} /></label>
        </div>
        {motifRequis && (
          <div className="alerte alerte-orange">
            <strong>Avertissement :</strong> {motifRequis}
            <label className="champ"><span>Motif (visible par le manager) <b className="requis">*</b></span>
              <textarea rows={2} required value={motif} onChange={(e) => setMotif(e.target.value)} autoFocus />
            </label>
          </div>
        )}
        <Erreur erreur={erreur} />
        <div className="actions">
          {creneau && <button type="button" className="btn-secondaire danger" onClick={async () => { try { await del(`/api/planning/creneaux/${creneau.id}`); onSaved(); } catch (e) { setErreur(e); } }}>Supprimer</button>}
          <button type="button" className="btn-secondaire" onClick={onClose}>Annuler</button>
          <button type="submit">{motifRequis ? 'Enregistrer avec ce motif' : 'Enregistrer'}</button>
        </div>
        {!v.droits.publier && v.semaine.statut === 'publie' && <p className="muted">Ce planning est publié : la modification devra être validée par le manager.</p>}
      </form>
    </Modal>
  );
}

function ModalPrevision({ siteId, cycleId, donneur, date, jour, onClose, onSaved }) {
  // Les prévisions se saisissent cycle par cycle (§ 6.1) ; sans cycle défini, une seule valeur pour la journée
  const lignes = donneur.cycles.length
    ? donneur.cycles.filter((c) => !cycleId || c.id === Number(cycleId)).map((c) => ({ cycle_id: c.id, nom: `${c.nom} (${court(c.heure_debut)}-${court(c.heure_fin)})` }))
    : [{ cycle_id: 0, nom: 'Journée' }];
  const initial = Object.fromEntries(lignes.map((l) => [l.cycle_id, { tournees: jour.par_cycle[l.cycle_id]?.tournees ?? '', colis: jour.par_cycle[l.cycle_id]?.colis ?? '' }]));
  const [valeurs, setValeurs] = useState(initial);
  const [source, setSource] = useState('');
  const [erreur, setErreur] = useState(null);
  const [historique, setHistorique] = useState(lignes.find((l) => jour.par_cycle[l.cycle_id])?.cycle_id ?? null);
  const idHisto = historique != null ? jour.par_cycle[historique]?.id : null;
  const { data: versions } = useApi(idHisto ? `/api/planning/previsions/${idHisto}/versions` : null);
  const { data: retraits } = useApi(jour.couleur === 'orange' ? `/api/planning/previsions/retraits${qs({ donneur_ordre_id: donneur.donneur_ordre_id, site_id: siteId, date })}` : null);
  const set = (c, k, v) => setValeurs((x) => ({ ...x, [c]: { ...x[c], [k]: v } }));

  async function enregistrer(e) {
    e.preventDefault();
    setErreur(null);
    try {
      for (const l of lignes) {
        const v = valeurs[l.cycle_id];
        const avant = initial[l.cycle_id];
        if (v.tournees === '' || (String(v.tournees) === String(avant.tournees) && String(v.colis) === String(avant.colis))) continue;
        await put('/api/planning/previsions', {
          donneur_ordre_id: donneur.donneur_ordre_id, site_id: siteId, cycle_id: l.cycle_id, date,
          tournees: Number(v.tournees), colis: v.colis === '' ? null : Number(v.colis), source: source || null,
        });
      }
      onSaved();
    } catch (err) { setErreur(err); }
  }

  return (
    <Modal titre={`Prévisions ${donneur.nom} — ${D(date)}`} onClose={onClose}>
      {jour.prevues != null && (
        <p className={`prevision prevision-${jour.couleur} prevision-large`}>
          {jour.prevues} prévues · {jour.affectees} affectées · écart {jour.ecart > 0 ? `+${jour.ecart}` : jour.ecart}
          {jour.revisee && <span> · prévision initiale {jour.initiales}</span>}
        </p>
      )}
      <form className="formulaire" onSubmit={enregistrer}>
        <table>
          <thead><tr><th>Cycle</th><th>Tournées</th><th>Colis</th><th /></tr></thead>
          <tbody>
            {lignes.map((l) => (
              <tr key={l.cycle_id}>
                <td>{l.nom}</td>
                <td><input type="number" min="0" className="petit" aria-label={`Tournées ${l.nom}`} value={valeurs[l.cycle_id].tournees} onChange={(e) => set(l.cycle_id, 'tournees', e.target.value)} /></td>
                <td><input type="number" min="0" className="petit" aria-label={`Colis ${l.nom}`} value={valeurs[l.cycle_id].colis} onChange={(e) => set(l.cycle_id, 'colis', e.target.value)} /></td>
                <td>{jour.par_cycle[l.cycle_id] && <button type="button" className="btn-lien" onClick={() => setHistorique(l.cycle_id)}>Historique</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <label className="champ"><span>Source de la révision</span><input value={source} onChange={(e) => setSource(e.target.value)} placeholder="E-mail, appel du donneur d'ordre, fichier…" /></label>
        <Erreur erreur={erreur} />
        <div className="actions"><button type="button" className="btn-secondaire" onClick={onClose}>Annuler</button><button type="submit">Enregistrer</button></div>
      </form>
      {retraits?.propositions?.length > 0 && (
        <div className="alerte alerte-orange">
          <strong>{retraits.surplus} affectation(s) à retirer — proposition :</strong>
          <ul>{retraits.propositions.map((p) => <li key={p.creneau_id}>{p.salarie}{p.tournee ? ` (tournée ${p.tournee})` : ''} — {p.categorie === 'au_dela_contrat' ? 'au-delà de son contrat' : p.contrat}{p.passe_sous_contrat ? ' ⚠ passerait sous sa durée contractuelle' : ''}</li>)}</ul>
          <small>Le dispatcher décide : retirez le créneau depuis la grille.</small>
        </div>
      )}
      {versions?.length > 0 && (
        <>
          <h3>Historique — {lignes.find((l) => l.cycle_id === historique)?.nom}</h3>
          <table>
            <thead><tr><th>Le</th><th>Par</th><th>Avant</th><th>Après</th><th>Source</th></tr></thead>
            <tbody>{versions.map((x) => <tr key={x.id}><td>{x.le}</td><td>{x.email}</td><td>{x.ancienne ?? '—'}</td><td>{x.nouvelle}</td><td>{x.source || '—'}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

function ModalRenvoi({ semaineId, onClose, onSaved }) {
  const [commentaire, setCommentaire] = useState('');
  const [erreur, setErreur] = useState(null);
  return (
    <Modal titre="Renvoyer le planning en brouillon" onClose={onClose}>
      <form className="formulaire" onSubmit={async (e) => {
        e.preventDefault();
        try { await post(`/api/planning/semaines/${semaineId}/renvoyer`, { commentaire }); onSaved(); } catch (err) { setErreur(err); }
      }}>
        <label className="champ"><span>Commentaire pour le dispatcher <b className="requis">*</b></span><textarea rows={3} required value={commentaire} onChange={(e) => setCommentaire(e.target.value)} /></label>
        <Erreur erreur={erreur} />
        <div className="actions"><button type="submit">Renvoyer</button></div>
      </form>
    </Modal>
  );
}

function ModalLectures({ semaineId, onClose }) {
  const { data } = useApi(`/api/planning/semaines/${semaineId}/lectures`);
  return (
    <Modal titre="Lecture du planning publié" onClose={onClose}>
      {!data ? <Chargement /> : (
        <table>
          <thead><tr><th>Salarié</th><th>Lu le</th></tr></thead>
          <tbody>{data.map((x) => <tr key={x.id}><td>{x.prenom} {x.nom}</td><td>{x.lu_le || <span className="badge badge-orange">Pas encore lu</span>}</td></tr>)}</tbody>
        </table>
      )}
    </Modal>
  );
}

export function MonPlanning() {
  const [debut, setDebut] = useState(dimanche(aujourdhui()));
  const { data, erreur, recharger } = useApi(`/api/planning/mon-planning?debut=${debut}`);
  if (erreur) return <Erreur erreur={erreur} />;
  if (!data) return <Chargement />;
  return (
    <div className="mon-planning">
      <div className="titre-page">
        <h1>Mon planning</h1>
        <div className="semaine-nav">
          <button type="button" className="btn-secondaire" onClick={() => setDebut(ajouterJours(debut, -7))} aria-label="Semaine précédente">‹</button>
          <button type="button" className="btn-secondaire" onClick={() => setDebut(ajouterJours(debut, 7))} aria-label="Semaine suivante">›</button>
        </div>
      </div>
      {data.semaines.map((sem) => {
        const nonLues = sem.publications.filter((p) => !p.lu_le);
        return (
          <section key={sem.debut} className="panneau">
            <div className="titre-section">
              <h2>Semaine du {D(sem.debut)} · {sem.heures} h</h2>
              {nonLues.length > 0 && <button type="button" onClick={() => post('/api/planning/mon-planning/lu', { publications: nonLues }).then(recharger)}>J'ai lu mon planning</button>}
              {sem.publications.length > 0 && !nonLues.length && <span className="badge badge-ok">Lu</span>}
            </div>
            {!sem.creneaux.length ? <p className="muted">Aucun planning publié pour cette semaine.</p> : (
              <ul className="jours-mobile">
                {Array.from({ length: 7 }, (_, i) => ajouterJours(sem.debut, i)).map((d, i) => {
                  const cs = sem.creneaux.filter((c) => c.date === d);
                  return (
                    <li key={d} className={cs.length ? '' : 'repos'}>
                      <div className="jour-nom">{JOURS[i]} {D(d).slice(0, 5)}</div>
                      {!cs.length ? <div className="muted">Repos</div> : cs.map((c, k) => (
                        <div key={k} className={`creneau creneau-${c.type}`}>
                          <span>{court(c.heure_debut)} – {court(c.heure_fin)}</span>
                          <small>
                            {c.site_nom}{c.type === 'tournee' ? ` · ${data.donneurs[c.donneur_ordre_id] || ''}${c.tournee ? ` · tournée ${c.tournee}` : ''}${c.vehicule ? ` · ${c.vehicule}` : ''}` : ''}
                            {c.poste_libelle ? ` · ${c.poste_libelle}` : ''}{c.type === 'ecole' ? " · Jour d'école" : ''}
                          </small>
                        </div>
                      ))}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

