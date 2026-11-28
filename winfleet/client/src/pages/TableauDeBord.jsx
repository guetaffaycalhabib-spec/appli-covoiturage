import { Link } from 'react-router-dom';
import { Chargement, D, Erreur, Jours } from '../components/ui.jsx';
import { useApi } from '../hooks.js';

export default function TableauDeBord() {
  const { data, erreur, chargement } = useApi('/api/rh/tableau-de-bord');
  if (erreur) return <Erreur erreur={erreur} />;
  if (chargement || !data) return <Chargement />;
  const tuiles = [
    ['Autorisés', data.autorise, 'ok', '/salaries?conformite=autorise'],
    ['En maintien des droits', data.maintien_droits, 'orange', '/salaries?conformite=maintien_droits'],
    ['Bloqués', data.bloque, 'rouge', '/salaries?conformite=bloque'],
    ['Tournées bloquées', data.tournees_bloquees, 'rouge', '/salaries'],
    ['Plafond étudiant ≥ 80 %', data.plafond_etudiant, 'orange', '/salaries'],
    ['Échéances sous 30 jours', data.echeances_30j, 'neutre', '/echeances?horizon=30'],
  ];
  return (
    <>
      <h1>Tableau de bord RH</h1>
      <p className="muted">Situation au {D(data.date)}</p>
      <div className="tuiles">
        {tuiles.map(([l, n, c, to]) => (
          <Link key={l} to={to} className={`tuile tuile-${c}`}>
            <span className="tuile-n">{n}</span>
            <span>{l}</span>
          </Link>
        ))}
      </div>
      <section className="panneau">
        <h2>Prochaines échéances</h2>
        {data.prochaines.length === 0 ? <p className="muted">Aucune échéance dans les 30 prochains jours.</p> : (
          <table>
            <thead><tr><th>Date</th><th>Délai</th><th>Salarié</th><th>Échéance</th><th>Effet</th></tr></thead>
            <tbody>
              {data.prochaines.map((e) => (
                <tr key={e.cle}>
                  <td>{D(e.date)}</td><td><Jours jours={e.jours} /></td>
                  <td><Link to={`/salaries/${e.salarie_id}`}>{e.salarie}</Link></td>
                  <td>{e.libelle}</td><td className="muted">{e.effet}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p><Link to="/echeances">Toutes les échéances →</Link></p>
      </section>
    </>
  );
}
