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
