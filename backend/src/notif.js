// Notifications push : le message est fixe (écrit dans sw.js), on envoie donc un simple signal, sans contenu.
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const texte = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
const ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
// Services de notification d'Apple, Google, Mozilla et Microsoft
export const adresseOk = e => { try { const u = new URL(e); return e.length < 1000 && u.protocol === 'https:' && /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/.test(u.host); } catch { return false; } };
// Clés créées au premier usage et gardées dans la base
export async function cles(env) {
  const lire = () => env.DB.prepare("SELECT valeur FROM reglages WHERE nom = 'vapid'").first();
  let r = await lire();
  if (!r) {
    const k = await crypto.subtle.generateKey(ALGO, true, ['sign', 'verify']);
    const v = JSON.stringify({ pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), prive: await crypto.subtle.exportKey('jwk', k.privateKey) });
    await env.DB.prepare("INSERT OR IGNORE INTO reglages (nom, valeur) VALUES ('vapid', ?)").bind(v).run();
    r = await lire();
  }
  return JSON.parse(r.valeur);
}
export async function envoyer(env, adresse) {
  const { pub, prive } = await cles(env), k = await crypto.subtle.importKey('jwk', prive, ALGO, false, ['sign']);
  const corps = texte({ typ: 'JWT', alg: 'ES256' }) + '.' + texte({ aud: new URL(adresse).origin, exp: Math.floor(Date.now() / 1000) + 6 * 3600, sub: String(env.ORIGINES).split(',')[0].trim() });
  const jeton = corps + '.' + b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, new TextEncoder().encode(corps)));
  const go = () => fetch(adresse, { method: 'POST', headers: { TTL: '7200', Urgency: 'high', Authorization: `vapid t=${jeton}, k=${pub}` } });
  let r = await go(); if (r.status >= 500) r = await go();
  if (r.status === 404 || r.status === 410) await env.DB.batch(['abonnes', 'invites'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE adresse = ?`).bind(adresse)));   // appareil désabonné
  if (!r.ok) console.error('Notification refusée', r.status, await r.text().catch(() => ''));
  return r.ok;
}
// Le réveil de Cloudflare est en heure UTC : on passe à 19h et 20h, et seul celui qui tombe à 21h à Paris envoie
export const estLHeure = t => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).find(p => p.type === 'hour').value === '21';
export async function rappel(env, t) {
  if (!estLHeure(t)) return;
  const r = await env.DB.prepare('SELECT adresse FROM abonnes UNION SELECT adresse FROM invites').all();
  await Promise.allSettled(r.results.map(x => envoyer(env, x.adresse)));
}
