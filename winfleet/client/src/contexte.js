import { createContext, useContext } from 'react';

export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

/** Le droit `fonction` est-il accordé (profil ou droit spécifique) ? */
export function peut(user, fonction, niveau = 'lecture') {
  const d = user?.droits_specifiques?.[fonction] ?? user?.droits?.[fonction];
  if (!d) return false;
  return niveau === 'lecture' || d.niveau === 'ecriture';
}
