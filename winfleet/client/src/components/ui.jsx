import { useEffect, useState } from 'react';
import { fmtDate } from '../api.js';

export function Erreur({ erreur }) {
  if (!erreur) return null;
  return <div className="alerte alerte-erreur" role="alert">{erreur.message || String(erreur)}</div>;
}

export function Chargement() {
  return <p className="muted">Chargement…</p>;
}

const STATUTS = {
  autorise: ['ok', 'Autorisé'],
  maintien_droits: ['orange', 'Maintien des droits'],
  bloque: ['rouge', 'Bloqué'],
};

export function BadgeConformite({ conformite }) {
  if (!conformite) return null;
  const [cls, label] = STATUTS[conformite.statut] || ['', conformite.statut];
  return (
    <span className="badges">
      <span className={`badge badge-${cls}`}>{label}</span>
      {conformite.maintien && <span className="badge badge-orange">J-{conformite.maintien.jours_restants}</span>}
      {conformite.statut !== 'bloque' && conformite.tournees_autorisees === false && <span className="badge badge-rouge-clair">Tournées bloquées</span>}
      {conformite.plafond && conformite.plafond.niveau !== 'ok' && (
        <span className={`badge badge-${conformite.plafond.niveau === 'orange' ? 'orange' : 'rouge'}`}>Plafond {conformite.plafond.pct} %</span>
      )}
    </span>
  );
}

export function Jours({ jours }) {
  const cls = jours < 0 ? 'rouge' : jours <= 2 ? 'rouge' : jours <= 14 ? 'orange' : 'neutre';
  return <span className={`badge badge-${cls}`}>{jours < 0 ? `dépassé de ${-jours} j` : jours === 0 ? "aujourd'hui" : `J-${jours}`}</span>;
}

export function Modal({ titre, onClose, children, large }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-fond" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${large ? 'modal-large' : ''}`} role="dialog" aria-modal="true" aria-label={titre}>
        <header>
          <h2>{titre}</h2>
          <button type="button" className="btn-icone" onClick={onClose} aria-label="Fermer">×</button>
        </header>
        {children}
      </div>
    </div>
  );
}

/**
 * Formulaire généré à partir d'une liste de champs.
 * champ : { nom, label, type: text|date|number|select|checkbox|textarea|file, options: [[valeur, label]], requis, aide, visible(valeurs) }
 */
export function Formulaire({ champs, initial = {}, onSubmit, libelle = 'Enregistrer', onAnnuler }) {
  const [valeurs, setValeurs] = useState(initial);
  const [erreur, setErreur] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const set = (nom, v) => setValeurs((x) => ({ ...x, [nom]: v }));

  async function submit(e) {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    try {
      await onSubmit(valeurs);
    } catch (err) {
      setErreur(err);
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <form onSubmit={submit} className="formulaire">
      <div className="grille-champs">
        {champs.filter((c) => !c.visible || c.visible(valeurs)).map((c) => (
          <label key={c.nom} className={`champ ${c.type === 'checkbox' ? 'champ-case' : ''} ${c.large ? 'champ-large' : ''}`}>
            {c.type === 'checkbox' ? (
              <>
                <input type="checkbox" checked={Boolean(valeurs[c.nom])} onChange={(e) => set(c.nom, e.target.checked)} />
                <span>{c.label}</span>
              </>
            ) : (
              <>
                <span>{c.label}{c.requis && <b className="requis"> *</b>}</span>
                {c.type === 'select' ? (
                  <select value={valeurs[c.nom] ?? ''} required={c.requis} onChange={(e) => set(c.nom, e.target.value)}>
                    <option value="">—</option>
                    {c.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                ) : c.type === 'textarea' ? (
                  <textarea rows={3} value={valeurs[c.nom] ?? ''} onChange={(e) => set(c.nom, e.target.value)} />
                ) : c.type === 'file' ? (
                  <input type="file" accept="application/pdf,image/*" onChange={(e) => set(c.nom, e.target.files[0])} />
                ) : (
                  <input
                    type={c.type || 'text'} value={valeurs[c.nom] ?? ''} required={c.requis} step={c.type === 'number' ? 'any' : undefined}
                    onChange={(e) => set(c.nom, e.target.value)}
                  />
                )}
              </>
            )}
            {c.aide && <small className="muted">{c.aide}</small>}
          </label>
        ))}
      </div>
      <Erreur erreur={erreur} />
      <div className="actions">
        {onAnnuler && <button type="button" className="btn-secondaire" onClick={onAnnuler}>Annuler</button>}
        <button type="submit" disabled={envoi}>{envoi ? 'Enregistrement…' : libelle}</button>
      </div>
    </form>
  );
}

export const D = fmtDate;
