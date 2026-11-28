// Échéances, alertes e-mail par palier et recalcul des blocages (CDC § 5 et 13.2).

import { addDays, diffDays } from '../../lib/dates.js';
import { contratActif } from './conformite.js';
import { chargerContrats, chargerDocuments, chargerSalarie, conformiteSalarie } from './depot.js';
import { lireParametres } from './parametres.js';

export const LIBELLES_ECHEANCE = {
  titre_sejour: 'Titre de séjour',
  recepisse: 'Récépissé de demande de renouvellement',
  apt: 'Autorisation provisoire de travail',
  maintien_droits: 'Fin du maintien des droits (3 mois)',
  fin_contrat: 'Fin de contrat',
  fin_periode_essai: "Fin de période d'essai",
  visite_medicale: 'Visite médicale',
  permis: 'Permis de conduire',
  fimo_fco: 'FIMO / FCO',
  carte_conducteur: 'Carte conducteur',
};

const EFFETS = {
  titre_sejour: 'Blocage le lendemain (sauf maintien des droits)',
  recepisse: 'Blocage le lendemain',
  apt: 'Blocage le lendemain',
  maintien_droits: 'Blocage le lendemain',
  fin_contrat: 'Plus planifiable après la date',
  fin_periode_essai: 'Aucun',
  visite_medicale: 'Aucun (alerte rouge au planning)',
  permis: 'Blocage des tournées',
  fimo_fco: 'Blocage des tournées',
  carte_conducteur: 'Blocage des tournées',
};

// Échéances dont le contenu est confidentiel (identité et séjour) : la hiérarchie ne voit que l'impact
const CONFIDENTIELLES = ['titre_sejour', 'recepisse', 'apt', 'maintien_droits'];

const fmtD = (iso) => iso.split('-').reverse().join('/');
const derniere = (docs) => [...docs].filter((d) => d.date_fin).sort((a, b) => b.date_fin.localeCompare(a.date_fin))[0];

/** Liste des échéances suivies pour un salarié (seuls les documents vérifiés comptent). */
export function echeancesSalarie(db, salarieId, date, params = lireParametres(db)) {
  const s = chargerSalarie(db, salarieId);
  if (!s || s.statut === 'sorti') return [];
  const poste = s.poste_id ? db.prepare('SELECT * FROM postes WHERE id = ?').get(s.poste_id) : null;
  const docs = chargerDocuments(db, salarieId).filter((d) => d.verifie_le);
  const contrats = chargerContrats(db, salarieId);
  const conf = conformiteSalarie(db, salarieId, date, params);
  const out = [];
  const add = (type, dateEch, ref) => out.push({
    cle: `${type}:${ref}:${dateEch}`, type, libelle: LIBELLES_ECHEANCE[type], effet: EFFETS[type],
    date: dateEch, jours: diffDays(date, dateEch), salarie_id: s.id,
  });

  // Séjour : on suit le document (titre ou récépissé) qui va le plus loin ; un nouveau document vérifié arrête les alertes.
  const sejour = derniere(docs.filter((d) => d.type === 'titre_sejour' || d.type === 'recepisse'));
  if (sejour && !conf.maintien) add(sejour.type, sejour.date_fin, `doc${sejour.id}`);
  if (conf.maintien) add('maintien_droits', conf.maintien.jusqu_au, `sal${s.id}`);
  const apt = derniere(docs.filter((d) => d.type === 'apt'));
  if (apt) add('apt', apt.date_fin, `doc${apt.id}`);

  const contrat = contratActif(contrats, date);
  if (contrat?.date_fin) {
    const suite = contrats.some((c) => c.id !== contrat.id && c.date_debut > contrat.date_debut && c.date_debut <= addDays(contrat.date_fin, 1));
    if (!suite) add('fin_contrat', contrat.date_fin, `ctr${contrat.id}`);
  }
  if (contrat?.fin_periode_essai) add('fin_periode_essai', contrat.fin_periode_essai, `ctr${contrat.id}`);

  const visite = derniere(docs.filter((d) => d.type === 'visite_medicale'));
  if (visite) add('visite_medicale', visite.date_fin, `doc${visite.id}`);

  if (poste?.fait_tournees) {
    const permis = derniere(docs.filter((d) => d.type === 'permis'));
    if (permis) add('permis', permis.date_fin, `doc${permis.id}`);
    if (s.soumis_fimo_fco) {
      const f = derniere(docs.filter((d) => d.type === 'fimo' || d.type === 'fco'));
      if (f) add('fimo_fco', f.date_fin, `doc${f.id}`);
    }
    if (s.soumis_carte_conducteur) {
      const c = derniere(docs.filter((d) => d.type === 'carte_conducteur'));
      if (c) add('carte_conducteur', c.date_fin, `doc${c.id}`);
    }
  }
  return out;
}

function destinataires(db, s) {
  const list = [];
  if (s.email) list.push({ email: s.email, role: 'salarie' });
  for (const u of db.prepare("SELECT email, profil_code FROM utilisateurs WHERE actif = 1 AND profil_code IN ('admin', 'drh')").all()) {
    list.push({ email: u.email, role: u.profil_code });
  }
  for (const [champ, role] of [['manager_id', 'manager'], ['chef_equipe_id', 'chef_equipe']]) {
    if (!s[champ]) continue;
    const h = db.prepare('SELECT email FROM salaries WHERE id = ?').get(s[champ]);
    if (h?.email) list.push({ email: h.email, role });
  }
  const vus = new Set();
  return list.filter((d) => !vus.has(d.email) && vus.add(d.email));
}

function message(e, s, role) {
  const nom = `${s.prenom} ${s.nom}`;
  const quand = e.jours === 0 ? "aujourd'hui" : `dans ${e.jours} jour(s), le ${fmtD(e.date)}`;
  if ((role === 'manager' || role === 'chef_equipe') && CONFIDENTIELLES.includes(e.type)) {
    return {
      sujet: `[WinFleet] Échéance administrative — ${nom}`,
      texte: `Une échéance administrative de ${nom} arrive ${quand}.\nImpact planning : ${e.effet}.\nLa DRH est informée.`,
    };
  }
  if (role === 'salarie') {
    return {
      sujet: `[WinFleet] Votre document « ${e.libelle} » expire ${e.jours === 0 ? "aujourd'hui" : `le ${fmtD(e.date)}`}`,
      texte: `Bonjour ${s.prenom},\n\nVotre échéance « ${e.libelle} » arrive ${quand}.\n`
        + 'Merci de transmettre au plus vite le document renouvelé à la DRH (ou de le déposer dans l\'application).\n'
        + `Conséquence si rien n'est fourni : ${e.effet}.`,
    };
  }
  return {
    sujet: `[WinFleet] ${e.libelle} — ${nom} — ${fmtD(e.date)}`,
    texte: `Salarié : ${nom} (matricule ${s.matricule})\nÉchéance : ${e.libelle}\nDate : ${fmtD(e.date)} (${quand})\nEffet : ${e.effet}`,
  };
}

async function envoyer(db, mailer, { cle, palier, salarie, dest, sujet, texte }) {
  const deja = db.prepare('SELECT 1 FROM alertes_envoyees WHERE echeance_cle = ? AND palier = ? AND destinataire = ? AND canal = ?')
    .get(cle, palier, dest.email, 'email');
  if (deja) return false;
  await mailer.envoyer({ a: dest.email, sujet, texte });
  db.prepare(`INSERT INTO alertes_envoyees (echeance_cle, palier, salarie_id, destinataire, role, canal, sujet, corps)
    VALUES (?, ?, ?, ?, ?, 'email', ?, ?)`).run(cle, palier, salarie?.id ?? null, dest.email, dest.role, sujet, texte);
  if (dest.role === 'salarie') {
    // Notification sur l'application mobile (lot 2) : mise en file d'attente
    db.prepare(`INSERT OR IGNORE INTO alertes_envoyees (echeance_cle, palier, salarie_id, destinataire, role, canal, sujet, corps)
      VALUES (?, ?, ?, ?, ?, 'notification', ?, ?)`).run(cle, palier, salarie.id, dest.email, dest.role, sujet, texte);
  }
  return true;
}

/** Palier à envoyer aujourd'hui : le plus proche atteint (un seul envoi par palier). */
export function palierAtteint(jours, paliers) {
  if (jours < 0) return null;
  const atteints = paliers.filter((p) => jours <= p);
  return atteints.length ? Math.min(...atteints) : null;
}

/** Tâche du matin : alertes par palier, alertes de plafond étudiant, récapitulatif DRH. */
export async function envoyerAlertes(db, mailer, date) {
  const params = lireParametres(db);
  let envoyes = 0;
  const ids = db.prepare("SELECT id FROM salaries WHERE statut != 'sorti'").all().map((r) => r.id);
  const recap = { echeances: [], bloques: [], maintien: [] };

  for (const id of ids) {
    const s = chargerSalarie(db, id);
    const dests = destinataires(db, s);
    for (const e of echeancesSalarie(db, id, date, params)) {
      if (e.jours >= 0 && e.jours <= params.recapitulatif_horizon_jours) recap.echeances.push({ ...e, s });
      const palier = palierAtteint(e.jours, params.paliers_alertes[e.type] || []);
      if (palier == null) continue;
      for (const dest of dests) {
        const m = message(e, s, dest.role);
        if (await envoyer(db, mailer, { cle: e.cle, palier: `J-${palier}`, salarie: s, dest, ...m })) envoyes++;
      }
    }

    const conf = conformiteSalarie(db, id, date, params);
    if (conf.statut === 'bloque') recap.bloques.push({ s, conf });
    if (conf.maintien) recap.maintien.push({ s, conf });
    const p = conf.plafond_etudiant;
    if (p && p.niveau !== 'ok') {
      const palier = { orange: 'P80', rouge: 'P95', bloque: 'P100' }[p.niveau];
      const cle = `plafond_etudiant:sal${id}:${p.periode.debut}`;
      for (const dest of dests) {
        const texte = `Le plafond d'heures étudiant de ${s.prenom} ${s.nom} est utilisé à ${p.pct} % `
          + `(${p.utilise_h} h sur ${p.plafond_h} h, ${p.restant_h} h restantes).`
          + (p.niveau === 'bloque' ? '\nToute nouvelle heure est bloquée au planning.' : '');
        if (await envoyer(db, mailer, { cle, palier, salarie: s, dest, sujet: `[WinFleet] Plafond étudiant ${p.pct} % — ${s.prenom} ${s.nom}`, texte })) envoyes++;
      }
    }
  }

  // Récapitulatif quotidien DRH + administrateurs
  const lignes = [
    `Récapitulatif WinFleet du ${fmtD(date)}`, '',
    `Échéances des ${params.recapitulatif_horizon_jours} prochains jours : ${recap.echeances.length}`,
    ...recap.echeances.sort((a, b) => a.date.localeCompare(b.date))
      .map((e) => `  - ${fmtD(e.date)} (J-${e.jours}) ${e.s.prenom} ${e.s.nom} : ${e.libelle}`),
    '', `Salariés bloqués : ${recap.bloques.length}`,
    ...recap.bloques.map(({ s, conf }) => `  - ${s.prenom} ${s.nom} : ${conf.motifs.filter((m) => m.gravite === 'blocage').map((m) => m.message).join(' ; ')}`),
    '', `Salariés en maintien des droits : ${recap.maintien.length}`,
    ...recap.maintien.map(({ s, conf }) => `  - ${s.prenom} ${s.nom} : jusqu'au ${fmtD(conf.maintien.jusqu_au)} (${conf.maintien.jours_restants} j)`),
  ];
  for (const u of db.prepare("SELECT email, profil_code FROM utilisateurs WHERE actif = 1 AND profil_code IN ('admin', 'drh')").all()) {
    if (await envoyer(db, mailer, {
      cle: `recap:${date}`, palier: 'quotidien', salarie: null, dest: { email: u.email, role: u.profil_code },
      sujet: `[WinFleet] Récapitulatif RH du ${fmtD(date)}`, texte: lignes.join('\n'),
    })) envoyes++;
  }
  return { envoyes };
}

/** Tâche de nuit (et à chaque saisie) : recalcul des statuts et alerte « Salarié bloqué ». */
export async function recalculerStatuts(db, mailer, date, ids = null) {
  const params = lireParametres(db);
  const liste = ids ?? db.prepare("SELECT id FROM salaries WHERE statut != 'sorti'").all().map((r) => r.id);
  const changements = [];
  for (const id of liste) {
    const s = chargerSalarie(db, id);
    const conf = conformiteSalarie(db, id, date, params);
    if (conf.statut !== s.conformite_statut) {
      changements.push({ id, avant: s.conformite_statut, apres: conf.statut });
      db.prepare('UPDATE salaries SET conformite_statut = ?, conformite_calculee_le = ? WHERE id = ?').run(conf.statut, date, id);
      if (conf.statut === 'bloque' && mailer) {
        const dests = destinataires(db, s).filter((d) => ['salarie', 'manager', 'drh'].includes(d.role));
        for (const dest of dests) {
          const detail = dest.role === 'manager' ? '' : `\nMotif : ${conf.motifs.filter((m) => m.gravite === 'blocage').map((m) => m.message).join(' ; ')}`;
          await envoyer(db, mailer, {
            cle: `blocage:sal${id}:${date}`, palier: 'blocage', salarie: s, dest,
            sujet: `[WinFleet] ${s.prenom} ${s.nom} est bloqué au planning`,
            texte: `${s.prenom} ${s.nom} ne peut plus être planifié à compter du ${fmtD(date)}.${detail}`,
          });
        }
      }
    } else {
      db.prepare('UPDATE salaries SET conformite_calculee_le = ? WHERE id = ?').run(date, id);
    }
  }
  return changements;
}

