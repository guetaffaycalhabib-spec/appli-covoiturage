# WinFleet — Module RH · Lots 1 et 2

Livraison du module RH de WinFleet, réalisée d'après le **Cahier des charges – Module RH WinFleet**
(version du 25/11/2026). Elle couvre le **lot 1** de la section 16 (sites, salariés, contrats, documents, titres de séjour et APT, calcul des
blocages, alertes e-mail, droits d'accès) et le cœur du **lot 2** (planning hebdomadaire, prévisions des donneurs
d'ordre, contrôles bloquants du temps de travail, circuit soumis / validé / publié, planning du salarié).

## Démarrer

Prérequis : Node.js ≥ 22.13 (SQLite est intégré à Node, aucune base à installer).

```bash
cd winfleet
npm install
npm run seed      # base de démonstration (dates calculées par rapport à aujourd'hui)
npm test          # 44 tests, dont les scénarios de recette des lots 1 et 2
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

Planning de démonstration : deux donneurs d'ordre (Colis Express à Lyon Est, Fret Rapide à Vénissieux), trois cycles,
la semaine en cours publiée et la semaine prochaine en brouillon. Ce brouillon contient volontairement des erreurs :
Paul n'a qu'un jour de repos et le permis de Lucas expire, ce qui bloque la publication. Une prévision a aussi été revue
à la hausse le mercredi. Karim travaille le matin à Lyon Est et l'après-midi à Vénissieux.
Connectez-vous en `sonia.petit@` (dispatcher) pour préparer, puis en `nadia.fontaine@` (manager) pour valider et publier.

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
│   ├── modules/planning/
│   │   ├── regles.js          ★ contrôles du temps de travail (§ 7), fonctions pures sur l'agenda unique
│   │   ├── service.js         ★ enregistrement contrôlé des créneaux, vue de la semaine, prévisions
│   │   ├── routes.js          API /api/planning (semaine, créneaux, circuit de validation, prévisions, mon planning)
│   │   └── schema.js          tables du planning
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

## Ce que couvre le lot 2 (planning)

| Section du CDC | Réalisé |
|---|---|
| § 6.1 Contenu | Planning par site et par semaine, du dimanche au samedi, avec une ligne par salarié et une colonne par jour. Les blocs « Prévisions », « Chauffeurs de la société » et « Personnel hors tournée » ont un total par jour. Créneaux de type tournée (donneur d'ordre, cycle, tournée, véhicule), poste fixe, repos ou jour d'école. Modèles d'horaires réutilisables. Découpage donneur d'ordre → entrepôt → cycle, avec des filtres par donneur d'ordre et par cycle. |
| § 6.2 Prévisions | Une ligne par donneur d'ordre avec « prévues · affectées · écart » en vert, rouge ou orange. Saisie cycle par cycle, avec le nombre de colis. Chaque révision crée une version (auteur, ancienne et nouvelle valeur, source) et la prévision initiale est conservée. Une hausse prévient le dispatcher et le manager. Une baisse propose les affectations à retirer, dans l'ordre paramétré, et signale qui passerait sous son contrat. Import CSV. |
| § 6.3 Validation | Brouillon → soumis (verrouillé pour le dispatcher) → validé et publié par le manager, ou renvoyé avec un commentaire obligatoire. La publication est impossible tant qu'une case est rouge. Si des salariés sont sous leur volume, le manager doit confirmer qu'il a vu la liste. Une modification après publication repasse par la validation, et seuls les salariés touchés sont notifiés. Avertissement de délai de prévenance pour les temps partiels. Délai de publication affiché. Confirmation de lecture par le salarié et liste des lectures pour le manager. |
| § 6.5 Hors tournée | Mêmes contrôles de repos et de durée pour tout le personnel. Pour le personnel hors tournée, la durée quotidienne maximale (10 h) remplace les règles d'amplitude et de conduite. |
| § 6.7 Agenda unique (partiel) | Tous les créneaux d'un salarié sont contrôlés ensemble, tous sites confondus. Les sites autorisés sont vérifiés. Un créneau sur un autre site s'affiche en gris, en lecture seule. Le chevauchement et le temps de trajet entre sites sont refusés. En cas de saisie simultanée, le message nomme le salarié, le site, les horaires et l'auteur. Compteur « heures à compléter » par salarié. |
| § 7 Règles | Toutes les valeurs du tableau 7.1 sont des paramètres : 2 jours de repos, 35 h de repos consécutives, 11 h de repos quotidien, amplitude de 12 h (dépassement jusqu'à 13 h si l'administrateur l'autorise), service de 12 h, 10 h par jour hors tournée, 48 h par semaine, moyenne sur N semaines, plafond mensuel du contrat, heures complémentaires des temps partiels, temps de conduite (avertissement) et plafond étudiant. Un contrôle bloquant refuse l'enregistrement, un avertissement exige un motif visible du manager, une information s'affiche discrètement. La semaine légale des plafonds a son propre paramètre (lundi par défaut). |
| § 13 Application | Écran « Mon planning » adapté au téléphone : la semaine en cours et la suivante, tous sites confondus, avec confirmation de lecture. E-mail à la publication, et notification mise en file pour l'application mobile. |

Choix d'application des règles bloquantes : une règle qui dépend du créneau saisi (droit de travailler, chevauchement,
trajet, amplitude, durée, repos quotidien, 48 h, plafonds) **refuse l'enregistrement**. Les règles de repos de la semaine
(2 jours, 35 h) ne dépendent pas d'un seul créneau : elles **colorent la case en rouge et bloquent la publication**,
comme dans le scénario de recette « un seul jour de repos → case rouge ».

### Reste à faire pour terminer le lot 2

- **Sous-traitance (§ 6.2 et 6.6)** : offres « premier qui accepte », lignes « Confié / pourvu » des sous-traitants,
  plafond de sous-traitance par donneur d'ordre et blocage de la publication en cas de dépassement. Le taux est déjà
  saisi sur chaque donneur d'ordre. L'espace sous-traitant lui-même forme le lot 7.
- **§ 6.7** : demandes d'affectation à un autre site (créneau en pointillé tant que l'autre planificateur ne l'a pas
  accepté), propositions de créneaux dans « Heures à compléter », priorité aux salariés avant un intérimaire ou un
  sous-traitant, e-mail dix jours avant la fin du mois.
- Bouton « Combler l'écart » : il dépend de la génération automatique, prévue au lot 6.
- Alerte au manager à l'approche du délai de publication, et indicateur de fiabilité des prévisions (il a besoin des
  tournées réalisées, donc du pointage du lot 3).
- Application mobile native (Android et iPhone) : l'écran web « Mon planning » et la file des notifications sont prêts.

### Interface pour le planning et le pointage

- `POST /api/rh/salaries/:id/controle-affectation` `{ date, duree_h, tournee }` → `{ autorise, motifs[] }`.
- `definirFournisseurHeures(fn)` (`modules/rh/depot.js`) : le planning y branche les heures planifiées pour le plafond
  étudiant. Le lot 3 devra ajouter les heures pointées.

## Écarts et choix à valider

- **Base de données** : SQLite intégré à Node pour démarrer sans installation. Le schéma est en SQL standard ; le passage
  à PostgreSQL (recommandé par le § 14.1) est à prévoir avant la mise en production.
- **Hébergement des scans** : stockage chiffré sur disque. En production, il faudra un stockage objet hébergé dans l'UE
  et une clé gérée hors du serveur.
- **Points juridiques** (§ 17, n° 1 à 4) : toutes les valeurs sont des paramètres (*Administration → Règles et paramètres*)
  avec les valeurs de départ du CDC. Elles doivent être validées avant la mise en service. Le décompte du plafond
  étudiant est en 12 mois glissants depuis le début du titre (point n° 2).
- **Points juridiques n° 5 à 9** (amplitude, durées maximales et moyennes, repos, conduite, délai de prévenance) :
  valeurs de départ du CDC, modifiables dans *Règles et paramètres*. La moyenne sur plusieurs semaines démarre à
  12 semaines et 44 h, des valeurs à fixer avec le conseil.
- **Temps de conduite** : le planning ne connaît que la durée des tournées, pas le temps de conduite réel. Les règles de
  conduite ne donnent donc que des avertissements, conformément au CDC. Le contrôle réel passe par le chronotachygraphe.
- **Récépissé** : traité comme un document de séjour à part entière. Un récépissé vérifié et en cours de validité autorise
  le salarié.
