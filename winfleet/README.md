# WinFleet — Module RH · Lot 1 « Dossier et conformité »

Première livraison du module RH de WinFleet, réalisée d'après le **Cahier des charges – Module RH WinFleet**
(version du 25/11/2026). Elle couvre le **lot 1** de la section 16 : sites, salariés, contrats, documents,
titres de séjour et APT, calcul des blocages, alertes e-mail et droits d'accès (sections 2, 3, 4, 5 et 14).

## Démarrer

Prérequis : Node.js ≥ 22.13 (SQLite est intégré à Node, aucune base à installer).

```bash
cd winfleet
npm install
npm run seed      # base de démonstration (dates calculées par rapport à aujourd'hui)
npm test          # 22 tests, dont les 5 scénarios de recette du lot 1
npm run dev       # API sur :3001 + interface sur http://localhost:5173
```

Comptes de démonstration (mot de passe `winfleet-demo`) : `admin@demo.winfleet`, `drh@demo.winfleet`,
`nadia.fontaine@demo.winfleet` (manager), `julien.roux@demo.winfleet` (chef d'équipe),
`sonia.petit@demo.winfleet` (dispatcher), `paul.martin@demo.winfleet` (salarié).
La DRH et l'administrateur configurent la double authentification à la première connexion
(application de type Google Authenticator).

Les données de démonstration illustrent chaque cas : salarié en règle, **maintien des droits** (carte de 4 ans
expirée avec renouvellement déposé), **titre expiré hier** (bloqué, avec un nouveau titre saisi mais non vérifié),
**étudiante algérienne** (APT, plafond de 850 h), intérimaire dont le permis expire à J-2, CDD dont la FCO est expirée
(tournées bloquées).

Production : `npm run build` puis `npm start` (le serveur sert l'interface compilée).

| Variable | Rôle |
|---|---|
| `PORT` | Port de l'API (3001) |
| `WINFLEET_DB` | Fichier de base (`winfleet.db`) |
| `WINFLEET_FICHIERS` | Dossier des scans chiffrés (`fichiers/`) |
| `WINFLEET_CLE_FICHIERS` | Clé AES-256 des scans, 64 caractères hexadécimaux (**obligatoire en production**) |
| `SMTP_URL`, `SMTP_FROM` | Envoi réel des e-mails (nécessite `npm i nodemailer -w server`) ; sinon ils sont écrits dans la console |

## Organisation du code

```
winfleet/
├── server/src/
│   ├── core/                  socle commun à tous les modules WinFleet
│   │   ├── db.js              schéma SQL + référentiels de départ
│   │   ├── auth.js            mot de passe (scrypt), sessions, double authentification obligatoire DRH/admin
│   │   ├── totp.js            codes TOTP (RFC 6238)
│   │   ├── fichiers.js        stockage chiffré AES-256-GCM + liens temporaires signés (5 min)
│   │   ├── journal.js         journal qui / quoi / quand / avant / après
│   │   └── mailer.js
│   ├── modules/rh/
│   │   ├── conformite.js      ★ moteur de blocage (fonctions pures, § 3, 4, 7.1)
│   │   ├── echeances.js       ★ échéances, alertes par palier, récapitulatif, recalcul des statuts (§ 5)
│   │   ├── droits.js          profils, fonctions × périmètres (§ 2)
│   │   ├── parametres.js      toutes les valeurs réglementaires, modifiables par l'administrateur
│   │   ├── routes.js          API /api/rh
│   │   └── admin.js           API /api/admin (sites, postes, contrats, paramètres, droits, journal)
│   ├── jobs.js                tâches planifiées : recalcul la nuit, alertes le matin
│   └── seed.js
├── server/test/               tests unitaires des règles + recette du lot 1 via l'API
└── client/src/                back-office React (tableau de bord, salariés, fiche, échéances, administration)
```

## Ce que couvre le lot 1

| Section du CDC | Réalisé |
|---|---|
| § 2 Postes, sites, droits | Postes paramétrables (tournées, pointage, notation) ; sites avec GPS et rayon de pointage (500 m) ; site principal + sites autorisés ; 7 profils de droits par défaut (matrice du CDC) modifiables par fonction × périmètre (soi, équipe, site, tous) et par personne ; droits vérifiés côté serveur à chaque requête ; documents d'identité et de séjour visibles uniquement par la DRH, l'administrateur et le salarié (le manager voit « autorisé / bloqué » et la date limite) ; journal des actions sensibles. |
| § 3 Dossier et contrats | Identité, nationalité, n° de sécurité sociale (DRH uniquement), poste, sites, chef d'équipe, manager, permis, donneurs d'ordre, statut (actif, essai, suspendu, sorti) ; les 7 types de contrat avec leurs champs spécifiques (liste paramétrable) ; avenants ; documents avec numéro, dates, scan et vérification DRH. **Un document non vérifié ne lève aucun blocage** ; modifier un document vérifié annule sa vérification. |
| § 4 Titres de séjour, APT, étudiants | Statut autorisé / maintien des droits / bloqué calculé en permanence ; toutes les règles du tableau 4.2 (maintien de 3 mois pour carte de 4 ans, résident ou titre conventionnel ; autres cartes pluriannuelles selon le département) ; APT exigée ; vérification préfecture ; plafond étudiant (964 h proratisé, 850 h ou volume de l'APT pour un Algérien, apprentis validés OPCO exclus, heures chez d'autres employeurs, seuils 80 / 95 / 100 %). |
| § 5 Échéances et alertes | Paliers J-30 / J-14 / J-2 / jour J par type (paramétrables), un seul envoi par palier, arrêt dès qu'un nouveau document vérifié est saisi ; destinataires salarié, administrateurs, DRH, manager et chef d'équipe (sans le contenu du document) ; e-mail « salarié bloqué » ; récapitulatif quotidien ; historique de chaque alerte ; tableau de bord « Échéances » filtrable par site, poste, type et statut. |
| § 14 Technique, sécurité, RGPD | Règles exécutées côté serveur ; historique des modifications ; scans chiffrés avec liens temporaires ; tâches planifiées ; double authentification DRH / admin ; journal des consultations des documents d'identité ; export des données du salarié (droit d'accès). |

### Interface prévue pour le lot 2 (planning)

- `POST /api/rh/salaries/:id/controle-affectation` `{ date, duree_h, tournee }` → `{ autorise, motifs[] }`.
  Le planning l'appelle avant chaque enregistrement. Exemple du § 4.3 : *« Plafond étudiant : 5 h restantes, tournée de 9 h impossible »*.
- `definirFournisseurHeures(fn)` (`modules/rh/depot.js`) : le planning et le pointage y brancheront le calcul des heures
  planifiées et pointées. Tant que le lot 2 n'existe pas, seules les heures déclarées chez d'autres employeurs comptent.
- Les notifications mobiles au salarié sont déjà mises en file (`alertes_envoyees.canal = 'notification'`) pour l'application du lot 2.

## Écarts et choix à valider

- **Base de données** : SQLite intégré à Node pour démarrer sans installation. Le schéma est en SQL standard ; le passage
  à PostgreSQL (recommandé par le § 14.1) est à prévoir avant la mise en production.
- **Hébergement des scans** : stockage chiffré sur disque. En production, il faudra un stockage objet hébergé dans l'UE
  et une clé gérée hors du serveur.
- **Points juridiques** (§ 17, n° 1 à 4) : toutes les valeurs sont des paramètres (*Administration → Règles et paramètres*)
  avec les valeurs de départ du CDC. Elles doivent être validées avant la mise en service. Le décompte du plafond
  étudiant est en 12 mois glissants depuis le début du titre (point n° 2).
- **Récépissé** : traité comme un document de séjour à part entière. Un récépissé vérifié et en cours de validité autorise
  le salarié.
