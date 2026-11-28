// Données de démonstration (dates calculées par rapport à aujourd'hui).
// Usage : npm run seed  (efface la base de développement existante)
import { rmSync } from 'node:fs';
import { hacherMotDePasse } from './core/auth.js';
import { openDb } from './core/db.js';
import { creerStockage } from './core/fichiers.js';
import { inserer } from './core/http.js';
import { addDays, addMonths, today } from './lib/dates.js';
import { recalculerStatuts } from './modules/rh/echeances.js';
import { debutSemaine } from './lib/dates.js';

const fichierDb = process.env.WINFLEET_DB || 'winfleet.db';
rmSync(fichierDb, { force: true });
const db = openDb(fichierDb);
const stockage = creerStockage();
const J = today();
const d = (n) => addDays(J, n);

const scan = () => {
  const contenu = Buffer.from('%PDF-1.4\n% scan de démonstration WinFleet\n');
  const f = stockage.ecrire(contenu);
  return inserer(db, 'fichiers', { nom: 'scan-demo.pdf', mime: 'application/pdf', taille: contenu.length, ...f });
};

const lyon = inserer(db, 'sites', { nom: 'Lyon Est', adresse: 'ZI Lyon Est, 69740 Genas', latitude: 45.7316, longitude: 4.9970, rayon_pointage_m: 500 });
const venissieux = inserer(db, 'sites', { nom: 'Vénissieux', adresse: 'Port Edouard Herriot, 69200 Vénissieux', latitude: 45.7140, longitude: 4.8600, rayon_pointage_m: 500 });
const poste = Object.fromEntries(db.prepare('SELECT id, nom FROM postes').all().map((p) => [p.nom, p.id]));

const salarie = (data, sites = []) => {
  const id = inserer(db, 'salaries', { statut: 'actif', nationalite: 'FR', site_id: lyon, ...data });
  for (const s of sites) db.prepare('INSERT INTO salaries_sites VALUES (?, ?)').run(id, s);
  return id;
};
const contrat = (salarie_id, data) => inserer(db, 'contrats', { salarie_id, date_debut: d(-400), ...data });
const doc = (salarie_id, data, verifie = true) => inserer(db, 'documents', {
  salarie_id, fichier_id: scan(), ...data, verifie_le: verifie ? new Date().toISOString() : null, verifie_par: verifie ? 2 : null,
});
const conduite = (id, permisFin = d(800)) => {
  doc(id, { type: 'permis', numero: 'P' + id, date_debut: d(-2000), date_fin: permisFin });
  doc(id, { type: 'fco', numero: 'F' + id, date_debut: d(-500), date_fin: d(1300) });
  doc(id, { type: 'carte_conducteur', numero: 'C' + id, date_debut: d(-300), date_fin: d(1500) });
};
const visite = (id, fin = d(200)) => doc(id, { type: 'visite_medicale', date_debut: d(-500), date_fin: fin });

// Encadrement
const manager = salarie({ matricule: 'M001', nom: 'Fontaine', prenom: 'Nadia', email: 'nadia.fontaine@demo.winfleet', poste_id: poste.Manager }, [venissieux]);
contrat(manager, { type_code: 'CDI_TP' });
visite(manager);
const chef = salarie({ matricule: 'M002', nom: 'Roux', prenom: 'Julien', email: 'julien.roux@demo.winfleet', poste_id: poste["Chef d'équipe"], manager_id: manager });
contrat(chef, { type_code: 'CDI_TP' });
visite(chef);
const dispatcher = salarie({ matricule: 'M003', nom: 'Petit', prenom: 'Sonia', email: 'sonia.petit@demo.winfleet', poste_id: poste.Dispatcher, manager_id: manager });
contrat(dispatcher, { type_code: 'CDI_TP' });
visite(dispatcher);

const equipe = { manager_id: manager, chef_equipe_id: chef, poste_id: poste['Chauffeur livreur'], soumis_fimo_fco: 1, soumis_carte_conducteur: 1 };

// 1. Chauffeur français en règle
const paul = salarie({ ...equipe, matricule: 'C101', nom: 'Martin', prenom: 'Paul', email: 'paul.martin@demo.winfleet', categories_permis: 'B, C' });
contrat(paul, { type_code: 'CDI_TP', duree_hebdo_h: 35 });
conduite(paul);
visite(paul);

// 2. Karim : carte pluriannuelle 4 ans expirée il y a 20 jours, renouvellement déposé → maintien des droits
const karim = salarie({ ...equipe, matricule: 'C102', nom: 'Benali', prenom: 'Karim', nationalite: 'MA', email: 'karim.benali@demo.winfleet', departement: '69', verif_prefecture_demande_le: d(-1500), verif_prefecture_reponse: 'conforme' }, [venissieux]);
contrat(karim, { type_code: 'CDI_TP', duree_hebdo_h: 35 });
doc(karim, { type: 'titre_sejour', numero: 'TS-102', titre_type: 'pluriannuelle', titre_duree_ans: 4, titre_mention: 'salarié', date_debut: addMonths(d(-20), -48), date_fin: d(-20), renouvellement_depose_le: d(-60), renouvellement_preuve_id: scan() });
conduite(karim);
visite(karim);

// 3. Titre de séjour expiré hier sans renouvellement → bloqué ce matin
const ali = salarie({ ...equipe, matricule: 'C103', nom: 'Diallo', prenom: 'Amadou', nationalite: 'SN', email: 'amadou.diallo@demo.winfleet', verif_prefecture_demande_le: d(-700), verif_prefecture_reponse: 'conforme' });
contrat(ali, { type_code: 'CDI_TP' });
doc(ali, { type: 'titre_sejour', numero: 'TS-103', titre_type: 'cst', titre_mention: 'salarié', date_debut: d(-366), date_fin: d(-1) });
// Nouveau titre saisi mais pas encore vérifié : ne lève pas le blocage
doc(ali, { type: 'titre_sejour', numero: 'TS-103b', titre_type: 'cst', titre_mention: 'salarié', date_debut: d(0), date_fin: d(365) }, false);
conduite(ali);
visite(ali);

// 4. Étudiante algérienne, APT de 850 h, titre qui expire dans 30 jours
const yasmine = salarie({ matricule: 'E201', nom: 'Haddad', prenom: 'Yasmine', nationalite: 'DZ', etudiant: 1, email: 'yasmine.haddad@demo.winfleet', poste_id: poste.Manutentionnaire, manager_id: manager, chef_equipe_id: chef, heures_autres_employeurs: 120, verif_prefecture_demande_le: d(-200), verif_prefecture_reponse: 'conforme' });
contrat(yasmine, { type_code: 'ETUDIANT', date_debut: d(-200), duree_hebdo_h: 15 });
doc(yasmine, { type: 'titre_sejour', numero: 'CRA-201', titre_type: 'cra', titre_mention: 'étudiant', date_debut: d(-335), date_fin: d(30) });
doc(yasmine, { type: 'apt', numero: 'APT-201', date_debut: d(-200), date_fin: d(14), apt_volume_heures: 850, apt_employeur: 'WinFleet Démo' });
visite(yasmine);

// 5. Chauffeur intérimaire : mission qui se termine dans 14 jours, permis qui expire dans 2 jours
const lucas = salarie({ ...equipe, matricule: 'I301', nom: 'Moreau', prenom: 'Lucas', email: 'lucas.moreau@demo.winfleet', site_id: venissieux });
contrat(lucas, { type_code: 'MISSION', date_debut: d(-60), date_fin: d(14), details: JSON.stringify({ agence_interim: 'Intérim Rhône', numero_mission: 'MI-7788' }) });
conduite(lucas, d(2));
visite(lucas, d(-5));

// 6. CDD en période d'essai, FCO expirée → tournées bloquées
const emma = salarie({ ...equipe, matricule: 'C104', nom: 'Garcia', prenom: 'Emma', email: 'emma.garcia@demo.winfleet', statut: 'essai' });
contrat(emma, { type_code: 'CDD', date_debut: d(-20), date_fin: d(160), fin_periode_essai: d(10), details: JSON.stringify({ motif: 'Accroissement temporaire d\'activité' }) });
doc(emma, { type: 'permis', numero: 'P-E', date_debut: d(-1000), date_fin: d(3000) });
doc(emma, { type: 'fco', numero: 'F-E', date_debut: d(-1830), date_fin: d(-3) });
doc(emma, { type: 'carte_conducteur', numero: 'C-E', date_debut: d(-100), date_fin: d(1700) });

// Comptes (mot de passe commun de démonstration)
const MDP = 'winfleet-demo';
const compte = (email, profil_code, salarie_id = null) => inserer(db, 'utilisateurs', { email, mot_de_passe: hacherMotDePasse(MDP), profil_code, salarie_id });
compte('admin@demo.winfleet', 'admin');
compte('drh@demo.winfleet', 'drh');
compte('nadia.fontaine@demo.winfleet', 'manager', manager);
compte('julien.roux@demo.winfleet', 'chef_equipe', chef);
compte('sonia.petit@demo.winfleet', 'dispatcher', dispatcher);
compte('paul.martin@demo.winfleet', 'salarie', paul);
compte('karim.benali@demo.winfleet', 'salarie', karim);

// ------------------------------------------------------------ Planning (lot 2)
db.prepare('INSERT INTO salaries_sites VALUES (?, ?)').run(dispatcher, venissieux);
db.prepare('INSERT INTO salaries_sites VALUES (?, ?)').run(lucas, lyon);
const colisExpress = inserer(db, 'donneurs_ordre', { nom: 'Colis Express', taux_max_sous_traitance: 20 });
const fretRapide = inserer(db, 'donneurs_ordre', { nom: 'Fret Rapide', taux_max_sous_traitance: 10 });
const eLyon = inserer(db, 'entrepots', { donneur_ordre_id: colisExpress, site_id: lyon });
const eVen = inserer(db, 'entrepots', { donneur_ordre_id: fretRapide, site_id: venissieux });
const c1 = inserer(db, 'cycles', { entrepot_id: eLyon, nom: 'Cycle 1', heure_debut: '06:00', heure_fin: '13:00', ordre: 1 });
const c2 = inserer(db, 'cycles', { entrepot_id: eLyon, nom: 'Cycle 2', heure_debut: '13:00', heure_fin: '19:00', ordre: 2 });
const cv = inserer(db, 'cycles', { entrepot_id: eVen, nom: 'Après-midi', heure_debut: '13:30', heure_fin: '18:00', ordre: 1 });
db.prepare('INSERT INTO trajets_sites VALUES (?, ?, ?)').run(lyon, venissieux, 30);

const S0 = debutSemaine(J, 0); // semaine en cours (publiée)
const S1 = addDays(S0, 7); // semaine suivante (en préparation)
for (const S of [S0, S1]) {
  for (let i = 1; i <= 5; i++) {
    inserer(db, 'previsions', { donneur_ordre_id: colisExpress, site_id: lyon, cycle_id: c1, date: addDays(S, i), tournees: 2, colis: 260, initiale: 2 });
    inserer(db, 'previsions', { donneur_ordre_id: colisExpress, site_id: lyon, cycle_id: c2, date: addDays(S, i), tournees: 1, colis: 120, initiale: 1 });
    inserer(db, 'previsions', { donneur_ordre_id: fretRapide, site_id: venissieux, cycle_id: cv, date: addDays(S, i), tournees: 1, colis: 90, initiale: 1 });
  }
}
// Révision à la hausse en cours de semaine (mercredi prochain, cycle 1 : 2 → 3)
const rev = db.prepare('SELECT id FROM previsions WHERE site_id = ? AND cycle_id = ? AND date = ?').get(lyon, c1, addDays(S1, 3)).id;
db.prepare('UPDATE previsions SET tournees = 3 WHERE id = ?').run(rev);
db.prepare('INSERT INTO previsions_versions (prevision_id, ancienne, nouvelle, source, utilisateur_id) VALUES (?, NULL, 2, ?, 5)').run(rev, 'Import du lundi');
db.prepare('INSERT INTO previsions_versions (prevision_id, ancienne, nouvelle, source, utilisateur_id) VALUES (?, 2, 3, ?, 5)').run(rev, 'Appel du donneur d\'ordre');

const cr = (salarie_id, date, heure_debut, heure_fin, o = {}) => inserer(db, 'creneaux', {
  salarie_id, date, heure_debut, heure_fin, type: 'tournee', site_id: lyon, donneur_ordre_id: colisExpress, cycle_id: c1, pause_min: 45, cree_par: 5, ...o,
});
for (const S of [S0, S1]) {
  for (let i = 1; i <= 5; i++) {
    const d = addDays(S, i);
    cr(paul, d, '06:00', '13:00', { tournee: `CE-1${i}`, vehicule: 'GH-123-AB' });
    if (i <= 4) cr(karim, d, '06:00', '10:30', { tournee: `CE-2${i}`, pause_min: 0, vehicule: 'GH-456-CD' });
    cr(karim, d, '13:30', '17:30', { site_id: venissieux, donneur_ordre_id: fretRapide, cycle_id: cv, pause_min: 0, tournee: `FR-${i}` });
    if (i !== 3) cr(lucas, d, '13:00', '19:00', { cycle_id: c2, tournee: `CE-3${i}`, pause_min: 45 });
    if (i % 2) cr(yasmine, d, '08:00', '12:00', { type: 'poste', donneur_ordre_id: null, cycle_id: null, pause_min: 0, poste_libelle: 'Quai' });
    cr(emma, d, '05:00', '12:00', { type: 'poste', donneur_ordre_id: null, cycle_id: null, pause_min: 30, poste_libelle: 'Quai' });
    cr(manager, d, '08:00', '16:00', { type: 'poste', donneur_ordre_id: null, cycle_id: null, pause_min: 60, poste_libelle: 'Bureau' });
    cr(chef, d, '09:00', '17:00', { type: 'poste', donneur_ordre_id: null, cycle_id: null, pause_min: 60, poste_libelle: 'Bureau' });
    cr(dispatcher, d, '05:30', '13:00', { type: 'poste', donneur_ordre_id: null, cycle_id: null, pause_min: 30, poste_libelle: 'Exploitation' });
  }
}
// Semaine prochaine : Paul est aussi planifié le samedi → un seul jour de repos (case rouge à corriger)
cr(paul, addDays(S1, 6), '06:00', '10:00', { tournee: 'CE-16', pause_min: 0 });

// Semaine en cours publiée pour chaque site
for (const site of [lyon, venissieux]) {
  const sem = inserer(db, 'semaines', { site_id: site, debut: S0, statut: 'publie', version: 1 });
  const contenu = db.prepare('SELECT * FROM creneaux WHERE site_id = ? AND date BETWEEN ? AND ?').all(site, S0, addDays(S0, 6));
  db.prepare('INSERT INTO publications (semaine_id, version, contenu, publie_par) VALUES (?, 1, ?, 3)').run(sem, JSON.stringify(contenu));
  db.prepare("INSERT INTO semaines_historique (semaine_id, action, utilisateur_id) VALUES (?, 'publication', 3)").run(sem);
}
inserer(db, 'semaines', { site_id: lyon, debut: S1, statut: 'brouillon' });

// ------------------------------------------------------------ Sous-traitance
const st = (raison_sociale, email, o = {}) => inserer(db, 'sous_traitants', { raison_sociale, email, siret: '000 000 000 00000', ...o });
const alpha = st('Alpha Transports', 'alpha@demo.winfleet', { prefere: 1, telephone: '06 00 00 00 01' });
const beta = st('Beta Livraison', 'beta@demo.winfleet');
const delta = st('Delta Fret', 'delta@demo.winfleet');
for (const id of [alpha, beta, delta]) {
  db.prepare('INSERT INTO st_habilitations VALUES (?, ?, ?)').run(id, colisExpress, lyon);
  for (const type of ['kbis', 'licence', 'urssaf', 'assurance']) {
    const expire = id === delta && type === 'urssaf';
    inserer(db, 'st_documents', { sous_traitant_id: id, type, numero: `${type.toUpperCase()}-${id}`, date_debut: d(-150), date_fin: expire ? d(-3) : d(180),
      fichier_id: scan(), verifie_le: new Date().toISOString(), verifie_par: 2 });
  }
}
db.prepare('INSERT INTO st_habilitations VALUES (?, ?, ?)').run(beta, fretRapide, venissieux);
const chST = (sous_traitant_id, prenom, nom, verifie = true) => {
  const id = inserer(db, 'st_chauffeurs', { sous_traitant_id, prenom, nom, telephone: '06 11 22 33 44', categories_permis: 'B', immatriculation: `AL-${100 + sous_traitant_id}-PH` });
  inserer(db, 'st_documents', { sous_traitant_id, chauffeur_id: id, type: 'permis', numero: `P-${id}`, date_debut: d(-900), date_fin: d(2000), fichier_id: scan(),
    verifie_le: verifie ? new Date().toISOString() : null, verifie_par: verifie ? 2 : null });
  return id;
};
const marc = chST(alpha, 'Marc', 'Lefèvre');
chST(alpha, 'Inès', 'Girard');
chST(alpha, 'Hugo', 'Bernard', false); // permis déposé, pas encore vérifié
chST(beta, 'Léa', 'Morel');
// Semaine prochaine : 2 tournées confiées à Alpha (1 pourvue) et une offre ouverte le mercredi pour combler l'écart
inserer(db, 'st_tournees', { sous_traitant_id: alpha, donneur_ordre_id: colisExpress, site_id: lyon, cycle_id: c1, date: addDays(S1, 5), heure_debut: '06:00', tournee: 'ST-51', prix: 175, origine: 'repartition', chauffeur_id: marc, cree_par: 5 });
inserer(db, 'st_tournees', { sous_traitant_id: alpha, donneur_ordre_id: colisExpress, site_id: lyon, cycle_id: c2, date: addDays(S1, 3), heure_debut: '13:00', tournee: 'ST-31', prix: 175, origine: 'repartition', cree_par: 5 });
const offre = inserer(db, 'offres', { donneur_ordre_id: colisExpress, site_id: lyon, cycle_id: c1, date: addDays(S1, 3), tournee: 'CE-1X', lieu: 'Lyon Est',
  heure_prise_en_charge: '06:00', colis: 130, prix_propose: 180, expire_le: new Date(Date.now() + 6 * 3600e3).toISOString(), motif_priorite: 'Aucun chauffeur disponible', cree_par: 5 });
for (const [id, vague] of [[alpha, 1], [beta, 1]]) {
  db.prepare("INSERT INTO offres_destinataires (offre_id, sous_traitant_id, jeton, vague, envoye_le) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)")
    .run(offre, id, `demo-${id}-${offre}`, vague);
}
inserer(db, 'utilisateurs', { email: 'alpha@demo.winfleet', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'sous_traitant', sous_traitant_id: alpha });

await recalculerStatuts(db, null, J);
console.log(`Base de démonstration créée (${fichierDb}).`);
console.log(`Comptes : admin@, drh@, nadia.fontaine@ (manager), julien.roux@ (chef d'équipe), sonia.petit@ (dispatcher), paul.martin@ (salarié), alpha@ (sous-traitant) — domaine demo.winfleet`);
console.log('Offre de démonstration (sans connexion) : /offre/demo-1-1 (Alpha) ou /offre/demo-2-1 (Beta)');
console.log(`Mot de passe : ${MDP}. La DRH et l'administrateur configurent la double authentification à la première connexion.`);
