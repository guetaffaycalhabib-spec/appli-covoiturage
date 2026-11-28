// Données de démonstration (dates calculées par rapport à aujourd'hui).
// Usage : npm run seed  (efface la base de développement existante)
import { rmSync } from 'node:fs';
import { hacherMotDePasse } from './core/auth.js';
import { openDb } from './core/db.js';
import { creerStockage } from './core/fichiers.js';
import { inserer } from './core/http.js';
import { addDays, addMonths, today } from './lib/dates.js';
import { recalculerStatuts } from './modules/rh/echeances.js';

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

await recalculerStatuts(db, null, J);
console.log(`Base de démonstration créée (${fichierDb}).`);
console.log(`Comptes : admin@, drh@, nadia.fontaine@ (manager), julien.roux@ (chef d'équipe), sonia.petit@ (dispatcher), paul.martin@ (salarié) — domaine demo.winfleet`);
console.log(`Mot de passe : ${MDP}. La DRH et l'administrateur configurent la double authentification à la première connexion.`);
