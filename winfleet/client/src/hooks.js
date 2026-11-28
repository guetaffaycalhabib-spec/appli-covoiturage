import { useCallback, useEffect, useState } from 'react';
import { get } from './api.js';

/** Charge une ressource de l'API ; `recharger()` la relit. */
export function useApi(path) {
  const [etat, setEtat] = useState({ data: null, erreur: null, chargement: true });
  const recharger = useCallback(() => {
    if (!path) return;
    setEtat((e) => ({ ...e, chargement: true }));
    get(path)
      .then((data) => setEtat({ data, erreur: null, chargement: false }))
      .catch((erreur) => setEtat({ data: null, erreur, chargement: false }));
  }, [path]);
  useEffect(recharger, [recharger]);
  return { ...etat, recharger };
}
