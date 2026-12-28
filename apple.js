// Retrouve la fiche exacte d'un morceau chez Apple à partir du catalogue de secours : codes-barres d'albums, puis discographie de l'artiste.
const net = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’`´]/g, "'").replace(/œ/g, 'oe').replace(/&/g, ' and ');
const mots = t => t.replace(/[^a-z0-9\u0400-\uffff]+/g, ' ').trim();
const sansFeat = t => net(t).replace(/[([]\s*(feat|ft|featuring|avec|with)\b[^)\]]*[)\]]/g, ' ').replace(/\s(feat|ft|featuring)\.?\s.*$/, '');
export const plein = t => mots(sansFeat(t));
export const simple = t => { const s = sansFeat(t); return mots(s.replace(/\s*[([].*$/, '').replace(/\s-\s.*$/, '')) || mots(s); };
const VERSION = /\b(remix|live|acoustique|acoustic|instrumental|instrumentale|karaoke|sped|slowed|demo|remaster|remastered|edit|mix|version|reprise|cover)\b/g;
const versions = t => (net(t).match(VERSION) || []).filter(x => !/^remaster|^version|^edit|^mix/.test(x)).sort().join();
const memeArtiste = (a, b) => { const x = plein(a), y = plein(b); return !!x && !!y && (x === y || ` ${y} `.includes(` ${x} `) || ` ${x} `.includes(` ${y} `) || x.replace(/ /g, '') === y.replace(/ /g, '')); };
export function choisir(liste, m) {
  let mieux = null, score = 0;
  for (const x of liste) {
    if (!x.trackName || !x.trackViewUrl || !memeArtiste(m.artiste, x.artistName) || versions(m.titre) !== versions(x.trackName)) continue;
    const ecart = m.duree && x.trackTimeMillis ? Math.abs(x.trackTimeMillis / 1000 - m.duree) : 9, p1 = plein(m.titre), p2 = plein(x.trackName), s1 = simple(m.titre), s2 = simple(x.trackName);
    let n = p1 === p2 ? 10 : s1 === s2 ? 7 : ecart <= 3 && (p1.replace(/ /g, '') === p2.replace(/ /g, '') || p2.startsWith(s1) || p1.startsWith(s2)) ? 5 : 0;
    if (!n) continue;
    n += ecart <= 3 ? 3 : ecart <= 8 ? 1 : 0; if (m.album && plein(m.album) === plein(x.collectionName)) n += 1;
    if (n > score) { score = n; mieux = x; }
  }
  return mieux;
}
const variantes = l => [...new Set(l.flatMap(u => { const c = u.replace(/^0+/, ''); return [u, c, c.padStart(12, '0')]; }))].join(',');
export async function ficheApple(m, codes, chercher) {
  const { upc = [], upcArtiste = [] } = await codes(m), etapes = [];
  const L = p => chercher({ country: 'fr', limit: 200, ...p });
  let l = upc.length ? await L({ upc: variantes(upc), entity: 'song' }) : [], r = choisir(l, m); if (r) return r;
  const artiste = x => x.find(y => y.artistId && plein(y.artistName) === plein(m.artiste)) || x.find(y => y.artistId && memeArtiste(m.artiste, y.artistName));
  let a = artiste(l); if (!a && upcArtiste.length) a = artiste(await L({ upc: variantes(upcArtiste) }));
  if (!a) return null;
  if (r = choisir(await L({ id: a.artistId, entity: 'song' }), m)) return r;
  // artiste très prolifique : on ouvre les albums dont le nom correspond
  const albums = (await L({ id: a.artistId, entity: 'album' })).filter(x => x.collectionId && [m.album, m.titre].some(t => t && simple(t) === simple(x.collectionName.replace(/ - (single|ep)$/i, '')))).slice(0, 8);
  return albums.length ? choisir(await L({ id: albums.map(x => x.collectionId).join(','), entity: 'song' }), m) : null;
}
