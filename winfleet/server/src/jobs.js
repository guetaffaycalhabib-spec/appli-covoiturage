// Tâches planifiées (CDC § 14.1) : recalcul des blocages la nuit, alertes chaque matin.
import { today } from './lib/dates.js';
import { envoyerAlertes, recalculerStatuts } from './modules/rh/echeances.js';
import { lireParametres } from './modules/rh/parametres.js';
import { tacheSousTraitance } from './modules/sous_traitance/service.js';

export function demarrerTaches(db, mailer) {
  const executer = async (nom, fn) => {
    const jour = today();
    const derniere = db.prepare('SELECT derniere_le FROM taches_executions WHERE nom = ?').get(nom)?.derniere_le;
    if (derniere === jour) return;
    db.prepare('INSERT INTO taches_executions (nom, derniere_le) VALUES (?, ?) ON CONFLICT(nom) DO UPDATE SET derniere_le = excluded.derniere_le').run(nom, jour);
    try {
      console.log(`[tâche] ${nom} :`, await fn(jour));
    } catch (e) {
      console.error(`[tâche] ${nom} en échec`, e);
    }
  };
  const tick = () => {
    const p = lireParametres(db);
    const maintenant = new Date().toTimeString().slice(0, 5);
    if (maintenant >= p.heure_recalcul_nuit) executer('recalcul', async (j) => (await recalculerStatuts(db, mailer, j)).length + ' changement(s)');
    if (maintenant >= p.heure_envoi_alertes) {
      executer('alertes', async (j) => {
        await recalculerStatuts(db, mailer, j);
        return envoyerAlertes(db, mailer, j);
      });
    }
  };
  // Offres, confirmations, rappels et verrouillage des sous-traitants : toutes les minutes
  const st = () => tacheSousTraitance(db, mailer).catch((e) => console.error('[tâche] sous-traitance', e));
  tick();
  st();
  return setInterval(() => { tick(); st(); }, 60_000);
}
