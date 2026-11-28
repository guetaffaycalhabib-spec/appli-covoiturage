// Contrôles de temps de travail (CDC § 7) – fonctions pures.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyserAgenda } from '../src/modules/planning/regles.js';
import { PARAMETRES_DEFAUT as P } from '../src/modules/rh/parametres.js';

const ok = () => ({ statut: 'autorise', motifs: [], plafond_etudiant: null, tournees_autorisees: true });
let n = 0;
const c = (date, heure_debut, heure_fin, o = {}) => ({ id: ++n, date, heure_debut, heure_fin, pause_min: 0, type: 'tournee', site_id: 1, ...o });
const analyser = (creneaux, o = {}) => analyserAgenda({
  salarie: { soumis_carte_conducteur: true }, poste: { fait_tournees: 1 }, contrat: () => ({ duree_hebdo_h: 35 }),
  creneaux, conformite: ok, params: P, trajet: () => 30, nomSite: (id) => (id === 1 ? 'Lyon Est' : 'Vénissieux'),
  periode: { debut: '2026-01-01', fin: '2026-12-31' }, ...o,
});
const codes = (a, niveau = 'bloquant') => a.filter((x) => x.niveau === niveau).map((x) => x.code);

test('amplitude de 12 h 30 refusée pour un chauffeur, acceptée à 12 h', () => {
  assert.ok(codes(analyser([c('2026-03-02', '06:00', '11:00'), c('2026-03-02', '13:30', '18:30')])).includes('AMPLITUDE'));
  assert.ok(!codes(analyser([c('2026-03-02', '06:00', '11:00'), c('2026-03-02', '13:00', '18:00')])).includes('AMPLITUDE'));
});

test('dépassement d\'amplitude autorisé par l\'administrateur : avertissement jusqu\'à 13 h', () => {
  const params = { ...P, amplitude_depassement_autorise: true };
  const a = analyser([c('2026-03-02', '06:00', '11:00'), c('2026-03-02', '13:30', '18:30')], { params });
  assert.ok(codes(a, 'avertissement').includes('AMPLITUDE_DEPASSEMENT'));
  assert.ok(!codes(a).includes('AMPLITUDE'));
});

test('personnel hors tournée : 10 h par jour, pas de règle d\'amplitude', () => {
  const a = analyser([c('2026-03-02', '06:00', '17:00', { type: 'poste' })], { poste: { fait_tournees: 0 } });
  assert.deepEqual(codes(a).filter((x) => x !== 'REPOS_35H'), ['DUREE_JOUR']);
});

test('repos quotidien de 11 h', () => {
  const a = analyser([c('2026-03-02', '10:00', '20:00'), c('2026-03-03', '06:00', '12:00')]);
  assert.ok(codes(a).includes('REPOS'));
  assert.ok(!codes(analyser([c('2026-03-02', '08:00', '18:00'), c('2026-03-03', '05:00', '12:00')])).includes('REPOS'));
});

test('un seul jour de repos dans la semaine (dimanche → samedi)', () => {
  const semaine = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'].map((d) => c(d, '08:00', '12:00'));
  const a = analyser(semaine);
  const r = a.find((x) => x.code === 'REPOS_HEBDO');
  assert.equal(r.message, 'Repos : 1 seul jour de repos cette semaine, 2 exigés');
  assert.equal(r.niveau, 'bloquant');
  assert.ok(!analyser(semaine.slice(1)).some((x) => x.code === 'REPOS_HEBDO'));
});

test('chevauchement et temps de trajet entre deux sites', () => {
  const a = analyser([c('2026-03-02', '06:00', '11:00', { site_id: 2 }), c('2026-03-02', '10:00', '15:00')]);
  assert.match(a.find((x) => x.code === 'CHEVAUCHEMENT').message, /Chevauche : Vénissieux 6h-11h/);
  const t = analyser([c('2026-03-02', '06:00', '11:00', { site_id: 2 }), c('2026-03-02', '11:15', '15:00')]);
  assert.ok(codes(t).includes('TRAJET'));
  assert.ok(!codes(analyser([c('2026-03-02', '06:00', '11:00', { site_id: 2 }), c('2026-03-02', '11:30', '15:00')])).includes('TRAJET'));
});

test('48 h sur une semaine légale', () => {
  const jours = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06'];
  const a = analyser(jours.map((d) => c(d, '06:00', '16:00', { type: 'poste' })), { poste: { fait_tournees: 0 } });
  assert.ok(codes(a).includes('HEBDO_MAX'));
});

test('temps partiel : au-delà des heures complémentaires', () => {
  const contrat = () => ({ duree_hebdo_h: 20, plafond_heures_compl_h: 2, type_temps_partiel: true });
  const jours = ['2026-03-02', '2026-03-03', '2026-03-04'].map((d) => c(d, '08:00', '16:00', { type: 'poste' }));
  assert.ok(codes(analyser(jours, { contrat, poste: { fait_tournees: 0 } })).includes('TEMPS_PARTIEL'));
});

test('heures à compléter : CDI 35 h planifié 28 h', () => {
  const jours = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'].map((d) => c(d, '06:00', '13:00'));
  const info = analyser(jours).find((x) => x.code === 'SOUS_VOLUME');
  assert.equal(info.message, '7 h à compléter (28 h sur 35 h)');
});

test('conduite : tournée de plus de 4 h 30 sans pause = avertissement', () => {
  assert.ok(codes(analyser([c('2026-03-02', '06:00', '11:00')]), 'avertissement').includes('PAUSE_CONDUITE'));
});

test('salarié bloqué et permis expiré', () => {
  const bloque = () => ({ ...ok(), motifs: [{ code: 'TITRE_EXPIRE', gravite: 'blocage', message: 'Titre expiré' }] });
  assert.ok(codes(analyser([c('2026-03-02', '06:00', '11:00')], { conformite: bloque })).includes('CONFORMITE'));
  const permis = () => ({ ...ok(), motifs: [{ code: 'PERMIS', gravite: 'blocage_tournees', message: 'Permis expiré' }] });
  assert.ok(codes(analyser([c('2026-03-02', '06:00', '11:00')], { conformite: permis })).includes('TOURNEE_BLOQUEE'));
  assert.ok(!codes(analyser([c('2026-03-02', '06:00', '11:00', { type: 'poste' })], { conformite: permis })).includes('TOURNEE_BLOQUEE'));
});

test('repos hebdomadaire de 35 h : un repos qui chevauche deux semaines compte en entier', () => {
  const semaine = (s) => [1, 2, 3, 4, 5].map((i) => c(`2026-03-0${s + i}`, '06:00', '18:00', { type: 'poste' }));
  // Travail du lundi au vendredi, week-end libre : repos de 60 h à cheval sur la semaine suivante
  assert.ok(!analyser(semaine(1), { poste: { fait_tournees: 0 } }).some((x) => x.code === 'REPOS_35H'));
  // Travail tous les jours avec 12 h de repos seulement entre deux journées
  const continu = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'].map((d) => c(d, '06:00', '18:00', { type: 'poste' }));
  continu.push(c('2026-03-07', '06:00', '18:00', { type: 'poste' }));
  const a = analyser(continu, { poste: { fait_tournees: 0 } });
  assert.ok(!a.some((x) => x.code === 'REPOS_35H')); // vendredi 18 h → dimanche 6 h = 36 h
  continu.push(c('2026-03-06', '06:00', '18:00', { type: 'poste' }), c('2026-02-28', '06:00', '18:00', { type: 'poste' }), c('2026-03-08', '06:00', '18:00', { type: 'poste' }));
  assert.ok(analyser(continu, { poste: { fait_tournees: 0 } }).some((x) => x.code === 'REPOS_35H'));
});
