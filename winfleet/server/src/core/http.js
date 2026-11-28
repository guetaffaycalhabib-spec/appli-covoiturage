// Outils HTTP communs : erreurs et validation des entrées.

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Valide et normalise un corps de requête.
 * schema : { champ: { type: 'text' | 'date' | 'int' | 'num' | 'bool' | 'json', required?, enum? } }
 */
export function nettoyer(body, schema, { partiel = false } = {}) {
  const out = {};
  for (const [key, regle] of Object.entries(schema)) {
    let v = body?.[key];
    if (v === undefined) {
      if (partiel) continue;
      if (regle.required) throw new HttpError(400, `Champ obligatoire : ${key}`);
      if (regle.type === 'json') out[key] = JSON.stringify(regle.defaut ?? {});
      continue; // valeur par défaut de la base
    }
    if (v === null || v === '') {
      if (regle.required) throw new HttpError(400, `Champ obligatoire : ${key}`);
      if (regle.type === 'json') out[key] = JSON.stringify(regle.defaut ?? {});
      else out[key] = regle.type === 'bool' ? 0 : (regle.defaut ?? null);
      continue;
    }
    switch (regle.type) {
      case 'int':
        v = Number(v);
        if (!Number.isInteger(v)) throw new HttpError(400, `Nombre entier attendu : ${key}`);
        break;
      case 'num':
        v = Number(String(v).replace(',', '.'));
        if (!Number.isFinite(v) || v < 0) throw new HttpError(400, `Nombre positif attendu : ${key}`);
        break;
      case 'bool':
        v = v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
        break;
      case 'date':
        v = String(v).trim();
        if (!ISO.test(v)) throw new HttpError(400, `Date invalide (AAAA-MM-JJ) : ${key}`);
        break;
      case 'json':
        v = JSON.stringify(typeof v === 'string' ? JSON.parse(v) : v);
        break;
      default:
        v = String(v).trim();
    }
    if (regle.enum && !regle.enum.includes(v)) {
      throw new HttpError(400, `Valeur invalide pour ${key} : ${v}`);
    }
    out[key] = v;
  }
  return out;
}

export function inserer(db, table, data) {
  const k = Object.keys(data);
  return db.prepare(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`)
    .run(...k.map((x) => data[x])).lastInsertRowid;
}

export function modifier(db, table, id, data) {
  const k = Object.keys(data);
  if (!k.length) return;
  db.prepare(`UPDATE ${table} SET ${k.map((x) => `${x} = ?`).join(', ')} WHERE id = ?`).run(...k.map((x) => data[x]), id);
}
