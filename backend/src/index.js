// Synchro de D365, protégée par mot de passe.
// GET /api/jours?depuis=N        -> { jours: [{ jour, seq, data }], suite }
// PUT /api/jours/2026-12-26      -> { ok } | { ok:false } si une version plus récente existe | 422 si la photo manque
// GET|PUT /api/photos/<id>       -> image JPEG (PUT ?jour=2026-12-26)
// GET /api/musique?q=            -> relais de la recherche iTunes, sans mot de passe
// GET /api/notif -> { cle }     PUT /api/notif { adresse, action: 'activer' | 'retirer' | 'essai' }
import { adresseOk, cles, envoyer, rappel } from './notif.js';
// PUT /api/effacer { avant: '2027-01-01' } -> supprime définitivement les essais d'avant l'ouverture du journal
const DEBUT = '2027-01-01', jourParis = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date(Date.now()));
const PHOTO_MAX = 1_500_000, JOUR_MAX = 40_000, ESSAIS = 10, PAUSE = 15 * 60, PAGE = 100, INVITES = 20;
const hash = async t => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
async function allowed(request, env) {
  const h = request.headers.get('Authorization') || '';
  if (!h.startsWith('Bearer ')) return false;
  let mdp; try { mdp = decodeURIComponent(h.slice(7)); } catch { return false; }
  const [a, b] = await Promise.all([hash(mdp), hash(env.MOT_DE_PASSE)]);
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
let ready;
const schema = env => ready ||= env.DB.batch([
  env.DB.prepare('CREATE TABLE IF NOT EXISTS jours (jour TEXT PRIMARY KEY, maj INTEGER NOT NULL, seq INTEGER NOT NULL, photo TEXT, data TEXT NOT NULL)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS jours_seq ON jours (seq)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, jour TEXT NOT NULL, data BLOB NOT NULL)'),
  env.DB.prepare('CREATE INDEX IF NOT EXISTS photos_jour ON photos (jour)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS essais (qui TEXT PRIMARY KEY, n INTEGER NOT NULL, debut INTEGER NOT NULL)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS reglages (nom TEXT PRIMARY KEY, valeur TEXT NOT NULL)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS abonnes (adresse TEXT PRIMARY KEY)'),
  env.DB.prepare('CREATE TABLE IF NOT EXISTS invites (adresse TEXT PRIMARY KEY)'),
]).catch(e => { ready = null; throw e; });
// L'adresse est gardée sous forme d'empreinte, jamais en clair
const who = async (request, env) => [...(await hash((request.headers.get('CF-Connecting-IP') || '?') + '|' + env.MOT_DE_PASSE)).slice(0, 12)].map(x => x.toString(16).padStart(2, '0')).join('');
const vraiJour = j => /^\d{4}-\d\d-\d\d$/.test(j) && !isNaN(Date.parse(j)) && new Date(j).toISOString().slice(0, 10) === j;
const ID = /^[a-z0-9-]{8,40}$/;

export default {
  async scheduled(event, env) { await schema(env); await rappel(env, event.scheduledTime); },
  async fetch(request, env) {
    const origin = request.headers.get('Origin'), ok = origin && String(env.ORIGINES || '').split(',').map(s => s.trim()).includes(origin);
    const head = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin', ...(ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } : {}) };
    const out = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...head, 'Content-Type': 'application/json; charset=utf-8' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: head });
    const url = new URL(request.url), [, api, quoi, cle] = url.pathname.split('/');
    if (api !== 'api' || !['jours', 'photos', 'musique', 'notif', 'effacer'].includes(quoi)) return out({ erreur: 'Introuvable' }, 404);
    // Recherche de musique : ouverte au site sans mot de passe, car sur iPhone Apple refuse l'appel direct. Rien de personnel ici.
    if (quoi === 'musique') {
      if (!ok || request.method !== 'GET') return out({ erreur: 'Requête refusée' }, 403);
      const deezer = async chemin => { const r = await fetch('https://api.deezer.com/' + chemin, { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } } }); return r.json(); };
      // Codes-barres des albums qui contiennent un morceau : ils servent à retrouver sa fiche exacte chez Apple
      const titre = (url.searchParams.get('titre') || '').replace(/"/g, ' ').slice(0, 120);
      if (titre) try {
        const artiste = (url.searchParams.get('artiste') || '').replace(/"/g, ' ').slice(0, 120), album = url.searchParams.get('album') || '';
        const chercher = q => deezer('search?' + new URLSearchParams({ q, limit: '15' })).then(x => x.data || [], () => []);
        let d = await chercher(`artist:"${artiste}" track:"${titre}"`); if (!d.length) d = (await chercher(`${artiste} ${titre}`)).filter(x => x.artist?.name?.toLowerCase() === artiste.toLowerCase());
        const ids = [...new Set([...(/^\d{1,15}$/.test(album) ? [album] : []), ...d.map(x => String(x.album?.id || ''))])].filter(Boolean).slice(0, 8);
        const art = d.find(x => x.artist?.name?.toLowerCase() === artiste.toLowerCase())?.artist.id;
        const autres = art ? ((await deezer(`artist/${art}/albums?limit=40`).catch(() => ({}))).data || []).sort((a, b) => (b.fans || 0) - (a.fans || 0)).map(x => String(x.id)).filter(x => !ids.includes(x)).slice(0, 8) : [];
        const codes = async l => [...new Set((await Promise.all(l.map(i => deezer('album/' + i).catch(() => ({}))))).map(x => x.upc).filter(x => /^\d{8,14}$/.test(x || '')))];
        const [upc, upcArtiste] = await Promise.all([codes(ids), codes(autres)]);
        return out({ upc, upcArtiste });
      } catch (e) { console.error(e); return out({ upc: [] }); }
      const q = (url.searchParams.get('q') || '').trim().slice(0, 120); if (!q) return out({ results: [] });
      const adresse = 'https://itunes.apple.com/search?' + new URLSearchParams({ term: q, country: 'FR', media: 'music', entity: 'song', limit: '20', explicit: 'Yes' });
      let code = 0;
      for (let essai = 0; essai < 2; essai++) try {
        const r = await fetch(adresse, { headers: { Accept: 'application/json', 'User-Agent': 'D365/1.0' }, cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } } });
        code = r.status; if (r.ok) return out(await r.json());
      } catch (e) { console.error(e); }
      console.error('Apple', code);
      // Apple refuse : catalogue public de Deezer, avec un lien qui ouvre la recherche dans Apple Music
      let secours = 0;
      try {
        const r = await fetch('https://api.deezer.com/search?' + new URLSearchParams({ q, limit: '20' }), { cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 86400, '300-599': 0 } } });
        secours = r.status; const d = await r.json();
        if (Array.isArray(d.data)) return out({ source: 'secours', results: d.data.map(x => ({ trackId: 'dz' + x.id, albumDz: x.album?.id, duree: x.duration, trackName: x.title, artistName: x.artist?.name, collectionName: x.album?.title, artworkUrl100: x.album?.cover_medium, trackViewUrl: 'https://music.apple.com/fr/search?' + new URLSearchParams({ term: `${x.artist?.name || ''} ${x.title}` }) })) });
      } catch (e) { console.error(e); }
      return out({ erreur: 'Aucun catalogue ne répond', apple: code, secours }, 502);
    }
    if (!env.MOT_DE_PASSE) return out({ erreur: 'Le secret MOT_DE_PASSE n’est pas défini' }, 500);
    // Notification de 21h pour un journal local, sans mot de passe : on ne garde que l'adresse technique de l'appareil
    if (quoi === 'notif' && !request.headers.get('Authorization')) try {
      if (!ok) return out({ erreur: 'Requête refusée' }, 403);
      await schema(env);
      if (request.method === 'GET') return out({ cle: (await cles(env)).pub });
      const b = request.method === 'PUT' && await request.json().catch(() => null);
      if (!b || typeof b.adresse !== 'string' || !adresseOk(b.adresse)) return out({ erreur: 'Adresse de notification refusée' }, 400);
      const cle = 'n' + await who(request, env), now = Math.floor(Date.now() / 1000), e = await env.DB.prepare('SELECT n, debut FROM essais WHERE qui = ?').bind(cle).first(), recent = e && now - e.debut < PAUSE;
      if (recent && e.n >= 30) return out({ erreur: 'Trop de demandes, réessaie dans 15 minutes' }, 429);
      await env.DB.prepare('INSERT INTO essais (qui, n, debut) VALUES (?1, 1, ?2) ON CONFLICT(qui) DO UPDATE SET n = ?3, debut = ?4').bind(cle, now, recent ? e.n + 1 : 1, recent ? e.debut : now).run();
      const connu = await env.DB.prepare('SELECT 1 AS x FROM invites WHERE adresse = ?').bind(b.adresse).first();
      if (b.action === 'retirer') await env.DB.prepare('DELETE FROM invites WHERE adresse = ?').bind(b.adresse).run();
      else if (b.action === 'activer') {
        if (!connu && (await env.DB.prepare('SELECT COUNT(*) AS n FROM invites').first()).n >= INVITES) return out({ erreur: 'Plus de place pour de nouvelles notifications' }, 409);
        await env.DB.prepare('INSERT OR IGNORE INTO invites (adresse) VALUES (?)').bind(b.adresse).run();
      } else if (b.action === 'essai' && connu) return await envoyer(env, b.adresse) ? out({ ok: true }) : out({ erreur: 'La notification n’est pas partie' }, 502);
      else return out({ erreur: 'Requête refusée' }, 400);
      return out({ ok: true });
    } catch (e) { console.error(e); return out({ erreur: 'Erreur de la base' }, 500); }
    if (!request.headers.get('Authorization')) return out({ erreur: 'Mot de passe refusé' }, 401);
    try {
      await schema(env);
      const qui = await who(request, env), now = Math.floor(Date.now() / 1000);
      const e = await env.DB.prepare('SELECT n, debut FROM essais WHERE qui = ?').bind(qui).first(), recent = e && now - e.debut < PAUSE;
      if (recent && e.n >= ESSAIS) return out({ erreur: 'Trop d’essais, réessaie dans 15 minutes' }, 429);
      if (!await allowed(request, env)) {
        await env.DB.prepare('INSERT INTO essais (qui, n, debut) VALUES (?1, 1, ?2) ON CONFLICT(qui) DO UPDATE SET n = ?3, debut = ?4').bind(qui, now, recent ? e.n + 1 : 1, recent ? e.debut : now).run();
        return out({ erreur: 'Mot de passe refusé' }, 401);
      }
      if (e) await env.DB.prepare('DELETE FROM essais WHERE qui = ?').bind(qui).run();
      const get = request.method === 'GET', put = request.method === 'PUT';

      // une fois les essais effacés, un appareil en retard ne peut plus les renvoyer
      const debut = (await env.DB.prepare("SELECT valeur FROM reglages WHERE nom = 'debut'").first())?.valeur || '';
      if (quoi === 'effacer' && put) {
        const b = await request.json().catch(() => null);
        if (b?.avant !== DEBUT || jourParis() < DEBUT) return out({ erreur: 'Effacement possible à partir du 1er janvier 2027' }, 400);
        await env.DB.batch([
          // le compteur de synchro ne doit jamais reculer
          env.DB.prepare("INSERT INTO reglages (nom, valeur) SELECT 'seq', CAST(COALESCE(MAX(seq), 0) AS TEXT) FROM jours WHERE true ON CONFLICT(nom) DO UPDATE SET valeur = CAST(MAX(CAST(valeur AS INTEGER), CAST(excluded.valeur AS INTEGER)) AS TEXT)"),
          env.DB.prepare("INSERT INTO reglages (nom, valeur) VALUES ('debut', ?1) ON CONFLICT(nom) DO UPDATE SET valeur = excluded.valeur").bind(DEBUT),
          env.DB.prepare('DELETE FROM photos WHERE jour < ?').bind(DEBUT),
          env.DB.prepare('DELETE FROM jours WHERE jour < ?').bind(DEBUT),
        ]);
        return out({ ok: true, debut: DEBUT });
      }
      if (quoi === 'notif' && get) return out({ cle: (await cles(env)).pub });
      if (quoi === 'notif' && put) {
        const b = await request.json().catch(() => null);
        if (!b || typeof b.adresse !== 'string' || !adresseOk(b.adresse)) return out({ erreur: 'Adresse de notification refusée' }, 400);
        if (b.action === 'essai') return await envoyer(env, b.adresse) ? out({ ok: true }) : out({ erreur: 'La notification n’est pas partie' }, 502);
        if (b.action === 'activer') await env.DB.prepare('INSERT OR IGNORE INTO abonnes (adresse) VALUES (?)').bind(b.adresse).run();
        else if (b.action === 'retirer') await env.DB.batch(['abonnes', 'invites'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE adresse = ?`).bind(b.adresse)));
        else return out({ erreur: 'Requête refusée' }, 400);
        return out({ ok: true });
      }
      if (quoi === 'jours' && get && !cle) {
        const depuis = Math.max(0, parseInt(url.searchParams.get('depuis')) || 0);
        const r = await env.DB.prepare('SELECT jour, seq, data FROM jours WHERE seq > ? ORDER BY seq LIMIT ?').bind(depuis, PAGE).all();
        return out({ jours: r.results.map(x => ({ jour: x.jour, seq: x.seq, data: JSON.parse(x.data) })), suite: r.results.length === PAGE, debut });
      }
      if (put && debut && ((quoi === 'jours' && cle < debut) || (quoi === 'photos' && (url.searchParams.get('jour') || '') < debut))) return out({ ok: false, debut });
      if (quoi === 'jours' && put && vraiJour(cle)) {
        const text = await request.text(); if (text.length > JOUR_MAX) return out({ erreur: 'Données trop volumineuses' }, 413);
        let d; try { d = JSON.parse(text); } catch { return out({ erreur: 'Données illisibles' }, 400); }
        if (!d || !Number.isSafeInteger(d.maj) || d.maj <= 0 || (d.photo && !ID.test(d.photo.id))) return out({ erreur: 'Données invalides' }, 400);
        if (d.maj > Date.now() + 86400000) return out({ erreur: 'L’heure de l’appareil est fausse' }, 400);
        const photo = d.photo?.id || null;
        if (photo && !await env.DB.prepare('SELECT 1 AS x FROM photos WHERE id = ?').bind(photo).first()) return out({ erreur: 'Photo manquante' }, 422);
        const w = await env.DB.prepare(`INSERT INTO jours (jour, maj, seq, photo, data) VALUES (?1, ?2, (SELECT MAX(COALESCE((SELECT MAX(seq) FROM jours), 0), COALESCE((SELECT CAST(valeur AS INTEGER) FROM reglages WHERE nom = 'seq'), 0)) + 1), ?3, ?4) ON CONFLICT(jour) DO UPDATE SET maj = excluded.maj, seq = excluded.seq, photo = excluded.photo, data = excluded.data WHERE excluded.maj > jours.maj`).bind(cle, d.maj, photo, JSON.stringify(d)).run();
        // les photos que cette journée n'utilise plus
        await env.DB.prepare('DELETE FROM photos WHERE jour = ?1 AND id NOT IN (SELECT photo FROM jours WHERE jour = ?1 AND photo IS NOT NULL)').bind(cle).run();
        return out({ ok: !!w.meta.changes });
      }
      if (quoi === 'photos' && ID.test(cle || '')) {
        if (get) {
          const r = await env.DB.prepare('SELECT data FROM photos WHERE id = ?').bind(cle).first();
          return r ? new Response(new Uint8Array(r.data), { headers: { ...head, 'Content-Type': 'image/jpeg' } }) : out({ erreur: 'Introuvable' }, 404);
        }
        const jour = url.searchParams.get('jour');
        if (put && vraiJour(jour || '')) {
          if (+request.headers.get('Content-Length') > PHOTO_MAX) return out({ erreur: 'Photo trop lourde' }, 413);
          const b = await request.arrayBuffer(), o = new Uint8Array(b);
          if (b.byteLength > PHOTO_MAX) return out({ erreur: 'Photo trop lourde' }, 413);
          if (o[0] !== 0xFF || o[1] !== 0xD8) return out({ erreur: 'Image invalide' }, 400);
          await env.DB.prepare('INSERT OR IGNORE INTO photos (id, jour, data) VALUES (?, ?, ?)').bind(cle, jour, b).run();
          return out({ ok: true });
        }
      }
      return out({ erreur: 'Requête refusée' }, 400);
    } catch (e) { console.error(e); return out({ erreur: 'Erreur de la base' }, 500); }
  },
};
