import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { get, post, session } from './api.js';
import { Chargement } from './components/ui.jsx';
import { Ctx, peut } from './contexte.js';
import Admin from './pages/Admin.jsx';
import Connexion from './pages/Connexion.jsx';
import Echeances from './pages/Echeances.jsx';
import Planning, { MonPlanning } from './pages/Planning.jsx';
import EspaceST, { OffrePublique } from './pages/EspaceST.jsx';
import SousTraitants from './pages/SousTraitants.jsx';
import FicheSalarie from './pages/FicheSalarie.jsx';
import Salaries from './pages/Salaries.jsx';
import TableauDeBord from './pages/TableauDeBord.jsx';

export default function App() {
  // Lien sécurisé d'une offre de tournée : accessible sans connexion
  if (useLocation().pathname.startsWith('/offre/')) {
    return <Routes><Route path="/offre/:jeton" element={<OffrePublique />} /></Routes>;
  }
  return <AppConnectee />;
}

function AppConnectee() {
  const [user, setUser] = useState(undefined);
  const [refs, setRefs] = useState(null);

  const charger = useCallback(async () => {
    if (!session.token) return setUser(null);
    try {
      const u = await get('/api/auth/moi');
      if (u.mfa_obligatoire && !u.mfa_ok) return setUser(null);
      if (u.profil_code !== 'sous_traitant') setRefs(await get('/api/rh/referentiels'));
      setUser(u);
    } catch {
      session.token = null;
      setUser(null);
    }
  }, []);

  useEffect(() => {
    charger();
    const sortie = () => { session.token = null; setUser(null); };
    window.addEventListener('winfleet:401', sortie);
    return () => window.removeEventListener('winfleet:401', sortie);
  }, [charger]);

  const deconnexion = async () => {
    await post('/api/auth/deconnexion').catch(() => {});
    session.token = null;
    setUser(null);
  };

  if (user === undefined) return <div className="centre"><Chargement /></div>;
  if (!user) return <Connexion onConnecte={charger} />;
  if (user.profil_code === 'sous_traitant') return <EspaceST user={user} onDeconnexion={deconnexion} />;

  const voitSalaries = peut(user, 'voir_salaries') || peut(user, 'dossiers');
  const admin = peut(user, 'parametrer', 'ecriture');
  const drh = peut(user, 'documents_identite');
  const planning = peut(user, 'preparer_planning') || peut(user, 'publier_planning') || peut(user, 'voir_salaries');

  return (
    <Ctx.Provider value={{ user, refs, rechargerRefs: () => get('/api/rh/referentiels').then(setRefs) }}>
      <div className="appli">
        <nav className="menu" aria-label="Navigation principale">
          <div className="marque">Win<span>Fleet</span></div>
          <div className="menu-section">Module RH</div>
          {voitSalaries && <NavLink to="/" end>Tableau de bord</NavLink>}
          {voitSalaries && <NavLink to="/salaries">Salariés</NavLink>}
          {voitSalaries && <NavLink to="/echeances">Échéances</NavLink>}
          {planning && <NavLink to="/planning">Planning</NavLink>}
          {peut(user, 'sous_traitance') && <NavLink to="/sous-traitants">Sous-traitants</NavLink>}
          {user.salarie_id && <NavLink to="/mon-planning">Mon planning</NavLink>}
          {user.salarie_id && <NavLink to={`/salaries/${user.salarie_id}`}>Mon dossier</NavLink>}
          {(admin || drh) && <div className="menu-section">Administration</div>}
          {admin && <NavLink to="/admin/sites">Sites et postes</NavLink>}
          {admin && <NavLink to="/admin/planning">Donneurs d'ordre et cycles</NavLink>}
          {admin && <NavLink to="/admin/parametres">Règles et paramètres</NavLink>}
          {admin && <NavLink to="/admin/utilisateurs">Utilisateurs et droits</NavLink>}
          {drh && <NavLink to="/admin/alertes">Alertes envoyées</NavLink>}
          {drh && <NavLink to="/admin/journal">Journal</NavLink>}
          <div className="menu-pied">
            <div>{user.email}</div>
            <div className="muted">{user.profil_nom}</div>
            <button type="button" className="btn-lien" onClick={deconnexion}>Se déconnecter</button>
          </div>
        </nav>
        <main className="contenu">
          <Routes>
            <Route path="/" element={voitSalaries ? <TableauDeBord /> : <Navigate to="/mon-planning" />} />
            <Route path="/planning" element={<Planning />} />
            <Route path="/mon-planning" element={<MonPlanning />} />
            <Route path="/sous-traitants" element={<SousTraitants />} />
            <Route path="/salaries" element={<Salaries />} />
            <Route path="/salaries/:id" element={<FicheSalarie />} />
            <Route path="/echeances" element={<Echeances />} />
            <Route path="/admin/:onglet" element={<Admin />} />
            <Route path="*" element={<p>Page introuvable.</p>} />
          </Routes>
        </main>
      </div>
    </Ctx.Provider>
  );
}
