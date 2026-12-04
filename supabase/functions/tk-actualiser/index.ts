// Actualise les stats du site de l'équipe SANS le PC : bouton « Actualiser » du site + tâche GitHub toutes les heures.
//
// - Vues et texte des ~10 derniers posts de chaque compte, abonnés : page publique « embed » du profil TikTok
//   (comme n'importe quel visiteur, aucun identifiant ; 5 pages par relevé). Likes, favoris : seulement via le PC.
// - Vues par jour de chaque compte (estimation) : on garde le compteur de chaque post au premier relevé de chaque
//   jour (UTC, comme les jours TikTok) ; vues du jour = somme des écarts. Les posts de plus de 7 jours ne comptent pas
//   (ils font peu de vues) : c'est une estimation un peu basse, affichée en pâle sur le site.
// - Installs : endpoint PostHog installs_par_jour (clé personnelle en lecture seule, secret POSTHOG_KEY).
//
// Ce qui reste au PC : likes/favoris/partages, finition (« jusqu'au bout »), rétention, pays, vues exactes par jour (TikTok Studio connecté).
//
// Lignes écrites dans tk_stats :
//   « direct »         installs + vues estimées par jour et par compte + vues des posts récents (tout membre)
//   « direct:<compte> » abonnés + vues des posts du compte (membres du compte)
//   « etat:direct »    mémoire interne (compteurs au début de chaque jour) ; aucune règle d'accès : illisible du site
//
// Appel : POST, soit avec la session d'un membre (Authorization: Bearer <jwt>), soit avec x-tk-cron: <TK_CRON>.
// Au plus un vrai relevé par minute ; sinon on renvoie juste l'heure du dernier.
import { createClient } from "npm:@supabase/supabase-js@2";

const COMPTES: Record<string, string> = { fr: "voclyapp", en: "vocly.en", es: "vocly.es3", it: "vocly.es", de: "vocly.de" };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const JOURS_SUIVI = 7;          // posts suivis : moins de 7 jours
const ATTENTE_S = 60;           // pas plus d'un relevé par minute (5 pages TikTok par relevé)
const POSTHOG = "https://eu.posthog.com/api/projects/165835/endpoints/installs_par_jour/run?version=1";
const SEGMENTS = ["fr", "es", "it", "autres"];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type, x-tk-cron",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json; charset=utf-8" } });

const t0 = (id: string) => Number(BigInt(id) >> 32n);                       // seconde de publication, dans l'ID
const jourUTC = (s: number) => new Date(s * 1000).toISOString().slice(0, 10);
const paris = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "Europe/Paris" }).replace(" ", "T").slice(0, 16);
const addJ = (j: string, n: number) => new Date(Date.parse(j + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// TikTok renvoie parfois 403 quand on enchaîne les pages : on réessaie 2 fois, un peu plus tard
async function page(url: string): Promise<{ status: number; html: string }> {
  let status = 0;
  for (let essai = 0; essai < 3; essai++) {
    if (essai) await new Promise(r => setTimeout(r, 1500 * essai + Math.random() * 1000));
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9", Accept: "text/html" }, redirect: "follow" });
      status = r.status;
      if (r.status === 200) return { status, html: await r.text() };
      await r.body?.cancel();
      if (r.status !== 403 && r.status !== 429) break;
    } catch { status = 0; }
  }
  return { status, html: "" };
}

// coupe sans casser un emoji (un demi-emoji rend le JSON illisible pour Postgres)
const coupe = (s: unknown, n: number) => Array.from(String(s ?? "").replace(/\u0000/g, "")).slice(0, n).join("");

// La page « embed » publique du profil liste ses ~10 derniers posts avec leurs vues et leur texte, plus les abonnés :
// UNE page par compte. (Lire la page de chaque post donnerait aussi les likes, mais TikTok bloque (403) les
// serveurs de Supabase dès qu'on enchaîne une trentaine de pages : on s'en tient aux profils.)
async function profil(pseudo: string) {
  const { status, html } = await page(`https://www.tiktok.com/embed/@${pseudo}`);
  const vide = { ids: [] as { id: string; vues: number | null; description: string }[], abonnes: null as number | null };
  if (status !== 200) return { err: `@${pseudo} : profil http ${status}`, ...vide };
  const debuts = [...html.matchAll(/\{"id":"(\d{17,20})","desc":"/g)];
  const posts = debuts.map((m, k) => {
    const bloc = html.slice(m.index!, k + 1 < debuts.length ? debuts[k + 1].index! : m.index! + 30000);
    const auteur = bloc.match(/"authorUniqueId":"([^"]+)"/);
    if (auteur && auteur[1] !== pseudo) return null;
    const v = bloc.match(/"playCount":(\d+)/);
    const d = /"desc":"((?:[^"\\]|\\.)*)"/.exec(bloc);
    let description = "";
    try { description = d ? coupe(JSON.parse(`"${d[1]}"`), 160) : ""; } catch { /* texte illisible */ }
    return { id: m[1], vues: v ? Number(v[1]) : null, description };
  }).filter(Boolean) as { id: string; vues: number | null; description: string }[];
  const vus = new Set<string>();
  const f = html.match(/"followerCount":(\d+)/);
  return { err: posts.length ? null : `@${pseudo} : aucun post lu sur le profil`,
           ids: posts.filter(p => !vus.has(p.id) && vus.add(p.id)), abonnes: f ? Number(f[1]) : null };
}

async function enParallele<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); }
  }));
  return out;
}

async function installs(cle: string) {
  if (!cle) return null;
  const lignes: Record<string, unknown>[] = [];
  let calcul: string | null = null;
  for (let tour = 0; tour < 20; tour++) {
    const r = await fetch(POSTHOG, { method: "POST", headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
                                     body: JSON.stringify({ limit: 1000, offset: lignes.length }) });
    if (!r.ok) throw new Error(`PostHog ${r.status}`);
    const d = await r.json();
    const cols: string[] = d.columns || [], res: unknown[][] = d.results || [];
    res.forEach(x => lignes.push(Object.fromEntries(cols.map((c, i) => [c, x[i]]))));
    calcul = calcul || d.endpoint_materialized_at || d.last_refresh || null;
    if (!d.hasMore || !res.length) break;
  }
  const jours: Record<string, Record<string, number | string>> = {};
  let derniere = "";
  for (const r of lignes) {
    const j = String(r.jour || ""); if (!j) continue;
    const row = jours[j] ||= { jour: j, fr: 0, es: 0, it: 0, autres: 0 };
    const seg = SEGMENTS.includes(String(r.seg)) ? String(r.seg) : "autres";
    row[seg] = (row[seg] as number) + Number(r.n || 0);
    if (r.derniere && String(r.derniere) > derniere) derniere = String(r.derniere);
  }
  return { maj: paris(calcul ? new Date(calcul) : new Date()), derniere: derniere ? paris(new Date(derniere)) : null,
           jours: Object.keys(jours).sort().map(j => jours[j]) };
}

type PostEtat = { c: string; debut: Record<string, number>; vues: number };

async function releve(db: ReturnType<typeof createClient>) {
  const maintenant = Math.floor(Date.now() / 1000), auj = jourUTC(maintenant);
  const { data: e0 } = await db.from("tk_stats").select("data").eq("id", "etat:direct").maybeSingle();
  const etat: { posts: Record<string, PostEtat>; debut_vu?: Record<string, Record<string, number>> } = (e0?.data as never) || { posts: {} };
  const erreurs: string[] = [];

  // 1. profils : derniers posts (vues, texte) + abonnés
  const ids = Object.keys(COMPTES);
  const profils = await enParallele(ids, 2, c => profil(COMPTES[c]));
  const abonnes: Record<string, number | null> = {};
  const details: Record<string, Record<string, unknown>[]> = Object.fromEntries(ids.map(c => [c, []]));
  const recents: Record<string, unknown>[] = [];
  let n = 0;
  ids.forEach((c, k) => {
    const pr = profils[k];
    if (pr.err) erreurs.push(pr.err);
    abonnes[c] = pr.abonnes;
    for (const x of pr.ids) {
      if (x.vues == null || maintenant - t0(x.id) > JOURS_SUIVI * 86400) continue;
      const p = etat.posts[x.id] ||= { c, debut: {}, vues: 0 };
      if (p.debut[auj] == null) p.debut[auj] = jourUTC(t0(x.id)) === auj ? 0 : x.vues;   // posté aujourd'hui : départ à 0
      p.vues = x.vues;
      const poste_le = paris(new Date(t0(x.id) * 1000)).replace("T", " ");
      details[c].push({ id: x.id, poste_le, vues: x.vues, description: x.description });
      recents.push({ id: x.id, compte: c, poste_le, vues: x.vues, description: coupe(x.description, 100) });
      n++;
    }
  });
  // on oublie les posts trop vieux
  for (const id of Object.keys(etat.posts)) if (maintenant - t0(id) > (JOURS_SUIVI + 3) * 86400) delete etat.posts[id];
  for (const p of Object.values(etat.posts))  // on garde 5 jours de « début de journée »
    for (const j of Object.keys(p.debut)) if (j < addJ(auj, -5)) delete p.debut[j];

  // 3. vues par jour et par compte : écart entre le compteur au début du jour et au début du lendemain (ou
  // maintenant pour aujourd'hui). Un jour ne compte que si son début (et celui du lendemain) a été relevé
  // moins de 2 h après minuit UTC ; sinon le site garde l'estimation du PC.
  // debut_vu[compte][jour] = secondes après minuit UTC du 1er relevé RÉUSSI du compte ce jour-là
  const dv: Record<string, Record<string, number>> = (etat.debut_vu && !Array.isArray(etat.debut_vu) &&
    Object.values(etat.debut_vu).every(x => typeof x === "object")) ? etat.debut_vu : {};
  etat.debut_vu = dv;
  ids.forEach((c, k) => {
    const m = dv[c] ||= {};
    if (!profils[k].err) m[auj] ??= maintenant - Date.parse(auj + "T00:00:00Z") / 1000;
    for (const j of Object.keys(m)) if (j < addJ(auj, -5)) delete m[j];
  });
  const tot = (c: string, j: string) => dv[c]?.[j] != null && dv[c][j] < 2 * 3600;
  const jours: Record<string, Record<string, number>> = {};
  for (let k = 0; k <= 3; k++) {
    const j = addJ(auj, -k), lendemain = addJ(j, 1);
    for (const c of ids) {
      if (!tot(c, j) || (k > 0 && !tot(c, lendemain))) continue;
      // posts suivis : ceux relevés au début du jour, plus ceux postés ce jour-là (départ à 0). Un post sorti des
      // 10 derniers du profil n'est plus compté : estimation un peu basse.
      let s = 0, nb = 0;
      for (const [id, p] of Object.entries(etat.posts)) {
        if (p.c !== c) continue;
        const debut = p.debut[j] ?? (jourUTC(t0(id)) === j ? 0 : null);
        const fin = k === 0 ? p.vues : p.debut[lendemain];
        if (debut == null || fin == null) continue;
        s += Math.max(0, fin - debut); nb++;
      }
      if (nb) (jours[j] ||= {})[c] = s;
    }
  }

  // 4. installs PostHog
  let ins = null;
  try { ins = await installs(Deno.env.get("POSTHOG_KEY") || ""); } catch (e) { erreurs.push(String(e)); }

  const maj = new Date().toISOString();
  // compte bloqué par TikTok ce coup-ci (403/429) : on garde ses chiffres du dernier relevé réussi
  const rates = ids.filter((c, k) => profils[k].err);
  const { data: avant } = await db.from("tk_stats").select("data").eq("id", "direct").maybeSingle();
  const anciens = ((avant?.data as { posts?: { compte: string }[] })?.posts || []).filter(p => rates.includes(p.compte));
  if (n === 0 && !ins) throw new Error("TikTok a bloqué tous les comptes ce coup-ci, réessaie dans quelques minutes");
  const lignes = [
    { id: "etat:direct", data: etat, maj },
    { id: "direct", data: { at: maj, jours, posts: [...recents, ...anciens], installs: ins, erreurs: erreurs.slice(0, 20), bloques: rates }, maj },
    ...ids.filter(c => !rates.includes(c)).map(c => ({ id: `direct:${c}`, data: { at: maj, abonnes: abonnes[c], posts: details[c] }, maj })),
  ];
  const { error } = await db.from("tk_stats").upsert(lignes, { onConflict: "id" });
  if (error) throw error;
  return { maj, posts: n, comptes_ok: ids.length - rates.length, comptes: ids.length, erreurs };
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST seulement" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;

  // qui appelle ? la tâche horaire (secret partagé) ou un membre de l'équipe connecté
  const cron = Deno.env.get("TK_CRON") || "";
  const parCron = !!cron && req.headers.get("x-tk-cron") === cron;
  if (!parCron) {
    const auth = req.headers.get("authorization") || "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Connexion requise" }, 401);
    const moi = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data, error } = await moi.rpc("tk_moi");
    if (error || !data || !(data.comptes || []).length) return json({ error: "Réservé à l'équipe" }, 403);
  }

  const db = createClient(url, service, { auth: { persistSession: false } });
  const { data: d } = await db.from("tk_stats").select("maj").eq("id", "direct").maybeSingle();
  if (d?.maj && Date.now() - Date.parse(d.maj) < ATTENTE_S * 1000)
    return json({ deja: true, maj: d.maj, attendre_s: Math.ceil(ATTENTE_S - (Date.now() - Date.parse(d.maj)) / 1000) });
  try {
    return json(await releve(db));
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
