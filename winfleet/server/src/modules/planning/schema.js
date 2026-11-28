// Tables du planning (CDC § 6 et 14.2).
export const SCHEMA_PLANNING = `
CREATE TABLE IF NOT EXISTS donneurs_ordre (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL UNIQUE,
  taux_max_sous_traitance REAL NOT NULL DEFAULT 0,
  contacts TEXT,
  actif INTEGER NOT NULL DEFAULT 1
);

-- Un entrepôt = un site servant un donneur d'ordre ; il a ses cycles
CREATE TABLE IF NOT EXISTS entrepots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  donneur_ordre_id INTEGER NOT NULL REFERENCES donneurs_ordre(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  UNIQUE (donneur_ordre_id, site_id)
);

CREATE TABLE IF NOT EXISTS cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entrepot_id INTEGER NOT NULL REFERENCES entrepots(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  heure_debut TEXT NOT NULL,
  heure_fin TEXT NOT NULL,
  ordre INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS modeles_horaires (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nom TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'poste',
  heure_debut TEXT NOT NULL,
  heure_fin TEXT NOT NULL,
  pause_min INTEGER NOT NULL DEFAULT 0,
  poste_libelle TEXT
);

CREATE TABLE IF NOT EXISTS trajets_sites (
  site_a INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  site_b INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  minutes INTEGER NOT NULL,
  PRIMARY KEY (site_a, site_b)
);

CREATE TABLE IF NOT EXISTS semaines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id INTEGER NOT NULL REFERENCES sites(id),
  debut TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'brouillon',
  version INTEGER NOT NULL DEFAULT 0,
  commentaire TEXT,
  UNIQUE (site_id, debut)
);

CREATE TABLE IF NOT EXISTS semaines_historique (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  semaine_id INTEGER NOT NULL REFERENCES semaines(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  utilisateur_id INTEGER,
  commentaire TEXT,
  le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS creneaux (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  salarie_id INTEGER NOT NULL REFERENCES salaries(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  heure_debut TEXT NOT NULL,
  heure_fin TEXT NOT NULL,
  pause_min INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL,
  site_id INTEGER NOT NULL REFERENCES sites(id),
  donneur_ordre_id INTEGER REFERENCES donneurs_ordre(id),
  cycle_id INTEGER REFERENCES cycles(id),
  tournee TEXT,
  vehicule TEXT,
  poste_libelle TEXT,
  motif TEXT,
  cree_par INTEGER,
  modifie_par INTEGER,
  modifie_le TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS creneaux_salarie_date ON creneaux (salarie_id, date);
CREATE INDEX IF NOT EXISTS creneaux_site_date ON creneaux (site_id, date);

CREATE TABLE IF NOT EXISTS publications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  semaine_id INTEGER NOT NULL REFERENCES semaines(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  contenu TEXT NOT NULL,
  publie_par INTEGER,
  publie_le TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (semaine_id, version)
);

CREATE TABLE IF NOT EXISTS lectures (
  salarie_id INTEGER NOT NULL REFERENCES salaries(id) ON DELETE CASCADE,
  semaine_id INTEGER NOT NULL REFERENCES semaines(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  lu_le TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (salarie_id, semaine_id, version)
);

-- cycle_id = 0 : prévision sans cycle
CREATE TABLE IF NOT EXISTS previsions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  donneur_ordre_id INTEGER NOT NULL REFERENCES donneurs_ordre(id),
  site_id INTEGER NOT NULL REFERENCES sites(id),
  cycle_id INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  tournees INTEGER NOT NULL,
  colis INTEGER,
  initiale INTEGER NOT NULL,
  UNIQUE (donneur_ordre_id, site_id, cycle_id, date)
);

CREATE TABLE IF NOT EXISTS previsions_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prevision_id INTEGER NOT NULL REFERENCES previsions(id) ON DELETE CASCADE,
  ancienne INTEGER,
  nouvelle INTEGER NOT NULL,
  colis INTEGER,
  source TEXT,
  utilisateur_id INTEGER,
  le TEXT DEFAULT CURRENT_TIMESTAMP
);
`;

export const MODELES_DEFAUT = [
  ['Matin quai 5h-12h', 'poste', '05:00', '12:00', 0, 'Quai'],
  ['Après-midi quai 12h-19h', 'poste', '12:00', '19:00', 0, 'Quai'],
  ['Nuit quai 21h-4h', 'poste', '21:00', '04:00', 30, 'Quai'],
  ['Bureau 9h-17h', 'poste', '09:00', '17:00', 60, 'Bureau'],
  ['Tournée matin 6h-13h', 'tournee', '06:00', '13:00', 0, null],
  ['Tournée après-midi 13h-19h', 'tournee', '13:00', '19:00', 0, null],
];
