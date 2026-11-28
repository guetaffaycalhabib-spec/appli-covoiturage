// Règles de blocage (CDC § 4) – fonctions pures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controlerAffectation, evaluerConformite } from '../src/modules/rh/conformite.js';
import { PARAMETRES_DEFAUT } from '../src/modules/rh/parametres.js';

const V = '2026-01-01T00:00:00Z';
const base = (salarie = {}, documents = [], extra = {}) => ({
  salarie: { id: 1, statut: 'actif', nationalite: 'MA', verif_prefecture_demande_le: '2020-01-01', ...salarie },
  poste: { fait_tournees: 0 },
  contrats: [{ id: 1, type_code: 'CDI_TP', date_debut: '2020-01-01', date_fin: null, details: {} }],
  documents: [{ type: 'visite_medicale', date_fin: '2030-01-01', verifie_le: V }, ...documents],
  params: PARAMETRES_DEFAUT,
  ...extra,
});
const titre = (o) => ({ type: 'titre_sejour', numero: 'X', date_debut: '2022-06-01', verifie_le: V, ...o });

test('ressortissant UE : aucun titre exigé', () => {
  const c = evaluerConformite({ ...base({ nationalite: 'FR' }), date: '2026-06-01' });
  assert.equal(c.statut, 'autorise');
});

test('titre valide le jour de son expiration, bloqué dès le lendemain', () => {
  const docs = [titre({ titre_type: 'cst', date_fin: '2026-05-31' })];
  assert.equal(evaluerConformite({ ...base({}, docs), date: '2026-05-31' }).statut, 'autorise');
  const c = evaluerConformite({ ...base({}, docs), date: '2026-06-01' });
  assert.equal(c.statut, 'bloque');
  assert.match(c.motifs.find((m) => m.gravite === 'blocage').message, /expiré le 31\/05\/2026 sans demande de renouvellement/);
});

test('carte pluriannuelle de 4 ans + renouvellement : autorisé 3 mois après expiration, puis bloqué', () => {
  const docs = [titre({ titre_type: 'pluriannuelle', titre_duree_ans: 4, date_fin: '2026-03-15', renouvellement_depose_le: '2026-02-01' })];
  const pendant = evaluerConformite({ ...base({}, docs), date: '2026-06-15' });
  assert.equal(pendant.statut, 'maintien_droits');
  assert.equal(pendant.maintien.jusqu_au, '2026-06-15');
  assert.equal(pendant.maintien.jours_restants, 0);
  assert.equal(pendant.planifiable, true);
  const apres = evaluerConformite({ ...base({}, docs), date: '2026-06-16' });
  assert.equal(apres.statut, 'bloque');
  assert.ok(apres.motifs.some((m) => m.code === 'FIN_MAINTIEN'));
});

test('carte de résident expirée sans renouvellement : bloquée', () => {
  const docs = [titre({ titre_type: 'resident', date_fin: '2026-03-15' })];
  assert.equal(evaluerConformite({ ...base({}, docs), date: '2026-03-16' }).statut, 'bloque');
});

test('autre carte pluriannuelle : bloquée par défaut, maintien si le département est coché', () => {
  const docs = [titre({ titre_type: 'pluriannuelle', titre_duree_ans: 2, date_fin: '2026-03-15', renouvellement_depose_le: '2026-03-01' })];
  const s = { departement: '69' };
  assert.equal(evaluerConformite({ ...base(s, docs), date: '2026-04-01' }).statut, 'bloque');
  const params = { ...PARAMETRES_DEFAUT, departements_maintien_pluriannuelle: ['69'] };
  assert.equal(evaluerConformite({ ...base(s, docs), params, date: '2026-04-01' }).statut, 'maintien_droits');
  // Renouvellement déposé après l'expiration : pas de maintien
  const tard = [titre({ ...docs[0], renouvellement_depose_le: '2026-03-20' })];
  assert.equal(evaluerConformite({ ...base(s, tard), params, date: '2026-04-01' }).statut, 'bloque');
});

test('document saisi mais non vérifié : ne lève pas le blocage', () => {
  const docs = [
    titre({ titre_type: 'cst', date_fin: '2026-05-31' }),
    titre({ titre_type: 'cst', date_debut: '2026-06-01', date_fin: '2027-05-31', verifie_le: null }),
  ];
  const c = evaluerConformite({ ...base({}, docs), date: '2026-06-10' });
  assert.equal(c.statut, 'bloque');
  assert.ok(c.motifs.some((m) => m.code === 'NON_VERIFIE'));
  docs[1].verifie_le = V;
  assert.equal(evaluerConformite({ ...base({}, docs), date: '2026-06-10' }).statut, 'autorise');
});

test('récépissé vérifié et valide : autorisé', () => {
  const docs = [
    titre({ titre_type: 'cst', date_fin: '2026-05-31' }),
    { type: 'recepisse', numero: 'R', date_debut: '2026-05-20', date_fin: '2026-08-20', verifie_le: V },
  ];
  assert.equal(evaluerConformite({ ...base({}, docs), date: '2026-07-01' }).statut, 'autorise');
});

test('APT exigée : absente ou expirée → bloqué', () => {
  const s = { nationalite: 'DZ', etudiant: true };
  const docs = [titre({ titre_type: 'cra', date_fin: '2027-01-01' })];
  assert.ok(evaluerConformite({ ...base(s, docs), date: '2026-06-01' }).motifs.some((m) => m.code === 'APT'));
  const avecApt = [...docs, { type: 'apt', numero: 'A', date_debut: '2026-01-01', date_fin: '2026-06-30', apt_volume_heures: 850, verifie_le: V }];
  assert.equal(evaluerConformite({ ...base(s, avecApt), date: '2026-06-01' }).statut, 'autorise');
  assert.equal(evaluerConformite({ ...base(s, avecApt), date: '2026-07-01' }).statut, 'bloque');
});

test('exemple § 4.3 : étudiant algérien à 845 h sur 850 h', () => {
  const s = { nationalite: 'DZ', etudiant: true };
  const docs = [
    titre({ titre_type: 'cra', date_debut: '2025-09-01', date_fin: '2026-08-31' }),
    { type: 'apt', numero: 'A', date_debut: '2025-09-01', date_fin: '2026-06-30', apt_volume_heures: 850, verifie_le: V },
  ];
  const c = evaluerConformite({ ...base(s, docs), date: '2026-05-10', heures: () => 845 });
  assert.equal(c.plafond_etudiant.plafond_h, 850);
  assert.equal(c.plafond_etudiant.restant_h, 5);
  assert.equal(c.plafond_etudiant.niveau, 'rouge');
  assert.deepEqual(controlerAffectation(c, { duree_h: 9, tournee: true }), {
    autorise: false, motifs: ['Plafond étudiant : 5 h restantes, tournée de 9 h impossible'],
  });
  assert.equal(controlerAffectation(c, { duree_h: 5 }).autorise, true);
});

test('plafond étudiant hors Algérie : 964 h, proratisé, avec les heures chez d\'autres employeurs', () => {
  const docs = [titre({ titre_type: 'vls_ts', date_debut: '2025-09-01', date_fin: '2026-08-31' })];
  const s = { nationalite: 'CN', etudiant: true, duree_etudes_mois: 6, heures_autres_employeurs: 400 };
  const c = evaluerConformite({ ...base(s, docs), date: '2026-01-10', heures: () => 82 });
  assert.equal(c.plafond_etudiant.plafond_h, 482);
  assert.equal(c.statut, 'bloque');
  assert.equal(c.plafond_etudiant.niveau, 'bloque');
});

test('apprenti validé par l\'OPCO : pas de plafond étudiant', () => {
  const docs = [titre({ titre_type: 'vls_ts', date_fin: '2027-08-31' })];
  const contrats = [{ id: 1, type_code: 'APPRENTISSAGE', date_debut: '2025-09-01', date_fin: '2027-08-31', details: { valide_opco: true } }];
  const c = evaluerConformite({ ...base({ nationalite: 'CN', etudiant: true }, docs), contrats, date: '2026-01-10', heures: () => 2000 });
  assert.equal(c.plafond_etudiant, null);
  assert.equal(c.statut, 'autorise');
});

test('hors contrat : plus planifiable après la fin du CDD', () => {
  const contrats = [{ id: 1, type_code: 'CDD', date_debut: '2026-01-01', date_fin: '2026-03-31', details: {} }];
  const c = evaluerConformite({ ...base({ nationalite: 'FR' }), contrats, date: '2026-04-01' });
  assert.equal(c.statut, 'bloque');
  assert.ok(c.motifs.some((m) => m.code === 'HORS_CONTRAT'));
});

test('permis ou FCO expiré : seules les tournées sont bloquées', () => {
  const docs = [
    { type: 'permis', date_fin: '2030-01-01', verifie_le: V },
    { type: 'fco', date_fin: '2026-01-01', verifie_le: V },
  ];
  const c = evaluerConformite({ ...base({ nationalite: 'FR', soumis_fimo_fco: true }, docs), poste: { fait_tournees: 1 }, date: '2026-02-01' });
  assert.equal(c.statut, 'autorise');
  assert.equal(c.tournees_autorisees, false);
  assert.equal(controlerAffectation(c, { duree_h: 7, tournee: true }).autorise, false);
  assert.equal(controlerAffectation(c, { duree_h: 7, tournee: false }).autorise, true);
});

test('salarié suspendu : bloqué', () => {
  assert.equal(evaluerConformite({ ...base({ nationalite: 'FR', statut: 'suspendu' }), date: '2026-02-01' }).statut, 'bloque');
});
