// Paramètres modifiables par l'administrateur (jamais de valeurs en dur dans les règles).
// Les valeurs ci-dessous sont les valeurs de départ du cahier des charges.

export const PARAMETRES_DEFAUT = {
  // § 4.1 – pays dont les ressortissants n'ont pas besoin de titre de séjour (UE, EEE, Suisse)
  pays_sans_titre: [
    'FR', 'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV',
    'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'CH',
  ],
  // § 4.2 – maintien des droits après expiration du titre (point juridique n° 1)
  maintien_droits_mois: 3,
  // Départements où la règle de maintien s'applique aussi aux autres cartes pluriannuelles
  departements_maintien_pluriannuelle: [],
  // § 4.3 – plafonds étudiants (points juridiques n° 2 et 3)
  etudiant_plafond_annuel_h: 964,
  etudiant_algerien_part_duree_reference: 0.5,
  duree_annuelle_reference_branche_h: 1700,
  nationalites_apt_etudiant: ['DZ'],
  etudiant_periode_decompte: '12_mois_glissants_titre',
  etudiant_seuils_pct: { orange: 80, rouge: 95, blocage: 100 },
  // § 5 – paliers d'alerte (jours avant l'échéance), par type d'échéance
  paliers_alertes: {
    titre_sejour: [30, 14, 2, 0],
    apt: [14, 2, 0],
    recepisse: [14, 2, 0],
    maintien_droits: [30, 14, 2, 0],
    fin_contrat: [14, 2, 0],
    fin_periode_essai: [14, 2, 0],
    visite_medicale: [14, 2, 0],
    permis: [14, 2, 0],
    fimo_fco: [14, 2, 0],
    carte_conducteur: [14, 2, 0],
  },
  recapitulatif_horizon_jours: 30,
  // § 14.1 – tâches planifiées (heure locale du serveur)
  heure_envoi_alertes: '06:00',
  heure_recalcul_nuit: '01:00',
};

export function lireParametres(db) {
  const out = { ...PARAMETRES_DEFAUT };
  for (const row of db.prepare('SELECT cle, valeur FROM parametres').all()) {
    out[row.cle] = JSON.parse(row.valeur);
  }
  return out;
}
