// Scénarios de recette du lot 1 (CDC § 16), joués à travers l'API.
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
import { codeTotp } from '../src/core/totp.js';
import { addDays, today } from '../src/lib/dates.js';
import { envoyerAlertes, recalculerStatuts } from '../src/modules/rh/echeances.js';

let server, url, db, mailer;
const J = today();
const MDP = 'mot-de-passe-test';

async function api(token, method, path, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(url + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body && !raw ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? (raw ? body : JSON.stringify(body)) : undefined,
  });
  const txt = await res.text();
  let data = txt;
  try { data = JSON.parse(txt); } catch { /* binaire */ }
  return { status: res.status, data };
}

async function connexion(email) {
  const { data } = await api(null, 'POST', '/api/auth/connexion', { email, mot_de_passe: MDP });
  if (data.mfa === 'a_configurer') {
    const { data: cfg } = await api(data.token, 'POST', '/api/auth/mfa/configurer');
    const ok = await api(data.token, 'POST', '/api/auth/mfa/verifier', { code: codeTotp(cfg.secret) });
    assert.equal(ok.status, 200);
  }
  return data.token;
}

let drh, manager, site, salarieId;

before(async () => {
  db = openDb(':memory:');
  mailer = creerMailer({ transport: 'console', silencieux: true });
  const stockage = creerStockage({ dossier: mkdtempSync(join(tmpdir(), 'winfleet-')), cle: 'ab'.repeat(32) });
  const app = createApp({ db, mailer, stockage });
  server = app.listen(0);
  url = `http://127.0.0.1:${server.address().port}`;

  site = inserer(db, 'sites', { nom: 'Lyon Est' });
  const mgr = inserer(db, 'salaries', { matricule: 'M1', nom: 'Fontaine', prenom: 'Nadia', email: 'manager@test', site_id: site });
  const chef = inserer(db, 'salaries', { matricule: 'M2', nom: 'Roux', prenom: 'Julien', email: 'chef@test', site_id: site });
  inserer(db, 'utilisateurs', { email: 'admin@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'admin' });
  inserer(db, 'utilisateurs', { email: 'drh@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'drh' });
  inserer(db, 'utilisateurs', { email: 'manager@test', mot_de_passe: hacherMotDePasse(MDP), profil_code: 'manager', salarie_id: mgr });
  drh = await connexion('drh@test');
  manager = await connexion('manager@test');

  const s = await api(drh, 'POST', '/api/rh/salaries', {
    matricule: 'C1', nom: 'Diallo', prenom: 'Amadou', nationalite: 'SN', email: 'amadou@test', site_id: site,
    manager_id: mgr, chef_equipe_id: chef, verif_prefecture_demande_le: addDays(J, -400),
  });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  salarieId = s.data.id;
  await api(drh, 'POST', `/api/rh/salaries/${salarieId}/contrats`, { type_code: 'CDI_TP', date_debut: addDays(J, -400) });
});

after(() => server.close());

async function titreVerifie(data) {
  const scan = await api(drh, 'POST', '/api/rh/fichiers', Buffer.from('%PDF-1.4 scan'), { 'content-type': 'application/pdf', 'x-nom-fichier': 'titre.pdf' });
  assert.equal(scan.status, 201);
  const d = await api(drh, 'POST', `/api/rh/salaries/${salarieId}/documents`, { type: 'titre_sejour', numero: 'T', titre_mention: 'salarié', fichier_id: scan.data.id, ...data });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const v = await api(drh, 'POST', `/api/rh/documents/${d.data.id}/verifier`);
  assert.equal(v.status, 200, JSON.stringify(v.data));
  return d.data.id;
}

test('la DRH doit passer la double authentification', async () => {
  const { data } = await api(null, 'POST', '/api/auth/connexion', { email: 'drh@test', mot_de_passe: MDP });
  assert.equal(data.mfa, 'requise');
  const r = await api(data.token, 'GET', '/api/rh/salaries');
  assert.equal(r.status, 401);
  assert.equal(r.data.code, 'MFA_REQUISE');
});

test('Lot 1 – un titre de séjour expiré hier, sans renouvellement, rend le salarié bloqué ce matin', async () => {
  const id = await titreVerifie({ titre_type: 'cst', date_debut: addDays(J, -366), date_fin: addDays(J, -1) });
  await recalculerStatuts(db, mailer, J, [salarieId]);
  assert.equal(db.prepare('SELECT conformite_statut FROM salaries WHERE id = ?').get(salarieId).conformite_statut, 'bloque');
  const c = await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite`);
  assert.equal(c.data.statut, 'bloque');
  const refus = await api(drh, 'POST', `/api/rh/salaries/${salarieId}/controle-affectation`, { date: J, duree_h: 7 });
  assert.equal(refus.data.autorise, false);
  // L'alerte « salarié bloqué » part au salarié, au manager et à la DRH
  const dest = db.prepare("SELECT destinataire FROM alertes_envoyees WHERE palier = 'blocage' AND canal = 'email'").all().map((r) => r.destinataire).sort();
  assert.deepEqual(dest, ['amadou@test', 'drh@test', 'manager@test']);
  await api(drh, 'DELETE', `/api/rh/documents/${id}`);
});

test('Lot 1 – une carte de 4 ans expirée avec renouvellement laisse le salarié autorisé 3 mois, puis le bloque', async () => {
  const scan = await api(drh, 'POST', '/api/rh/fichiers', Buffer.from('preuve'), { 'content-type': 'image/png' });
  const id = await titreVerifie({
    titre_type: 'pluriannuelle', titre_duree_ans: 4, date_debut: addDays(J, -1500), date_fin: addDays(J, -10),
    renouvellement_depose_le: addDays(J, -40), renouvellement_preuve_id: scan.data.id,
  });
  const c = await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite`);
  assert.equal(c.data.statut, 'maintien_droits', JSON.stringify(c.data.motifs));
  const fin = c.data.maintien.jusqu_au;
  assert.equal((await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite?date=${fin}`)).data.statut, 'maintien_droits');
  assert.equal((await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite?date=${addDays(fin, 1)}`)).data.statut, 'bloque');
  await api(drh, 'DELETE', `/api/rh/documents/${id}`);
});

test('Lot 1 – un document saisi mais non vérifié par la DRH ne lève pas un blocage', async () => {
  const ancien = await titreVerifie({ titre_type: 'cst', date_debut: addDays(J, -366), date_fin: addDays(J, -1) });
  const nouveau = await api(drh, 'POST', `/api/rh/salaries/${salarieId}/documents`, {
    type: 'titre_sejour', titre_type: 'cst', numero: 'T2', date_debut: J, date_fin: addDays(J, 365),
  });
  assert.equal((await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite`)).data.statut, 'bloque');
  // Sans scan, la vérification est refusée
  assert.equal((await api(drh, 'POST', `/api/rh/documents/${nouveau.data.id}/verifier`)).status, 400);
  // Le manager ne peut pas vérifier
  assert.equal((await api(manager, 'POST', `/api/rh/documents/${nouveau.data.id}/verifier`)).status, 403);
  const scan = await api(drh, 'POST', '/api/rh/fichiers', Buffer.from('%PDF'), { 'content-type': 'application/pdf' });
  await api(drh, 'PUT', `/api/rh/documents/${nouveau.data.id}`, { fichier_id: scan.data.id });
  assert.equal((await api(drh, 'POST', `/api/rh/documents/${nouveau.data.id}/verifier`)).status, 200);
  assert.equal((await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite`)).data.statut, 'autorise');
  // Modifier un document vérifié annule la vérification
  await api(drh, 'PUT', `/api/rh/documents/${nouveau.data.id}`, { date_fin: addDays(J, 400) });
  assert.equal((await api(drh, 'GET', `/api/rh/salaries/${salarieId}/conformite`)).data.statut, 'bloque');
  await api(drh, 'DELETE', `/api/rh/documents/${nouveau.data.id}`);
  await api(drh, 'DELETE', `/api/rh/documents/${ancien}`);
});

test('Lot 1 – e-mails à J-30, J-14 et J-2 pour un titre, à J-14 et J-2 pour une APT, aux bons destinataires', async () => {
  db.prepare('DELETE FROM alertes_envoyees').run();
  const echeance = addDays(J, 60);
  const titre = await titreVerifie({ titre_type: 'cst', date_debut: addDays(J, -300), date_fin: echeance });
  const scan = await api(drh, 'POST', '/api/rh/fichiers', Buffer.from('%PDF'), { 'content-type': 'application/pdf' });
  const apt = await api(drh, 'POST', `/api/rh/salaries/${salarieId}/documents`, {
    type: 'apt', numero: 'A1', date_debut: addDays(J, -10), date_fin: echeance, fichier_id: scan.data.id,
  });
  await api(drh, 'POST', `/api/rh/documents/${apt.data.id}/verifier`);
  await api(drh, 'PUT', `/api/rh/salaries/${salarieId}`, { apt_requise: true });

  for (const j of [31, 30, 29, 20, 14, 13, 2, 1, 0]) await envoyerAlertes(db, mailer, addDays(echeance, -j));

  const paliers = (type) => db.prepare(`SELECT DISTINCT palier FROM alertes_envoyees WHERE echeance_cle LIKE ? AND canal = 'email' ORDER BY palier`)
    .all(`${type}:%`).map((r) => r.palier).sort();
  assert.deepEqual(paliers('titre_sejour'), ['J-0', 'J-14', 'J-2', 'J-30']);
  assert.deepEqual(paliers('apt'), ['J-0', 'J-14', 'J-2']);

  const parPalier = db.prepare("SELECT destinataire, role FROM alertes_envoyees WHERE echeance_cle LIKE 'titre_sejour:%' AND palier = 'J-30' AND canal = 'email'").all();
  assert.deepEqual(parPalier.map((r) => r.role).sort(), ['admin', 'chef_equipe', 'drh', 'manager', 'salarie']);
  // Un seul envoi par palier et par destinataire
  const doublons = db.prepare("SELECT COUNT(*) n FROM alertes_envoyees WHERE canal = 'email' GROUP BY echeance_cle, palier, destinataire HAVING n > 1").all();
  assert.equal(doublons.length, 0);
  // Le manager et le chef d'équipe ne reçoivent pas le contenu du document
  const corpsManager = db.prepare("SELECT sujet, corps FROM alertes_envoyees WHERE role = 'manager' AND echeance_cle LIKE 'titre_sejour:%' LIMIT 1").get();
  assert.doesNotMatch(corpsManager.sujet + corpsManager.corps, /séjour/i);
  // Le salarié a aussi une notification pour l'application mobile
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE role = 'salarie' AND canal = 'notification'").get());
  // Récapitulatif quotidien DRH et administrateurs
  assert.ok(db.prepare("SELECT 1 FROM alertes_envoyees WHERE echeance_cle LIKE 'recap:%' AND destinataire = 'drh@test'").get());

  // Un nouveau titre vérifié arrête les alertes de l'ancien
  db.prepare('DELETE FROM alertes_envoyees').run();
  await titreVerifie({ titre_type: 'cst', date_debut: echeance, date_fin: addDays(echeance, 365) });
  await envoyerAlertes(db, mailer, addDays(echeance, -2));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM alertes_envoyees WHERE echeance_cle LIKE ?").get(`titre_sejour:doc${titre}:%`).n, 0);
});

test('Lot 1 – un manager ne voit pas le scan du titre de séjour', async () => {
  const dossierDrh = await api(drh, 'GET', `/api/rh/salaries/${salarieId}`);
  const titre = dossierDrh.data.documents.find((d) => d.type === 'titre_sejour');
  assert.ok(titre);
  assert.equal((await api(drh, 'GET', `/api/rh/documents/${titre.id}/lien`)).status, 200);

  const dossier = await api(manager, 'GET', `/api/rh/salaries/${salarieId}`);
  assert.equal(dossier.status, 200);
  assert.equal(dossier.data.documents.some((d) => d.type === 'titre_sejour' || d.type === 'apt'), false);
  assert.equal(dossier.data.salarie.nationalite, undefined);
  assert.equal(dossier.data.salarie.nir, undefined);
  assert.ok(['autorise', 'bloque', 'maintien_droits'].includes(dossier.data.conformite.statut));
  assert.equal((await api(manager, 'GET', `/api/rh/documents/${titre.id}/lien`)).status, 403);
  // La consultation du scan par la DRH est tracée
  assert.ok(db.prepare("SELECT 1 FROM journal WHERE action = 'consultation_scan' AND objet_id = ?").get(titre.id));
});

test('lien temporaire : téléchargement déchiffré, jeton falsifié refusé', async () => {
  const { data } = await api(drh, 'GET', `/api/rh/salaries/${salarieId}`);
  const doc = data.documents.find((d) => d.fichier_id);
  const lien = await api(drh, 'GET', `/api/rh/documents/${doc.id}/lien`);
  const ok = await fetch(url + lien.data.url);
  assert.equal(ok.status, 200);
  assert.match(Buffer.from(await ok.arrayBuffer()).toString(), /PDF|scan/);
  const ko = await fetch(url + lien.data.url.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')));
  assert.equal(ko.status, 403);
});

test('un manager ne voit que les salariés de ses sites', async () => {
  const autre = inserer(db, 'sites', { nom: 'Marseille' });
  inserer(db, 'salaries', { matricule: 'X9', nom: 'Hors', prenom: 'Site', site_id: autre });
  const liste = await api(manager, 'GET', '/api/rh/salaries');
  assert.ok(liste.data.every((s) => s.site_id === site));
  const tous = await api(drh, 'GET', '/api/rh/salaries');
  assert.ok(tous.data.some((s) => s.site_id === autre));
});
