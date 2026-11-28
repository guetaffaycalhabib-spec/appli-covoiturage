// Contrôles de temps de travail du planning (CDC § 7), calculés sur l'agenda unique du salarié (§ 6.7).
// Fonctions pures : aucune valeur réglementaire n'est écrite ici, tout vient des paramètres.

import { addDays, addMonths, debutSemaine } from '../../lib/dates.js';

export const TYPES_TRAVAIL = ['tournee', 'poste'];

// Règles qui empêchent l'enregistrement du créneau qui les déclenche (§ 7 : « une règle bloquante empêche l'enregistrement »).
// Les règles de repos hebdomadaire, qui ne dépendent pas d'un seul créneau, colorent la case en rouge et bloquent la publication.
export const REFUS_IMMEDIAT = [
  'CONFORMITE', 'TOURNEE_BLOQUEE', 'ECOLE', 'CHEVAUCHEMENT', 'TRAJET', 'AMPLITUDE', 'SERVICE_JOUR', 'DUREE_JOUR',
  'REPOS', 'HEBDO_MAX', 'MOYENNE', 'MENSUEL', 'TEMPS_PARTIEL', 'PLAFOND_ETUDIANT',
];

const h = (min) => {
  const v = Math.round((min / 60) * 10) / 10;
  return `${String(v).replace('.', ',')} h`;
};
const hm = (min) => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
};
const jour = (iso) => Math.round(Date.parse(iso) / 86400000);
const versMin = (hhmm) => {
  const [a, b] = hhmm.split(':').map(Number);
  return a * 60 + b;
};

/** Bornes absolues (minutes) d'un créneau ; une fin avant le début passe au lendemain. */
export function intervalle(c) {
  const start = jour(c.date) * 1440 + versMin(c.heure_debut);
  let end = jour(c.date) * 1440 + versMin(c.heure_fin);
  if (end <= start) end += 1440;
  return { start, end, travail: Math.max(0, end - start - (c.pause_min || 0)) };
}

export const dureeTravail = (c) => (TYPES_TRAVAIL.includes(c.type) ? intervalle(c).travail : 0);

/** Durée contractuelle hebdomadaire en minutes (35 h par défaut pour un temps plein). */
export function dureeContrat(contrat) {
  if (!contrat) return null;
  if (contrat.duree_hebdo_h) return contrat.duree_hebdo_h * 60;
  if (contrat.duree_mensuelle_h) return (contrat.duree_mensuelle_h * 12 * 60) / 52;
  return 35 * 60;
}

/**
 * Analyse l'agenda d'un salarié.
 * @param {object} p
 * @param {object} p.salarie
 * @param {object} p.poste            { fait_tournees }
 * @param {Function} p.contrat        (date) => contrat en cours ou null
 * @param {Array} p.creneaux          tous ses créneaux sur une fenêtre large (tous sites)
 * @param {Function} p.conformite     (date) => résultat de evaluerConformite (sans les heures planifiées)
 * @param {object} p.params
 * @param {Function} p.trajet         (siteA, siteB) => minutes
 * @param {Function} p.nomSite        (id) => nom
 * @param {{debut: string, fin: string}} p.periode  dates sur lesquelles on rapporte les anomalies
 * @returns {Array<{niveau, code, message, date, creneaux: number[]}>}
 */
export function analyserAgenda({ salarie, poste, contrat, creneaux, conformite, params, trajet, nomSite, periode }) {
  const out = [];
  const add = (niveau, code, date, message, ids = []) => {
    if (date >= periode.debut && date <= periode.fin) out.push({ niveau, code, date, message, creneaux: ids });
  };
  const roulant = Boolean(poste?.fait_tournees);
  const travail = creneaux.filter((c) => TYPES_TRAVAIL.includes(c.type))
    .map((c) => ({ ...c, ...intervalle(c) }))
    .sort((a, b) => a.start - b.start);
  const parJour = new Map();
  for (const c of travail) {
    if (!parJour.has(c.date)) parJour.set(c.date, []);
    parJour.get(c.date).push(c);
  }
  const ecoles = new Set(creneaux.filter((c) => c.type === 'ecole').map((c) => c.date));
  const confCache = new Map();
  const conf = (d) => {
    if (!confCache.has(d)) confCache.set(d, conformite(d));
    return confCache.get(d);
  };

  // 1. Contrôles par créneau : droit de travailler, école, chevauchement, trajet
  for (const [i, c] of travail.entries()) {
    const cf = conf(c.date);
    for (const m of cf.motifs) {
      if (m.gravite === 'blocage' && m.code !== 'PLAFOND_ETUDIANT') add('bloquant', 'CONFORMITE', c.date, m.message, [c.id]);
      if (m.gravite === 'blocage_tournees' && c.type === 'tournee') add('bloquant', 'TOURNEE_BLOQUEE', c.date, m.message, [c.id]);
    }
    if (ecoles.has(c.date)) add('bloquant', 'ECOLE', c.date, "Jour d'école : salarié indisponible", [c.id]);
    for (const autre of travail.slice(i + 1)) {
      if (autre.start >= c.end) {
        const gap = autre.start - c.end;
        const t = c.site_id !== autre.site_id ? trajet(c.site_id, autre.site_id) : 0;
        if (gap < t && autre.date === c.date) {
          add('bloquant', 'TRAJET', autre.date,
            `Trajet : ${t} min nécessaires entre ${nomSite(c.site_id)} et ${nomSite(autre.site_id)}, ${gap} min prévues`, [c.id, autre.id]);
        }
        break;
      }
      add('bloquant', 'CHEVAUCHEMENT', autre.date,
        `Chevauche : ${nomSite(c.site_id)} ${hm(c.start)}-${hm(c.end)}`, [c.id, autre.id]);
    }
  }

  // 2. Contrôles par journée : amplitude, durée, repos quotidien, conduite
  const dates = [...parJour.keys()].sort();
  const extensions = new Map();
  const cd = params.conduite;
  for (const [k, d] of dates.entries()) {
    const cs = parJour.get(d);
    const ids = cs.map((c) => c.id);
    const debut = Math.min(...cs.map((c) => c.start));
    const fin = Math.max(...cs.map((c) => c.end));
    const amplitude = fin - debut;
    const total = cs.reduce((s, c) => s + c.travail, 0);
    if (roulant) {
      const max = params.amplitude_max_roulant_h * 60;
      if (amplitude > max) {
        const depMax = params.amplitude_depassement_max_h * 60;
        if (params.amplitude_depassement_autorise && amplitude <= depMax) {
          add('avertissement', 'AMPLITUDE_DEPASSEMENT', d, `Amplitude de ${h(amplitude)} : dépassement autorisé, compensation de ${h(amplitude - max)}`, ids);
        } else {
          add('bloquant', 'AMPLITUDE', d, `Amplitude : ${h(amplitude)} prévues, ${h(max)} maximum`, ids);
        }
      }
      if (total > params.temps_service_max_roulant_h * 60) {
        add('bloquant', 'SERVICE_JOUR', d, `Temps de service : ${h(total)} prévues, ${params.temps_service_max_roulant_h} h maximum`, ids);
      }
      if (salarie.soumis_carte_conducteur) {
        const conduite = cs.filter((c) => c.type === 'tournee').reduce((s, c) => s + c.travail, 0);
        const sem = debutSemaine(d, params.debut_semaine_legale);
        if (conduite > cd.jour_etendu_h * 60) {
          add('avertissement', 'CONDUITE_JOUR', d, `Conduite possible de ${h(conduite)} (max ${cd.jour_etendu_h} h) : à contrôler au chronotachygraphe`, ids);
        } else if (conduite > cd.jour_h * 60) {
          const n = (extensions.get(sem) || 0) + 1;
          extensions.set(sem, n);
          if (n > cd.extensions_semaine) add('avertissement', 'CONDUITE_JOUR', d, `${n}e journée de conduite au-delà de ${cd.jour_h} h dans la semaine (max ${cd.extensions_semaine})`, ids);
        }
        for (const c of cs) {
          if (c.type === 'tournee' && c.travail > cd.continue_h * 60 && (c.pause_min || 0) < cd.pause_min) {
            add('avertissement', 'PAUSE_CONDUITE', d, `Tournée de ${h(c.travail)} sans pause de ${cd.pause_min} min`, [c.id]);
          }
        }
      }
    } else if (total > params.duree_quotidienne_max_sedentaire_h * 60) {
      add('bloquant', 'DUREE_JOUR', d, `Durée de travail : ${h(total)} prévues, ${params.duree_quotidienne_max_sedentaire_h} h maximum`, ids);
    }
    // Repos quotidien avec la journée travaillée suivante
    const suivant = dates[k + 1];
    if (suivant) {
      const next = parJour.get(suivant);
      const repos = Math.min(...next.map((c) => c.start)) - fin;
      if (repos >= 0 && repos < params.repos_quotidien_h * 60) {
        add('bloquant', 'REPOS', suivant, `Repos : ${h(repos)} depuis la veille, ${params.repos_quotidien_h} h exigées`, next.map((c) => c.id));
      }
    }
  }

  // 3. Semaine de planning (dimanche → samedi) : jours de repos, repos hebdomadaire continu, volume du contrat
  const semainesPlanning = new Set(dates.map((d) => debutSemaine(d, 0)));
  for (const s of [...semainesPlanning].sort()) {
    const jours = Array.from({ length: 7 }, (_, i) => addDays(s, i));
    const occupes = new Set(creneaux.filter((c) => c.type !== 'repos' && c.date >= s && c.date <= jours[6]).map((c) => c.date));
    const repos = 7 - occupes.size;
    const ids = travail.filter((c) => c.date >= s && c.date <= jours[6]).map((c) => c.id);
    if (repos < params.repos_hebdo_jours) {
      add('bloquant', 'REPOS_HEBDO', s, `Repos : ${repos} seul${repos > 1 ? 's' : ''} jour${repos > 1 ? 's' : ''} de repos cette semaine, ${params.repos_hebdo_jours} exigés`, ids);
    }
    // Un repos qui chevauche la semaine compte en entier : on prolonge jusqu'aux créneaux voisins
    const debut = jour(s) * 1440;
    const finS = debut + 7 * 1440;
    const dedans = travail.filter((c) => c.end > debut && c.start < finS);
    const avant = travail.filter((c) => c.end <= debut).at(-1);
    const apres = travail.find((c) => c.start >= finS);
    const bornes = [avant ? avant.end : -Infinity, ...dedans.flatMap((c) => [c.start, c.end]), apres ? apres.start : Infinity];
    let maxRepos = 0;
    for (let i = 0; i < bornes.length; i += 2) maxRepos = Math.max(maxRepos, bornes[i + 1] - bornes[i]);
    if (ids.length && maxRepos < params.repos_hebdo_min_h * 60) {
      add('bloquant', 'REPOS_35H', s, `Repos hebdomadaire : ${h(maxRepos)} consécutives au plus, ${params.repos_hebdo_min_h} h exigées`, ids);
    }
    const c = contrat(s) || contrat(jours[6]);
    const cible = dureeContrat(c);
    const planifie = travail.filter((x) => x.date >= s && x.date <= jours[6]).reduce((t, x) => t + x.travail, 0);
    if (cible && planifie < cible) add('information', 'SOUS_VOLUME', s, `${h(cible - planifie)} à compléter (${h(planifie)} sur ${h(cible)})`, []);
  }

  // 4. Semaine légale : 48 h, temps partiel, moyenne sur plusieurs semaines, conduite hebdomadaire
  const parSemaineLegale = new Map();
  const conduiteSemaine = new Map();
  for (const c of travail) {
    const s = debutSemaine(c.date, params.debut_semaine_legale);
    parSemaineLegale.set(s, (parSemaineLegale.get(s) || 0) + c.travail);
    if (c.type === 'tournee') conduiteSemaine.set(s, (conduiteSemaine.get(s) || 0) + c.travail);
  }
  const seuil = params.seuil_avertissement_pct / 100;
  for (const [s, total] of parSemaineLegale) {
    const ids = travail.filter((c) => c.date >= s && c.date <= addDays(s, 6)).map((c) => c.id);
    const dernier = travail.filter((c) => c.date >= s && c.date <= addDays(s, 6)).at(-1)?.date || s;
    if (total > params.duree_hebdo_max_h * 60) {
      add('bloquant', 'HEBDO_MAX', dernier, `Semaine de ${h(total)}, ${params.duree_hebdo_max_h} h maximum`, ids);
    }
    const c = contrat(dernier);
    if (c?.duree_hebdo_h && c.type_temps_partiel) {
      const max = (c.duree_hebdo_h + (c.plafond_heures_compl_h || 0)) * 60;
      if (total > max) add('bloquant', 'TEMPS_PARTIEL', dernier, `Temps partiel : ${h(total)} prévues, ${h(max)} maximum avec les heures complémentaires`, ids);
      else if (total > c.duree_hebdo_h * 60) add('information', 'HEURES_COMPLEMENTAIRES', dernier, `${h(total - c.duree_hebdo_h * 60)} complémentaires`, []);
    }
    // Moyenne sur N semaines se terminant par celle-ci
    let somme = 0;
    for (let i = 0; i < params.moyenne_nb_semaines; i++) somme += parSemaineLegale.get(addDays(s, -7 * i)) || 0;
    const moyenne = somme / params.moyenne_nb_semaines;
    const plafond = params.moyenne_plafond_h * 60;
    if (moyenne > plafond) add('bloquant', 'MOYENNE', dernier, `Moyenne de ${h(moyenne)} sur ${params.moyenne_nb_semaines} semaines, ${params.moyenne_plafond_h} h maximum`, ids);
    else if (moyenne >= plafond * seuil) add('avertissement', 'MOYENNE', dernier, `Moyenne de ${h(moyenne)} sur ${params.moyenne_nb_semaines} semaines (${params.moyenne_plafond_h} h maximum)`, ids);
    if (roulant && salarie.soumis_carte_conducteur) {
      const cs = conduiteSemaine.get(s) || 0;
      if (cs > cd.semaine_h * 60) add('avertissement', 'CONDUITE_SEMAINE', dernier, `Conduite possible de ${h(cs)} sur la semaine (max ${cd.semaine_h} h)`, ids);
      const deux = cs + (conduiteSemaine.get(addDays(s, -7)) || 0);
      if (deux > cd.deux_semaines_h * 60) add('avertissement', 'CONDUITE_2SEMAINES', dernier, `Conduite possible de ${h(deux)} sur deux semaines (max ${cd.deux_semaines_h} h)`, ids);
    }
  }

  // 5. Plafond mensuel fixé au contrat
  const parMois = new Map();
  for (const c of travail) parMois.set(c.date.slice(0, 7), (parMois.get(c.date.slice(0, 7)) || 0) + c.travail);
  for (const [mois, total] of parMois) {
    const fin = addDays(addMonths(`${mois}-01`, 1), -1);
    const c = contrat(fin) || contrat(`${mois}-01`);
    if (!c?.plafond_mensuel_h) continue;
    const ids = travail.filter((x) => x.date.startsWith(mois)).map((x) => x.id);
    const dernier = travail.filter((x) => x.date.startsWith(mois)).at(-1).date;
    const max = c.plafond_mensuel_h * 60;
    if (total > max) add('bloquant', 'MENSUEL', dernier, `Mois de ${h(total)}, plafond du contrat ${h(max)}`, ids);
    else if (total >= max * seuil) add('avertissement', 'MENSUEL', dernier, `Mois de ${h(total)} (plafond du contrat ${h(max)})`, ids);
  }

  // 6. Plafond étudiant (§ 4.3) : on cumule les créneaux dans l'ordre chronologique
  const dernierJour = travail.at(-1)?.date;
  const pe = dernierJour ? conf(dernierJour).plafond_etudiant : null;
  if (pe) {
    let utilise = pe.utilise_h * 60; // heures déjà comptées (autres employeurs, pointages)
    const max = pe.plafond_h * 60;
    for (const c of travail.filter((x) => x.date >= pe.periode.debut && x.date <= pe.periode.fin)) {
      if (utilise + c.travail > max) {
        add('bloquant', 'PLAFOND_ETUDIANT', c.date,
          `Plafond étudiant : ${h(Math.max(0, max - utilise))} restantes, ${c.type === 'tournee' ? 'tournée' : 'créneau'} de ${h(c.travail)} impossible`, [c.id]);
      } else {
        utilise += c.travail;
      }
    }
  }

  return out;
}

/** Clé de comparaison d'une anomalie, pour savoir si une modification en introduit une nouvelle. */
export const cleAnomalie = (a) => `${a.code}|${a.date}`;
