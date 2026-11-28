// Utilitaires de dates (format ISO AAAA-MM-JJ, sans fuseau horaire).

const DAY = 86400000;

export function parseDate(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function toIso(date) {
  return date.toISOString().slice(0, 10);
}

export function today() {
  const now = new Date();
  return toIso(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function addDays(iso, n) {
  return toIso(new Date(parseDate(iso).getTime() + n * DAY));
}

export function diffDays(a, b) {
  return Math.round((parseDate(b) - parseDate(a)) / DAY);
}

/** Lundi de la semaine ISO contenant la date. */
export function mondayOf(iso) {
  const d = parseDate(iso);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = lundi
  return addDays(iso, -dow);
}

/** Clé de semaine ISO, ex. "2026-W48". */
export function isoWeek(iso) {
  const d = parseDate(iso);
  const dow = (d.getUTCDay() + 6) % 7;
  const thursday = new Date(d.getTime() + (3 - dow) * DAY);
  const yearStart = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 1));
  const week = 1 + Math.floor((thursday - yearStart) / DAY / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function easterSunday(year) {
  // Algorithme de Meeus/Jones/Butcher
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toIso(new Date(Date.UTC(year, month - 1, day)));
}

/** Jours fériés légaux en France métropolitaine. */
export function joursFeries(year) {
  const paques = easterSunday(year);
  return new Set([
    `${year}-01-01`,
    addDays(paques, 1), // lundi de Pâques
    `${year}-05-01`,
    `${year}-05-08`,
    addDays(paques, 39), // Ascension
    addDays(paques, 50), // lundi de Pentecôte
    `${year}-07-14`,
    `${year}-08-15`,
    `${year}-11-01`,
    `${year}-11-11`,
    `${year}-12-25`,
  ]);
}

/**
 * Nombre de jours ouvrables (lundi à samedi, hors jours fériés) entre deux dates incluses.
 * C'est l'unité légale de décompte des congés payés (30 jours ouvrables / an).
 */
export function joursOuvrables(debut, fin) {
  if (fin < debut) return 0;
  let n = 0;
  const feries = new Map();
  for (let d = debut; d <= fin; d = addDays(d, 1)) {
    const y = Number(d.slice(0, 4));
    if (!feries.has(y)) feries.set(y, joursFeries(y));
    if (parseDate(d).getUTCDay() !== 0 && !feries.get(y).has(d)) n++;
  }
  return n;
}

/** Convertit "HH:MM" en minutes. */
export function hhmmToMin(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minToHhmm(min) {
  const sign = min < 0 ? '-' : '';
  const abs = Math.abs(Math.round(min));
  return `${sign}${Math.floor(abs / 60)}h${String(abs % 60).padStart(2, '0')}`;
}

/** Ajoute n mois (le jour est ramené au dernier jour du mois si besoin). */
export function addMonths(iso, n) {
  const d = parseDate(iso);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return toIso(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last))));
}

/** Premier jour de la semaine contenant la date ; debut = 0 pour dimanche, 1 pour lundi. */
export function debutSemaine(iso, debut = 0) {
  const dow = parseDate(iso).getUTCDay();
  return addDays(iso, -((dow - debut + 7) % 7));
}
