// Journal des actions sensibles : qui, quoi, quand, avant et après (CDC § 2 et 14.3).

export function journaliser(db, { utilisateur, action, objet, objet_id = null, avant = null, apres = null }) {
  db.prepare('INSERT INTO journal (utilisateur_id, action, objet, objet_id, avant, apres) VALUES (?, ?, ?, ?, ?, ?)')
    .run(utilisateur?.id ?? null, action, objet, objet_id, avant ? JSON.stringify(avant) : null, apres ? JSON.stringify(apres) : null);
}
