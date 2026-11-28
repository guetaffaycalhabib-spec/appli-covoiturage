// Scénarios de recette du lot 2 – planning (CDC § 16), joués à travers l'API.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app.js';
import { hacherMotDePasse } from '../src/core/auth.js';
import { openDb } from '../src/core/db.js';
import { creerStockage } from '../src/core/fichiers.js';
import { inserer } from '../src/core/http.js';
import { creerMailer } from '../src/core/mailer.js';
import { addDays, debutSemaine, today } from '../src/lib/dates.js';

let server, url, db;
const MDP = 'mot-de-passe-test';
const S = debutSemaine(addDays(today(), 21), 0); // dimanche d'une semaine future
const J = (i) => addDays(S, i);
const V = new Date().toISOString();

async function api(token, method, path, body) {
  const res = await fetch(url + path, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const connexion = async (email) => (await api(null, 'POST', '/api/auth/connexion', { email, mot_de_passe: MDP })).data.token;

let lyon, ven, colis, manager, dispatcher, salarieTok, paul, karim, yasmine, amadou, sophie;

before(async () => {
  db = openDb(':memory:');
  const app = createApp({ db, mailer: creerMailer({ silencieux: true }), stockage: creerStockage({ dossier: mkdtempSync(join(tmpdir(), 'wf-')), cle: 'cd'.repeat(32) }) });
  server = app.listen(0);
  url = `http://127.0.0.1:${server.address().port}`;

  lyon = inserer(db, 'sites', { nom: 'Lyon Est' });
  ven = inserer(db, 'sites', { nom: 'Vénissieux' });
  colis = inserer(db, 'donneurs_ordre', { nom: 'Colis Express', taux_max_sous_traitance: 15 });
  inserer(db, 'entrepots', { donneur_ordre_id: colis, site_id: lyon });
  const chauffeur = db.prepare("SELECT id FROM postes WHERE nom = 'Chauffeur livreur'").get().id;
  const quai = db.prepare("SELECT id FROM postes WHERE nom = 'Manutentionnaire'").get().id;

  const salarie = (o, contrat = { type_code: 'CDI_TP', duree_hebdo_h: 35 }) => {
    const id = inserer(db, 'salaries', { nationalite: 'FR', site_id: lyon, poste_id: chauffeur, ...o });
    inserer(db, 'contrats', { salarie_id: id, date_debut: addDays(today(), -400), ...contrat });
    for (const type of ['permis', 'visite_medicale']) inserer(db, 'documents', { salarie_id: id, type, date_debut: addDays(today(), -400), date_fin: addDays(today(), 900), verifie_le: V });
    return id;
  };
  const mgr = salarie({ matricule: 'M1', nom: 'Fontaine', prenom: 'Nadia', email: 'manager@test', poste_id: quai });
  const disp = salarie({ matricule: 'M2', nom: 'Petit', prenom: 'Sonia', email: 'dispatcher@test', poste_id: quai });
  paul = salarie({ matricule: 'C1', nom: 'Martin', prenom: 'Paul', email: 'paul@test' });
  karim = salarie({ matricule: 'C2', nom: 'Benali', prenom: 'Karim', email: 'karim@test' });
  db.prepare('INSERT INTO salaries_sites VALUES (?, ?)').run(karim, ven);
  db.prepare('INSERT INTO salaries_sites VALUES (?, ?)').run(mgr, ven);
  sophie = salarie({ matricule: 'C3', nom: 'Leroy', prenom: 'Sophie', email: 'sophie@test' }, { type_code: 'MISSION', date_fin: addDays(today(), 200) });
  amadou = salarie({ matricule: 'C4', nom: 'Diallo', prenom: 'Amadou', nationalite: 'SN', verif_prefecture_demande_le: '2020-01-01' });
  inserer(db, 'documents', { salarie_id: amadou, type: 'titre_sejour', titre_type: 'cst', numero: 'T', date_debut: addDays(today(), -400), date_fin: addDays(today(), -1), verifie_le: V });
  yasmine = salarie({ matricule: 'E1', nom: 'Haddad', prenom: 'Yasmine', nationalite: 'DZ', etudiant: 1, poste_id: quai, heures_autres_employeurs: 845, verif_prefecture_demande_le: '2020-01-01' },
    { type_code: 'ETUDIANT', duree_hebdo_h: 15 });
  inserer(db, 'documents', { salarie_id: yasmine, type: 'titre_sejour', titre_type: 'cra', numero: 'T', date_debut: addDays(today(), -100), date_fin: addDays(today(), 300), verifie_le: V });
  inserer(db, 'documents', { salarie_id: yasmine, type: 'apt', numero: 'A', date_debut: addDays(today(), -100), date_fin: addDays(today(), 300), apt_volume_heures: 850, verifie_le: V });

  inserer(db, 'utilisateurs', { email: 'manager@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'manager', salarie_id: mgr });
  inserer(db, 'utilisateurs', { email: 'dispatcher@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'dispatcher', salarie_id: disp });
  inserer(db, 'utilisateurs', { email: 'paul@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'salarie', salarie_id: paul });
  manager = await connexion('manager@test');
  dispatcher = await connexion('dispatcher@test');
  salarieTok = await connexion('paul@test');
});
after(() => server.close());

const tournee = (salarie_id, date, heure_debut, heure_fin, o = {}) => ({
  salarie_id, date, heure_debut, heure_fin, type: 'tournee', site_id: lyon, donneur_ordre_id: colis, pause_min: 45, ...o,
});
const vue = async (tok = dispatcher, site = lyon) => (await api(tok, 'GET', `/api/planning/semaine?site_id=${site}&debut=${S}`)).data;

test('Lot 2 – affecter un salarié bloqué est refusé avec un message clair', async () => {
  const r = await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(amadou, J(1), '06:00', '13:00'));
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Titre de séjour expiré/);
  assert.equal((await vue()).lignes.find((l) => l.salarie.id === amadou).bloque_semaine, true);
});

test('Lot 2 – étudiant algérien à 5 h du plafond : 9 h refusées, 5 h acceptées', async () => {
  const neuf = await api(dispatcher, 'POST', '/api/planning/creneaux', { salarie_id: yasmine, date: J(1), heure_debut: '08:00', heure_fin: '17:00', type: 'poste', site_id: lyon });
  assert.equal(neuf.status, 409);
  assert.match(neuf.data.error, /Plafond étudiant : 5 h restantes, créneau de 9 h impossible/);
  const cinq = await api(dispatcher, 'POST', '/api/planning/creneaux', { salarie_id: yasmine, date: J(1), heure_debut: '08:00', heure_fin: '13:00', type: 'poste', site_id: lyon });
  assert.equal(cinq.status, 201, JSON.stringify(cinq.data));
});

test('Lot 2 – une amplitude prévue de 12 h 30 est refusée pour un chauffeur en messagerie', async () => {
  assert.equal((await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(sophie, J(2), '06:00', '11:00', { pause_min: 0 }))).status, 201);
  const r = await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(sophie, J(2), '13:30', '18:30', { pause_min: 0 }));
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Amplitude : 12,5 h prévues, 12 h maximum/);
});

test('Lot 2 – un chauffeur avec un seul jour de repos dans la semaine fait apparaître une case rouge', async () => {
  for (let i = 0; i < 6; i++) {
    const r = await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(paul, J(i), '06:00', '12:00', { pause_min: 0 }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  const ligne = (await vue()).lignes.find((l) => l.salarie.id === paul);
  const a = ligne.anomalies.find((x) => x.code === 'REPOS_HEBDO');
  assert.equal(a.niveau, 'bloquant');
  assert.equal(a.message, 'Repos : 1 seul jour de repos cette semaine, 2 exigés');
});

test('Lot 2 – un dispatcher ne peut pas publier ; un manager ne peut pas publier avec une case rouge', async () => {
  const v = await vue();
  assert.equal((await api(dispatcher, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, {})).status, 403);
  const r = await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, { confirme_sous_volume: true });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /bloquante/);
  // Le dispatcher soumet : le planning est verrouillé pour lui
  assert.equal((await api(dispatcher, 'POST', `/api/planning/semaines/${v.semaine.id}/soumettre`)).status, 200);
  const verrou = await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(karim, J(3), '06:00', '12:00'));
  assert.equal(verrou.status, 423);
  // Le manager renvoie avec un commentaire obligatoire
  assert.equal((await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/renvoyer`, {})).status, 400);
  assert.equal((await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/renvoyer`, { commentaire: 'Repos de Paul à corriger' })).status, 200);
  // Correction : on retire le samedi de Paul
  const samedi = db.prepare('SELECT id FROM creneaux WHERE salarie_id = ? AND date = ?').get(paul, J(5)).id;
  assert.equal((await api(dispatcher, 'DELETE', `/api/planning/creneaux/${samedi}`)).status, 204);
});

test('Lot 2 – après publication, chaque salarié reçoit son planning ; sous-volume à confirmer', async () => {
  const v = await vue(manager);
  assert.equal(v.resume.bloquants, 0, JSON.stringify(v.lignes.flatMap((l) => l.anomalies.filter((a) => a.niveau === 'bloquant'))));
  const sansConfirmation = await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, {});
  assert.equal(sansConfirmation.status, 409);
  assert.equal(sansConfirmation.data.code, 'SOUS_VOLUME');
  const pub = await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, { confirme_sous_volume: true });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.equal(pub.data.semaine.statut, 'publie');
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE destinataire = 'paul@test' AND palier = 'publication' AND canal = 'notification'").get());
  const mon = await api(salarieTok, 'GET', `/api/planning/mon-planning?debut=${S}`);
  assert.equal(mon.data.semaines[0].creneaux.length, 5);
  assert.equal(mon.data.semaines[0].publications[0].lu_le, null);
  await api(salarieTok, 'POST', '/api/planning/mon-planning/lu', { publications: mon.data.semaines[0].publications });
  const lectures = await api(manager, 'GET', `/api/planning/semaines/${v.semaine.id}/lectures`);
  assert.ok(lectures.data.find((x) => x.id === paul).lu_le);
  // Une modification après publication repasse par la validation ; seuls les salariés touchés sont notifiés
  const lundi = db.prepare('SELECT id FROM creneaux WHERE salarie_id = ? AND date = ?').get(paul, J(1)).id;
  await api(dispatcher, 'PUT', `/api/planning/creneaux/${lundi}`, { heure_fin: '11:00' });
  assert.equal((await vue()).semaine.statut, 'modifie');
  const pub2 = await api(manager, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, { confirme_sous_volume: true });
  assert.equal(pub2.data.notifies, 1);
});

test('Lot 2 – une prévision revue de 12 à 14 passe au rouge avec −2, l\'historique garde 12', async () => {
  const base = { donneur_ordre_id: colis, site_id: lyon, date: J(5) };
  await api(dispatcher, 'PUT', '/api/planning/previsions', { ...base, tournees: 12 });
  for (let i = 0; i < 12; i++) {
    inserer(db, 'creneaux', { salarie_id: paul, date: J(5), heure_debut: '06:00', heure_fin: '06:01', type: 'tournee', site_id: lyon, donneur_ordre_id: colis });
  }
  let jour = (await vue()).previsions[0].jours[J(5)];
  assert.equal(jour.couleur, 'vert');
  await api(dispatcher, 'PUT', '/api/planning/previsions', { ...base, tournees: 14, source: 'Appel du donneur d\'ordre' });
  jour = (await vue()).previsions[0].jours[J(5)];
  assert.equal(jour.ecart, -2);
  assert.equal(jour.couleur, 'rouge');
  assert.equal(jour.initiales, 12);
  assert.equal(jour.revisee, true);
  const versions = (await api(dispatcher, 'GET', `/api/planning/previsions/${jour.prevision_ids[0]}/versions`)).data;
  assert.deepEqual(versions.map((x) => [x.ancienne, x.nouvelle]), [[null, 12], [12, 14]]);
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE palier = 'hausse' AND destinataire = 'manager@test'").get());
});

test('Lot 2 – une prévision revue à la baisse passe à l\'orange et propose les affectations à retirer', async () => {
  await api(dispatcher, 'PUT', '/api/planning/previsions', { donneur_ordre_id: colis, site_id: lyon, date: J(5), tournees: 10 });
  const jour = (await vue()).previsions[0].jours[J(5)];
  assert.equal(jour.couleur, 'orange');
  const r = await api(dispatcher, 'GET', `/api/planning/previsions/retraits?donneur_ordre_id=${colis}&site_id=${lyon}&date=${J(5)}`);
  assert.equal(r.data.surplus, 2);
  assert.equal(r.data.propositions.length, 2);
  db.prepare("DELETE FROM creneaux WHERE heure_fin = '06:01'").run();
});

test('Lot 2 – un créneau sur un autre site apparaît en gris et un chevauchement est refusé', async () => {
  const ve = await api(manager, 'POST', '/api/planning/creneaux', tournee(karim, J(4), '06:00', '11:00', { site_id: ven, donneur_ordre_id: null, type: 'poste' }));
  assert.equal(ve.status, 201, JSON.stringify(ve.data));
  const ligne = (await vue()).lignes.find((l) => l.salarie.id === karim);
  const gris = ligne.creneaux.find((c) => c.site_id === ven);
  assert.equal(gris.modifiable, false);
  assert.equal(gris.site_nom, 'Vénissieux');
  const r = await api(dispatcher, 'POST', '/api/planning/creneaux', tournee(karim, J(4), '10:00', '15:00'));
  assert.equal(r.status, 409);
  assert.match(r.data.error, /Karim B\. est déjà affecté à Vénissieux de 6 h à 11 h par manager@test/);
});

test('Lot 2 – un CDI de 35 h planifié 28 h apparaît dans les heures à compléter avec 7 h', async () => {
  // Sophie a déjà une tournée de 5 h le mardi ; on ajoute 3 × 7 h et 2 h = 28 h
  for (const [i, d, f] of [[1, '06:00', '13:00'], [3, '06:00', '13:00'], [4, '06:00', '13:00'], [5, '13:00', '15:00']]) {
    const r = await api(dispatcher, 'POST', '/api/planning/creneaux', { salarie_id: sophie, date: J(i), heure_debut: d, heure_fin: f, type: 'poste', site_id: lyon });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  const sv = (await vue()).resume.sous_volume.find((x) => x.salarie_id === sophie);
  assert.equal(sv.manque_h, 7);
});
