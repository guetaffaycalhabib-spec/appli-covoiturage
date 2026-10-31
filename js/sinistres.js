/* WinFleet – module Sinistres.
 *
 * Principe :
 *  - le chauffeur déclare lui-même l'accident depuis son téléphone (photos, croquis, signature) ;
 *  - s'il ne peut pas (blessé, choqué, sans téléphone…), il peut enregistrer une déclaration partielle
 *    (« À compléter ») ou ne rien faire : le chef d'équipe ou le chef de parc fait alors la déclaration
 *    plus tard, pour le compte du chauffeur, en indiquant le motif.
 */
(function () {
  'use strict';

  const WF = window.WF;
  const { $, esc } = WF;

  // ---------- Référentiels ----------
  const STATUTS = ['Brouillon', 'À compléter', 'Déclaré', 'Transmis assureur', 'En expertise', 'En réparation', 'Clos'];
  const STATUT_CLASS = { 'Brouillon': 'neutral', 'À compléter': 'warn', 'Déclaré': 'info', 'Transmis assureur': 'info', 'En expertise': 'info', 'En réparation': 'warn', 'Clos': 'ok' };
  const AVANT_ASSUREUR = ['Brouillon', 'À compléter', 'Déclaré']; // délai de déclaration à l'assureur en cours
  const DELAI_JOURS_OUVRES = 5;

  const CIRCONSTANCES = [
    'stationnait / était à l’arrêt',
    'quittait un stationnement / ouvrait une portière',
    'prenait un stationnement',
    'sortait d’un parking, d’un lieu privé, d’un chemin de terre',
    's’engageait dans un parking, un lieu privé, un chemin de terre',
    's’engageait sur une place à sens giratoire',
    'roulait sur une place à sens giratoire',
    'heurtait à l’arrière, en roulant dans le même sens et sur une même file',
    'roulait dans le même sens et sur une file différente',
    'changeait de file',
    'doublait',
    'virait à droite',
    'virait à gauche',
    'reculait',
    'empiétait sur une voie réservée à la circulation en sens inverse',
    'venait de droite (dans un carrefour)',
    'n’avait pas observé un signal de priorité ou un feu rouge',
  ];
  const ZONES = ['Avant gauche', 'Avant', 'Avant droit', 'Côté gauche', 'Toit / haut', 'Côté droit', 'Arrière gauche', 'Arrière', 'Arrière droit'];
  const PHOTO_CATS = ['Dégâts notre véhicule', 'Dégâts véhicule tiers', 'Plaque du tiers', 'Vue d’ensemble', 'Documents du tiers'];
  const MOTIFS = ['Chauffeur blessé', 'Chauffeur choqué', 'Pas de téléphone / batterie', 'Pas de réseau', 'Chauffeur absent / injoignable', 'Autre'];
  const ROLE_LABEL = { parc: 'Chef de parc', equipe: 'Chef d’équipe', chauffeur: 'Chauffeur' };
  const STEPS = ['Circonstances', 'Tiers', 'Photos', 'Croquis', 'Cases & chocs', 'Validation'];

  // ---------- Utilitaires ----------
  const list = () => WF.db.sinistres;
  const byId = (id) => list().find((s) => s.id === id);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const chauffeurName = (id) => WF.refTitle('chauffeurs', id) || '—';
  const vehiculeName = (id) => WF.refTitle('vehicules', id) || '—';

  function me() {
    const r = WF.role;
    if (r.type === 'chauffeur') return { type: 'chauffeur', id: r.chauffeurId, nom: chauffeurName(r.chauffeurId) };
    return { type: r.type, nom: ROLE_LABEL[r.type] };
  }
  const isManager = () => me().type !== 'chauffeur';

  function canEdit(s) {
    const u = me();
    if (u.type === 'parc') return true;
    if (u.type === 'equipe') return AVANT_ASSUREUR.includes(s.statut);
    return s.chauffeurId === u.id && ['Brouillon', 'À compléter'].includes(s.statut);
  }
  function canView(s) { return isManager() || s.chauffeurId === me().id; }

  function log(s, action) {
    s.journal = s.journal || [];
    s.journal.push({ date: new Date().toISOString(), qui: me().nom, action });
  }
  function localNow() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  }
  const fmtDateTime = (s) => (s ? new Date(s).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

  function nextRef() {
    const y = new Date().getFullYear();
    const n = list().filter((s) => (s.ref || '').startsWith('S-' + y)).length + 1;
    return `S-${y}-${String(n).padStart(4, '0')}`;
  }

  function deadline(s) {
    const d = new Date(s.dateHeure || s.createdAt);
    let added = 0;
    while (added < DELAI_JOURS_OUVRES) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) added++;
    }
    d.setHours(23, 59, 0, 0);
    return { date: d, days: Math.ceil((d - new Date()) / 86400000) };
  }
  function deadlineBadge(s) {
    if (!AVANT_ASSUREUR.includes(s.statut)) return '';
    const { date, days } = deadline(s);
    const cls = days < 0 ? 'bad' : days <= 2 ? 'warn' : 'neutral';
    const txt = days < 0 ? 'Délai dépassé' : `Assureur J-${days}`;
    return `<span class="badge ${cls}" title="À déclarer à l’assureur avant le ${date.toLocaleDateString('fr-FR')}">${txt}</span>`;
  }
  const statutBadge = (s) => `<span class="badge ${STATUT_CLASS[s.statut] || ''}">${esc(s.statut)}</span>`;

  function persist(s) {
    const i = list().findIndex((x) => x.id === s.id);
    if (i < 0) list().push(s); else list()[i] = s;
    if (!WF.save()) {
      alert('Le stockage du navigateur est plein : la déclaration n’a pas pu être enregistrée. Supprimez quelques photos ou exportez puis allégez les données.\n\n(Dans la version finale, les fichiers sont envoyés sur le serveur.)');
      return false;
    }
    return true;
  }

  function newSinistre() {
    const u = me();
    const s = {
      id: WF.uid(), ref: nextRef(), statut: 'Brouillon', createdAt: new Date().toISOString(),
      dateHeure: localNow(), blesses: 'non', adresse: '', lat: null, lng: null, temoins: '',
      chauffeurId: u.type === 'chauffeur' ? u.id : '', vehiculeId: '', missionId: '',
      declarePar: { type: u.type, nom: u.nom }, motif: '',
      sansTiers: false, tiers: {}, circA: [], circB: [], chocs: [],
      croquis: null, photos: [], constat: null, observations: '', signature: null,
      suivi: {}, journal: [],
    };
    if (u.type === 'chauffeur') {
      const m = WF.db.missions.find((x) => x.chauffeur === u.id && x.date === WF.todayISO() && x.statut !== 'Annulée');
      if (m) { s.missionId = m.id; s.vehiculeId = m.vehicule || ''; }
    }
    return s;
  }

  // ---------- Fichiers ----------
  function compressImage(file, max = 1280, quality = 0.72) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image illisible')); };
      img.src = url;
    });
  }
  function readAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  // ---------- Croquis (canvas avec éléments déplaçables) ----------
  function Sketch(canvas, data) {
    const W = 800, H = 500;
    canvas.width = W; canvas.height = H;
    canvas.style.touchAction = 'none';
    const ctx = canvas.getContext('2d');
    const st = data;
    let tool = 'move', sel = null, drag = null, stroke = null;

    const local = (e) => {
      const r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
    };
    function dashed(x1, y1, x2, y2) {
      ctx.save(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.setLineDash([18, 14]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); ctx.restore();
    }
    function background() {
      const R = 120, cx = W / 2, cy = H / 2;
      ctx.fillStyle = '#e8eee6'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#5b636e';
      switch (st.template) {
        case 'droite':
          ctx.fillRect(0, cy - R / 2, W, R); dashed(0, cy, W, cy); break;
        case 'croisement':
          ctx.fillRect(0, cy - R / 2, W, R); ctx.fillRect(cx - R / 2, 0, R, H);
          dashed(0, cy, cx - R / 2, cy); dashed(cx + R / 2, cy, W, cy); dashed(cx, 0, cx, cy - R / 2); dashed(cx, cy + R / 2, cx, H); break;
        case 't':
          ctx.fillRect(0, cy - R / 2, W, R); ctx.fillRect(cx - R / 2, cy, R, H / 2);
          dashed(0, cy, W, cy); dashed(cx, cy + R / 2, cx, H); break;
        case 'rondpoint':
          ctx.fillRect(0, cy - R / 2, W, R); ctx.fillRect(cx - R / 2, 0, R, H);
          ctx.beginPath(); ctx.arc(cx, cy, 170, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#8fbf7a'; ctx.beginPath(); ctx.arc(cx, cy, 70, 0, Math.PI * 2); ctx.fill(); break;
        case 'parking':
          ctx.fillStyle = '#6b737d'; ctx.fillRect(30, 30, W - 60, H - 60);
          ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
          for (let x = 60; x <= W - 60; x += 76) {
            ctx.beginPath(); ctx.moveTo(x, 30); ctx.lineTo(x, 150); ctx.moveTo(x, H - 30); ctx.lineTo(x, H - 150); ctx.stroke();
          }
          break;
        default: break; // fond vierge
      }
    }
    function roundRect(x, y, w, h, r) {
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    }
    function drawItem(it) {
      ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot * Math.PI / 180);
      if (it.type === 'A' || it.type === 'B') {
        ctx.fillStyle = it.type === 'A' ? '#1f5eff' : '#f2b705';
        roundRect(-44, -20, 88, 40, 7); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        ctx.beginPath(); ctx.moveTo(30, -13); ctx.lineTo(42, 0); ctx.lineTo(30, 13); ctx.closePath(); ctx.fill();
        ctx.fillStyle = it.type === 'A' ? '#fff' : '#1c2330';
        ctx.font = 'bold 22px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(it.type, -6, 1);
      } else if (it.type === 'arrow') {
        ctx.strokeStyle = ctx.fillStyle = '#d62828'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(-44, 0); ctx.lineTo(26, 0); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(46, 0); ctx.lineTo(22, -14); ctx.lineTo(22, 14); ctx.closePath(); ctx.fill();
      } else if (it.type === 'stop') {
        ctx.fillStyle = '#c1121f'; ctx.beginPath();
        for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; ctx.lineTo(Math.cos(a) * 22, Math.sin(a) * 22); }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('STOP', 0, 1);
      } else if (it.type === 'feu') {
        ctx.fillStyle = '#222'; roundRect(-11, -28, 22, 56, 5); ctx.fill();
        [['#e63946', -16], ['#f4a261', 0], ['#2a9d8f', 16]].forEach(([c, y]) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, y, 6, 0, Math.PI * 2); ctx.fill(); });
      }
      if (it === sel) {
        ctx.strokeStyle = '#1f5eff'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(-52, -30, 104, 60);
      }
      ctx.restore();
    }
    function draw() {
      background();
      ctx.strokeStyle = '#111'; ctx.lineWidth = 3; ctx.lineCap = ctx.lineJoin = 'round';
      for (const s of st.strokes) {
        ctx.beginPath(); s.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      }
      st.items.forEach(drawItem);
    }
    const hit = (p) => [...st.items].reverse().find((it) => Math.hypot(p.x - it.x, p.y - it.y) < 46);

    canvas.addEventListener('pointerdown', (e) => {
      const p = local(e);
      canvas.setPointerCapture(e.pointerId);
      if (tool === 'pen') { stroke = [[p.x, p.y]]; st.strokes.push(stroke); }
      else { sel = hit(p) || null; if (sel) drag = { dx: p.x - sel.x, dy: p.y - sel.y }; }
      draw();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!stroke && !drag) return;
      const p = local(e);
      if (stroke) stroke.push([Math.round(p.x), Math.round(p.y)]);
      if (drag) { sel.x = Math.max(0, Math.min(W, p.x - drag.dx)); sel.y = Math.max(0, Math.min(H, p.y - drag.dy)); }
      draw();
    });
    const end = () => { stroke = null; drag = null; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    draw();
    return {
      setTool(t) { tool = t; sel = null; draw(); },
      setTemplate(t) { st.template = t; draw(); },
      add(type) {
        const n = st.items.length;
        sel = { type, x: W / 2 + (n % 4) * 30 - 45, y: H / 2 + (n % 3) * 30 - 30, rot: 0 };
        st.items.push(sel); tool = 'move'; draw();
      },
      rotate(d) { if (sel) { sel.rot = (sel.rot + d + 360) % 360; draw(); } },
      remove() { if (sel) { st.items.splice(st.items.indexOf(sel), 1); sel = null; draw(); } },
      undo() { st.strokes.pop(); draw(); },
      clear() { st.items.length = 0; st.strokes.length = 0; sel = null; draw(); },
      isEmpty: () => !st.items.length && !st.strokes.length,
      toPNG() { sel = null; draw(); return canvas.toDataURL('image/png'); },
      hasSelection: () => !!sel,
    };
  }

  // ---------- Signature ----------
  function SignPad(canvas) {
    canvas.width = 600; canvas.height = 200;
    canvas.style.touchAction = 'none';
    const ctx = canvas.getContext('2d');
    let drawing = false, empty = true;
    const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 600, 200); empty = true; };
    const local = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * 600 / r.width, (e.clientY - r.top) * 200 / r.height]; };
    reset();
    ctx.strokeStyle = '#0b1b4d'; ctx.lineWidth = 2.6; ctx.lineCap = ctx.lineJoin = 'round';
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); drawing = true; ctx.beginPath(); ctx.moveTo(...local(e)); });
    canvas.addEventListener('pointermove', (e) => { if (!drawing) return; ctx.lineTo(...local(e)); ctx.stroke(); empty = false; });
    const end = () => { drawing = false; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    return { clear: reset, isEmpty: () => empty, toPNG: () => canvas.toDataURL('image/png') };
  }

  // ---------- Assistant de déclaration ----------
  let draft = null, step = 0, sketch = null, sign = null, wizardError = '';

  function openWizard(param) {
    if (param === 'new') {
      if (!draft || byId(draft.id) || draft._fromNew !== true) { draft = newSinistre(); draft._fromNew = true; step = 0; }
    } else {
      const s = byId(param);
      if (!s || !canView(s)) { location.hash = isManager() ? 'sinistres' : 'chauffeur'; return; }
      if (!canEdit(s)) { location.hash = 'sinistre/' + s.id; return; }
      if (!draft || draft.id !== s.id) { draft = clone(s); step = 0; }
    }
    renderWizard();
  }

  const backHash = () => (isManager() ? 'sinistres' : 'chauffeur');

  function renderWizard() {
    const u = me();
    const pourCompte = draft.declarePar.type !== 'chauffeur';
    $('#main').innerHTML = `
      <div class="page-head">
        <a class="btn ghost" href="#${byId(draft.id) ? 'sinistre/' + draft.id : backHash()}">← Retour</a>
        <h1>${draft.statut === 'Brouillon' ? 'Déclarer un accident' : 'Déclaration ' + esc(draft.ref)}</h1>
        ${byId(draft.id) ? statutBadge(draft) : ''}
      </div>
      ${pourCompte ? `<div class="callout info">Déclaration faite <strong>pour le compte du chauffeur</strong> par ${esc(draft.declarePar.nom)}.</div>` : ''}
      ${draft.statut === 'À compléter' && u.type !== 'chauffeur' ? `<div class="callout warn">Le chauffeur a commencé cette déclaration sans pouvoir la terminer. Complétez-la puis envoyez-la.</div>` : ''}
      <div class="card wizard">
        <ol class="steps">${STEPS.map((t, i) => `<li><button type="button" data-act="goto" data-step="${i}" class="${i === step ? 'current' : ''} ${i < step ? 'done' : ''}"><span>${i + 1}</span> ${esc(t)}</button></li>`).join('')}</ol>
        <div class="wizard-body" id="wz-body">${stepHtml()}</div>
        <p class="form-error" id="wz-error" role="alert">${esc(wizardError)}</p>
        <div class="wizard-foot">
          ${step > 0 ? '<button type="button" class="btn ghost" data-act="prev">← Précédent</button>' : ''}
          <span class="spacer"></span>
          <button type="button" class="btn ghost" data-act="later">${u.type === 'chauffeur' ? 'Je terminerai plus tard' : 'Enregistrer le brouillon'}</button>
          ${step < STEPS.length - 1
            ? '<button type="button" class="btn primary" data-act="next">Suivant →</button>'
            : `<button type="button" class="btn primary" data-act="send">${AVANT_ASSUREUR.slice(0, 2).includes(draft.statut) ? 'Envoyer la déclaration' : 'Enregistrer les modifications'}</button>`}
        </div>
      </div>`;
    wizardError = '';
    mountStep();
  }

  function field(label, input, full) {
    return `<div class="field${full ? ' full' : ''}"><label>${label}</label>${input}</div>`;
  }
  const input = (bind, value, attrs = '') => `<input data-bind="${bind}" value="${esc(value ?? '')}" ${attrs}>`;
  const select = (bind, value, options, empty) =>
    `<select data-bind="${bind}">${empty ? `<option value="">${esc(empty)}</option>` : ''}${options.map(([v, l]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;

  function stepHtml() {
    const d = draft, manager = isManager();
    switch (step) {
      case 0: {
        const missions = WF.db.missions.filter((m) => !d.chauffeurId || m.chauffeur === d.chauffeurId || m.id === d.missionId)
          .sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 30);
        return `
          <div class="form-grid">
            <div class="field full">
              <label>Y a-t-il des blessés ?</label>
              <div class="choice">
                <label><input type="radio" name="blesses" data-bind="blesses" value="non"${d.blesses !== 'oui' ? ' checked' : ''}> Non</label>
                <label><input type="radio" name="blesses" data-bind="blesses" value="oui"${d.blesses === 'oui' ? ' checked' : ''}> Oui</label>
              </div>
            </div>
            ${d.blesses === 'oui' ? `<div class="callout bad full">
                <strong>Blessé : appelez le 112 en priorité.</strong> Le constat amiable ne s’applique pas aux accidents avec blessé.
                ${me().type === 'chauffeur' ? 'Vous pouvez arrêter ici : votre chef de parc complétera la déclaration.' : ''}
                <a class="btn danger" href="tel:112">Appeler le 112</a></div>` : ''}
            ${manager ? `
              ${field('Chauffeur concerné *', select('chauffeurId', d.chauffeurId, WF.db.chauffeurs.map((c) => [c.id, WF.ENTITIES.chauffeurs.title(c)]), '— Choisir —'))}
              ${field(d.declarePar.type === 'chauffeur' ? 'Pourquoi le chauffeur n’a pas terminé ? *' : 'Pourquoi le chauffeur ne déclare pas lui-même ? *', select('motif', d.motif, MOTIFS.map((m) => [m, m]), '— Choisir —'))}` : ''}
            ${field('Date et heure *', input('dateHeure', d.dateHeure, 'type="datetime-local"'))}
            ${field('Véhicule *', select('vehiculeId', d.vehiculeId, WF.db.vehicules.map((v) => [v.id, `${v.immat} — ${v.marque || v.type || ''}`]), '— Choisir —'))}
            ${field('Mission', select('missionId', d.missionId, missions.map((m) => [m.id, `${m.ref} · ${WF.fmtDate(m.date)} · ${m.client}`]), '— Aucune —'))}
            ${field('Lieu (adresse, route, PR) *', input('adresse', d.adresse, 'placeholder="Ex. A7 sortie 12, Vienne"'))}
            <div class="field full">
              <button type="button" class="btn ghost" data-act="locate">📍 ${me().type === 'chauffeur' ? 'Me localiser' : 'Utiliser ma position'}</button>
              <span class="meta" id="geo-info">${d.lat ? `GPS : ${d.lat.toFixed(5)}, ${d.lng.toFixed(5)} · <a href="https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=17/${d.lat}/${d.lng}" target="_blank" rel="noopener">voir la carte</a>` : ''}</span>
            </div>
            ${field('Témoins (nom, téléphone)', `<textarea data-bind="temoins">${esc(d.temoins)}</textarea>`, true)}
          </div>`;
      }
      case 1:
        return `
          <label class="check"><input type="checkbox" data-bind="sansTiers"${d.sansTiers ? ' checked' : ''}> Aucun autre véhicule impliqué (accident seul, dégât matériel…)</label>
          <div class="form-grid" ${d.sansTiers ? 'hidden' : ''} id="tiers-fields">
            ${field('Nom du conducteur', input('tiers.nom', d.tiers.nom))}
            ${field('Téléphone', input('tiers.telephone', d.tiers.telephone, 'type="tel"'))}
            ${field('Immatriculation', input('tiers.immat', d.tiers.immat))}
            ${field('Marque / modèle', input('tiers.marque', d.tiers.marque))}
            ${field('Assureur', input('tiers.assureur', d.tiers.assureur))}
            ${field('N° de contrat / carte verte', input('tiers.police', d.tiers.police))}
            <p class="meta full">Astuce : photographiez la carte verte et le permis du tiers à l’étape suivante, les informations pourront être recopiées plus tard.</p>
          </div>`;
      case 2: {
        const camera = me().type === 'chauffeur' ? ' capture="environment"' : '';
        return `
          <p class="meta">Prenez au moins 4 photos : vue d’ensemble, gros plans des dégâts, plaque du tiers. ${d.photos.length} photo(s) ajoutée(s).</p>
          <div class="photo-buttons">${PHOTO_CATS.map((c, i) => `
            <label class="btn ghost">📷 ${esc(c)}<input type="file" accept="image/*"${camera} multiple hidden data-photo-cat="${i}"></label>`).join('')}</div>
          <div class="photos">${d.photos.map((p) => `
            <figure>
              <img src="${p.data}" alt="${esc(p.cat)}" data-act="zoom">
              <figcaption>${esc(p.cat)}<br><span class="meta">${fmtDateTime(p.date)}</span></figcaption>
              <button type="button" class="icon-btn" data-act="del-photo" data-id="${p.id}" aria-label="Supprimer la photo">×</button>
            </figure>`).join('') || '<p class="empty">Aucune photo pour le moment.</p>'}</div>
          <p class="meta" id="photo-status"></p>`;
      }
      case 3: {
        const t = (d.croquis && d.croquis.template) || 'croisement';
        return `
          <div class="sketch-tools">
            <select data-act="template" aria-label="Type de route">
              ${[['croisement', 'Carrefour'], ['t', 'Intersection en T'], ['droite', 'Ligne droite'], ['rondpoint', 'Rond-point'], ['parking', 'Parking'], ['vierge', 'Fond vierge']]
                .map(([v, l]) => `<option value="${v}"${v === t ? ' selected' : ''}>${l}</option>`).join('')}
            </select>
            <button type="button" class="btn" data-sk="add" data-type="A"><span class="dot a"></span>Véhicule A (nous)</button>
            <button type="button" class="btn" data-sk="add" data-type="B"><span class="dot b"></span>Véhicule B (tiers)</button>
            <button type="button" class="btn" data-sk="add" data-type="arrow">➜ Flèche</button>
            <button type="button" class="btn" data-sk="add" data-type="stop">Stop</button>
            <button type="button" class="btn" data-sk="add" data-type="feu">Feu</button>
          </div>
          <div class="sketch-tools">
            <button type="button" class="btn tool current" data-sk="tool" data-tool="move">✋ Déplacer</button>
            <button type="button" class="btn tool" data-sk="tool" data-tool="pen">✏️ Crayon</button>
            <button type="button" class="btn" data-sk="rotate" data-deg="-15" aria-label="Tourner à gauche">↺</button>
            <button type="button" class="btn" data-sk="rotate" data-deg="15" aria-label="Tourner à droite">↻</button>
            <button type="button" class="btn" data-sk="remove">Supprimer l’élément</button>
            <button type="button" class="btn" data-sk="undo">Annuler le trait</button>
            <button type="button" class="btn ghost" data-sk="clear">Tout effacer</button>
          </div>
          <canvas id="sketch" class="sketch" aria-label="Croquis de l’accident"></canvas>
          <p class="meta">Touchez un élément pour le sélectionner, faites-le glisser, puis tournez-le avec ↺ ↻. La flèche à l’avant indique le sens de marche.
          En cas de différence, le croquis du constat amiable signé fait foi.</p>`;
      }
      case 4:
        return `
          <div class="circ">
            <table>
              <thead><tr><th>A<br><span class="meta">nous</span></th><th>Circonstance</th><th>B<br><span class="meta">tiers</span></th></tr></thead>
              <tbody>${CIRCONSTANCES.map((c, i) => `
                <tr>
                  <td><input type="checkbox" data-circ="A" value="${i}"${d.circA.includes(i) ? ' checked' : ''} aria-label="A : ${esc(c)}"></td>
                  <td>${i + 1}. ${esc(c)}</td>
                  <td><input type="checkbox" data-circ="B" value="${i}"${d.circB.includes(i) ? ' checked' : ''} aria-label="B : ${esc(c)}" ${d.sansTiers ? 'disabled' : ''}></td>
                </tr>`).join('')}</tbody>
            </table>
          </div>
          <h3>Points de choc sur notre véhicule</h3>
          <div class="chocs">${ZONES.map((z) => `<button type="button" data-act="choc" data-zone="${esc(z)}" class="${d.chocs.includes(z) ? 'on' : ''}" aria-pressed="${d.chocs.includes(z)}">${esc(z)}</button>`).join('')}</div>
          <p class="meta">L’avant du véhicule est en haut.</p>`;
      case 5: {
        const signer = manager ? `Signature du déclarant (${esc(me().nom)})` : 'Signature du chauffeur';
        const checks = checklist(d);
        return `
          <div class="form-grid">
            <div class="field full">
              <label>Constat amiable signé (PDF e-constat ou photo du constat papier)</label>
              ${d.constat
                ? `<div class="file-row">📄 ${esc(d.constat.name)} <button type="button" class="btn ghost" data-act="del-constat">Retirer</button></div>`
                : `<label class="btn ghost">Joindre le constat<input type="file" accept="application/pdf,image/*" hidden data-constat></label>`}
            </div>
            ${field('Observations / récit de l’accident', `<textarea data-bind="observations" rows="4">${esc(d.observations)}</textarea>`, true)}
            <div class="field full">
              <label>${signer} *</label>
              ${d.signature
                ? `<div class="file-row"><img class="sig" src="${d.signature.png}" alt="Signature"> <button type="button" class="btn ghost" data-act="resign">Refaire</button></div>`
                : `<canvas id="sign" class="signpad" aria-label="Zone de signature"></canvas>
                   <div><button type="button" class="btn ghost" data-act="sign-clear">Effacer</button></div>`}
            </div>
          </div>
          <h3>Récapitulatif</h3>
          <ul class="checklist">${checks.map(([ok, label, req]) => `<li class="${ok ? 'ok' : req ? 'bad' : 'warn'}">${ok ? '✓' : req ? '✗' : '!'} ${esc(label)}</li>`).join('')}</ul>`;
      }
    }
    return '';
  }

  function checklist(d) {
    const manager = isManager();
    return [
      [!!d.chauffeurId, 'Chauffeur', true],
      ...(manager && AVANT_ASSUREUR.slice(0, 2).includes(d.statut) ? [[!!d.motif, 'Motif (pourquoi le chef déclare)', true]] : []),
      [!!d.vehiculeId, 'Véhicule', true],
      [!!d.dateHeure, 'Date et heure', true],
      [!!(d.adresse || d.lat), 'Lieu de l’accident', true],
      [d.photos.length >= (manager ? 0 : 1) && d.photos.length > 0, `Photos (${d.photos.length}${d.photos.length < 4 ? ', 4 recommandées' : ''})`, !manager],
      [d.sansTiers || !!(d.tiers.nom || d.tiers.immat), d.sansTiers ? 'Sans tiers' : 'Informations du tiers', false],
      [!!(d.croquis && d.croquis.png), 'Croquis', false],
      [!!d.constat, 'Constat amiable joint', false],
      [!!d.signature || (sign && !sign.isEmpty()), 'Signature', true],
    ];
  }

  function mountStep() {
    sketch = null; sign = null;
    if (step === 3) {
      if (!draft.croquis) draft.croquis = { template: 'croisement', items: [], strokes: [], png: null };
      sketch = Sketch($('#sketch'), draft.croquis);
    }
    if (step === 5 && $('#sign')) sign = SignPad($('#sign'));
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => (o[k] = o[k] || {}), obj);
    target[last] = value;
  }
  function collect() {
    const body = $('#wz-body');
    if (!body) return;
    body.querySelectorAll('[data-bind]').forEach((el) => {
      if (el.type === 'radio') { if (el.checked) setPath(draft, el.dataset.bind, el.value); return; }
      setPath(draft, el.dataset.bind, el.type === 'checkbox' ? el.checked : el.value.trim());
    });
    if (step === 4) {
      draft.circA = [...body.querySelectorAll('[data-circ="A"]:checked')].map((el) => Number(el.value));
      draft.circB = [...body.querySelectorAll('[data-circ="B"]:checked')].map((el) => Number(el.value));
    }
    if (sketch) draft.croquis.png = sketch.isEmpty() ? null : sketch.toPNG();
    if (sign && !sign.isEmpty()) draft.signature = { png: sign.toPNG(), nom: me().nom, date: new Date().toISOString() };
  }

  function goto(i) { collect(); step = Math.max(0, Math.min(STEPS.length - 1, i)); renderWizard(); window.scrollTo(0, 0); }

  function saveLater() {
    collect();
    const isNew = !byId(draft.id);
    if (['Brouillon', 'À compléter'].includes(draft.statut)) draft.statut = 'À compléter';
    log(draft, isNew ? 'Déclaration commencée, à compléter' : 'Déclaration enregistrée (incomplète)');
    const s = clone(draft); delete s._fromNew;
    if (!persist(s)) return;
    draft = null;
    if (me().type === 'chauffeur') {
      alert('Déclaration enregistrée. Vous pourrez la reprendre plus tard ; votre chef de parc la voit et pourra la compléter si besoin.');
      location.hash = 'chauffeur';
    } else {
      location.hash = 'sinistre/' + s.id;
    }
  }

  function send() {
    collect();
    const missing = checklist(draft).filter(([ok, , req]) => req && !ok).map(([, l]) => l);
    if (missing.length) { wizardError = 'À compléter avant l’envoi : ' + missing.join(', ') + '.'; renderWizard(); return; }
    const first = AVANT_ASSUREUR.slice(0, 2).includes(draft.statut);
    if (first) {
      draft.statut = 'Déclaré';
      draft.declareLe = new Date().toISOString();
      const parCompte = draft.declarePar.type !== 'chauffeur' || me().type !== 'chauffeur';
      if (parCompte && draft.declarePar.type === 'chauffeur') {
        // déclaration commencée par le chauffeur, terminée par un chef
        draft.completePar = { type: me().type, nom: me().nom };
      }
      log(draft, parCompte
        ? `Déclaration envoyée par ${me().nom} pour le compte de ${chauffeurName(draft.chauffeurId)}${draft.motif ? ' (motif : ' + draft.motif + ')' : ''}`
        : 'Déclaration envoyée par le chauffeur');
    } else {
      log(draft, 'Déclaration modifiée');
    }
    const s = clone(draft); delete s._fromNew;
    if (!persist(s)) return;
    draft = null;
    location.hash = 'sinistre/' + s.id;
  }

  async function addPhotos(inputEl) {
    const cat = PHOTO_CATS[Number(inputEl.dataset.photoCat)];
    const files = [...inputEl.files];
    const status = $('#photo-status');
    if (status) status.textContent = 'Traitement des photos…';
    for (const f of files) {
      try {
        draft.photos.push({ id: WF.uid(), cat, data: await compressImage(f), date: new Date().toISOString(), lat: draft.lat, lng: draft.lng });
      } catch (e) { /* fichier ignoré */ }
    }
    renderWizard();
  }

  async function addConstat(inputEl) {
    const f = inputEl.files[0];
    if (!f) return;
    collect();
    try {
      const data = f.type.startsWith('image/') ? await compressImage(f, 1800, 0.8) : await readAsDataURL(f);
      if (data.length > 2.5e6) { wizardError = 'Fichier trop volumineux pour la démo (2 Mo max).'; renderWizard(); return; }
      draft.constat = { name: f.name, type: f.type.startsWith('image/') ? 'image/jpeg' : f.type, data };
    } catch (e) { wizardError = 'Impossible de lire ce fichier.'; }
    renderWizard();
  }

  function locate() {
    const info = $('#geo-info');
    if (!navigator.geolocation) { info.textContent = 'Géolocalisation non disponible sur cet appareil.'; return; }
    info.textContent = 'Recherche de la position…';
    navigator.geolocation.getCurrentPosition(
      (pos) => { collect(); draft.lat = pos.coords.latitude; draft.lng = pos.coords.longitude; renderWizard(); },
      () => { info.textContent = 'Position indisponible : saisissez l’adresse.'; },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  // ---------- Page : espace chauffeur ----------
  function renderChauffeur() {
    const u = me();
    const c = WF.findById('chauffeurs', u.id);
    const mission = WF.db.missions.find((m) => m.chauffeur === u.id && m.date === WF.todayISO() && m.statut !== 'Annulée');
    const mine = list().filter((s) => s.chauffeurId === u.id).sort((a, b) => (b.dateHeure || '').localeCompare(a.dateHeure || ''));
    $('#main').innerHTML = `
      <div class="page-head"><h1>Bonjour ${esc(c ? c.prenom || c.nom : '')}</h1></div>
      <section class="card panel">
        <h2>Mission du jour</h2>
        ${mission ? `<p><strong>${esc(mission.ref)}</strong> · ${esc(mission.client)}<br>
          <span class="meta">${esc([mission.enlevement, mission.livraison].filter(Boolean).join(' → '))} · ${esc(vehiculeName(mission.vehicule))}</span></p>`
          : '<p class="empty">Aucune mission aujourd’hui.</p>'}
      </section>
      <a class="sos" href="#declarer/new">🚨 Déclarer un accident</a>
      <section class="card panel">
        <h2>En cas d’accident</h2>
        <ol class="steps-help">
          <li>Sécurisez : feux de détresse, gilet, triangle.</li>
          <li>Un blessé ? Appelez le <a href="tel:112">112</a>.</li>
          <li>Remplissez le constat amiable avec l’autre conducteur (application e-constat auto ou papier).</li>
          <li>Déclarez ici avec les photos des dégâts.</li>
          <li>Pas en état de le faire ? Prévenez votre chef de parc : il fera la déclaration pour vous.</li>
        </ol>
      </section>
      <section class="card panel">
        <h2>Mes déclarations (${mine.length})</h2>
        ${mine.length ? `<ul class="list">${mine.map((s) => `
          <li>
            <span class="grow"><a href="#${canEdit(s) ? 'declarer' : 'sinistre'}/${s.id}">${esc(s.ref)}</a> · ${fmtDateTime(s.dateHeure)}
              <div class="meta">${esc(vehiculeName(s.vehiculeId))}${s.declarePar.type !== 'chauffeur' ? ' · déclaré par ' + esc(s.declarePar.nom) : ''}</div></span>
            ${statutBadge(s)}
            ${canEdit(s) ? `<a class="btn ghost" href="#declarer/${s.id}">Reprendre</a>` : ''}
          </li>`).join('')}</ul>` : '<p class="empty">Aucune déclaration.</p>'}
      </section>`;
  }

  // ---------- Page : liste des sinistres (chefs) ----------
  let filtre = '';
  function renderListe() {
    const all = list().slice().sort((a, b) => (b.dateHeure || '').localeCompare(a.dateHeure || ''));
    const items = filtre ? all.filter((s) => s.statut === filtre) : all;
    const aCompleter = all.filter((s) => s.statut === 'À compléter').length;
    const retard = all.filter((s) => AVANT_ASSUREUR.includes(s.statut) && deadline(s).days < 0).length;
    $('#main').innerHTML = `
      <div class="page-head">
        <h1>Sinistres</h1>
        <span class="spacer"></span>
        <select class="search" id="filtre-statut" aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>${STATUTS.map((s) => `<option${s === filtre ? ' selected' : ''}>${s}</option>`).join('')}
        </select>
        <a class="btn primary" href="#declarer/new">+ Déclarer pour un chauffeur</a>
      </div>
      ${aCompleter ? `<div class="callout warn"><strong>${aCompleter} déclaration(s) à compléter</strong> : le chauffeur n’a pas pu terminer.</div>` : ''}
      ${retard ? `<div class="callout bad"><strong>${retard} sinistre(s) hors délai</strong> de déclaration à l’assureur (${DELAI_JOURS_OUVRES} jours ouvrés).</div>` : ''}
      <div class="card table-wrap">
        <table>
          <thead><tr><th>Réf.</th><th>Date</th><th>Véhicule</th><th>Chauffeur</th><th>Tiers</th><th>Déclaré par</th><th>Statut</th><th>Délai</th></tr></thead>
          <tbody>${items.map((s) => `
            <tr data-go="sinistre/${s.id}">
              <td>${esc(s.ref)}</td>
              <td>${fmtDateTime(s.dateHeure)}</td>
              <td>${esc(vehiculeName(s.vehiculeId))}</td>
              <td>${esc(chauffeurName(s.chauffeurId))}</td>
              <td>${s.sansTiers ? '<span class="meta">Sans tiers</span>' : esc(s.tiers.immat || s.tiers.nom || '')}</td>
              <td>${esc(s.declarePar.type === 'chauffeur' ? 'Chauffeur' : s.declarePar.nom)}${s.completePar ? ` <span class="meta">+ ${esc(s.completePar.nom)}</span>` : ''}</td>
              <td>${statutBadge(s)}</td>
              <td>${deadlineBadge(s)}</td>
            </tr>`).join('') || `<tr><td colspan="8" class="empty">Aucun sinistre.</td></tr>`}</tbody>
        </table>
      </div>`;
    $('#filtre-statut').addEventListener('change', (e) => { filtre = e.target.value; renderListe(); });
  }

  // ---------- Page : fiche sinistre ----------
  function renderFiche(id) {
    const s = byId(id);
    if (!s || !canView(s)) { location.hash = backHash(); return; }
    const u = me();
    const mission = WF.findById('missions', s.missionId);
    const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${v}</td></tr>` : '');
    const suivi = s.suivi || {};
    $('#main').innerHTML = `
      <div class="page-head">
        <a class="btn ghost" href="#${backHash()}">← Retour</a>
        <h1>${esc(s.ref)}</h1> ${statutBadge(s)} ${deadlineBadge(s)}
        <span class="spacer"></span>
        ${canEdit(s) ? `<a class="btn ${s.statut === 'À compléter' ? 'primary' : 'ghost'}" href="#declarer/${s.id}">${s.statut === 'À compléter' ? 'Compléter la déclaration' : 'Modifier'}</a>` : ''}
        <button type="button" class="btn ghost" data-act="print" data-id="${s.id}">Imprimer / PDF</button>
      </div>
      ${s.statut === 'À compléter' && u.type !== 'chauffeur' ? `<div class="callout warn">Déclaration incomplète : le chauffeur n’a pas pu la terminer. À compléter avant le ${deadline(s).date.toLocaleDateString('fr-FR')}.</div>` : ''}
      ${s.blesses === 'oui' ? '<div class="callout bad">Accident avec blessé(s).</div>' : ''}
      <div class="grid-2">
        <section class="card panel">
          <h2>Informations</h2>
          <table class="kv">
            ${row('Date', fmtDateTime(s.dateHeure))}
            ${row('Lieu', esc(s.adresse) + (s.lat ? ` <a href="https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=17/${s.lat}/${s.lng}" target="_blank" rel="noopener">(carte)</a>` : ''))}
            ${row('Véhicule', esc(vehiculeName(s.vehiculeId)))}
            ${row('Chauffeur', esc(chauffeurName(s.chauffeurId)))}
            ${row('Mission', mission ? esc(`${mission.ref} · ${mission.client}`) : '')}
            ${row('Déclaré par', esc(s.declarePar.type === 'chauffeur' ? 'Le chauffeur' : s.declarePar.nom + ' (pour le compte du chauffeur)'))}
            ${row('Motif', esc(s.motif))}
            ${row('Complété par', s.completePar ? esc(s.completePar.nom) : '')}
            ${row('Témoins', esc(s.temoins))}
          </table>
        </section>
        <section class="card panel">
          <h2>Tiers</h2>
          ${s.sansTiers ? '<p class="empty">Aucun autre véhicule impliqué.</p>' : (() => {
            const rows = row('Conducteur', esc(s.tiers.nom)) + row('Téléphone', esc(s.tiers.telephone)) +
              row('Immatriculation', esc(s.tiers.immat)) + row('Véhicule', esc(s.tiers.marque)) +
              row('Assureur', esc(s.tiers.assureur)) + row('Contrat', esc(s.tiers.police));
            return rows ? `<table class="kv">${rows}</table>` : '<p class="empty">Non renseigné.</p>';
          })()}
        </section>
        <section class="card panel">
          <h2>Circonstances</h2>
          ${circHtml(s)}
          <h3>Points de choc</h3>
          <p>${s.chocs.length ? s.chocs.map((z) => `<span class="badge info">${esc(z)}</span>`).join(' ') : '<span class="meta">Non renseigné</span>'}</p>
        </section>
        <section class="card panel">
          <h2>Croquis</h2>
          ${s.croquis && s.croquis.png ? `<img class="croquis" src="${s.croquis.png}" alt="Croquis de l’accident">` : '<p class="empty">Pas de croquis.</p>'}
        </section>
      </div>
      <section class="card panel section">
        <h2>Photos (${s.photos.length})</h2>
        <div class="photos">${s.photos.map((p) => `<figure><img src="${p.data}" alt="${esc(p.cat)}" data-act="zoom"><figcaption>${esc(p.cat)}<br><span class="meta">${fmtDateTime(p.date)}</span></figcaption></figure>`).join('') || '<p class="empty">Aucune photo.</p>'}</div>
      </section>
      <div class="grid-2 section">
        <section class="card panel">
          <h2>Constat, observations, signature</h2>
          <p>${s.constat ? `<a href="${s.constat.data}" download="${esc(s.constat.name)}">📄 ${esc(s.constat.name)}</a>` : '<span class="meta">Constat amiable non joint.</span>'}</p>
          ${s.observations ? `<p class="pre">${esc(s.observations)}</p>` : ''}
          ${s.signature ? `<img class="sig" src="${s.signature.png}" alt="Signature"><div class="meta">Signé par ${esc(s.signature.nom)} le ${fmtDateTime(s.signature.date)}</div>` : ''}
        </section>
        ${u.type !== 'chauffeur' ? suiviHtml(s, suivi, u.type === 'parc') : ''}
      </div>
      <section class="card panel section">
        <h2>Historique</h2>
        <ul class="list">${(s.journal || []).slice().reverse().map((j) => `<li><span class="meta">${fmtDateTime(j.date)}</span><span class="grow">${esc(j.action)}</span><span class="meta">${esc(j.qui)}</span></li>`).join('')}</ul>
      </section>`;
  }

  function circHtml(s) {
    const part = (arr, who) => (arr.length ? `<p><strong>${who}</strong></p><ul>${arr.map((i) => `<li>${i + 1}. ${esc(CIRCONSTANCES[i])}</li>`).join('')}</ul>` : '');
    return part(s.circA, 'Véhicule A (nous)') + part(s.circB, 'Véhicule B (tiers)') || '<p class="empty">Aucune case cochée.</p>';
  }

  function suiviHtml(s, suivi, editable) {
    const dis = editable ? '' : ' disabled';
    return `
      <section class="card panel">
        <h2>Suivi assurance et réparation</h2>
        ${editable ? '' : '<p class="meta">Réservé au chef de parc.</p>'}
        <form id="suivi" class="form-grid one">
          <div class="field"><label>Statut</label><select name="statut"${dis}>${STATUTS.map((x) => `<option${x === s.statut ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
          <div class="field"><label>N° de sinistre assureur</label><input name="numAssureur" value="${esc(suivi.numAssureur)}"${dis}></div>
          <div class="field"><label>Responsabilité</label><select name="responsabilite"${dis}>${['À déterminer', '0 %', '50 %', '100 %'].map((x) => `<option${x === suivi.responsabilite ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
          <div class="field"><label>Garage / expert</label><input name="garage" value="${esc(suivi.garage)}"${dis}></div>
          <div class="field"><label>Montant des réparations HT (€)</label><input name="montant" type="number" min="0" step="any" value="${esc(suivi.montant)}"${dis}></div>
          <div class="field"><label>Franchise (€)</label><input name="franchise" type="number" min="0" step="any" value="${esc(suivi.franchise)}"${dis}></div>
          ${editable ? '<div><button type="submit" class="btn primary">Enregistrer le suivi</button></div>' : ''}
        </form>
      </section>`;
  }

  function saveSuivi(form, id) {
    const s = byId(id);
    const f = new FormData(form);
    const avant = s.statut;
    s.suivi = { numAssureur: f.get('numAssureur'), responsabilite: f.get('responsabilite'), garage: f.get('garage'), montant: f.get('montant'), franchise: f.get('franchise') };
    s.statut = f.get('statut');
    if (avant !== s.statut) {
      log(s, `Statut : ${avant} → ${s.statut}`);
      const v = WF.findById('vehicules', s.vehiculeId);
      if (v && s.statut === 'En réparation' && v.statut !== 'Atelier') { v.statut = 'Atelier'; log(s, `Véhicule ${v.immat} passé en « Atelier »`); }
    } else {
      log(s, 'Suivi mis à jour');
    }
    if (persist(s)) WF.render();
  }

  // ---------- Impression / PDF ----------
  function print(id) {
    const s = byId(id);
    const area = $('#print-area');
    area.innerHTML = `
      <h1>Déclaration de sinistre ${esc(s.ref)}</h1>
      <p>Statut : ${esc(s.statut)} · Édité le ${new Date().toLocaleString('fr-FR')}</p>
      <h2>Informations</h2>
      <p>Date : ${fmtDateTime(s.dateHeure)}<br>Lieu : ${esc(s.adresse)} ${s.lat ? `(GPS ${s.lat.toFixed(5)}, ${s.lng.toFixed(5)})` : ''}<br>
      Véhicule : ${esc(vehiculeName(s.vehiculeId))}<br>Chauffeur : ${esc(chauffeurName(s.chauffeurId))}<br>
      Blessés : ${s.blesses === 'oui' ? 'oui' : 'non'}<br>
      Déclaré par : ${esc(s.declarePar.type === 'chauffeur' ? 'le chauffeur' : s.declarePar.nom + ' pour le compte du chauffeur' + (s.motif ? ' – motif : ' + s.motif : ''))}</p>
      <h2>Tiers</h2>
      <p>${s.sansTiers ? 'Aucun' : esc([s.tiers.nom, s.tiers.telephone, s.tiers.immat, s.tiers.marque, s.tiers.assureur, s.tiers.police].filter(Boolean).join(' · ') || 'Non renseigné')}</p>
      <h2>Circonstances</h2>${circHtml(s)}
      <p>Points de choc : ${esc(s.chocs.join(', ') || '—')}</p>
      ${s.croquis && s.croquis.png ? `<h2>Croquis</h2><img src="${s.croquis.png}" style="max-width:100%">` : ''}
      ${s.observations ? `<h2>Observations</h2><p class="pre">${esc(s.observations)}</p>` : ''}
      ${s.signature ? `<h2>Signature</h2><img src="${s.signature.png}" style="height:80px"><p>${esc(s.signature.nom)} – ${fmtDateTime(s.signature.date)}</p>` : ''}
      ${s.photos.length ? `<h2>Photos</h2><div class="print-photos">${s.photos.map((p) => `<figure><img src="${p.data}"><figcaption>${esc(p.cat)}</figcaption></figure>`).join('')}</div>` : ''}
      <p class="meta">Document interne. En cas de différence, le constat amiable signé par les deux conducteurs fait foi.</p>`;
    window.print();
  }

  // ---------- Visionneuse photo ----------
  function zoom(src) {
    let dlg = $('#lightbox');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'lightbox';
      dlg.innerHTML = '<img alt="Photo agrandie">';
      dlg.addEventListener('click', () => dlg.close());
      document.body.appendChild(dlg);
    }
    dlg.querySelector('img').src = src;
    dlg.showModal();
  }

  // ---------- Événements ----------
  document.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) { location.hash = go.dataset.go; return; }

    const sk = e.target.closest('[data-sk]');
    if (sk && sketch) {
      const a = sk.dataset.sk;
      if (a === 'add') sketch.add(sk.dataset.type);
      if (a === 'tool') {
        sketch.setTool(sk.dataset.tool);
        document.querySelectorAll('[data-sk="tool"]').forEach((b) => b.classList.toggle('current', b === sk));
      }
      if (a === 'rotate') sketch.rotate(Number(sk.dataset.deg));
      if (a === 'remove') sketch.remove();
      if (a === 'undo') sketch.undo();
      if (a === 'clear' && confirm('Effacer tout le croquis ?')) sketch.clear();
      if (a === 'add') document.querySelectorAll('[data-sk="tool"]').forEach((b) => b.classList.toggle('current', b.dataset.tool === 'move'));
      return;
    }

    const act = e.target.closest('[data-act]');
    if (!act) return;
    switch (act.dataset.act) {
      case 'goto': goto(Number(act.dataset.step)); break;
      case 'prev': goto(step - 1); break;
      case 'next': goto(step + 1); break;
      case 'later': saveLater(); break;
      case 'send': send(); break;
      case 'locate': locate(); break;
      case 'del-photo': draft.photos = draft.photos.filter((p) => p.id !== act.dataset.id); collect(); renderWizard(); break;
      case 'del-constat': collect(); draft.constat = null; renderWizard(); break;
      case 'resign': collect(); draft.signature = null; renderWizard(); break;
      case 'sign-clear': if (sign) sign.clear(); break;
      case 'choc': {
        const z = act.dataset.zone;
        draft.chocs = draft.chocs.includes(z) ? draft.chocs.filter((x) => x !== z) : draft.chocs.concat(z);
        act.classList.toggle('on'); act.setAttribute('aria-pressed', draft.chocs.includes(z));
        break;
      }
      case 'zoom': zoom(act.src); break;
      case 'print': print(act.dataset.id); break;
      default: break;
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-photo-cat]')) { collect(); addPhotos(t); return; }
    if (t.matches('[data-constat]')) { addConstat(t); return; }
    if (t.matches('[data-act="template"]') && sketch) { sketch.setTemplate(t.value); return; }
    if (t.matches('[data-bind="blesses"]') || t.matches('[data-bind="chauffeurId"]')) { collect(); renderWizard(); return; }
    if (t.matches('[data-bind="sansTiers"]')) { $('#tiers-fields').hidden = t.checked; }
  });

  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'suivi') return;
    e.preventDefault();
    saveSuivi(e.target, WF.route().param);
  });

  // Quitter l'assistant sans enregistrer abandonne le brouillon en mémoire.
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#declarer')) draft = null; });

  // ---------- Enregistrement des pages ----------
  WF.registerPage('chauffeur', { label: 'Espace chauffeur', roles: ['chauffeur'], nav: true, render: renderChauffeur });
  WF.registerPage('sinistres', {
    label: 'Sinistres', roles: ['parc', 'equipe'], nav: true, render: renderListe,
    count: () => {
      const n = list().filter((s) => s.statut === 'À compléter' || (AVANT_ASSUREUR.includes(s.statut) && deadline(s).days < 0)).length;
      return n ? { n, alert: true } : { n: list().length };
    },
  });
  WF.registerPage('declarer', { roles: ['parc', 'equipe', 'chauffeur'], render: openWizard, parent: () => (isManager() ? 'sinistres' : 'chauffeur') });
  WF.registerPage('sinistre', { roles: ['parc', 'equipe', 'chauffeur'], render: renderFiche, parent: () => (isManager() ? 'sinistres' : 'chauffeur') });

  WF.onDashboard(() => {
    const open = list().filter((s) => !['Clos'].includes(s.statut));
    const todo = list().filter((s) => s.statut === 'À compléter' || (AVANT_ASSUREUR.includes(s.statut) && deadline(s).days <= 2));
    return `
      <section class="card panel section">
        <h2>Sinistres en cours (${open.length})</h2>
        ${todo.length ? `<ul class="list">${todo.map((s) => `
          <li>
            ${statutBadge(s)}
            <span class="grow"><a href="#sinistre/${s.id}">${esc(s.ref)}</a> · ${esc(vehiculeName(s.vehiculeId))} · ${esc(chauffeurName(s.chauffeurId))}</span>
            ${deadlineBadge(s)}
          </li>`).join('')}</ul>` : '<p class="empty">Aucun sinistre urgent.</p>'}
        <p><a href="#sinistres">Voir tous les sinistres →</a></p>
      </section>`;
  });

  // ---------- Démonstration ----------
  WF.onDemo((data) => {
    const iso = (days, h) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 15, 0, 0); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
    const stamp = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d.toISOString(); };
    const y = new Date().getFullYear();
    data.sinistres.push(
      {
        id: 'sin1', ref: `S-${y}-0001`, statut: 'En réparation', createdAt: stamp(-12), dateHeure: iso(-12, 9),
        blesses: 'non', adresse: 'Rocade Est, sortie 6, Lyon', lat: 45.7302, lng: 4.9214, temoins: '',
        chauffeurId: 'c4', vehiculeId: 'v4', missionId: '', declarePar: { type: 'chauffeur', nom: 'Yacine Haddad' }, motif: '',
        sansTiers: false, tiers: { nom: 'L. Moreau', immat: 'GA-221-XB', marque: 'Peugeot 308', assureur: 'MAIF', police: '123456789' },
        circA: [], circB: [7], chocs: ['Arrière'], croquis: null, photos: [], constat: null,
        observations: 'Arrêté au feu, percuté à l’arrière par le véhicule B.', signature: null,
        suivi: { numAssureur: 'SIN-88412', responsabilite: '0 %', garage: 'Garage Poids Lourds Est', montant: '1850', franchise: '0' },
        journal: [{ date: stamp(-12), qui: 'Yacine Haddad', action: 'Déclaration envoyée par le chauffeur' }, { date: stamp(-10), qui: 'Chef de parc', action: 'Statut : Déclaré → Transmis assureur' }, { date: stamp(-6), qui: 'Chef de parc', action: 'Statut : Transmis assureur → En réparation' }],
      },
      {
        id: 'sin2', ref: `S-${y}-0002`, statut: 'À compléter', createdAt: stamp(-1), dateHeure: iso(-1, 16),
        blesses: 'oui', adresse: 'N7, Saint-Rambert-d’Albon', lat: null, lng: null, temoins: '',
        chauffeurId: 'c1', vehiculeId: 'v1', missionId: '', declarePar: { type: 'chauffeur', nom: 'Karim Benali' }, motif: '',
        sansTiers: false, tiers: {}, circA: [], circB: [], chocs: ['Avant droit'], croquis: null, photos: [], constat: null,
        observations: '', signature: null, suivi: {},
        journal: [{ date: stamp(-1), qui: 'Karim Benali', action: 'Déclaration commencée, à compléter' }],
      },
    );
  });
})();
