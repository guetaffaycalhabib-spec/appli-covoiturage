import { useState } from 'react';
import { post, session } from '../api.js';
import { Erreur } from '../components/ui.jsx';

export default function Connexion({ onConnecte }) {
  const [etape, setEtape] = useState('identifiants');
  const [email, setEmail] = useState('');
  const [mdp, setMdp] = useState('');
  const [code, setCode] = useState('');
  const [config, setConfig] = useState(null);
  const [erreur, setErreur] = useState(null);

  async function connexion(e) {
    e.preventDefault();
    setErreur(null);
    try {
      const r = await post('/api/auth/connexion', { email, mot_de_passe: mdp });
      session.token = r.token;
      if (r.mfa === 'non_requise') return onConnecte();
      if (r.mfa === 'a_configurer') setConfig(await post('/api/auth/mfa/configurer'));
      setEtape('mfa');
    } catch (err) {
      setErreur(err);
    }
  }

  async function verifier(e) {
    e.preventDefault();
    setErreur(null);
    try {
      await post('/api/auth/mfa/verifier', { code: code.replace(/\s/g, '') });
      onConnecte();
    } catch (err) {
      setErreur(err);
    }
  }

  return (
    <div className="connexion">
      <form className="carte" onSubmit={etape === 'mfa' ? verifier : connexion}>
        <div className="marque grande">Win<span>Fleet</span></div>
        <p className="muted">Module RH — connexion</p>
        {etape === 'identifiants' ? (
          <>
            <label className="champ"><span>E-mail</span>
              <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </label>
            <label className="champ"><span>Mot de passe</span>
              <input type="password" autoComplete="current-password" value={mdp} onChange={(e) => setMdp(e.target.value)} required />
            </label>
          </>
        ) : (
          <>
            {config ? (
              <div className="alerte">
                <strong>Double authentification obligatoire.</strong> Ajoutez ce compte dans votre application
                d'authentification (Google Authenticator, Microsoft Authenticator…) avec la clé :
                <code className="cle">{config.secret.match(/.{1,4}/g).join(' ')}</code>
                <a href={config.uri}>Ouvrir dans l'application d'authentification</a>
              </div>
            ) : (
              <p>Saisissez le code à 6 chiffres de votre application d'authentification.</p>
            )}
            <label className="champ"><span>Code</span>
              <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
            </label>
          </>
        )}
        <Erreur erreur={erreur} />
        <button type="submit">{etape === 'mfa' ? 'Valider' : 'Se connecter'}</button>
      </form>
    </div>
  );
}
