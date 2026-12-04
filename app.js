/* =====================================================================
   Équipe TikTok : carrousels à poster et stats des comptes, pour chaque membre.
   - Connexion Supabase (mêmes comptes que Prepa01, même domaine : la session est partagée).
   - Un membre entre une fois son code d'équipe (rpc tk_rejoindre) ; il voit ensuite les carrousels
     et les stats de ses comptes TikTok, plus les stats d'ensemble.
   - Le PC du propriétaire envoie carrousels et stats (equipe_site.py). Le bouton « Actualiser » (et une tâche
     GitHub toutes les heures) lance la fonction Supabase tk-actualiser : vues, likes, abonnés et installs relus
     en ligne, PC éteint ; fusion() les mêle aux données du PC.
   ===================================================================== */
(function () {
  'use strict';
  const C = window.TK_CONFIG;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const fmt = n => n == null || n === '' || Number.isNaN(+n) ? '–' : Math.round(+n).toLocaleString('fr-FR');
  const pct = v => v == null || v === '' || Number.isNaN(+v) ? '–' : (Math.round(+v * 10) / 10).toLocaleString('fr-FR') + ' %';
  const short = n => n >= 1e6 ? (Math.round(n / 1e5) / 10).toLocaleString('fr-FR') + ' M' : n >= 1e4 ? Math.round(n / 1e3) + ' k' : n >= 1e3 ? (Math.round(n / 100) / 10).toLocaleString('fr-FR') + ' k' : String(Math.round(n));
  const isoD = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const today = () => isoD(new Date());
  const addD = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return isoD(d); };
  const dShort = iso => new Date(iso + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
  const dLab = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7);
  const dDay = iso => iso === today() ? "Aujourd'hui" : iso === addD(today(), 1) ? 'Demain' : iso === addD(today(), -1) ? 'Hier' : dShort(iso);
  const hm = s => (s || '').replace(':', 'h');
  const median = a => { const b = a.filter(x => x != null && !Number.isNaN(+x)).map(Number).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } } };
  const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canShareFiles = (() => { try { return !!navigator.canShare && navigator.canShare({ files: [new File([new Blob(['x'], { type: 'image/png' })], 'x.png', { type: 'image/png' })] }); } catch (e) { return false; } })();
  const ICON = {
    dl: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
    share: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M6 12v7a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-7"/></svg>',
    check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  };

  let sb = null;
  const S = { user: null, moi: null, comptes: [], cars: [], stats: {}, sel: store.get('tk.sel', 'tous'), tab: 'poster', focus: null, open: null, span: +store.get('tk.span', 30) || 30, busy: 0 };

  /* ---------- Thème (même réglage que Prepa01) ---------- */
  const TH = {
    sun: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    moon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    auto: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>'
  };
  const THKEY = 'qcm-maths-theme', themeBtn = $('themeBtn');
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t;
    themeBtn.innerHTML = TH[t === 'auto' ? 'auto' : t === 'light' ? 'sun' : 'moon']; themeBtn.dataset.mode = t;
    themeBtn.title = 'Thème : ' + ({ auto: 'automatique', light: 'clair', dark: 'sombre' })[t];
  }
  applyTheme(store.get(THKEY, 'auto'));
  themeBtn.addEventListener('click', () => { const nx = ({ auto: 'light', light: 'dark', dark: 'auto' })[themeBtn.dataset.mode]; store.set(THKEY, nx); applyTheme(nx); if (S.moi) renderTab(); });

  /* ---------- Petits outils ---------- */
  let toastT = 0;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, Math.max(2600, msg.length * 55)); }
  async function copy(text, what) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (x) { /* ignore */ } ta.remove(); }
    toast(what + ' copié' + (what.endsWith('e') ? 'e' : '') + ' ✓');
  }
  function show(id) { ['vLoad', 'vLogin', 'vCode', 'vApp'].forEach(v => { $(v).hidden = v !== id; }); }
  const accOf = id => S.comptes.find(c => c.id === id) || { id, court: (id || '').toUpperCase(), nom: id };
  const col = id => `var(--c-${['fr', 'en', 'es', 'it', 'de'].includes(id) ? id : 'fr'})`;
  const dot = id => `<span class="dot" style="background:${col(id)}" aria-hidden="true"></span>`;
  const mine = () => S.comptes.filter(c => (S.moi.comptes || []).includes(c.id));
  const multi = () => mine().length > 1;
  const selAccs = () => S.sel === 'tous' || !multi() ? mine().map(c => c.id) : [S.sel];
  function parseLocal(s) { if (!s) return null; const d = new Date(String(s).replace(' ', 'T')); return Number.isNaN(+d) ? null : d; }
  function ago(d) {
    const m = Math.round((Date.now() - d) / 60000);
    if (m < 1) return "à l'instant"; if (m < 60) return `il y a ${m} min`;
    const h = Math.round(m / 60); if (h < 24) return `il y a ${h} h`;
    return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  /* ---------- URL signées des images (bucket privé) ---------- */
  const urls = new Map();
  async function sign(paths) {
    const now = Date.now(), need = [...new Set(paths)].filter(p => !urls.has(p) || urls.get(p).exp < now + 600000);
    for (let i = 0; i < need.length; i += 100) {
      const { data, error } = await sb.storage.from(C.bucket).createSignedUrls(need.slice(i, i + 100), 6 * 3600);
      if (error) throw error;
      (data || []).forEach(d => { if (d.signedUrl) urls.set(d.path, { url: d.signedUrl, exp: now + 6 * 3600 * 1000 }); });
    }
  }
  const url = p => (urls.get(p) || {}).url || '';
  const prev = (car, i = 0) => car.slides && car.slides[i] ? `${car.cle}/${car.slides[i].a}` : '';
  const orig = (car, i = 0) => car.slides && car.slides[i] ? `${car.cle}/${car.slides[i].f}` : '';

  /* ---------- Connexion ---------- */
  document.querySelectorAll('#vLogin [data-mode]').forEach(b => b.addEventListener('click', () => {
    const up = b.dataset.mode === 'up';
    document.querySelectorAll('#vLogin [data-mode]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    $('fIn').hidden = up; $('fUp').hidden = !up; $('loginMsg').textContent = '';
  }));
  const loginMsg = (t, cls) => { const m = $('loginMsg'); m.textContent = t; m.className = 'msg' + (cls ? ' ' + cls : ''); };
  const authErr = e => {
    const m = (e && e.message) || String(e);
    if (/invalid login/i.test(m)) return 'E-mail ou mot de passe incorrect.';
    if (/already registered|already been registered/i.test(m)) return 'Cet e-mail a déjà un compte : connecte-toi.';
    if (/password/i.test(m) && /6/.test(m)) return 'Mot de passe trop court (6 caractères minimum).';
    if (/rate limit/i.test(m)) return 'Trop d’essais, réessaie dans quelques minutes.';
    return m;
  };
  $('fIn').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button'); b.disabled = true; loginMsg('Connexion…');
    try { const { data, error } = await sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.pw.value }); if (error) throw error; S.user = data.user; await route(); }
    catch (x) { loginMsg(authErr(x), 'err'); } finally { b.disabled = false; }
  });
  $('fUp').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button'); b.disabled = true; loginMsg('Création du compte…');
    try {
      const { data, error } = await sb.auth.signUp({ email: f.email.value.trim(), password: f.pw.value, options: { data: { pseudo: f.pseudo.value.trim() } } });
      if (error) throw error;
      if (!data.session) { loginMsg('Compte créé : ouvre le lien reçu par e-mail pour le confirmer, puis connecte-toi.', 'ok'); return; }
      S.user = data.user; await route();
    } catch (x) { loginMsg(authErr(x), 'err'); } finally { b.disabled = false; }
  });
  $('forgot').addEventListener('click', async () => {
    const email = ($('fIn').email.value || $('fUp').email.value).trim();
    if (!email) { loginMsg('Écris ton e-mail dans le champ, puis clique sur « Mot de passe oublié ».', 'err'); return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: C.resetUrl });
    loginMsg(error ? authErr(error) : 'E-mail envoyé : le lien ouvre Prepa01, où tu choisis un nouveau mot de passe, puis reviens ici.', error ? 'err' : 'ok');
  });

  /* ---------- Code d'équipe ---------- */
  $('fCode').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, b = f.querySelector('button'), m = $('codeMsg'); b.disabled = true; m.className = 'msg'; m.textContent = 'Vérification…';
    try {
      const { error } = await sb.rpc('tk_rejoindre', { p_code: f.code.value.trim() });
      if (error) throw error;
      f.code.value = ''; m.textContent = ''; await route();
    } catch (x) { m.className = 'msg err'; m.textContent = /inconnu|désactivé/i.test(x.message || '') ? 'Code inconnu : vérifie-le (lettres et chiffres, avec le tiret).' : (x.message || String(x)); }
    finally { b.disabled = false; }
  });
  $('codeCancel').addEventListener('click', () => route());

  /* ---------- Menu du compte ---------- */
  $('meBtn').addEventListener('click', e => { e.stopPropagation(); const o = $('meMenu').hidden; $('meMenu').hidden = !o; $('meBtn').setAttribute('aria-expanded', String(o)); });
  document.addEventListener('click', e => { if (!e.target.closest('#me')) { $('meMenu').hidden = true; $('meBtn').setAttribute('aria-expanded', 'false'); } });
  $('meMenu').addEventListener('click', async e => {
    const a = e.target.closest('[data-act]'); if (!a) return; $('meMenu').hidden = true;
    if (a.dataset.act === 'out') { await sb.auth.signOut(); S.user = null; S.moi = null; route(); }
    if (a.dataset.act === 'code') { show('vCode'); $('codeBack').hidden = false; }
  });

  /* ---------- Démarrage ---------- */
  async function boot() {
    if (!window.supabase || !C) { $('vLoad').innerHTML = '<p class="msg err">Le site n’a pas pu se charger (connexion internet ?). Recharge la page.</p>'; return; }
    sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey);
    const { data } = await sb.auth.getSession();
    S.user = data && data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((ev, session) => {
      if (ev === 'SIGNED_OUT' && S.user) { S.user = null; S.moi = null; route(); }
      else if (session && !S.user) { S.user = session.user; route(); }
    });
    route();
  }
  async function route() {
    $('me').hidden = !S.user; $('refreshBtn').hidden = true;
    if (!S.user) { $('majChip').textContent = ''; show('vLogin'); return; }
    const { data, error } = await sb.rpc('tk_moi');
    if (error) { show('vLoad'); $('vLoad').innerHTML = `<div class="empty"><b>Le site n’est pas encore prêt</b>${esc(error.message)}</div>`; return; }
    S.moi = data || { comptes: [] };
    $('meName').textContent = S.moi.pseudo || S.user.email;
    $('meInfo').textContent = (S.moi.admin ? 'Admin · ' : '') + (S.user.email || '');
    if (!(S.moi.comptes || []).length) { $('codeBack').hidden = true; show('vCode'); return; }
    show('vApp');
    try { await load(); } catch (x) { $('tPoster').innerHTML = `<div class="empty"><b>Chargement impossible</b>${esc(x.message || x)}</div>`; return; }
    renderNav(); renderTab();
  }

  async function load(quiet) {
    const [c, k, s] = await Promise.all([
      quiet && S.comptes.length ? { data: S.comptes } : sb.from('tk_comptes').select('*').order('ordre'),
      sb.from('tk_carrousels').select('*'),
      sb.from('tk_stats').select('id,data,maj'),
    ]);
    const err = c.error || k.error || s.error; if (err) throw err;
    S.comptes = c.data || []; S.cars = k.data || [];
    S.stats = {}; (s.data || []).forEach(r => { S.stats[r.id] = Object.assign({}, r.data, { maj: r.maj }); });
    fusion();
    if (S.sel !== 'tous' && !mine().some(a => a.id === S.sel)) S.sel = 'tous';
    const covers = S.cars.flatMap(car => (car.slides || []).map((_, i) => prev(car, i)));
    await sign(covers);
    majChip();
  }
  // Relevé en ligne (fonction tk-actualiser, sans le PC) : lignes « direct » et « direct:<compte> ».
  // On le mêle aux données du PC sans jamais écraser ce que seul le PC sait (vues exactes d'un jour donné par
  // TikTok Studio, finition, rétention) : compteurs publics plus grands = plus récents, jours manquants = estimés.
  function fusion() {
    const D = S.stats.direct;
    if (!D) return;
    const G = S.stats.global || (S.stats.global = { jours: [], posts: [], installs: null });
    G.jours = G.jours || []; G.posts = G.posts || [];
    const byDay = {}; G.jours.forEach(j => { byDay[j.jour] = j; });
    const jourD = (D.at || '').slice(0, 10), basePC = Object.assign({}, byDay[jourD] && byDay[jourD].vues);
    Object.entries(D.jours || {}).forEach(([d, vs]) => {
      let j = byDay[d]; if (!j) { j = byDay[d] = { jour: d, vues: {}, estime: {} }; G.jours.push(j); }
      j.vues = j.vues || {}; j.estime = j.estime || {};
      Object.entries(vs).forEach(([c, v]) => {
        if (j.vues[c] != null && !j.estime[c]) return;               // jour exact donné par TikTok : on garde
        if (j.vues[c] == null || v > j.vues[c]) { j.vues[c] = v; j.estime[c] = true; }
      });
    });
    G.jours.sort((a, b) => (a.jour < b.jour ? -1 : 1));
    const gp = {}; G.posts.forEach(p => { gp[p.id] = p; });
    // Jour en cours : le PC a envoyé un total partiel du jour (jour TikTok = date UTC). Si son envoi et le relevé
    // en ligne tombent le même jour, on ajoute ce que ses posts ont gagné depuis (et les posts sortis après lui).
    const gain = {};
    if (jourD && G.maj && new Date(G.maj).toISOString().slice(0, 10) === jourD && Date.parse(D.at) > Date.parse(G.maj)) {
      (D.posts || []).forEach(p => {
        const g = gp[p.id], avant = g ? g.vues : (parseLocal(p.poste_le) || 0) < Date.parse(G.maj) ? null : 0;
        if (avant == null || p.vues == null || p.vues <= avant) return;
        gain[p.compte] = (gain[p.compte] || 0) + p.vues - avant;
      });
      const j = byDay[jourD];
      if (j && j.vues) Object.entries(gain).forEach(([c, g]) => {
        if (basePC[c] == null || basePC[c] + g <= j.vues[c]) return;
        j.vues[c] = basePC[c] + g; j.estime = j.estime || {}; j.estime[c] = true;
      });
    }
    (D.posts || []).forEach(p => {
      const g = gp[p.id];
      if (!g) G.posts.push({ id: p.id, compte: p.compte, poste_le: p.poste_le, vues: p.vues, completion: null, description: p.description, nom: null });
      else if (p.vues != null && (g.vues == null || p.vues > g.vues)) { if (g.vues_pc == null) g.vues_pc = g.vues; g.vues = p.vues; }
    });
    // À poster : vues des carrousels postés. Le PC relie un carrousel à son post par l'heure de publication ;
    // s'il ne l'a pas encore fait (« C'est posté » cliqué, PC éteint), on prend le post du compte le plus proche
    // du clic (6 h avant à 1 h après) qu'aucun autre carrousel n'a déjà.
    const parHeure = {}, pris = new Set();
    G.posts.forEach(p => { parHeure[p.compte + ' ' + p.poste_le] = p; });
    (S.cars || []).forEach(car => {
      const p = car.poste && parHeure[car.compte + ' ' + car.poste.poste_le];
      if (!p) return;
      pris.add(p.id);
      if (p.vues != null && (car.poste.vues == null || p.vues > car.poste.vues)) car.poste = Object.assign({}, car.poste, { vues: p.vues, vues_pc: car.poste.vues });
    });
    (S.cars || []).filter(car => car.etat !== 'poste' && car.marque_poste && !car.poste).forEach(car => {
      const m = Date.parse(car.marque_poste), ecart = p => Math.abs(m - (parseLocal(p.poste_le) || 0));
      const p = G.posts.filter(p => p.compte === car.compte && !pris.has(p.id) && parseLocal(p.poste_le)
        && +parseLocal(p.poste_le) <= m + 36e5 && +parseLocal(p.poste_le) >= m - 6 * 36e5).sort((a, b) => ecart(a) - ecart(b))[0];
      if (p) { pris.add(p.id); car.direct = { poste_le: p.poste_le, vues: p.vues }; }
    });
    if (D.installs && (!G.installs || (D.installs.maj || '') > (G.installs.maj || ''))) G.installs = D.installs;
    Object.keys(S.stats).filter(k => k.startsWith('direct:')).forEach(k => {
      const c = k.slice(7), X = S.stats[k];
      const st = S.stats['compte:' + c] || (S.stats['compte:' + c] = { jours: {}, estimes: {}, posts: [], abonnes: [] });
      st.jours = st.jours || {}; st.estimes = st.estimes || {}; st.posts = st.posts || []; st.abonnes = st.abonnes || [];
      Object.entries(D.jours || {}).forEach(([d, vs]) => {
        if (vs[c] != null && st.jours[d] == null && (st.estimes[d] == null || vs[c] > st.estimes[d])) st.estimes[d] = vs[c];
      });
      const bj = byDay[jourD];   // même total du jour en cours que le graphique d'ensemble
      if (gain[c] && bj && bj.vues && bj.vues[c] != null && st.jours[jourD] == null && (st.estimes[jourD] == null || bj.vues[c] > st.estimes[jourD])) st.estimes[jourD] = bj.vues[c];
      if (X.abonnes != null && X.at) {
        const d = X.at.slice(0, 10), last = st.abonnes[st.abonnes.length - 1];
        if (last && last[0] === d) last[1] = X.abonnes; else if (!last || last[0] < d) st.abonnes.push([d, X.abonnes]);
      }
      const sp = {}; st.posts.forEach(p => { sp[p.id] = p; });
      (X.posts || []).forEach(p => {
        const h = X.at ? Math.round((Date.parse(X.at) - (parseLocal(p.poste_le) || 0)) / 36e5) : null;
        let o = sp[p.id];
        if (!o) { o = { id: p.id, nom: null, poste_le: p.poste_le, completion: null, description: p.description, heures: [] }; st.posts.push(o); }
        else if (o.vues != null && p.vues != null && p.vues < o.vues) return;  // le PC a plus récent
        if (o.vues != null && p.vues != null && p.vues > o.vues && o.vues_pc == null) o.vues_pc = o.vues;
        ['vues', 'likes', 'favoris', 'partages', 'commentaires'].forEach(f => { if (p[f] != null) o[f] = p[f]; });
        if (h != null && h >= 1 && h <= 72 && p.vues != null) {
          o.heures = (o.heures || []).slice();
          const lastH = o.heures.length ? o.heures[o.heures.length - 1][0] : 0;
          if (h > lastH) o.heures.push([h, p.vues]);
        }
      });
      st.posts.sort((a, b) => ((a.poste_le || '') < (b.poste_le || '') ? 1 : -1));
    });
  }
  function majChip() {
    const pc = [...S.cars.map(c => c.maj), ...Object.entries(S.stats).filter(([k]) => !k.startsWith('direct')).map(([, s]) => s.maj)]
      .filter(Boolean).map(x => new Date(x)).sort((a, b) => b - a)[0];
    const web = S.stats.direct && S.stats.direct.maj ? new Date(S.stats.direct.maj) : null;
    const t = [pc, web].filter(Boolean).sort((a, b) => b - a)[0];
    const el = $('majChip');
    $('refreshBtn').hidden = !S.moi || $('vApp').hidden;
    if (!t) { el.textContent = ''; return; }
    el.textContent = 'Mis à jour ' + ago(t);
    el.className = 'sync ' + (Date.now() - t > 6 * 3600 * 1000 ? 'old' : 'ok');
    el.title = (pc ? 'Dernier envoi du PC : ' + pc.toLocaleString('fr-FR') : 'Rien reçu du PC') +
      (web ? '\nDernier relevé en ligne (vues, likes, abonnés, installs) : ' + web.toLocaleString('fr-FR') : '');
  }
  // Bouton « Actualiser » : relevé en ligne tout de suite (vues, likes, abonnés, installs), PC allumé ou pas
  $('refreshBtn').addEventListener('click', async () => {
    const b = $('refreshBtn');
    if (b.disabled) return;
    b.disabled = true; b.classList.add('spin');
    try {
      const { data, error } = await sb.functions.invoke('tk-actualiser', { body: {} });
      if (error) {
        let m = error.message || String(error);
        try { const j = await error.context.json(); if (j && j.error) m = j.error; } catch (e) { /* pas de détail */ }
        throw new Error(m);
      }
      await load(true); renderNav(); renderTab(true);
      if (data && data.deja) {
        const s = Math.max(0, Math.round((Date.now() - Date.parse(data.maj)) / 1000));
        toast(`Déjà à jour : relevé fait il y a ${s < 60 ? s + ' s' : Math.round(s / 60) + ' min'} (réessaie dans ${data.attendre_s} s pour un nouveau)`);
      } else if (data && data.comptes_ok != null && data.comptes_ok < data.comptes) {
        toast(`Stats actualisées (${data.comptes_ok}/${data.comptes} comptes : TikTok a bloqué les autres, réessaie dans 1 min)`);
      } else toast(`Stats actualisées : ${data && data.posts != null ? data.posts + ' posts relevés' : 'ok'}`);
    } catch (x) {
      toast('Actualisation impossible : ' + (x.message || x));
    } finally {
      b.disabled = false; b.classList.remove('spin');
    }
  });
  // rafraîchit en silence toutes les minutes (pas pendant un téléchargement ni la visionneuse)
  setInterval(async () => {
    if (document.hidden || !S.moi || !(S.moi.comptes || []).length || S.busy || !$('viewer').hidden || $('vApp').hidden) return;
    try { await load(true); renderNav(); renderTab(true); } catch (e) { /* réseau : on réessaiera */ }
  }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.moi && !$('vApp').hidden && !S.busy) load(true).then(() => { renderNav(); renderTab(true); }).catch(() => {}); });

  /* ---------- Navigation ---------- */
  function renderNav() {
    const m = mine(), sel = $('accSel');
    sel.hidden = m.length < 2;
    const opts = (S.tab === 'compte' ? [] : [{ id: 'tous', court: 'Tous' }]).concat(m);
    const cur = S.tab === 'compte' && S.sel === 'tous' ? (m[0] || {}).id : S.sel;
    sel.innerHTML = opts.map(a => `<button type="button" data-acc="${esc(a.id)}" aria-pressed="${a.id === cur}">${a.id !== 'tous' ? dot(a.id) : ''}${esc(a.court)}</button>`).join('');
    $('tabPlan').hidden = m.length < 2;
    document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
    const n = S.cars.filter(c => selAccs().includes(c.compte) && c.etat === 'pret' && !c.marque_poste && c.date_prevue === today()).length;
    $('nPoster').hidden = !n; $('nPoster').textContent = n;
  }
  $('accSel').addEventListener('click', e => { const b = e.target.closest('[data-acc]'); if (!b) return; S.sel = b.dataset.acc; store.set('tk.sel', S.sel); S.focus = null; S.open = null; renderNav(); renderTab(); });
  document.querySelector('.htabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (!b) return; S.tab = b.dataset.tab; renderNav(); renderTab(); window.scrollTo(0, 0); });
  function renderTab(quiet) {
    const tabs = { poster: 'tPoster', compte: 'tCompte', ens: 'tEns', plan: 'tPlan' };
    Object.entries(tabs).forEach(([k, id]) => { $(id).hidden = k !== S.tab; });
    const y = window.scrollY;
    if (S.tab === 'poster') renderPoster();
    if (S.tab === 'compte') renderCompte();
    if (S.tab === 'ens') renderEns();
    if (S.tab === 'plan') renderPlan();
    if (quiet) window.scrollTo(0, y);
  }
  let rz = 0;
  window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (S.moi && !$('vApp').hidden && S.tab !== 'poster') renderTab(true); }, 200); });

  /* =====================================================================
     À poster
     ===================================================================== */
  const isPosted = c => c.etat === 'poste' || !!c.marque_poste;
  function groups() {
    const accs = selAccs(), cs = S.cars.filter(c => accs.includes(c.compte));
    const key = c => (c.date_prevue || '9999') + ' ' + (c.heure_prevue || '') + ' ' + c.compte;
    return {
      prevus: cs.filter(c => !isPosted(c) && c.date_prevue).sort((a, b) => key(a).localeCompare(key(b))),
      reserve: cs.filter(c => !isPosted(c) && !c.date_prevue).sort((a, b) => (b.rate ? 1 : 0) - (a.rate ? 1 : 0) || a.compte.localeCompare(b.compte) || a.num - b.num),
      postes: cs.filter(isPosted).sort((a, b) => String((b.poste && b.poste.poste_le) || b.marque_poste || '').localeCompare(String((a.poste && a.poste.poste_le) || a.marque_poste || ''))),
    };
  }
  function when(c) {
    if (c.etat === 'poste') {
      const p = c.poste || {}, d = parseLocal(p.poste_le);
      return { cls: 'done', txt: 'Posté ' + (d ? dDay(isoD(d)).toLowerCase() + ' à ' + hm(p.poste_le.slice(11, 16)) : '') + (p.vues != null ? ' · ' + fmt(p.vues) + ' vues' : '') };
    }
    if (c.marque_poste && c.direct) {
      const d = parseLocal(c.direct.poste_le);
      return { cls: 'done', txt: 'Posté ' + (d ? dDay(isoD(d)).toLowerCase() + ' à ' + hm(c.direct.poste_le.slice(11, 16)) : '') + (c.direct.vues != null ? ' · ' + fmt(c.direct.vues) + ' vues' : '') };
    }
    if (c.marque_poste) return { cls: 'done', txt: 'Marqué posté · stats au prochain relevé' };
    if (c.date_prevue) {
      const late = c.date_prevue < today() || (c.date_prevue === today() && c.heure_prevue && c.heure_prevue < new Date().toTimeString().slice(0, 5));
      return { cls: late ? 'late' : 'soon', txt: dDay(c.date_prevue) + ' · ' + hm(c.heure_prevue) + (late ? ' · en retard' : '') };
    }
    if (c.rate) return { cls: 'late', txt: 'Pas posté ' + dDay(c.rate.slice(0, 10)).toLowerCase() + ' à ' + hm(c.rate.slice(11, 16)) };
    return { cls: '', txt: 'En réserve, pas encore placé' };
  }
  function card(c) {
    const w = when(c);
    return `<button type="button" class="card${S.focus === c.cle ? ' sel' : ''}" data-car="${esc(c.cle)}">
      <span class="im"><img src="${esc(url(prev(c)))}" alt="" loading="lazy"></span>
      <span class="t">${multi() ? dot(c.compte) : ''}${esc(c.nom)}</span>
      <span class="w ${w.cls}">${esc(w.txt)}</span>
      <span class="d">${esc(c.titre || '')}</span></button>`;
  }
  function renderPoster() {
    const el = $('tPoster'), g = groups();
    const all = [...g.prevus, ...g.reserve, ...g.postes];
    let f = all.find(c => c.cle === S.focus);
    if (!f) { f = g.prevus.find(c => c.date_prevue >= today()) || g.prevus[0] || g.reserve[0] || null; S.focus = f ? f.cle : null; }
    const accs = selAccs().map(accOf);
    const head = accs.length === 1 ? `<p class="eyebrow">${esc(accs[0].nom)} · ${esc(accs[0].court)}</p>` : '<p class="eyebrow">Tous tes comptes</p>';
    let html = head;
    if (!f) {
      html += `<h1>Rien à poster pour l’instant</h1><div class="empty"><b>Pas de carrousel prêt</b>Dès qu’un nouveau carrousel est fabriqué, il apparaît ici tout seul, avec son jour et son heure.</div>`;
    } else {
      html += `<h1>${f.etat === 'poste' || f.marque_poste ? esc(f.nom) + ' est en ligne' : f.date_prevue ? esc(dDay(f.date_prevue)) + ' à ' + esc(hm(f.heure_prevue)) + ' : ' + esc(f.nom) : 'En réserve : ' + esc(f.nom)}</h1>` + hero(f);
    }
    const sec = (t, list, sub) => list.length ? `<div class="sec-head"><h2 class="sec">${t}</h2><span class="count">${list.length}</span></div>${sub ? `<p class="sec-sub">${sub}</p>` : ''}<div class="cards">${list.map(card).join('')}</div>` : '';
    html += sec('Prévus', g.prevus.filter(c => c !== f || g.prevus.length > 1), '');
    html += sec('En réserve', g.reserve, 'Prêts, mais pas encore placés dans le planning : à poster si un créneau se libère.');
    html += sec('Postés récemment', g.postes, '');
    el.innerHTML = html;
    if (f) {
      wireHero(f);
      // la couverture en grand : l'original (les aperçus font 360 px de large)
      if (!url(orig(f))) sign([orig(f)]).then(() => { const im = document.querySelector('#tPoster .hero .cover img'); if (im && S.focus === f.cle) im.src = url(orig(f)); }).catch(() => {});
    }
  }
  $('tPoster').addEventListener('click', e => {
    const c = e.target.closest('[data-car]');
    if (c) { S.focus = c.dataset.car; renderPoster(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });

  const files = new Map();   // cle -> File[] déjà téléchargés (pour Partager sans retélécharger)
  function hero(c) {
    const w = when(c), n = (c.slides || []).length, acc = accOf(c.compte), posted = isPosted(c);
    const shareFirst = IOS && canShareFiles, ready = files.has(c.cle);
    const prim = shareFirst
      ? (ready ? `<button type="button" class="btn btn-primary" data-do="share">${ICON.share}Enregistrer les ${n} images dans Photos</button>` : `<button type="button" class="btn btn-primary" data-do="prep">${ICON.dl}Préparer les ${n} images</button>`)
      : `<button type="button" class="btn btn-primary" data-do="dl">${ICON.dl}Télécharger les ${n} images</button>`;
    const sec = !shareFirst && canShareFiles ? `<button type="button" class="btn" data-do="${ready ? 'share' : 'prep'}">${ICON.share}${ready ? 'Partager…' : 'Préparer pour partager'}</button>` : '';
    const mark = c.etat === 'poste' ? '' : `<button type="button" class="btn ${c.marque_poste ? 'btn-good' : ''}" data-do="mark">${ICON.check}${c.marque_poste ? 'Marqué posté' : 'C’est posté'}</button>`;
    const titre = c.titre || '';
    const p = c.poste || {};
    return `<article class="hero">
      <div class="cover" data-do="view" role="button" tabindex="0" aria-label="Voir les ${n} slides"><img src="${esc(url(orig(c)) || url(prev(c)))}" alt="Couverture de ${esc(c.nom)}"><span class="n">${n} slides</span></div>
      <div class="hero-body">
        <div class="chips">${multi() ? `<span class="chip">${dot(c.compte)}${esc(acc.court)} · ${esc(acc.nom)}</span>` : ''}<span class="chip ${w.cls === 'soon' ? 'when' : w.cls === 'late' ? 'late' : w.cls === 'done' ? 'done' : ''}">${esc(w.txt)}</span>${c.telecharge ? `<span class="chip">Téléchargé ${esc(ago(new Date(c.telecharge)))}</span>` : ''}</div>
        <h2>${esc(c.nom)}</h2>
        ${c.etat === 'poste' && p.vues != null ? `<p class="facts"><span><b>${fmt(p.vues)}</b> vues</span><span${vieux(p) ? ` class="stale" title="Relevé par le PC quand le post avait ${fmt(p.vues_pc)} vues"` : ''}><b>${pct(p.completion)}</b> vont jusqu’au bout</span></p>` : c.direct && c.direct.vues != null ? `<p class="facts"><span><b>${fmt(c.direct.vues)}</b> vues</span><span>le reste au prochain relevé du PC</span></p>` : ''}
        <div class="actions">${posted && c.etat === 'poste' ? '' : prim}${posted && c.etat === 'poste' ? '' : sec}${mark}</div>
        <p class="progress" id="prog" role="status"></p>
        <div class="field"><div class="field-head"><b>Titre</b><span class="len">${[...titre].length}/90</span><span class="sp"></span><button type="button" class="mini" data-do="ctitre">Copier</button></div><p>${esc(titre)}</p></div>
        <div class="field"><div class="field-head"><b>Description</b><span class="sp"></span><button type="button" class="mini" data-do="cdesc">Copier</button></div><p>${esc(c.legende || '')}</p></div>
        <div class="strip" aria-label="Les slides">${(c.slides || []).map((s, i) => `<button type="button" data-view="${i}" aria-label="Slide ${i + 1}"><img src="${esc(url(prev(c, i)))}" alt="" loading="lazy"></button>`).join('')}</div>
        <details class="howto"${store.get('tk.howto', '') ? '' : ' open'}><summary>Comment poster</summary><ol>
          <li>${shareFirst ? 'Prépare puis enregistre les images : choisis « Enregistrer les images » dans le menu qui s’ouvre.' : 'Télécharge les images (le téléphone peut demander d’autoriser plusieurs téléchargements : accepte).'}</li>
          <li>Dans TikTok : <b>+</b> › <b>Photo</b>, sélectionne les ${n} images dans l’ordre, de 01 à ${String(n).padStart(2, '0')}.</li>
          <li>Colle le titre puis la description avec les boutons <b>Copier</b>.</li>
          <li>Choisis un son tendance proposé par TikTok. N’ajoute aucun texte par-dessus : tout est déjà placé hors des zones de l’interface.</li>
          <li>Une fois en ligne, poste toi-même un premier commentaire, puis appuie sur <b>C’est posté</b> ici.</li>
        </ol></details>
      </div></article>`;
  }
  function wireHero(c) {
    const box = document.querySelector('#tPoster .hero'); if (!box) return;
    box.querySelector('details.howto').addEventListener('toggle', ev => { if (!ev.target.open) store.set('tk.howto', '1'); });
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('.cover')) openViewer(c, 0); });
    box.addEventListener('click', async e => {
      const v = e.target.closest('[data-view]'); if (v) { openViewer(c, +v.dataset.view); return; }
      const a = e.target.closest('[data-do]'); if (!a) return;
      const act = a.dataset.do;
      if (act === 'view') openViewer(c, 0);
      if (act === 'ctitre') copy(c.titre || '', 'Titre');
      if (act === 'cdesc') copy(c.legende || '', 'Description');
      if (act === 'mark') {
        a.disabled = true;
        const { error } = await sb.rpc('tk_marquer', { p_cle: c.cle, p_poste: !c.marque_poste });
        if (error) { toast('Pas enregistré : ' + error.message); a.disabled = false; return; }
        c.marque_poste = c.marque_poste ? null : new Date().toISOString();
        toast(c.marque_poste ? 'Noté, merci ! Les stats arrivent au prochain relevé.' : 'Remis dans « à poster ».');
        renderNav(); renderPoster();
      }
      if (act === 'dl' || act === 'prep') {
        a.disabled = true;
        try {
          const fs = await fetchFiles(c);
          if (act === 'dl') {
            for (let i = 0; i < fs.length; i++) { saveFile(fs[i]); setProg(`Téléchargement ${i + 1}/${fs.length}…`); await new Promise(r => setTimeout(r, 450)); }
            setProg(`${fs.length} images téléchargées ✓ (dossier Téléchargements, visible dans la galerie)`);
            markDl(c);
          } else { renderPoster(); setProg('Images prêtes : appuie sur le bouton pour les enregistrer.'); }
        } catch (x) { setProg('Échec du téléchargement : ' + (x.message || x) + '. Réessaie.'); }
        finally { a.disabled = false; }
      }
      if (act === 'share') {
        const fs = files.get(c.cle); if (!fs) return;
        try { await navigator.share({ files: fs }); setProg('C’est fait ✓'); markDl(c); }
        catch (x) { if (x && x.name !== 'AbortError') setProg('Le partage a échoué : ' + (x.message || x)); }
      }
    });
  }
  function setProg(t) { const p = $('prog'); if (p) p.textContent = t; }
  async function fetchFiles(c) {
    if (files.has(c.cle)) return files.get(c.cle);
    S.busy++;
    try {
      const list = c.slides || [], out = new Array(list.length); let done = 0, next = 0;
      setProg(`Téléchargement 0/${list.length}…`);
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          const { data, error } = await sb.storage.from(C.bucket).download(`${c.cle}/${list[i].f}`);
          if (error) throw error;
          out[i] = new File([data], list[i].f, { type: 'image/png', lastModified: Date.now() + i });
          setProg(`Téléchargement ${++done}/${list.length}…`);
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      files.set(c.cle, out);
      return out;
    } finally { S.busy--; }
  }
  function saveFile(f) {
    const u = URL.createObjectURL(f), a = document.createElement('a');
    a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  function markDl(c) { sb.rpc('tk_telecharge', { p_cle: c.cle }).then(() => { c.telecharge = new Date().toISOString(); }, () => {}); }

  /* ---------- Visionneuse ---------- */
  const V = { car: null, i: 0 };
  async function openViewer(c, i) {
    V.car = c; V.i = i;
    $('vTitle').textContent = c.nom + ' · ' + (c.titre || '');
    $('vThumbs').innerHTML = (c.slides || []).map((s, k) => `<button type="button" data-k="${k}" aria-label="Slide ${k + 1}"><img src="${esc(url(prev(c, k)))}" alt=""></button>`).join('');
    $('viewer').hidden = false; document.body.style.overflow = 'hidden';
    vShow();
    try { await sign((c.slides || []).map((_, k) => orig(c, k))); vShow(); } catch (e) { /* les aperçus restent */ }
  }
  function vShow() {
    const c = V.car, n = (c.slides || []).length;
    $('vImg').src = url(orig(c, V.i)) || url(prev(c, V.i));
    $('vImg').alt = `Slide ${V.i + 1} sur ${n}`;
    $('vCount').textContent = `${V.i + 1} / ${n}`;
    document.querySelectorAll('#vThumbs button').forEach((b, k) => b.setAttribute('aria-current', String(k === V.i)));
    const cur = document.querySelector('#vThumbs [aria-current="true"]'); if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  const vGo = d => { const n = (V.car.slides || []).length; V.i = Math.max(0, Math.min(n - 1, V.i + d)); vShow(); };
  function vClose() { $('viewer').hidden = true; document.body.style.overflow = ''; }
  $('vClose').addEventListener('click', vClose);
  $('vPrev').addEventListener('click', () => vGo(-1));
  $('vNext').addEventListener('click', () => vGo(1));
  $('vThumbs').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) { V.i = +b.dataset.k; vShow(); } });
  $('viewer').addEventListener('click', e => { if (e.target === $('viewer') || e.target.classList.contains('stage')) vClose(); });
  document.addEventListener('keydown', e => {
    if ($('viewer').hidden) return;
    if (e.key === 'Escape') vClose();
    if (e.key === 'ArrowLeft') vGo(-1);
    if (e.key === 'ArrowRight') vGo(1);
    if (e.key === 'Home') { V.i = 0; vShow(); }
    if (e.key === 'End') { V.i = (V.car.slides || []).length - 1; vShow(); }
  });
  let tx = null;
  $('viewer').addEventListener('touchstart', e => { tx = e.touches[0].clientX; }, { passive: true });
  $('viewer').addEventListener('touchend', e => { if (tx == null) return; const dx = e.changedTouches[0].clientX - tx; tx = null; if (Math.abs(dx) > 45) vGo(dx < 0 ? 1 : -1); }, { passive: true });

  /* =====================================================================
     Graphiques (SVG, une seule échelle, survol avec infobulle)
     ===================================================================== */
  // échelle « ronde » : 3 à 5 graduations de 1, 2, 2,5 ou 5 × 10^k
  function scale(v) { v = Math.max(1, v); const raw = v / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(x => x >= raw); const n = Math.max(1, Math.ceil(v / step - 1e-9)); return { max: step * n, step, n }; }
  function tipAt(box, html, x, y) {
    let t = box.querySelector('.tip'); if (!t) { t = document.createElement('div'); t.className = 'tip'; box.appendChild(t); }
    t.innerHTML = html; t.hidden = false;
    const bw = box.clientWidth, tw = t.offsetWidth;
    t.style.left = Math.max(0, Math.min(bw - tw, x + 14 > bw - tw ? x - tw - 14 : x + 14)) + 'px';
    t.style.top = Math.max(0, y - 10) + 'px';
  }
  const tipHide = box => { const t = box.querySelector('.tip'); if (t) t.hidden = true; };
  const topRound = (x, y, w, h, r) => { r = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`; };

  /* Barres (empilées si plusieurs séries). cats : clés de l'axe x ; get(cat, id) → nombre ; est(cat, id) → estimé (pâle) */
  function bars(box, o) {
    const W = Math.max(300, box.clientWidth || 600), H = o.height || 220, L = 46, R = 6, T = 10, B = 24;
    const S2 = o.series, cats = o.cats;
    const tot = cats.map(c => S2.reduce((a, s) => a + (+o.get(c, s.id) || 0), 0));
    const sc = scale(Math.max(1, ...tot)), max = sc.max, y = v => T + (H - T - B) * (1 - v / max);
    const step = (W - L - R) / Math.max(1, cats.length), bw = Math.max(3, Math.min(34, step * 0.66));
    let g = '';
    for (let k = 0; k <= sc.n; k++) { const v = sc.step * k, yy = y(v); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="var(${k ? '--grid' : '--axis'})" stroke-width="1"/><text x="${L - 8}" y="${yy + 4}" text-anchor="end">${short(v)}</text>`; }
    const every = Math.max(1, Math.ceil(cats.length / (W < 500 ? 5 : 9)));
    cats.forEach((c, i) => {
      const cx = L + step * i + step / 2;
      if (i % every === 0 || i === cats.length - 1 && cats.length < 16) g += `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(o.xLabel ? o.xLabel(c, i) : c)}</text>`;
      let acc = 0; const segs = S2.map(s => ({ s, v: +o.get(c, s.id) || 0 })).filter(z => z.v > 0);
      segs.forEach((z, j) => {
        const y0 = y(acc), y1 = y(acc + z.v); acc += z.v;
        const top = j === segs.length - 1, h = Math.max(0, y0 - y1 - (j ? 2 : 0)), x = cx - bw / 2;
        const op = o.est && o.est(c, z.s.id) ? ' opacity=".42"' : '';
        g += top ? `<path d="${topRound(x, y1, bw, h, 4)}" fill="${z.s.color}"${op}/>` : `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${z.s.color}"${op}/>`;
      });
      g += `<rect class="hit" data-i="${i}" x="${L + step * i}" y="${T}" width="${step}" height="${H - T - B}" fill="transparent"/>`;
    });
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.label || '')}">${g}</svg>`;
    const svg = box.querySelector('svg');
    svg.addEventListener('pointermove', e => {
      const h = e.target.closest('.hit'); if (!h) { tipHide(box); return; }
      const i = +h.dataset.i, c = cats[i];
      const rows = S2.filter(s => o.get(c, s.id) != null).map(s => `<div class="r"><span><span class="dot" style="background:${s.color}"></span>${esc(s.label)}${o.est && o.est(c, s.id) ? ' (estimé)' : ''}</span><i>${fmt(o.get(c, s.id))}</i></div>`).join('');
      const r = box.getBoundingClientRect();
      tipAt(box, `<b>${esc(o.tipTitle ? o.tipTitle(c, i) : c)}</b>${rows}${S2.length > 1 ? `<div class="r"><span>Total</span><i>${fmt(tot[i])}</i></div>` : ''}`, e.clientX - r.left, e.clientY - r.top);
    });
    svg.addEventListener('pointerleave', () => tipHide(box));
  }

  /* Courbe : pts = [[x, y]] */
  function line(box, o) {
    const W = Math.max(280, box.clientWidth || 500), H = o.height || 180, L = 46, R = 10, T = 10, B = 24, pts = o.pts;
    if (!pts.length) { box.innerHTML = '<p class="fine">Pas encore de données.</p>'; return; }
    const xMax = o.xMax || Math.max(...pts.map(p => p[0])), sc = scale(Math.max(1, ...pts.map(p => p[1]))), max = sc.max;
    const X = v => L + (W - L - R) * (v / xMax), Y = v => T + (H - T - B) * (1 - v / max);
    let g = '';
    for (let k = 0; k <= sc.n; k++) { const v = sc.step * k; g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(${k ? '--grid' : '--axis'})"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
    (o.xTicks || []).forEach(t => { g += `<text x="${X(t)}" y="${H - 6}" text-anchor="middle">${esc(o.xFmt(t))}</text>`; });
    const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
    g += `<path d="${d}L${X(pts[pts.length - 1][0])},${Y(0)}L${X(pts[0][0])},${Y(0)}Z" fill="${o.color}" opacity=".12"/><path d="${d}" fill="none" stroke="${o.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const last = pts[pts.length - 1];
    g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="4" fill="${o.color}" stroke="var(--sheet)" stroke-width="2"/>`;
    g += `<line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" stroke="var(--rule-strong)" visibility="hidden"/><circle class="cdot" r="4" fill="${o.color}" stroke="var(--sheet)" stroke-width="2" visibility="hidden"/><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" class="hit"/>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.label || '')}">${g}</svg>`;
    const svg = box.querySelector('svg'), cross = svg.querySelector('.cross'), cd = svg.querySelector('.cdot');
    svg.addEventListener('pointermove', e => {
      const r = svg.getBoundingClientRect(), sx = (e.clientX - r.left) * W / r.width;
      let best = pts[0]; pts.forEach(p => { if (Math.abs(X(p[0]) - sx) < Math.abs(X(best[0]) - sx)) best = p; });
      cross.setAttribute('x1', X(best[0])); cross.setAttribute('x2', X(best[0])); cross.setAttribute('visibility', 'visible');
      cd.setAttribute('cx', X(best[0])); cd.setAttribute('cy', Y(best[1])); cd.setAttribute('visibility', 'visible');
      const b = box.getBoundingClientRect();
      tipAt(box, `<b>${esc(o.tipTitle(best[0]))}</b><div class="r"><span>${esc(o.yLabel)}</span><i>${esc(o.yFmt ? o.yFmt(best[1]) : fmt(best[1]))}</i></div>`, X(best[0]) * r.width / W, e.clientY - b.top);
    });
    svg.addEventListener('pointerleave', () => { tipHide(box); cross.setAttribute('visibility', 'hidden'); cd.setAttribute('visibility', 'hidden'); });
  }

  /* ---------- Chiffres communs ---------- */
  function dayViews(st, d) { return st.jours && st.jours[d] != null ? { v: st.jours[d], est: false } : st.estimes && st.estimes[d] != null ? { v: st.estimes[d], est: true } : null; }
  function sumDays(st, from, n) { let s = 0, any = false; for (let k = 0; k < n; k++) { const x = dayViews(st, addD(from, k)); if (x) { s += x.v; any = true; } } return any ? s : null; }
  function delta(a, b) { if (a == null || !b) return ''; const p = Math.round((a - b) / b * 100); return `<span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '+' : ''}${p} %</span> vs les 7 jours d’avant`; }
  const kpi = (k, v, s) => `<div class="kpi"><span class="k">${k}</span><span class="v">${v}</span>${s ? `<span class="s">${s}</span>` : ''}</div>`;
  // Détails du PC (finition, likes, pays…) relevés quand le post avait nettement moins de vues que le compteur public
  const vieux = p => p && p.vues_pc != null && p.vues != null && p.vues >= p.vues_pc * 1.25 + 100;
  const tdPC = (p, v, cls = 'n') => vieux(p) ? `<td class="${cls} stale" title="Relevé par le PC quand le post avait ${fmt(p.vues_pc)} vues">${v}</td>` : `<td class="${cls}">${v}</td>`;
  const pName = p => (p.nom ? p.nom.split(' · ')[0] : '') || (p.description || '').replace(/\s+/g, ' ').slice(0, 28) || 'post';
  const pSub = p => p.nom && p.nom.includes(' · ') ? p.nom.split(' · ').slice(1).join(' · ').replace(/\s*\(auto\)$/, '') : (p.description || '').replace(/\s+/g, ' ');
  const spanSeg = () => `<div class="seg" role="group" aria-label="Période">${[14, 30, 90].map(n => `<button type="button" data-span="${n}" aria-pressed="${S.span === n}">${n} j</button>`).join('')}</div>`;
  document.addEventListener('click', e => { const b = e.target.closest('[data-span]'); if (b) { S.span = +b.dataset.span; store.set('tk.span', S.span); renderTab(true); } });

  /* =====================================================================
     Mon compte
     ===================================================================== */
  function renderCompte() {
    const m = mine(), id = S.sel !== 'tous' && m.some(a => a.id === S.sel) ? S.sel : (m[0] || {}).id, acc = accOf(id);
    const st = S.stats['compte:' + id], box = $('tCompte');
    let h = `<p class="eyebrow">${esc(acc.court)}${acc.qui ? ' · posté par ' + esc(acc.qui) : ''}</p><h1>${esc(acc.nom)}</h1>`;
    if (!st) { box.innerHTML = h + '<div class="empty"><b>Pas encore de stats</b>Elles arrivent au prochain relevé TikTok.</div>'; return; }
    const t = today(), w0 = addD(t, -7), w1 = addD(t, -14);
    const v7 = sumDays(st, w0, 7), vp = sumDays(st, w1, 7);
    const ab = st.abonnes || [], abN = ab.length ? ab[ab.length - 1][1] : null;
    const abOld = (ab.filter(a => a[0] <= addD(t, -7)).pop() || ab[0] || [])[1];
    const posts = st.posts || [], p7 = posts.filter(p => p.poste_le >= w0);
    const last10 = posts.filter(p => (Date.now() - (parseLocal(p.poste_le) || 0)) > 24 * 3600e3).slice(0, 10);
    h += `<div class="kpis">
      ${kpi('Vues · 7 jours', fmt(v7), delta(v7, vp))}
      ${kpi('Abonnés', fmt(abN), abN != null && abOld != null ? `<span class="${abN - abOld >= 0 ? 'up' : 'down'}">${abN - abOld >= 0 ? '+' : ''}${fmt(abN - abOld)}</span> en 7 jours` : '')}
      ${kpi('Vues par post', fmt(median(last10.map(p => p.vues))), `médiane des ${last10.length} derniers posts`)}
      ${kpi('Vont jusqu’au bout', pct(median(last10.map(p => p.completion))), `médiane · ${p7.length} post${p7.length > 1 ? 's' : ''} en 7 jours`)}
    </div>`;
    h += `<section class="panel"><div class="panel-head"><h3>Vues par jour</h3><span class="sp"></span>${spanSeg()}</div>
      <div class="legend"><span><span class="sw" style="background:${col(id)}"></span>Vues du compte</span><span><span class="sw pale" style="background:${col(id)}"></span>Estimé (TikTok n’a pas encore donné le jour)</span></div>
      <div class="chart" id="cDays"></div></section>`;
    h += `<div class="sec-head"><h2 class="sec">Les posts</h2><span class="count">${posts.length}</span><span class="sp"></span><span class="fine">Clique sur un post pour sa courbe et sa rétention.</span></div>
      <div class="panel tscroll" style="margin-top:0"><table class="t"><thead><tr><th>Post</th><th class="hide-s">Posté</th><th class="n">Vues</th><th class="n">Jusqu’au bout</th><th class="n hide-s">Likes</th><th class="n hide-s">Favoris</th><th class="n hide-s">Abonnés</th></tr></thead><tbody>
      ${posts.map(p => `<tr class="click${S.open === p.id ? ' open' : ''}" data-post="${esc(p.id)}"><td><span class="pname">${esc(pName(p))}</span><span class="pdesc">${esc(pSub(p))}</span></td><td class="hide-s num">${esc(p.poste_le ? dShort(p.poste_le.slice(0, 10)) + ' ' + hm(p.poste_le.slice(11, 16)) : '')}</td><td class="n">${fmt(p.vues)}</td>${tdPC(p, pct(p.completion))}${tdPC(p, fmt(p.likes), 'n hide-s')}${tdPC(p, fmt(p.favoris), 'n hide-s')}${tdPC(p, fmt(p.abonnes), 'n hide-s')}</tr>${S.open === p.id ? `<tr class="detail"><td colspan="7">${postDetail(p)}</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="fine">Aucun post sur les 60 derniers jours.</td></tr>'}
      </tbody></table></div>`;
    box.innerHTML = h;
    const days = []; for (let k = S.span; k >= 1; k--) days.push(addD(t, -k)); if (st.estimes && st.estimes[t] != null) days.push(t);
    bars($('cDays'), { cats: days, series: [{ id, label: 'Vues', color: col(id) }], get: d => (dayViews(st, d) || {}).v, est: d => (dayViews(st, d) || {}).est, xLabel: dLab, tipTitle: d => dShort(d), label: 'Vues par jour du compte' });
    const p = posts.find(x => x.id === S.open);
    if (p) drawPost(p, id);
  }
  function postDetail(p) {
    return `${vieux(p) ? `<p class="stale-note">Le site a relevé ${fmt(p.vues)} vues, mais le détail (jusqu’au bout, likes, temps moyen, pays, rétention) date du dernier relevé du PC, quand le post en avait ${fmt(p.vues_pc)}. TikTok ne le donne qu’au compte connecté : il se met à jour au prochain relevé de Stats TikTok.</p>` : ''}<div class="facts${vieux(p) ? ' stale' : ''}"><span>Temps moyen <b>${p.temps_moyen_s != null ? (Math.round(p.temps_moyen_s * 10) / 10).toLocaleString('fr-FR') + ' s' : '–'}</b></span><span>Pour toi <b>${pct(p.pour_toi)}</b></span><span>Partages <b>${fmt(p.partages)}</b></span><span>Commentaires <b>${fmt(p.commentaires)}</b></span>${p.top_pays ? `<span>Pays <b>${esc(p.top_pays.split(',').slice(0, 3).join(', '))}</b></span>` : ''}</div>
      <div class="two"><div><h4>Vues cumulées, heure par heure</h4><div class="chart" id="cCurve"></div></div><div><h4>Part des gens encore là, slide par slide</h4><div class="chart" id="cRet"></div></div></div>`;
  }
  function drawPost(p, id) {
    const hs = p.heures || [];
    if ($('cCurve')) line($('cCurve'), { pts: hs, color: col(id), xMax: Math.max(24, ...hs.map(x => x[0])), xTicks: [6, 12, 24, 48, 72].filter(x => x <= Math.max(24, ...hs.map(z => z[0]))), xFmt: x => x + ' h', tipTitle: x => `${x} h après le post`, yLabel: 'Vues', label: 'Vues cumulées' });
    const r = p.retention || [];
    if ($('cRet')) {
      if (!r.length) $('cRet').innerHTML = '<p class="fine">TikTok ne la donne qu’au bout d’un jour ou deux.</p>';
      else bars($('cRet'), { cats: r.map((_, i) => i + 1), series: [{ id, label: 'Encore là', color: col(id) }], get: (c) => r[c - 1], xLabel: c => String(c), tipTitle: c => 'Slide ' + c, height: 180, label: 'Rétention par slide' });
    }
  }
  $('tCompte').addEventListener('click', e => { const tr = e.target.closest('[data-post]'); if (!tr) return; S.open = S.open === tr.dataset.post ? null : tr.dataset.post; renderCompte(); });

  /* =====================================================================
     Ensemble
     ===================================================================== */
  // installs par langue du téléphone (PostHog) : mêmes couleurs que le compte de la langue, gris pour le reste
  const INS_SEG = [{ id: 'fr', label: 'Français', color: 'var(--c-fr)' }, { id: 'es', label: 'Espagnol', color: 'var(--c-es)' },
    { id: 'it', label: 'Italien', color: 'var(--c-it)' }, { id: 'autres', label: 'Autres', color: 'var(--c-autres)' }];
  function renderEns() {
    const G = S.stats.global, box = $('tEns');
    let h = '<p class="eyebrow">Tous les comptes</p><h1>Les stats d’ensemble</h1>';
    if (!G) { box.innerHTML = h + '<div class="empty"><b>Pas encore de stats</b>Elles arrivent au prochain envoi depuis le PC.</div>'; return; }
    const accs = S.comptes, byDay = {}; (G.jours || []).forEach(j => { byDay[j.jour] = j; });
    const t = today(), w0 = addD(t, -7), w1 = addD(t, -14);
    const sumV = (from, n) => { let s = 0; for (let k = 0; k < n; k++) { const j = byDay[addD(from, k)]; if (j) Object.values(j.vues || {}).forEach(v => { s += +v || 0; }); } return s; };
    const ins = (G.installs && G.installs.jours) || [], insDay = {}; ins.forEach(j => { insDay[j.jour] = Object.entries(j).filter(([k]) => k !== 'jour').reduce((a, [, v]) => a + (+v || 0), 0); });
    const sumI = (from, n) => { let s = 0; for (let k = 0; k < n; k++) s += insDay[addD(from, k)] || 0; return s; };
    const v7 = sumV(w0, 7), vp = sumV(w1, 7), i7 = sumI(w0, 7), ip = sumI(w1, 7);
    const posts = (G.posts || []), p7 = posts.filter(p => (p.poste_le || '') >= w0).sort((a, b) => (b.vues || 0) - (a.vues || 0));
    const best = p7[0];
    h += `<div class="kpis">
      ${kpi('Vues · 7 jours', fmt(v7), delta(v7, vp))}
      ${kpi('Installs · 7 jours', fmt(i7), delta(i7, ip))}
      ${kpi('Installs pour 1 000 vues', v7 ? (Math.round(i7 / v7 * 10000) / 10).toLocaleString('fr-FR') : '–', 'sur les 7 derniers jours')}
      ${kpi('Meilleur post · 7 jours', best ? fmt(best.vues) : '–', best ? `${dot(best.compte)} ${esc(pName(best))}` : '')}
    </div>`;
    h += `<section class="panel"><div class="panel-head"><h3>Vues par jour, tous les comptes</h3><span class="sp"></span>${spanSeg()}</div>
      <div class="legend">${accs.map(a => `<span><span class="sw" style="background:${col(a.id)}"></span>${esc(a.court)}${a.qui ? ' · ' + esc(a.qui) : ''}</span>`).join('')}<span class="fine">pâle = estimé</span></div>
      <div class="chart" id="cAll"></div></section>
      <section class="panel"><div class="panel-head"><h3>Installs de l’app par jour</h3><span class="sp"></span><span class="fine">${G.installs && G.installs.derniere ? 'dernière install ' + esc(ago(new Date(G.installs.derniere))) : ''}</span></div>
      <div class="legend">${INS_SEG.map(s => `<span><span class="sw" style="background:${s.color}"></span>${esc(s.label)}</span>`).join('')}<span class="fine">langue du téléphone</span></div>
      <div class="chart" id="cIns"></div></section>`;
    const rows = accs.map(a => {
      const ps = posts.filter(p => p.compte === a.id && (p.poste_le || '') >= w0);
      let v = 0; for (let k = 0; k < 7; k++) { const j = byDay[addD(w0, k)]; if (j && j.vues) v += +j.vues[a.id] || 0; }
      const b = ps.slice().sort((x, y) => (y.vues || 0) - (x.vues || 0))[0];
      return `<tr><td>${dot(a.id)} <b>${esc(a.court)}</b> <span class="fine">${esc(a.nom)}${a.qui ? ' · ' + esc(a.qui) : ''}</span></td><td class="n">${fmt(v)}</td><td class="n">${ps.length}</td><td class="n hide-s">${fmt(median(ps.map(p => p.vues)))}</td><td class="hide-s">${b ? esc(pName(b)) + ' · ' + fmt(b.vues) : '–'}</td></tr>`;
    }).join('');
    h += `<div class="sec-head"><h2 class="sec">Par compte, sur 7 jours</h2></div>
      <div class="panel tscroll" style="margin-top:0"><table class="t"><thead><tr><th>Compte</th><th class="n">Vues</th><th class="n">Posts</th><th class="n hide-s">Vues par post</th><th class="hide-s">Meilleur post</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    h += `<div class="sec-head"><h2 class="sec">Top posts de la semaine</h2></div>
      <div class="panel tscroll" style="margin-top:0"><table class="t"><thead><tr><th>Post</th><th class="hide-s">Posté</th><th class="n">Vues</th><th class="n">Jusqu’au bout</th></tr></thead><tbody>
      ${p7.slice(0, 8).map(p => `<tr><td>${dot(p.compte)} <span class="pname">${esc(pName(p))}</span><span class="pdesc">${esc(pSub(p))}</span></td><td class="hide-s num">${esc(p.poste_le ? dShort(p.poste_le.slice(0, 10)) : '')}</td><td class="n">${fmt(p.vues)}</td>${tdPC(p, pct(p.completion))}</tr>`).join('') || '<tr><td colspan="4" class="fine">Pas de post cette semaine.</td></tr>'}
      </tbody></table></div>`;
    box.innerHTML = h;
    const days = []; for (let k = S.span; k >= 1; k--) days.push(addD(t, -k)); if (byDay[t]) days.push(t);
    bars($('cAll'), { cats: days, series: accs.map(a => ({ id: a.id, label: a.court, color: col(a.id) })), get: (d, id) => byDay[d] && byDay[d].vues ? byDay[d].vues[id] : null, est: (d, id) => !!(byDay[d] && byDay[d].estime && byDay[d].estime[id]), xLabel: dLab, tipTitle: d => dShort(d), label: 'Vues par jour de tous les comptes', height: 240 });
    const idays = []; for (let k = S.span - 1; k >= 0; k--) idays.push(addD(t, -k));
    const insRow = {}; ins.forEach(j => { insRow[j.jour] = j; });
    bars($('cIns'), { cats: idays, series: INS_SEG, get: (d, id) => insRow[d] ? insRow[d][id] || 0 : null, xLabel: dLab, tipTitle: d => dShort(d), label: 'Installs par jour, par langue du téléphone', height: 180 });
  }

  /* =====================================================================
     Planning (comptes multiples)
     ===================================================================== */
  async function renderPlan() {
    const box = $('tPlan'), t = today(), accs = selAccs(), G = S.stats.global || {};
    const days = []; for (let k = -1; k <= 5; k++) days.push(addD(t, k));
    const cs = S.cars.filter(c => accs.includes(c.compte));
    const posts = (G.posts || []).filter(p => accs.includes(p.compte));
    let h = '<p class="eyebrow">La semaine</p><h1>Planning des posts</h1><p class="lede">Ce qui est prévu sur chaque compte, et ce qui est déjà sorti.</p><div class="week" style="margin-top:28px">';
    days.forEach(d => {
      const items = [
        ...cs.filter(c => c.date_prevue === d && !isPosted(c)).map(c => ({ h: c.heure_prevue || '', html: `<li data-car="${esc(c.cle)}" style="border-left-color:${col(c.compte)}"><span class="h">${esc(hm(c.heure_prevue))}${when(c).cls === 'late' ? ' · en retard' : ''}</span><span class="t">${esc(c.nom)}</span></li>` })),
        ...posts.filter(p => (p.poste_le || '').slice(0, 10) === d).map(p => ({ h: p.poste_le.slice(11, 16), html: `<li class="done" style="border-left-color:${col(p.compte)}"><span class="h">✓ ${esc(hm(p.poste_le.slice(11, 16)))} · ${fmt(p.vues)} vues</span><span class="t">${esc(pName(p))}</span></li>` })),
      ].sort((a, b) => a.h.localeCompare(b.h));
      h += `<div class="day${d === t ? ' today' : ''}"><h4>${esc(dDay(d))}</h4>${items.length ? `<ul>${items.map(i => i.html).join('')}</ul>` : '<p class="none">Rien</p>'}</div>`;
    });
    h += '</div>';
    const res = cs.filter(c => !isPosted(c) && !c.date_prevue);
    if (res.length) h += `<p class="fine" style="margin-top:14px">${res.length} carrousel${res.length > 1 ? 's' : ''} en réserve (onglet À poster).</p>`;
    if (S.moi.admin) h += '<div class="sec-head"><h2 class="sec">Qui a rejoint</h2></div><div class="panel" id="team" style="margin-top:0"><p class="fine">Chargement…</p></div>';
    box.innerHTML = h;
    if (S.moi.admin) {
      const { data, error } = await sb.rpc('tk_equipe');
      const tb = $('team'); if (!tb) return;
      tb.innerHTML = error ? `<p class="msg err">${esc(error.message)}</p>` : (data || []).length
        ? `<table class="t"><thead><tr><th>Pseudo</th><th>Comptes</th><th class="hide-s">Depuis</th></tr></thead><tbody>${data.map(m => `<tr><td><b>${esc(m.pseudo || '?')}</b></td><td>${(m.comptes || []).map(c => dot(c) + ' ' + esc(accOf(c).court)).join(', ')}</td><td class="hide-s">${esc(new Date(m.cree).toLocaleDateString('fr-FR'))}</td></tr>`).join('')}</tbody></table>`
        : '<p class="fine">Personne n’a encore entré de code.</p>';
    }
  }
  $('tPlan').addEventListener('click', e => { const li = e.target.closest('[data-car]'); if (!li) return; S.focus = li.dataset.car; S.tab = 'poster'; renderNav(); renderTab(); window.scrollTo(0, 0); });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
