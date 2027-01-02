import test from 'node:test'; import assert from 'node:assert/strict';
import api from '../src/index.js'; import { fauxD1 } from './faux-d1.mjs';
const env = { DB: fauxD1(), MOT_DE_PASSE: 'été bleu cheval', ORIGINES: 'https://a.fr' };
const go = (path, o = {}, mdp = env.MOT_DE_PASSE, ip = '1') => api.fetch(new Request('https://x' + path, { ...o, headers: { Origin: 'https://a.fr', 'CF-Connecting-IP': ip, ...(mdp ? { Authorization: 'Bearer ' + encodeURIComponent(mdp) } : {}) } }), env);
const put = (j, d) => go('/api/jours/' + j, { method: 'PUT', body: JSON.stringify(d) });
const jpg = new Uint8Array([0xFF, 0xD8, 1, 2]);
test('journées : écriture, lecture par étapes, la plus récente gagne', async () => {
  assert.equal((await (await put('2026-12-26', { maj: 10, note: 7 })).json()).ok, true);
  assert.equal((await (await put('2026-12-26', { maj: 5, note: 1 })).json()).ok, false);
  await put('2026-12-25', { maj: 10, note: 3 }); await put('2026-12-26', { maj: 11, note: 8 });
  const t = await (await go('/api/jours?depuis=0')).json();
  assert.deepEqual(t.jours.map(x => [x.jour, x.seq, x.data.note]), [['2026-12-25', 2, 3], ['2026-12-26', 3, 8]]);
  assert.equal((await (await go('/api/jours?depuis=2')).json()).jours.length, 1);
  assert.equal((await put('2026-02-31', { maj: 1 })).status, 400);
});
test('photos : obligatoire avant la journée, anciennes effacées', async () => {
  const j = '2026-12-01', d = (id, maj) => ({ maj, photo: { id } });
  assert.equal((await put(j, d('photo-aaa', 20))).status, 422);
  const up = id => go(`/api/photos/${id}?jour=${j}`, { method: 'PUT', body: jpg });
  await up('photo-aaa'); assert.equal((await put(j, d('photo-aaa', 20))).status, 200);
  const r = await go('/api/photos/photo-aaa'); assert.deepEqual(new Uint8Array(await r.arrayBuffer()), jpg);
  await up('photo-bbb'); await put(j, d('photo-bbb', 21));
  assert.equal((await go('/api/photos/photo-aaa')).status, 404);
  assert.equal((await go(`/api/photos/photo-ccc?jour=${j}`, { method: 'PUT', body: '<svg>' })).status, 400);
});
test('mot de passe : refus, blocage, origine', async () => {
  assert.equal((await go('/api/jours', {}, null)).status, 401);
  for (let i = 0; i < 10; i++) assert.equal((await go('/api/jours', {}, 'non', '9')).status, 401);
  assert.equal((await go('/api/jours', {}, env.MOT_DE_PASSE, '9')).status, 429);
  assert.equal((await go('/api/jours')).status, 200);
  const r = await api.fetch(new Request('https://x/api/jours', { method: 'OPTIONS', headers: { Origin: 'https://b.fr' } }), env);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
});
test('notification : 21h à Paris, signature valide, appareils disparus retirés', async () => {
  const N = (adresse, action) => go('/api/notif', { method: 'PUT', body: JSON.stringify({ adresse, action }) });
  const { cle } = await (await go('/api/notif')).json(); assert.equal((await (await go('/api/notif')).json()).cle, cle);
  assert.equal((await N('https://exemple.fr/x', 'activer')).status, 400);
  assert.equal((await N('https://web.push.apple.com/a', 'activer')).status, 200); await N('https://fcm.googleapis.com/b', 'activer');
  const vrai = globalThis.fetch; let envois = [];
  globalThis.fetch = async (u, o) => { envois.push([u, o]); return new Response(null, { status: u.endsWith('/b') ? 410 : 201 }); };
  try {
    const cron = d => api.scheduled({ scheduledTime: Date.parse(d) }, env);
    await cron('2026-12-26T19:00:00Z'); await cron('2026-07-14T20:00:00Z'); assert.equal(envois.length, 0);
    await cron('2026-12-26T20:00:00Z'); assert.equal(envois.length, 2); envois.sort((a, b) => a[0] < b[0] ? 1 : -1);   // envoyées ensemble, ordre libre
    const [, t, k] = envois[0][1].headers.Authorization.match(/^vapid t=(.+), k=(.+)$/), [h, p, s] = t.split('.'), d = x => Buffer.from(x, 'base64url');
    const pub = await crypto.subtle.importKey('raw', d(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, d(s), Buffer.from(h + '.' + p)));
    assert.equal(k, cle); assert.equal(JSON.parse(d(p)).aud, 'https://web.push.apple.com');
    envois = []; await cron('2026-07-14T19:00:00Z'); assert.deepEqual(envois.map(x => x[0]), ['https://web.push.apple.com/a']);
  } finally { globalThis.fetch = vrai; }
});
test('musique : sans mot de passe, réservée au site, erreur claire', async () => {
  const vrai = globalThis.fetch; let code = 200, n = 0; globalThis.fetch = async () => { n++; return new Response('{"results":[1]}', { status: code }); };
  try {
    assert.deepEqual(await (await go('/api/musique?q=air', {}, null)).json(), { results: [1] });
    assert.equal((await api.fetch(new Request('https://x/api/musique?q=air', { headers: { Origin: 'https://b.fr' } }), env)).status, 403);
    code = 403; n = 0; assert.equal((await go('/api/musique?q=air', {}, null)).status, 502); assert.equal(n, 3);
    globalThis.fetch = async u => String(u).includes('deezer') ? Response.json({ data: [{ id: 1, title: 'T', artist: { name: 'A' }, album: { title: 'B', cover_medium: 'https://c/x.jpg' } }] }) : new Response('', { status: 403 });
    globalThis.fetch = (f => async u => String(u).includes('/album/') ? Response.json({ upc: '3700187673826' }) : f(u))(globalThis.fetch);
    assert.deepEqual(await (await go('/api/musique?titre=T&artiste=A&album=5', {}, null)).json(), { upc: ['3700187673826'], upcArtiste: [] });
    const s = await (await go('/api/musique?q=air', {}, null)).json(); assert.equal(s.results[0].trackViewUrl, 'https://music.apple.com/fr/search?term=A+T');
  } finally { globalThis.fetch = vrai; }
});
test('essais 2026 : effacés pour de bon à partir de 2027, compteur qui ne recule pas', async () => {
  const e2 = { ...env, DB: fauxD1() };
  const neuf = (await import('../src/index.js?neuf')).default, h = (p, o = {}) => neuf.fetch(new Request('https://x' + p, { ...o, headers: { Authorization: 'Bearer ' + encodeURIComponent(env.MOT_DE_PASSE) } }), e2), Q = (p, b) => h(p, { method: 'PUT', body: b instanceof Uint8Array ? b : JSON.stringify(b) });
  const vrai = Date.now; let t = Date.parse('2026-12-31T22:59:00Z'); Date.now = () => t;
  try {
    await Q('/api/photos/photo-2026?jour=2026-12-30', jpg);
    for (const [j, m] of [['2026-12-29', 1], ['2026-12-30', 2], ['2026-12-31', 3]]) await Q('/api/jours/' + j, { maj: m, note: 5, ...(m === 2 ? { photo: { id: 'photo-2026' } } : {}) });
    assert.equal((await Q('/api/effacer', { avant: '2027-01-01' })).status, 400);
    t = Date.parse('2026-12-31T23:01:00Z');   // 00h01 à Paris
    assert.equal((await Q('/api/effacer', { avant: '2028-01-01' })).status, 400);
    assert.equal((await Q('/api/effacer', { avant: '2027-01-01' })).status, 200);
    assert.equal((await h('/api/photos/photo-2026')).status, 404);
    assert.equal((await (await Q('/api/jours/2026-12-31', { maj: 9 })).json()).ok, false);
    await Q('/api/jours/2027-01-01', { maj: 5, note: 9 });
    const r = await (await h('/api/jours?depuis=3')).json();
    assert.deepEqual([r.debut, r.jours.map(x => [x.jour, x.seq])], ['2027-01-01', [['2027-01-01', 4]]]);
    assert.equal((await Q('/api/effacer', { avant: '2027-01-01' })).status, 200);
    assert.equal((await (await h('/api/jours')).json()).jours.length, 1);
  } finally { Date.now = vrai; }
});
test('notification d’un journal local : sans mot de passe, limitée, sans accès aux journées', async () => {
  const e2 = { ...env, DB: fauxD1() }, neuf = (await import('../src/index.js?local')).default, N = (b, mdp, ip = '5', o = 'https://a.fr') => neuf.fetch(new Request('https://x/api/notif', { method: 'PUT', body: JSON.stringify(b), headers: { Origin: o, 'CF-Connecting-IP': ip, ...(mdp ? { Authorization: 'Bearer ' + encodeURIComponent(mdp) } : {}) } }), e2);
  const A = i => 'https://web.push.apple.com/' + i;
  assert.equal((await N({ adresse: A(0), action: 'activer' }, null, '5', 'https://b.fr')).status, 403);
  assert.equal((await N({ adresse: A(0), action: 'essai' })).status, 400);
  for (let i = 0; i < 20; i++) assert.equal((await N({ adresse: A(i), action: 'activer' })).status, 200);
  assert.equal((await N({ adresse: A(99), action: 'activer' })).status, 409);
  assert.equal((await N({ adresse: A(0), action: 'activer' }, env.MOT_DE_PASSE)).status, 200);   // le même appareil, connecté ensuite
  const vrai = globalThis.fetch, envois = []; globalThis.fetch = async u => { envois.push(u); return new Response(null, { status: u.endsWith('/1') ? 410 : 201 }); };
  try {
    const cron = () => neuf.scheduled({ scheduledTime: Date.parse('2027-01-02T20:00:00Z') }, e2);
    await cron(); assert.equal(envois.length, 20); envois.length = 0;   // aucun doublon
    await N({ adresse: A(0), action: 'retirer' }, env.MOT_DE_PASSE); await cron(); assert.equal(envois.length, 18);
  } finally { globalThis.fetch = vrai; }
  for (let i = 0; i < 12; i++) await N({ adresse: A(2), action: 'activer' });
  assert.equal((await N({ adresse: A(2), action: 'activer' })).status, 429);
  assert.equal((await neuf.fetch(new Request('https://x/api/jours', { headers: { Origin: 'https://a.fr' } }), e2)).status, 401);
});
