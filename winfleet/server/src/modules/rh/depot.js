// Accès aux données du module RH.

import { evaluerConformite } from './conformite.js';
import { lireParametres } from './parametres.js';

const BOOLEENS = ['soumis_fimo_fco', 'soumis_carte_conducteur', 'etudiant', 'apt_requise'];

export function chargerSalarie(db, id) {
  const s = db.prepare('SELECT * FROM salaries WHERE id = ?').get(id);
  if (!s) return null;
  for (const k of BOOLEENS) s[k] = Boolean(s[k]);
  s.sites = db.prepare('SELECT site_id FROM salaries_sites WHERE salarie_id = ?').all(id).map((r) => r.site_id);
  return { ...s };
}

export function chargerContrats(db, salarieId) {
  return db.prepare('SELECT * FROM contrats WHERE salarie_id = ? ORDER BY date_debut DESC').all(salarieId)
    .map((c) => ({ ...c, details: JSON.parse(c.details || '{}') }));
}

export function chargerDocuments(db, salarieId) {
  return db.prepare('SELECT * FROM documents WHERE salarie_id = ? ORDER BY type, date_fin DESC').all(salarieId)
    .map((d) => ({ ...d, convention_plus_un_an: Boolean(d.convention_plus_un_an) }));
}

/**
 * Heures planifiées et pointées d'un salarié sur une période.
 * Le planning (lot 2) et le pointage (lot 3) enregistreront ici leur fournisseur d'heures.
 */
let fournisseurHeures = () => 0;
export function definirFournisseurHeures(fn) {
  fournisseurHeures = fn;
}

export function conformiteSalarie(db, id, date, params = lireParametres(db)) {
  const salarie = chargerSalarie(db, id);
  if (!salarie) return null;
  const poste = salarie.poste_id ? db.prepare('SELECT * FROM postes WHERE id = ?').get(salarie.poste_id) : null;
  return evaluerConformite({
    salarie,
    poste,
    contrats: chargerContrats(db, id),
    documents: chargerDocuments(db, id),
    params,
    date,
    heures: (debut, fin) => fournisseurHeures(db, id, debut, fin),
  });
}
