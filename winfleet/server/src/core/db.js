// Base de données WinFleet (SQLite intégré à Node pour le développement).
// Le schéma reste en SQL standard pour faciliter le passage à PostgreSQL (CDC § 14.1).

import { DatabaseSync } from 'node:sqlite';
import { PROFILS_DEFAUT } from '../modules/rh/droits.js';
import { PARAMETRES_DEFAUT } from '../modules/rh/parametres.js';
import { MODELES_DEFAUT, SCHEMA_PLANNING } from '../modules/planning/schema.js';
import { SCHEMA_SOUS_TRAITANCE } from '../modules/sous_traitance/schema.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL UNIQUE,
  adresse TEXT,
  latitude REAL,
  longitude REAL,
  rayon_pointage_m INTEGER NOT NULL DEFAULT 500,
  actif INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS postes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL UNIQUE,
  fait_tournees INTEGER NOT NULL DEFAULT 0,
  pointage_geolocalise INTEGER NOT NULL DEFAULT 1,
  note_classement INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS types_contrat (
  code TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  temps_partiel INTEGER NOT NULL DEFAULT 0,
  a_date_fin INTEGER NOT NULL DEFAULT 0,
  champs TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS profils (
  code TEXT PRIMARY KEY,
  nom TEXT NOT NULL,
  droits TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS salaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  matricule TEXT NOT NULL UNIQUE,
  nom TEXT NOT NULL,
  prenom TEXT NOT NULL,
  date_naissance TEXT,
  nationalite TEXT NOT NULL DEFAULT 'FR',
  email TEXT,
  telephone TEXT,
  adresse TEXT,
  departement TEXT,
  nir TEXT,
  poste_id INTEGER REFERENCES postes(id),
  site_id INTEGER REFERENCES sites(id),
  chef_equipe_id INTEGER REFERENCES salaries(id),
  manager_id INTEGER REFERENCES salaries(id),
  statut TEXT NOT NULL DEFAULT 'actif',
  categories_permis TEXT,
  donneurs_ordre TEXT,
  soumis_fimo_fco INTEGER NOT NULL DEFAULT 0,
  soumis_carte_conducteur INTEGER NOT NULL DEFAULT 0,
  etudiant INTEGER NOT NULL DEFAULT 0,
  duree_etudes_mois INTEGER,
  heures_autres_employeurs REAL NOT NULL DEFAULT 0,
  apt_requise INTEGER NOT NULL DEFAULT 0,
  verif_prefecture_demande_le TEXT,
  verif_prefecture_reponse TEXT,
  verif_prefecture_reponse_le TEXT,
  conformite_statut TEXT,
  conformite_calculee_le TEXT,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS salaries_sites (
  salarie_id INTEGER NOT NULL REFERENCES salaries(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (salarie_id, site_id)
);

CREATE TABLE IF NOT EXISTS contrats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salarie_id INTEGER NOT NULL REFERENCES salaries(id) ON DELETE CASCADE,
  type_code TEXT NOT NULL REFERENCES types_contrat(code),
  date_debut TEXT NOT NULL,
  date_fin TEXT,
  fin_periode_essai TEXT,
  duree_hebdo_h REAL,
  duree_mensuelle_h REAL,
  plafond_heures_compl_h REAL,
  details TEXT NOT NULL DEFAULT '{}',
  avenant_de INTEGER REFERENCES contrats(id),
  fichier_id INTEGER REFERENCES fichiers(id),
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fichiers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL,
  mime TEXT NOT NULL,
  taille INTEGER NOT NULL,
  chemin TEXT NOT NULL,
  iv TEXT NOT NULL,
  tag TEXT NOT NULL,
  depose_par INTEGER,
  depose_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salarie_id INTEGER NOT NULL REFERENCES salaries(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  numero TEXT,
  date_debut TEXT,
  date_fin TEXT,
  titre_type TEXT,
  titre_mention TEXT,
  titre_duree_ans INTEGER,
  convention_plus_un_an INTEGER NOT NULL DEFAULT 0,
  apt_volume_heures REAL,
  apt_employeur TEXT,
  renouvellement_depose_le TEXT,
  renouvellement_preuve_id INTEGER REFERENCES fichiers(id),
  fichier_id INTEGER REFERENCES fichiers(id),
  verifie_par INTEGER,
  verifie_le TEXT,
  cree_par INTEGER,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS utilisateurs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  mot_de_passe TEXT NOT NULL,
  profil_code TEXT NOT NULL REFERENCES profils(code),
  salarie_id INTEGER REFERENCES salaries(id),
  droits_specifiques TEXT NOT NULL DEFAULT '{}',
  totp_secret TEXT,
  totp_actif INTEGER NOT NULL DEFAULT 0,
  actif INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  utilisateur_id INTEGER NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
  mfa_ok INTEGER NOT NULL DEFAULT 0,
  expire_le TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS parametres (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL,
  date_effet TEXT,
  modifie_par INTEGER,
  modifie_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS alertes_envoyees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  echeance_cle TEXT NOT NULL,
  palier TEXT NOT NULL,
  salarie_id INTEGER,
  destinataire TEXT NOT NULL,
  role TEXT NOT NULL,
  canal TEXT NOT NULL,
  sujet TEXT NOT NULL,
  corps TEXT NOT NULL,
  envoye_le TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (echeance_cle, palier, destinataire, canal)
);

CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  utilisateur_id INTEGER,
  action TEXT NOT NULL,
  objet TEXT NOT NULL,
  objet_id INTEGER,
  avant TEXT,
  apres TEXT,
  le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS taches_executions (
  nom TEXT PRIMARY KEY,
  derniere_le TEXT NOT NULL
);
`;

const POSTES = [
  ['Chauffeur livreur', 1, 1, 1],
  ['Manutentionnaire', 0, 1, 0],
  ["Chef d'équipe", 0, 1, 0],
  ['Chef de parc', 0, 1, 0],
  ['Dispatcher', 0, 1, 0],
  ['Manager', 0, 1, 0],
  ['Administratif / agent de bureau', 0, 1, 0],
];

const TYPES_CONTRAT = [
  ['CDI_TP', 'CDI temps plein', 0, 0, []],
  ['CDI_PARTIEL', 'CDI temps partiel', 1, 0, ['repartition_jours']],
  ['CDD', 'CDD (temps plein ou partiel)', 0, 1, ['motif', 'salarie_remplace', 'renouvellements']],
  ['MISSION', "Contrat de mission (intérim)", 0, 1, ['agence_interim', 'numero_mission']],
  ['APPRENTISSAGE', "Contrat d'apprentissage", 0, 1, ['ecole', 'tuteur', 'rythme', 'valide_opco']],
  ['PRO', 'Contrat de professionnalisation', 0, 1, ['organisme', 'tuteur']],
  ['ETUDIANT', 'Contrat étudiant (CDD ou CDI à temps partiel)', 1, 0, ['etablissement']],
];

export function openDb(file = process.env.WINFLEET_DB || 'winfleet.db') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  db.exec(SCHEMA_PLANNING);
  db.exec(SCHEMA_SOUS_TRAITANCE);
  migrer(db);
  seedReferentiels(db);
  return db;
}

/** Ajout des colonnes apparues après la création d'une base existante. */
function migrer(db) {
  const colonnes = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  if (!colonnes('contrats').includes('plafond_mensuel_h')) db.exec('ALTER TABLE contrats ADD COLUMN plafond_mensuel_h REAL');
  if (!colonnes('utilisateurs').includes('sous_traitant_id')) db.exec('ALTER TABLE utilisateurs ADD COLUMN sous_traitant_id INTEGER REFERENCES sous_traitants(id)');
}

function seedReferentiels(db) {
  const m = db.prepare('INSERT OR IGNORE INTO modeles_horaires (nom, type, heure_debut, heure_fin, pause_min, poste_libelle) VALUES (?, ?, ?, ?, ?, ?)');
  for (const row of MODELES_DEFAUT) m.run(...row);
  const p = db.prepare('INSERT OR IGNORE INTO postes (nom, fait_tournees, pointage_geolocalise, note_classement) VALUES (?, ?, ?, ?)');
  for (const row of POSTES) p.run(...row);
  const t = db.prepare('INSERT OR IGNORE INTO types_contrat (code, nom, temps_partiel, a_date_fin, champs) VALUES (?, ?, ?, ?, ?)');
  for (const [code, nom, tp, fin, champs] of TYPES_CONTRAT) t.run(code, nom, tp, fin, JSON.stringify(champs));
  const pr = db.prepare('INSERT OR IGNORE INTO profils (code, nom, droits) VALUES (?, ?, ?)');
  for (const [code, { nom, droits }] of Object.entries(PROFILS_DEFAUT)) pr.run(code, nom, JSON.stringify(droits));
  const pa = db.prepare('INSERT OR IGNORE INTO parametres (cle, valeur) VALUES (?, ?)');
  for (const [cle, valeur] of Object.entries(PARAMETRES_DEFAUT)) pa.run(cle, JSON.stringify(valeur));
}

/** Exécute fn dans une transaction. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
