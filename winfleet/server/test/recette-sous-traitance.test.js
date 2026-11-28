// Scénarios de recette de la sous-traitance (CDC § 16, lot 2) joués à travers l'API.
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
import { PARAMETRES_DEFAUT } from '../src/modules/rh/parametres.js';
import { tacheSousTraitance, verrouillage } from '../src/modules/sous_traitance/service.js';

let server, url, db, mailer;
const MDP = 'mot-de-passe-test';
const S = debutSemaine(addDays(today(), 21), 0);
const J = (i) => addDays(S, i);
const V = new Date().toISOString();
const st = {};
const tok = {};
let lyon, colis, fichier;

async function api(token, method, path, body) {
  const res = await fetch(url + path, {
    method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, data: t ? JSON.parse(t) : null };
}
const connexion = async (email) => (await api(null, 'POST', '/api/auth/connexion', { email, mot_de_passe: MDP })).data.token;
const compte = (email, profil_code, o = {}) => inserer(db, 'utilisateurs', { email, mot_de_passe: hacherMotDePasse(MDP), profil_code, ...o });

before(async () => {
  db = openDb(':memory:');
  mailer = creerMailer({ silencieux: true });
  server = createApp({ db, mailer, stockage: creerStockage({ dossier: mkdtempSync(join(tmpdir(), 'wf-st-')), cle: 'ef'.repeat(32) }) }).listen(0);
  url = `http://127.0.0.1:${server.address().port}`;
  lyon = inserer(db, 'sites', { nom: 'Lyon Est' });
  colis = inserer(db, 'donneurs_ordre', { nom: 'Colis Express', taux_max_sous_traitance: 15 });
  inserer(db, 'entrepots', { donneur_ordre_id: colis, site_id: lyon });
  fichier = inserer(db, 'fichiers', { nom: 'x.pdf', mime: 'application/pdf', taille: 1, chemin: 'x', iv: '00', tag: '00' });
  // 66 tournées prévues sur la semaine : 11 par jour du lundi au samedi
  for (let i = 1; i <= 6; i++) inserer(db, 'previsions', { donneur_ordre_id: colis, site_id: lyon, cycle_id: 0, date: J(i), tournees: 11, initiale: 11 });

  for (const [cle, nom, urssafOk] of [['a', 'Alpha Transports', true], ['b', 'Beta Livraison', true], ['c', 'Gamma Express', true], ['d', 'Delta Fret', false]]) {
    const id = inserer(db, 'sous_traitants', { raison_sociale: nom, email: `${cle}@st.test` });
    db.prepare('INSERT INTO st_habilitations VALUES (?, ?, ?)').run(id, colis, lyon);
    for (const type of ['kbis', 'licence', 'urssaf', 'assurance']) {
      const fin = type === 'urssaf' && !urssafOk ? addDays(today(), -1) : addDays(today(), 200);
      inserer(db, 'st_documents', { sous_traitant_id: id, type, date_debut: addDays(today(), -100), date_fin: fin, fichier_id: fichier, verifie_le: V });
    }
    st[cle] = id;
    compte(`${cle}@st.test`, 'sous_traitant', { sous_traitant_id: id });
    tok[cle] = await connexion(`${cle}@st.test`);
  }
  const disp = inserer(db, 'salaries', { matricule: 'D1', nom: 'Petit', prenom: 'Sonia', site_id: lyon, email: 'dispatcher@test' });
  const mgr = inserer(db, 'salaries', { matricule: 'M1', nom: 'Fontaine', prenom: 'Nadia', site_id: lyon, email: 'manager@test' });
  compte('dispatcher@test', 'dispatcher', { salarie_id: disp });
  compte('manager@test', 'manager', { salarie_id: mgr });
  compte('drh@test', 'drh');
  tok.dispatcher = await connexion('dispatcher@test');
  tok.manager = await connexion('manager@test');
});
after(() => server.close());

const offre = (o = {}) => ({ donneur_ordre_id: colis, site_id: lyon, date: J(1), tournee: 'CE-901', heure_prise_en_charge: '06:00', colis: 140, prix: 180, ...o });
const chauffeur = async (cle, nom, permisVerifie = true) => {
  const c = await api(tok[cle], 'POST', '/api/st/chauffeurs', { nom, prenom: 'Test' });
  inserer(db, 'st_documents', { sous_traitant_id: st[cle], chauffeur_id: c.data.id, type: 'permis', date_debut: addDays(today(), -10), date_fin: addDays(today(), 900),
    fichier_id: fichier, verifie_le: permisVerifie ? V : null });
  return c.data.id;
};

test('le planning du sous-traitant est verrouillé le samedi à 0 h pour une semaine qui commence le dimanche', () => {
  const v = verrouillage('2026-12-09', PARAMETRES_DEFAUT);
  assert.equal(v.getDay(), 6);
  assert.equal(v.getHours(), 0);
  assert.equal(v.getDate(), 5);
});

test('Lot 2 – un sous-traitant dont l\'attestation URSSAF est expirée ne reçoit pas l\'offre', async () => {
  const r = await api(tok.dispatcher, 'POST', '/api/sous-traitance/proposer', offre());
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const dest = r.data[0].destinataires.map((d) => d.raison_sociale).sort();
  assert.deepEqual(dest, ['Alpha Transports', 'Beta Livraison', 'Gamma Express']);
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE palier = 'documents' AND destinataire = 'drh@test' AND corps LIKE '%URSSAF%'").get());
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE echeance_cle = ? AND canal = 'sms' AND destinataire = 'a@st.test'").get(`offre:${r.data[0].id}`));
});

test('Lot 2 – une tournée proposée à trois sous-traitants est attribuée au premier qui accepte', async () => {
  const o = db.prepare('SELECT id FROM offres ORDER BY id DESC LIMIT 1').get();
  const jeton = (cle) => db.prepare('SELECT jeton FROM offres_destinataires WHERE offre_id = ? AND sous_traitant_id = ?').get(o.id, st[cle]).jeton;
  const vue = await api(null, 'GET', `/api/offres/${jeton('c')}`);
  assert.equal(vue.data.offre.prix_propose, 180);
  // Deux clics simultanés : un seul gagne
  const [ra, rb] = await Promise.all([api(null, 'POST', `/api/offres/${jeton('a')}/accepter`), api(null, 'POST', `/api/offres/${jeton('b')}/accepter`)]);
  assert.deepEqual([ra.status, rb.status].sort(), [200, 409]);
  const perdant = ra.status === 409 ? ra : rb;
  assert.equal(perdant.data.error, 'Tournée déjà attribuée');
  const rc = await api(null, 'POST', `/api/offres/${jeton('c')}/accepter`);
  assert.equal(rc.status, 409);
  assert.equal(rc.data.error, 'Tournée déjà attribuée');
  const gagnant = ra.status === 200 ? 'a' : 'b';
  assert.equal(db.prepare("SELECT COUNT(*) n FROM st_tournees WHERE offre_id = ? AND statut = 'confiee'").get(o.id).n, 1);
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE echeance_cle = ? AND palier = 'attribution' AND destinataire = ?").get(`offre:${o.id}`, `${gagnant}@st.test`));
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE echeance_cle = ? AND palier = 'close' AND destinataire = 'c@st.test'").get(`offre:${o.id}`));
  // La tournée sous-traitée compte dans les affectées de la ligne Prévisions
  const v = await api(tok.dispatcher, 'GET', `/api/planning/semaine?site_id=${lyon}&debut=${S}`);
  assert.equal(v.data.previsions[0].jours[J(1)].sous_traitees, 1);
});

test('Lot 2 – un sous-traitant voit uniquement ses lignes et affecte ses chauffeurs : « 3 / 2 » puis « 3 / 3 »', async () => {
  const r = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.c, donneur_ordre_id: colis, site_id: lyon, date: J(2), nombre: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let planning = (await api(tok.c, 'GET', `/api/st/planning?debut=${S}`)).data;
  assert.ok(planning.tournees.every((t) => t.sous_traitant_id === st.c));
  await api(tok.c, 'POST', '/api/st/tournees/confirmer', { ids: planning.tournees.map((t) => t.id), accepte: true });
  // Un chauffeur dont le permis n'est pas vérifié n'est pas affectable
  const sansPermis = await chauffeur('c', 'SansPermis', false);
  const refus = await api(tok.c, 'PUT', `/api/st/tournees/${planning.tournees[0].id}/chauffeur`, { chauffeur_id: sansPermis });
  assert.equal(refus.status, 409);
  const ids = [await chauffeur('c', 'Un'), await chauffeur('c', 'Deux'), await chauffeur('c', 'Trois')];
  for (let i = 0; i < 2; i++) assert.equal((await api(tok.c, 'PUT', `/api/st/tournees/${planning.tournees[i].id}/chauffeur`, { chauffeur_id: ids[i] })).status, 200);
  const ligne = async () => (await api(tok.dispatcher, 'GET', `/api/planning/semaine?site_id=${lyon}&debut=${S}`)).data.sous_traitance.lignes.find((l) => l.sous_traitant_id === st.c).jours[J(2)];
  assert.deepEqual([(await ligne()).confiees, (await ligne()).pourvues], [3, 2]);
  await api(tok.c, 'PUT', `/api/st/tournees/${planning.tournees[2].id}/chauffeur`, { chauffeur_id: ids[2] });
  assert.deepEqual([(await ligne()).confiees, (await ligne()).pourvues, (await ligne()).couleur], [3, 3, 'vert']);
  // Un autre sous-traitant ne voit pas ces tournées et ne peut pas y toucher
  planning = (await api(tok.a, 'GET', `/api/st/planning?debut=${S}`)).data;
  assert.ok(!planning.tournees.some((t) => t.sous_traitant_id === st.c));
  assert.equal((await api(tok.a, 'PUT', `/api/st/tournees/${(await api(tok.c, 'GET', `/api/st/planning?debut=${S}`)).data.tournees[0].id}/chauffeur`, { chauffeur_id: null })).status, 404);
  // Aucun accès aux salariés
  assert.equal((await api(tok.a, 'GET', '/api/rh/salaries')).status, 403);
});

test('Lot 2 – plafond de 15 % et 66 tournées prévues : la 10e tournée confiée est refusée, 13,6 % et 0 restante', async () => {
  // Déjà confiées : 1 (offre) + 3 (répartition) = 4 ; on en confie 5 de plus
  const r = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.a, donneur_ordre_id: colis, site_id: lyon, date: J(3), nombre: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const v = (await api(tok.dispatcher, 'GET', `/api/planning/semaine?site_id=${lyon}&debut=${S}`)).data;
  const p = v.sous_traitance.plafonds[0];
  assert.equal(p.prevues, 66);
  assert.equal(p.confiees, 9);
  assert.equal(p.pct, 13.6);
  assert.equal(p.restantes, 0);
  const dixieme = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.a, donneur_ordre_id: colis, site_id: lyon, date: J(3), nombre: 6 });
  assert.equal(dixieme.status, 409);
  assert.match(dixieme.data.error, /Plafond de sous-traitance de 15 %/);
  assert.equal((await api(tok.dispatcher, 'POST', '/api/sous-traitance/proposer', offre({ date: J(5) }))).status, 409);
});

test('Lot 2 – une baisse des prévisions qui fait dépasser le plafond rend la ligne rouge et empêche la publication', async () => {
  await api(tok.dispatcher, 'PUT', '/api/planning/previsions', { donneur_ordre_id: colis, site_id: lyon, date: J(6), tournees: 0 });
  const v = (await api(tok.manager, 'GET', `/api/planning/semaine?site_id=${lyon}&debut=${S}`)).data;
  const p = v.sous_traitance.plafonds[0];
  assert.equal(p.couleur, 'rouge');
  assert.equal(p.pct, 16.4);
  const pub = await api(tok.manager, 'POST', `/api/planning/semaines/${v.semaine.id}/publier`, { confirme_sous_volume: true });
  assert.equal(pub.status, 409);
  assert.match(pub.data.error, /Part sous-traitance Colis Express : 16,4|Part sous-traitance Colis Express : 16.4/);
  await api(tok.dispatcher, 'PUT', '/api/planning/previsions', { donneur_ordre_id: colis, site_id: lyon, date: J(6), tournees: 11 });
});

test('Lot 2 – confier une tournée alors qu\'un salarié disponible est sous son volume demande un motif', async () => {
  const chauffeurPoste = db.prepare("SELECT id FROM postes WHERE nom = 'Chauffeur livreur'").get().id;
  const id = inserer(db, 'salaries', { matricule: 'C9', nom: 'Martin', prenom: 'Paul', site_id: lyon, poste_id: chauffeurPoste });
  inserer(db, 'contrats', { salarie_id: id, type_code: 'CDI_TP', date_debut: addDays(today(), -300), duree_hebdo_h: 35 });
  inserer(db, 'documents', { salarie_id: id, type: 'permis', date_debut: addDays(today(), -300), date_fin: addDays(today(), 900), verifie_le: V });
  await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.a, donneur_ordre_id: colis, site_id: lyon, date: J(3), nombre: 4 });
  const sansMotif = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.a, donneur_ordre_id: colis, site_id: lyon, date: J(3), nombre: 5 });
  assert.equal(sansMotif.status, 409);
  assert.equal(sansMotif.data.code, 'MOTIF_REQUIS');
  assert.match(sansMotif.data.error, /Paul Martin \(35 h à compléter\)/);
  const avecMotif = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.a, donneur_ordre_id: colis, site_id: lyon, date: J(3), nombre: 5, motif_priorite: 'Paul en formation ce jour-là' });
  assert.equal(avecMotif.status, 200);
  db.prepare("UPDATE salaries SET statut = 'sorti' WHERE id = ?").run(id);
});

test('Lot 2 – après le verrouillage, le sous-traitant ne modifie plus rien et passe par une demande ; une tournée sans chauffeur alerte le dispatcher', async () => {
  db.prepare("INSERT OR REPLACE INTO parametres (cle, valeur) VALUES ('st_verrouillage_h_avant', ?)").run(JSON.stringify(24 * 60));
  await api(tok.a, 'POST', '/api/st/tournees/confirmer', { ids: (await api(tok.a, 'GET', `/api/st/planning?debut=${S}`)).data.tournees.map((t) => t.id), accepte: true });
  const planning = (await api(tok.c, 'GET', `/api/st/planning?debut=${S}`)).data;
  assert.equal(planning.verrouillee, true);
  const t = planning.tournees[0];
  assert.equal(t.modifiable, false);
  assert.equal((await api(tok.c, 'PUT', `/api/st/tournees/${t.id}/chauffeur`, { chauffeur_id: null })).status, 423);
  const remplacant = await chauffeur('c', 'Remplacant');
  const d = await api(tok.c, 'POST', '/api/st/demandes', { st_tournee_id: t.id, message: 'Chauffeur malade', chauffeur_propose_id: remplacant });
  assert.equal(d.status, 201);
  const ok = await api(tok.dispatcher, 'POST', `/api/sous-traitance/demandes/${d.data.id}/traiter`, { action: 'appliquer' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(db.prepare('SELECT chauffeur_id FROM st_tournees WHERE id = ?').get(t.id).chauffeur_id, remplacant);
  // Les 5 tournées d'Alpha sont sans chauffeur au verrouillage : alerte au dispatcher et au manager
  await tacheSousTraitance(db, mailer);
  const alertes = db.prepare("SELECT destinataire FROM alertes_envoyees WHERE palier = 'verrouillage' AND canal = 'email'").all().map((x) => x.destinataire).sort();
  assert.deepEqual(alertes, ['dispatcher@test', 'manager@test']);
  db.prepare("DELETE FROM parametres WHERE cle = 'st_verrouillage_h_avant'").run();
});

test('un refus de hausse propose la tournée aux autres sous-traitants', async () => {
  await api(tok.dispatcher, 'PUT', '/api/planning/previsions', { donneur_ordre_id: colis, site_id: lyon, date: J(5), tournees: 20 });
  const r = await api(tok.dispatcher, 'PUT', '/api/sous-traitance/repartition', { sous_traitant_id: st.b, donneur_ordre_id: colis, site_id: lyon, date: J(5), nombre: 1, motif_priorite: 'test' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const t = (await api(tok.b, 'GET', `/api/st/planning?debut=${S}`)).data.tournees.find((x) => x.date === J(5));
  assert.equal(t.statut, 'a_confirmer');
  await api(tok.b, 'POST', '/api/st/tournees/confirmer', { ids: [t.id], accepte: false });
  const o = db.prepare("SELECT * FROM offres WHERE origine = 'relance_auto' ORDER BY id DESC").get();
  assert.ok(o);
  const dests = db.prepare('SELECT sous_traitant_id FROM offres_destinataires WHERE offre_id = ?').all(o.id).map((x) => x.sous_traitant_id);
  assert.ok(!dests.includes(st.b));
});
