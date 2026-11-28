// Tables de la sous-traitance (CDC § 6.2 et 6.6).
export const SCHEMA_SOUS_TRAITANCE = `
CREATE TABLE IF NOT EXISTS sous_traitants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raison_sociale TEXT NOT NULL UNIQUE,
  siret TEXT,
  email TEXT NOT NULL,
  telephone TEXT,
  adresse TEXT,
  statut TEXT NOT NULL DEFAULT 'actif',
  prefere INTEGER NOT NULL DEFAULT 0,
  delai_annulation_h INTEGER NOT NULL DEFAULT 24,
  delai_prevenance_baisse_h INTEGER NOT NULL DEFAULT 24,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Donneurs d'ordre et zones (sites) sur lesquels le sous-traitant est habilité
CREATE TABLE IF NOT EXISTS st_habilitations (
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id) ON DELETE CASCADE,
  donneur_ordre_id INTEGER NOT NULL REFERENCES donneurs_ordre(id) ON DELETE CASCADE,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (sous_traitant_id, donneur_ordre_id, site_id)
);

CREATE TABLE IF NOT EXISTS st_chauffeurs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id) ON DELETE CASCADE,
  nom TEXT NOT NULL,
  prenom TEXT NOT NULL,
  telephone TEXT,
  categories_permis TEXT,
  immatriculation TEXT,
  actif INTEGER NOT NULL DEFAULT 1,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Documents de la société (chauffeur_id NULL) ou d'un chauffeur
CREATE TABLE IF NOT EXISTS st_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id) ON DELETE CASCADE,
  chauffeur_id INTEGER REFERENCES st_chauffeurs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  numero TEXT,
  date_debut TEXT,
  date_fin TEXT,
  fichier_id INTEGER REFERENCES fichiers(id),
  verifie_par INTEGER,
  verifie_le TEXT,
  depose_le TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Une ligne = une tournée confiée à un sous-traitant
CREATE TABLE IF NOT EXISTS st_tournees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id),
  donneur_ordre_id INTEGER NOT NULL REFERENCES donneurs_ordre(id),
  site_id INTEGER NOT NULL REFERENCES sites(id),
  cycle_id INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  tournee TEXT,
  heure_debut TEXT,
  prix REAL,
  origine TEXT NOT NULL,
  offre_id INTEGER,
  statut TEXT NOT NULL DEFAULT 'confiee',
  reponse_avant TEXT,
  chauffeur_id INTEGER REFERENCES st_chauffeurs(id),
  chauffeur_valide INTEGER NOT NULL DEFAULT 0,
  apres_verrouillage INTEGER NOT NULL DEFAULT 0,
  motif_priorite TEXT,
  cree_par INTEGER,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP,
  annulee_le TEXT,
  annulee_par TEXT
);
CREATE INDEX IF NOT EXISTS st_tournees_date ON st_tournees (site_id, date);

CREATE TABLE IF NOT EXISTS st_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id),
  donneur_ordre_id INTEGER NOT NULL,
  site_id INTEGER NOT NULL,
  cycle_id INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  ancienne INTEGER NOT NULL,
  nouvelle INTEGER NOT NULL,
  utilisateur_id INTEGER,
  reponse TEXT,
  repondu_le TEXT,
  le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS offres (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  donneur_ordre_id INTEGER NOT NULL REFERENCES donneurs_ordre(id),
  site_id INTEGER NOT NULL REFERENCES sites(id),
  cycle_id INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  tournee TEXT,
  lieu TEXT,
  heure_prise_en_charge TEXT NOT NULL,
  colis INTEGER,
  prix_propose REAL NOT NULL,
  prix_final REAL,
  expire_le TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'ouverte',
  gagnant_id INTEGER REFERENCES sous_traitants(id),
  accepte_le TEXT,
  motif_priorite TEXT,
  origine TEXT NOT NULL DEFAULT 'dispatcher',
  relance_de INTEGER,
  cree_par INTEGER,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS offres_destinataires (
  offre_id INTEGER NOT NULL REFERENCES offres(id) ON DELETE CASCADE,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id),
  jeton TEXT NOT NULL UNIQUE,
  vague INTEGER NOT NULL DEFAULT 1,
  envoye_le TEXT,
  reponse TEXT,
  repondu_le TEXT,
  PRIMARY KEY (offre_id, sous_traitant_id)
);

CREATE TABLE IF NOT EXISTS st_demandes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sous_traitant_id INTEGER NOT NULL REFERENCES sous_traitants(id),
  st_tournee_id INTEGER REFERENCES st_tournees(id),
  message TEXT NOT NULL,
  chauffeur_propose_id INTEGER REFERENCES st_chauffeurs(id),
  statut TEXT NOT NULL DEFAULT 'ouverte',
  reponse TEXT,
  traite_par INTEGER,
  traite_le TEXT,
  cree_le TEXT DEFAULT CURRENT_TIMESTAMP
);
`;

export const TYPES_DOCUMENT_ST = {
  kbis: 'Extrait Kbis',
  licence: 'Licence de transport',
  urssaf: 'Attestation de vigilance URSSAF',
  assurance: "Attestation d'assurance",
  permis: 'Permis de conduire',
  autre: 'Autre document exigé',
};
// Documents de société qui conditionnent la réception des offres (§ 6.2 « Sous-traitants éligibles »)
export const DOCUMENTS_SOCIETE_OBLIGATOIRES = ['licence', 'urssaf', 'assurance'];
export const DOCUMENTS_CHAUFFEUR_OBLIGATOIRES = ['permis'];
