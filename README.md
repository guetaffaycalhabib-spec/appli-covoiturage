# WinFleet

Application de gestion pour transporteurs : **flotte**, **chauffeurs**, **sous-traitants** et **missions**.

## Lancer l'application

Aucune installation : ouvrez `index.html` dans un navigateur.
Ou, pour la servir en local :

```bash
python3 -m http.server 8000   # puis http://localhost:8000
```

Les données sont enregistrées dans le navigateur (localStorage). Un jeu de démonstration est chargé au premier lancement. Les boutons **Exporter** et **Importer** permettent de sauvegarder ou transférer les données au format JSON.

## Fonctionnalités (MVP)

| Module | Contenu |
| --- | --- |
| **Tableau de bord** | Indicateurs (véhicules dispo / en mission / atelier, chauffeurs actifs, CA du mois), alertes d'échéances, missions du jour, missions à affecter |
| **Véhicules** | Immatriculation, type, kilométrage, statut, contrôle technique, assurance, chronotachygraphe, révision |
| **Chauffeurs** | Coordonnées, catégories de permis, statut, validité du permis, FIMO/FCO, carte conducteur, visite médicale |
| **Sous-traitants** | Raison sociale, SIRET, contact, licence de transport, attestation de vigilance URSSAF, attestation d'assurance |
| **Missions** | Client, trajet, date, statut, affectation interne (véhicule + chauffeur) ou sous-traitance, prix de vente / d'achat et marge |
| **Sinistres** | Déclaration par le chauffeur (photos, croquis, signature), ou par le chef d'équipe / chef de parc à sa place, suivi assurance et réparation |

**Alertes automatiques** : tout document expiré (rouge) ou arrivant à échéance dans les 30 jours (orange) apparaît sur le tableau de bord. Lors de l'affectation d'une mission, les ressources dont un document est expiré sont signalées par ⚠.

## Module Sinistres

Le sélecteur **Profil (démo)** permet de tester l'application comme chef de parc, chef d'équipe ou chauffeur.

**1. Le chauffeur déclare** (Espace chauffeur → « Déclarer un accident »), en 6 étapes :
circonstances (blessés, date, véhicule et mission préremplis, position GPS), tiers, photos des dégâts
(appareil photo du téléphone), croquis (modèle de route, véhicules A/B, flèches, panneaux à déplacer et faire pivoter, crayon),
cases du constat et points de choc, puis constat signé joint, observations et signature.

**2. S'il ne peut pas terminer**, il appuie sur « Je terminerai plus tard » : la déclaration passe en **À compléter**
et apparaît chez les chefs (badge rouge dans le menu, tableau de bord).

**3. S'il ne peut rien faire** (blessé, choqué, sans téléphone…), le chef d'équipe ou le chef de parc fait la déclaration
à sa place depuis **Sinistres → Déclarer pour un chauffeur**. Il indique le chauffeur et le **motif**, et l'historique garde la trace de qui a fait quoi.

| Rôle | Droits |
| --- | --- |
| Chauffeur | Déclare, reprend ses brouillons, consulte ses déclarations |
| Chef d'équipe | Déclare pour un chauffeur, complète et modifie tant que le dossier n'est pas transmis à l'assureur |
| Chef de parc | Tout, y compris le suivi : statut, n° assureur, responsabilité, garage, coûts. En « En réparation », le véhicule passe en « Atelier » |

Autres points : alerte sur le délai de déclaration à l'assureur (5 jours ouvrés), fiche imprimable / PDF, historique des actions.
Le croquis WinFleet est un document interne : le constat amiable signé par les deux conducteurs fait foi.

> Limite de la maquette : photos et documents sont stockés dans le navigateur (environ 5 Mo). En production, ils doivent être envoyés sur un serveur.

## Structure

```
index.html      page unique
css/styles.css  styles (thème clair/sombre, responsive mobile)
js/app.js       cœur : schéma des entités, listes, formulaires, alertes, profils
js/sinistres.js module sinistres : assistant de déclaration, croquis, signature, suivi
```

Les entités sont décrites par un schéma dans `js/app.js` (`ENTITIES`) : ajouter un champ à un formulaire revient à ajouter une ligne au schéma.

## Feuille de route

- Backend et base de données partagée (multi-utilisateurs, comptes, rôles exploitant / chauffeur)
- Planning visuel des véhicules et chauffeurs
- Gestion documentaire (pièces jointes : cartes grises, attestations…)
- Facturation clients et autofacturation des sous-traitants
- Application mobile chauffeur (ordre de mission, preuve de livraison / e-CMR)
- Suivi des coûts : carburant, péages, entretien
