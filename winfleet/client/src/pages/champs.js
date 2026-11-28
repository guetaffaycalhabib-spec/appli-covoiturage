// Définition des formulaires du dossier salarié.

const opts = (o) => Object.entries(o);

export function champsSalarie(refs, { identite = true, nir = true } = {}) {
  const salaries = refs.salaries.map((s) => [s.id, `${s.nom} ${s.prenom}`]);
  return [
    { nom: 'matricule', label: 'Matricule', requis: true },
    { nom: 'nom', label: 'Nom', requis: true },
    { nom: 'prenom', label: 'Prénom', requis: true },
    { nom: 'date_naissance', label: 'Date de naissance', type: 'date' },
    ...(identite ? [
      { nom: 'nationalite', label: 'Nationalité (code pays)', requis: true, aide: 'FR, MA, DZ, SN… — détermine le régime (UE/EEE/Suisse, Algérie, autres)' },
      { nom: 'departement', label: 'Département de résidence', aide: 'Pour la règle de maintien des droits par département' },
    ] : []),
    ...(nir ? [{ nom: 'nir', label: 'N° de sécurité sociale', aide: 'Visible par la DRH uniquement' }] : []),
    { nom: 'email', label: 'E-mail', type: 'email' },
    { nom: 'telephone', label: 'Téléphone' },
    { nom: 'adresse', label: 'Adresse', large: true },
    { nom: 'poste_id', label: 'Poste', type: 'select', options: refs.postes.map((p) => [p.id, p.nom]) },
    { nom: 'site_id', label: 'Site principal', type: 'select', options: refs.sites.map((s) => [s.id, s.nom]) },
    { nom: 'chef_equipe_id', label: "Chef d'équipe", type: 'select', options: salaries },
    { nom: 'manager_id', label: 'Manager', type: 'select', options: salaries },
    { nom: 'statut', label: 'Statut', type: 'select', options: [['actif', 'Actif'], ['essai', "En période d'essai"], ['suspendu', 'Suspendu (bloqué)'], ['sorti', 'Sorti']] },
    { nom: 'categories_permis', label: 'Catégories de permis', aide: 'Ex. B, C, CE' },
    { nom: 'donneurs_ordre', label: "Donneurs d'ordre autorisés", large: true },
    { nom: 'soumis_fimo_fco', label: 'Soumis à la FIMO / FCO', type: 'checkbox' },
    { nom: 'soumis_carte_conducteur', label: 'Utilise une carte conducteur (chronotachygraphe)', type: 'checkbox' },
    ...(identite ? [
      { nom: 'etudiant', label: 'Étudiant', type: 'checkbox' },
      { nom: 'apt_requise', label: 'APT exigée', type: 'checkbox', aide: 'Automatique pour un étudiant algérien' },
      { nom: 'duree_etudes_mois', label: 'Durée des études (mois)', type: 'number', visible: (v) => v.etudiant, aide: 'Proratise le plafond si moins de 12 mois' },
      { nom: 'heures_autres_employeurs', label: 'Heures déclarées chez d\'autres employeurs', type: 'number', visible: (v) => v.etudiant },
      { nom: 'verif_prefecture_demande_le', label: 'Vérification préfecture demandée le', type: 'date' },
      { nom: 'verif_prefecture_reponse', label: 'Réponse de la préfecture', type: 'select', options: [['conforme', 'Titre conforme'], ['non_conforme', 'Non conforme'], ['sans_reponse', 'Sans réponse']] },
      { nom: 'verif_prefecture_reponse_le', label: 'Réponse reçue le', type: 'date' },
    ] : []),
  ];
}

export function versSalarie(v) {
  const out = { ...v };
  for (const k of ['poste_id', 'site_id', 'chef_equipe_id', 'manager_id', 'duree_etudes_mois']) out[k] = v[k] === '' || v[k] == null ? null : Number(v[k]);
  return out;
}

export function champsContrat(refs) {
  const types = refs.types_contrat;
  const type = (v) => types.find((t) => t.code === v.type_code);
  const a = (champ) => (v) => type(v)?.champs.includes(champ);
  return [
    { nom: 'type_code', label: 'Type de contrat', type: 'select', requis: true, options: types.map((t) => [t.code, t.nom]), large: true },
    { nom: 'date_debut', label: 'Date de début', type: 'date', requis: true },
    { nom: 'date_fin', label: 'Date de fin', type: 'date', aide: 'Obligatoire pour CDD, mission, apprentissage, professionnalisation' },
    { nom: 'fin_periode_essai', label: "Fin de période d'essai", type: 'date' },
    { nom: 'duree_hebdo_h', label: 'Durée hebdomadaire (h)', type: 'number' },
    { nom: 'duree_mensuelle_h', label: 'Durée mensuelle (h)', type: 'number' },
    { nom: 'plafond_heures_compl_h', label: 'Plafond d\'heures complémentaires (h)', type: 'number', visible: (v) => type(v)?.temps_partiel },
    { nom: 'plafond_mensuel_h', label: 'Plafond mensuel (h)', type: 'number', aide: 'Avertissement à 90 %, blocage à 100 %' },
    { nom: 'd_repartition_jours', label: 'Répartition des jours', visible: a('repartition_jours') },
    { nom: 'd_motif', label: 'Motif du CDD', visible: a('motif') },
    { nom: 'd_salarie_remplace', label: 'Salarié remplacé', visible: a('salarie_remplace') },
    { nom: 'd_renouvellements', label: 'Renouvellements', visible: a('renouvellements') },
    { nom: 'd_agence_interim', label: "Agence d'intérim", visible: a('agence_interim') },
    { nom: 'd_numero_mission', label: 'N° de contrat de mission', visible: a('numero_mission') },
    { nom: 'd_ecole', label: 'École', visible: a('ecole') },
    { nom: 'd_organisme', label: 'Organisme de formation', visible: a('organisme') },
    { nom: 'd_tuteur', label: 'Tuteur', visible: a('tuteur') },
    { nom: 'd_rythme', label: 'Rythme école / entreprise', visible: a('rythme') },
    { nom: 'd_valide_opco', label: "Contrat validé par l'OPCO ou la DREETS", type: 'checkbox', visible: a('valide_opco') },
    { nom: 'd_etablissement', label: "Établissement d'enseignement", visible: a('etablissement') },
  ];
}

/** Les champs « d_* » sont rangés dans details (JSON). */
export function versContrat(v) {
  const details = {};
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (k.startsWith('d_')) details[k.slice(2)] = val;
    else out[k] = val;
  }
  return { ...out, details };
}

export function depuisContrat(c) {
  const out = { ...c };
  for (const [k, val] of Object.entries(c.details || {})) out[`d_${k}`] = val;
  delete out.details;
  return out;
}

export function champsDocument(refs, { identite }) {
  const types = opts(refs.types_document).filter(([k]) => identite || !refs.documents_identite.includes(k));
  return [
    { nom: 'type', label: 'Type de document', type: 'select', requis: true, options: types, large: true },
    { nom: 'numero', label: 'Numéro', requis: false },
    { nom: 'date_debut', label: 'Date de début / délivrance', type: 'date' },
    { nom: 'date_fin', label: 'Date de fin de validité', type: 'date', aide: 'Pour une visite médicale : date de la prochaine visite' },
    { nom: 'titre_type', label: 'Type de titre', type: 'select', options: opts(refs.types_titre), visible: (v) => v.type === 'titre_sejour' },
    { nom: 'titre_duree_ans', label: 'Durée de la carte (ans)', type: 'number', visible: (v) => v.titre_type === 'pluriannuelle' },
    { nom: 'titre_mention', label: 'Mention', visible: (v) => v.type === 'titre_sejour', aide: 'Étudiant, salarié, vie privée et familiale…' },
    { nom: 'convention_plus_un_an', label: "Titre de plus d'un an prévu par une convention internationale", type: 'checkbox', visible: (v) => v.type === 'titre_sejour' },
    { nom: 'apt_volume_heures', label: "Volume d'heures autorisé", type: 'number', visible: (v) => v.type === 'apt' },
    { nom: 'apt_employeur', label: 'Employeur mentionné', visible: (v) => v.type === 'apt' },
    { nom: 'renouvellement_depose_le', label: 'Demande de renouvellement déposée le', type: 'date', visible: (v) => v.type === 'titre_sejour' },
    { nom: 'preuve', label: 'Preuve de dépôt (récépissé ou attestation ANEF)', type: 'file', visible: (v) => v.type === 'titre_sejour' && v.renouvellement_depose_le },
    { nom: 'scan', label: 'Scan (PDF ou photo)', type: 'file', aide: 'Recto-verso obligatoire pour un titre de séjour', large: true },
  ];
}
