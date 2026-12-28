import api from '../backend/src/index.js'; import { ficheApple } from '../apple.js';
const env = { MOT_DE_PASSE: 'x', ORIGINES: 'https://a.fr' }, dodo = t => new Promise(r => setTimeout(r, t)), dit = (t, x) => console.log(`::notice title=${t}::` + String(x).slice(0, 2800));
const d = (await (await fetch('https://api.deezer.com/search?' + new URLSearchParams({ q: 'asinine si le soleil existe', limit: 6 }))).json()).data;
dit('Deezer', d.map(x => `${x.artist.name} – ${x.title} | ${x.album.title} ${x.album.id} ${x.duration}s ${x.isrc}`).join(' || '));
const x = d[0], m = { titre: x.title, artiste: x.artist.name, album: x.album.title, albumDz: x.album.id, duree: x.duration };
const r = await ficheApple(m, async () => { const j = await (await api.fetch(new Request('https://x/api/musique?' + new URLSearchParams({ titre: m.titre, artiste: m.artiste, album: m.albumDz }), { headers: { Origin: 'https://a.fr' } }), env)).json(); dit('Codes', JSON.stringify(j)); return j; },
  async p => { await dodo(3000); const y = await fetch('https://itunes.apple.com/lookup?' + new URLSearchParams(p)); const l = y.ok ? (await y.json()).results : []; dit('Apple ' + JSON.stringify({ ...p, upc: p.upc ? 'oui' : undefined }).replace(/[:,]/g, ' '), y.status + ' ' + l.length + ' ' + l.map(z => `${z.artistName} (${z.artistId}) – ${z.trackName || '[' + z.collectionName + ']'} ${Math.round((z.trackTimeMillis || 0) / 1000)}s`).join(' | ')); return l; });
dit('Résultat', r ? r.trackViewUrl : 'aucun');
