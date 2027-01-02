// D365 : une musique, une photo, une note et quelques mots par jour. Tout est d'abord écrit sur l'appareil, puis synchronisé.
import { ficheApple } from './apple.js';
const API = 'https://d365-api.jamagnaudet2.workers.dev';
// Note : du rouge (1) au vert (10)
const NOTES = ['#e8574a', '#ee7048', '#f28a47', '#f5a548', '#f7c04b', '#e9cc4e', '#cbcb55', '#a5c65b', '#7cbf60', '#4fb665'];
const IOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const VERSION = new URL(import.meta.url).searchParams.get('v') || 'locale';
// Le journal commence ici. Avant, ce sont des essais : cachés dès ce jour-là, effaçables depuis les réglages.
const DEBUT = '2027-01-01';
const $ = s => document.querySelector(s), vue = $('#vue'), son = $('#lecteur');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const lien = u => /^https:\/\//.test(u || '') ? esc(u) : '';
const couleur = n => NOTES[n - 1];
const mini = u => /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(u || '') ? u : '';

/* ---- Dates (toujours à l'heure locale) ---- */
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const date = j => { const [a, m, d] = j.split('-').map(Number); return new Date(a, m - 1, d, 12); };
const auj = () => iso(new Date());
const rang = j => { const d = date(j); return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 864e5); };
const total = a => new Date(a, 1, 29).getMonth() === 1 ? 366 : 365;
const long = j => date(j).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/* ---- Stockage sur l'appareil ---- */
const base = new Promise((ok, ko) => {
  const r = indexedDB.open('d365', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('jours'); r.result.createObjectStore('photos'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
});
const db = async (table, mode, f) => { const b = await base; return new Promise((ok, ko) => { const t = b.transaction(table, mode), r = f(t.objectStore(table)); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => ko(t.error); }); };
const lire = (t, k) => db(t, 'readonly', s => s.get(k)), ecrire = (t, k, v) => db(t, 'readwrite', s => s.put(v, k)), effacer = (t, k) => db(t, 'readwrite', s => s.delete(k));
const ls = { get: k => { try { return localStorage.getItem('d365-' + k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem('d365-' + k) : localStorage.setItem('d365-' + k, v); } catch {} } };

/* ---- État ---- */
const jours = new Map();   // jour -> { maj, musique, photo:{id,mini}, note, coche, texte, attente }
// « jour » : aujourd'hui, modifiable. « lecture » : un jour passé, ouvert depuis l'année, en consultation seulement.
let ecran = 'jour', jour = auj(), annee = +jour.slice(0, 4), mode = ls.get('mode') || 'notes', dernier = auj();
const essais = () => auj() < DEBUT ? [] : [...jours.keys()].filter(j => j < DEBUT);
const visible = j => auj() < DEBUT || j >= DEBUT;
let etatSync = ls.get('mdp') ? 'Synchronisation…' : '', tempsMsg;
const dire = t => { const f = $('#recherche'); (f.open ? f : document.body).append($('#message')); $('#message').textContent = t; clearTimeout(tempsMsg); tempsMsg = setTimeout(() => $('#message').textContent = '', 3500); };

async function noter(j, champs, enSilence) {
  const avant = jours.get(j) || {}, e = { ...avant, ...champs, maj: Math.max(Date.now(), (avant.maj || 0) + 1), attente: true };
  jours.set(j, e); if (enSilence === 'direct') dessiner(); else if (!enSilence) passage(dessiner);   // pendant la saisie, on ne redessine pas
  try { await ecrire('jours', j, e); if (avant.photo && avant.photo.id !== e.photo?.id) await effacer('photos', avant.photo.id); }
  catch { dire('Impossible d’enregistrer : la mémoire de l’appareil est peut-être pleine.'); return; }
  clearTimeout(noter.t); noter.t = setTimeout(synchro, 800);
}

// Retire de cet appareil tout ce qui précède le début du journal
async function purger(debut) {
  let n = 0;
  for (const [j, e] of [...jours]) if (j < debut) { if (e.photo) await effacer('photos', e.photo.id); await effacer('jours', j); jours.delete(j); n++; }
  ls.set('debut', debut); return n;
}
async function effacerEssais() {
  try {
    if (ls.get('mdp')) await appel('effacer', { method: 'PUT', body: JSON.stringify({ avant: DEBUT }) });
    await purger(DEBUT); dire('Les essais de 2026 sont effacés.');
  } catch (e) { dire(e.code ? e.message : 'Rien n’a été effacé : vérifie ta connexion et réessaie.'); }
  dessiner();
}

/* ---- Synchro ---- */
async function appel(chemin, o = {}) {
  const r = await fetch(API + '/api/' + chemin, { ...o, headers: ls.get('mdp') ? { Authorization: 'Bearer ' + encodeURIComponent(ls.get('mdp')) } : {} });
  if (!r.ok) { const e = new Error((await r.json().catch(() => ({}))).erreur || 'Erreur ' + r.status); e.code = r.status; throw e; }
  return r;
}
let aRedessiner = false, enCours = null, encore = false;
function synchro() { if (enCours) { encore = true; return enCours; } return enCours = faireSynchro().finally(() => { enCours = null; if (encore) { encore = false; synchro(); } }); }
async function envoyerPhoto(j, id) {
  const p = await lire('photos', id); if (!p) return false;
  await appel(`photos/${id}?jour=${j}`, { method: 'PUT', body: p }); return true;
}
async function faireSynchro() {
  if (!ls.get('mdp')) return;
  try {
    let change = false;
    for (let suite = true; suite;) {
      const r = await (await appel('jours?depuis=' + (ls.get('seq') || 0))).json(); suite = r.suite; if (r.debut && r.debut !== ls.get('debut')) change = await purger(r.debut) > 0 || change; else if (r.debut) await purger(r.debut);
      for (const x of r.jours) {
        const ici = jours.get(x.jour);
        if (!ici || x.data.maj > ici.maj) { jours.set(x.jour, x.data); await ecrire('jours', x.jour, x.data); if (ici?.photo && ici.photo.id !== x.data.photo?.id) await effacer('photos', ici.photo.id); change = true; }
        ls.set('seq', x.seq);
      }
    }
    for (const [j, e] of [...jours]) if (e.attente) {
      const { attente, ...data } = e, put = () => appel('jours/' + j, { method: 'PUT', body: JSON.stringify(data) });
      let r;
      try { r = await (await put()).json(); }
      catch (x) { if (x.code !== 422) throw x; if (!await envoyerPhoto(j, e.photo.id)) throw new Error('Une photo manque sur cet appareil'); r = await (await put()).json(); }
      // refusée : un autre appareil a écrit entre-temps, on relit
      if (!r.ok) encore = true;
      if (jours.get(j).maj === e.maj) { jours.set(j, data); await ecrire('jours', j, data); }
    }
    etatSync = 'Synchronisé à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    if (change) { if (document.activeElement?.id === 'texte' || glisse) aRedessiner = true; else dessiner(); }
  } catch (e) { etatSync = e.code ? e.message : 'Hors connexion : tout est gardé sur cet appareil.'; }
  const s = $('#etat-sync'); if (s) s.textContent = etatSync;
}

/* ---- Photo ---- */
const jpeg = (img, max, q) => { const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); return [c, q]; };
async function ajouterPhoto(f, j) {
  let u;
  try {
    u = URL.createObjectURL(f); const img = new Image(); img.src = u; await img.decode();
    const [g, q] = jpeg(img, 1500, .8), blob = await new Promise(r => g.toBlob(r, 'image/jpeg', q));
    // miniature carrée pour la mosaïque
    const m = document.createElement('canvas'), c = Math.min(img.width, img.height); m.width = m.height = 96; m.getContext('2d').drawImage(img, (img.width - c) / 2, (img.height - c) / 2, c, c, 0, 0, 96, 96);
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map(x => x.toString(16).padStart(2, '0')).join('');
    await ecrire('photos', id, await blob.arrayBuffer());
    await noter(j, { photo: { id, mini: m.toDataURL('image/jpeg', .7) } });
  } catch { dire('Cette image ne peut pas être lue. Essaie en JPEG ou PNG.'); } finally { if (u) URL.revokeObjectURL(u); }
}
let urlPhoto = { id: null, u: null };
async function montrerPhoto(id) {
  const pose = () => { const i = vue.querySelector('.photo img'); if (i && i.dataset.id === id) i.src = urlPhoto.u; };
  if (urlPhoto.id === id) return pose();
  let p = await lire('photos', id);
  if (!p && ls.get('mdp')) try { p = await (await appel('photos/' + id)).arrayBuffer(); await ecrire('photos', id, p); } catch {}
  if (!p || jours.get(jour)?.photo?.id !== id) return;
  if (urlPhoto.u) URL.revokeObjectURL(urlPhoto.u);
  urlPhoto = { id, u: URL.createObjectURL(new Blob([p], { type: 'image/jpeg' })) }; pose();
}

/* ---- Musique ---- */
const ANNEAU = '<svg class="anneau" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"/></svg>';
const LIRE = '<svg class="jeu" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 2.5l13 7.5-13 7.5z"/></svg>' + ANNEAU, PAUSE = '<svg class="jeu" viewBox="0 0 20 20" aria-hidden="true"><path d="M4 3h4v14H4zM12 3h4v14h-4z"/></svg>' + ANNEAU;
const icone = d => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`, PLUS = icone('M10 3v14M3 10h14'), GAUCHE = icone('M12.5 4l-6 6 6 6'), DROITE = icone('M7.5 4l6 6-6 6'), POINTS = '<svg viewBox="0 0 20 20" aria-hidden="true" style="stroke-width:3.4"><path d="M4 10h.01M10 10h.01M16 10h.01"/></svg>';
const boutonLire = m => lien(m.extrait) ? `<button class="rond lire" data-extrait="${lien(m.extrait)}" aria-label="Écouter un extrait">${LIRE}</button>` : '<span></span>';
function majLecture() { document.querySelectorAll('[data-extrait]').forEach(b => { const on = !son.paused && son.src === b.dataset.extrait; if (b.classList.contains('joue') !== on || !b.firstChild) { b.classList.toggle('joue', on); b.innerHTML = on ? PAUSE : LIRE; } b.setAttribute('aria-label', on ? 'Arrêter l’extrait' : 'Écouter un extrait'); }); }
['play', 'pause', 'ended'].forEach(e => son.addEventListener(e, majLecture));
son.addEventListener('timeupdate', () => document.querySelectorAll('.joue').forEach(b => b.style.setProperty('--p', son.duration ? son.currentTime / son.duration : 0)));
const infos = m => `<span><strong>${esc(m.titre)}</strong><small>${esc(m.artiste)}</small></span>`;
const pochette = m => lien(m.pochette) ? `<img src="${lien(m.pochette)}" alt="" loading="lazy">` : '<img src="icon-192.png" alt="">';
let tour = 0, trouves = [], tempsRech;
const enMusique = x => ({ id: x.trackId, titre: x.trackName, artiste: x.artistName, album: x.collectionName, pochette: (x.artworkUrl100 || '').replace('100x100', '200x200'), extrait: x.previewUrl, lien: (x.trackViewUrl || '').replace(/[?&]uo=\d+/, ''), ...(x.albumDz ? { albumDz: x.albumDz, duree: x.duree } : {}) });
// Un morceau trouvé dans le catalogue de secours : on cherche sa fiche exacte chez Apple (lien direct, extrait), en arrière-plan
const essayes = new Map();   // morceau -> 'cours' | 'absent' | 'erreur'
const etatFiche = m => !String(m.id).startsWith('dz') ? '' : essayes.get(m.id) === 'cours' ? '<p class="etat">Recherche du morceau exact…</p>' : essayes.get(m.id) ? `<p class="etat">${essayes.get(m.id) === 'absent' ? 'Morceau exact introuvable chez Apple : le bouton ouvre une recherche.' : 'Apple ne répond pas : le bouton ouvre une recherche.'} <button class="lien" data-retrouver>Réessayer</button></p>` : '';
const majFiche = j => { const p = vue.querySelector('#fiche'); if (p && ecran !== 'annee' && jour === j) p.innerHTML = etatFiche(jours.get(j)?.musique || {}); };
async function completer(j) {
  const m = jours.get(j)?.musique; if (!m || !String(m.id).startsWith('dz') || essayes.has(m.id) || !navigator.onLine) return;
  essayes.set(m.id, 'cours'); majFiche(j);
  try {
    const r = await ficheApple(m,
      async () => (await fetch(API + '/api/musique?' + new URLSearchParams({ titre: m.titre, artiste: m.artiste, album: m.albumDz || '' }))).json(),
      async p => { const x = await fetch('https://itunes.apple.com/lookup?' + new URLSearchParams(p)); if (!x.ok) throw new Error('Apple ' + x.status); return (await x.json()).results || []; });
    essayes.set(m.id, 'absent');
    if (r && jours.get(j)?.musique?.id === m.id) await noter(j, { musique: enMusique(r) }, document.activeElement?.id === 'texte' || glisse ? true : 'direct');
  } catch (e) { console.error(e); essayes.set(m.id, 'erreur'); }
  majFiche(j);
}
// Sur iPhone, « music:// » ouvre directement l'app Musique
const versApple = u => lien(u).replace(/^https:(?=\/\/music\.apple\.com\/)/, IOS ? 'music:' : 'https:');
const ligne = (m, i) => `<div class="ligne"><button class="titre" data-choisir="${i}">${pochette(m)}${infos(m)}</button>${boutonLire(m)}</div>`;
const aide = q => `<div class="aide"><h2>Depuis l’app Apple Music</h2><ol><li>Ouvre le morceau, touche ••• puis Partager, puis Copier.</li><li>Reviens ici et touche « Coller le lien ».</li></ol><div class="rang"><button type="button" class="btn" data-coller>Coller le lien</button><a class="btn clair" href="https://music.apple.com/fr/search?${esc(new URLSearchParams({ term: q || '' }))}" target="_blank" rel="noopener">Ouvrir Apple Music</a></div></div>`;
// Lien partagé depuis Apple Music : …/fr/album/titre/123?i=456 ou …/fr/song/titre/456
function lireLien(t) {
  const u = (t.match(/https:\/\/(?:geo\.)?music\.apple\.com\/\S+/) || [])[0]; if (!u) return null;
  try { const x = new URL(u), p = x.pathname.split('/').filter(Boolean), pays = /^[a-z]{2}$/.test(p[0]) ? p.shift() : 'fr', id = x.searchParams.get('i') || (p[0] === 'song' ? p.at(-1) : ''); return { url: x.href, pays, id: /^\d+$/.test(id) ? id : null, nom: p.length > 2 ? decodeURIComponent(p[1]).replace(/-/g, ' ') : '' }; } catch { return null; }
}
async function parLien(l) {
  const n = ++tour, zone = $('#resultats');
  if (!l.id) { trouves = []; zone.innerHTML = `<p>Ce lien n’est pas celui d’un morceau. Partage un titre, pas un album ni un artiste.</p>${aide()}`; return; }
  zone.textContent = 'Lecture du lien…'; let m;
  try { const x = await fetch('https://itunes.apple.com/lookup?' + new URLSearchParams({ id: l.id, country: l.pays })); const r = (await x.json()).results?.find(y => y.trackName); if (r) m = enMusique(r); } catch {}
  if (n !== tour) return;
  // Apple muet : on garde au moins le titre et le lien
  if (!m) { const nom = l.nom || 'Morceau Apple Music'; m = { id: +l.id, titre: nom[0].toUpperCase() + nom.slice(1), artiste: 'Apple Music', pochette: '', lien: l.url }; }
  trouves = [m]; zone.innerHTML = ligne(m, 0);
}
async function chercher(q) {
  const l = lireLien(q); if (l) return parLien(l);
  const n = ++tour, zone = $('#resultats'); if (q.trim().length < 2) { trouves = []; zone.innerHTML = aide(); return; }
  zone.textContent = 'Recherche…';
  const direct = async () => { const x = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ term: q, country: 'FR', media: 'music', entity: 'song', limit: 20, explicit: 'Yes' })); if (!x.ok) throw new Error('Apple ' + x.status); return x.json(); };
  const relais = async () => { const x = await fetch(API + '/api/musique?q=' + encodeURIComponent(q), ls.get('mdp') ? { headers: { Authorization: 'Bearer ' + encodeURIComponent(ls.get('mdp')) } } : {}); if (!x.ok) throw new Error('Relais ' + x.status); return x.json(); };
  // sur iPhone, Apple renvoie l'appel direct vers l'app Musique : on passe d'abord par notre serveur
  let r, erreur = '';
  for (const f of IOS || location.search === '?relais' ? [relais, direct] : [direct, relais]) try { r = await f(); break; } catch (e) { erreur += ' ' + e.message; if (n !== tour) return; }
  if (n !== tour) return;
  if (!r) { trouves = []; zone.innerHTML = navigator.onLine ? `<p>La recherche ne répond pas pour le moment. <small>(${esc(erreur.trim())})</small></p>${aide(q)}` : 'Pas de connexion internet.'; return; }
  trouves = (r.results || []).filter(x => x.trackName).map(enMusique);
  zone.innerHTML = trouves.length ? trouves.map(ligne).join('') : `<p>Aucun titre trouvé.</p>${aide(q)}`;
}

/* ---- Écrans ---- */
const chiffres = n => [...String(n)].map(c => `<i>${c}</i>`).join('');
const tete = (e, change) => `<div class="tete ${e.photo ? 'photo' : ''}">${e.photo ? `<img src="${mini(e.photo.mini)}" data-id="${esc(e.photo.id)}" alt="Photo du jour">${change ? '<button data-actions="photo" aria-label="Modifier la photo"></button>' : ''}` : ''}<h1>${long(jour)}</h1><div class="numero"><b>${chiffres(rang(jour))}</b><span>/${total(+jour.slice(0, 4))}</span></div></div>`;
const ecouter = m => lien(m.lien) ? `<a class="btn clair ouvrir" href="${versApple(m.lien)}" ${IOS ? '' : 'target="_blank"'} rel="noopener">Écouter dans Apple Music</a><div id="fiche" aria-live="polite">${etatFiche(m)}</div>` : '';
const curseur = (n, fixe) => `<div class="curseur ${fixe ? 'fixe' : ''}" data-v="${n || 0}" style="--v:${n || 0};${n ? `--c:${couleur(n)}` : ''}" ${fixe ? `role="img" aria-label="${n} sur 10"` : `role="slider" tabindex="0" aria-label="Comment ça va ?" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${n || 0}" aria-valuetext="${n ? n + ' sur 10' : 'Pas encore noté'}"`}>${fixe ? '' : '<span class="aide-note">Glisse pour noter</span>' + NOTES.map((_, i) => `<span data-note="${i + 1}" style="--n:${i + 1}"></span>`).join('')}<span class="bouton">${n || ''}</span></div>`;
const DESSIN = '<svg class="dessin" viewBox="6 2 12 20" aria-hidden="true"><path d="M7.5 3h9l.3 5.2a4.8 4.8 0 0 1-9.6 0zM12 13v8M8.5 21h7"/></svg>';
const COCHE = '<span class="rond-coche"><svg viewBox="0 0 20 20" aria-hidden="true"><path pathLength="1" d="M4.5 10.5l3.8 3.8 7.4-8"/></svg></span>';
const avecCase = () => !LOCAL() || [...jours.values()].some(e => e.coche);
function vueJour() {
  const e = jours.get(jour) || {}, m = e.musique;
  return `${tete(e, true)}${installer()}${e.photo ? '' : `<button class="ajout" data-photo>${PLUS}Photo du jour</button>`}
  <div class="bloc">${m ? `<div class="musique titre">${pochette(m)}${infos(m)}${boutonLire(m)}<button class="rond" data-actions="musique" aria-label="Modifier la musique">${POINTS}</button></div>${ecouter(m)}` : `<button class="ligne-ajout" data-musique><span class="rond">${PLUS}</span>Musique du jour</button>`}</div>
  <div class="humeur"><h2>Comment ça va ?</h2>${curseur(e.note)}</div>
  ${avecCase() ? `<button class="coche" data-coche role="checkbox" aria-label="Case du jour" aria-checked="${!!e.coche}">${DESSIN}${COCHE}</button>` : ''}
  <textarea id="texte" data-pour="${jour}" maxlength="5000" rows="4" aria-label="Quelques mots" placeholder="Quelques mots sur ce jour">${esc(e.texte)}</textarea>${conseil()}`;
}
const rempli = e => e && (e.musique || e.photo || e.note || e.coche || e.texte);
const voisin = (j, sens) => [...jours].filter(([k, e]) => rempli(e) && visible(k) && (sens < 0 ? k < j : k > j && k < auj())).map(x => x[0]).sort().at(sens < 0 ? -1 : 0);
function vueLecture() {
  const e = jours.get(jour) || {}, m = e.musique, av = voisin(jour, -1), ap = voisin(jour, 1);
  return `<div class="lecture-nav"><button class="rond verre" data-vue="annee" aria-label="Retour à l’année">${GAUCHE}</button><button class="rond verre" data-jour="${av || ''}" aria-label="Jour rempli précédent" ${av ? '' : 'disabled'}>${icone('M4 12.5l6-6 6 6')}</button><button class="rond verre" data-jour="${ap || ''}" aria-label="Jour rempli suivant" ${ap ? '' : 'disabled'}>${icone('M4 7.5l6 6 6-6')}</button></div>
  ${tete(e)}
  ${m ? `<div class="bloc"><div class="musique titre">${pochette(m)}${infos(m)}${boutonLire(m)}</div>${ecouter(m)}</div>` : ''}
  ${e.note ? `<div class="humeur">${curseur(e.note, true)}</div>` : ''}
  ${e.coche ? `<div class="coche" role="img" aria-label="Coché" aria-checked="true">${DESSIN}${COCHE}</div>` : ''}
  ${e.texte ? `<p class="ecrit">${esc(e.texte)}</p>` : ''}${rempli(e) ? '' : '<p class="vide">Rien de noté ce jour-là.</p>'}`;
}
function vueAnnee() {
  const liste = [...jours].filter(([j, e]) => +j.slice(0, 4) === annee && rempli(e)).sort((a, b) => a[0] < b[0] ? 1 : -1), notes = liste.map(x => x[1].note).filter(Boolean);
  const n = liste.length, bilan = n ? [`${n} jour${n > 1 ? 's' : ''} sur ${total(annee)}`, notes.length && `moyenne ${(notes.reduce((a, b) => a + b, 0) / notes.length).toFixed(1).replace('.', ',')}/10`].filter(Boolean).join(', ') : 'Aucun jour rempli pour cette année.';
  let cases = [...'JFMAMJJASOND'].map(m => `<span>${m}</span>`).join('');
  for (let d = 1; d <= 31; d++) for (let m = 0; m < 12; m++) {
    const x = new Date(annee, m, d, 12); if (x.getMonth() !== m) { cases += '<i></i>'; continue; }
    const j = iso(x), e = jours.get(j) || {}, im = mode === 'photos' ? mini(e.photo?.mini) : mode === 'pochettes' ? lien(e.musique?.pochette) : '', c = mode === 'notes' && couleur(e.note);
const p = rempli(e) && j <= auj();
    cases += `<button data-jour="${j}" class="${j === auj() ? 'auj ' : ''}${im ? 'plein image' : c ? 'plein' : p ? 'plein seul' : ''}" style="${c ? `--c:${c}` : im ? `--im:url('${im}')` : ''}" aria-label="${date(j).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}" ${j === auj() || p ? '' : 'disabled'}></button>`;
  }
  const sons = liste.filter(x => x[1].musique);
  return `<div class="an"><h1>${annee}</h1><button class="rond" data-an="-1" aria-label="Année précédente" ${annee <= +(auj() < DEBUT ? auj() : DEBUT).slice(0, 4) ? 'disabled' : ''}>${GAUCHE}</button><button class="rond" data-an="1" aria-label="Année suivante" ${annee >= +auj().slice(0, 4) ? 'disabled' : ''}>${DROITE}</button></div><p class="bilan">${bilan}</p>
  <div class="choix"><i></i>${['notes', 'photos', 'pochettes'].map(x => `<button data-mode="${x}" aria-pressed="${x === mode}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div><div class="mosaique">${cases}</div>
  ${sons.length ? `<h2>Bande-son<small>${sons.length} titre${sons.length > 1 ? 's' : ''}</small></h2><div class="liste">${sons.map(([j, e]) => `<button class="titre" data-jour="${j}">${pochette(e.musique)}${infos(e.musique)}<time>${date(j).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</time></button>`).join('')}</div>` : ''}`;
}
function vueNotif() {
  if (!('Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator)) return `<p>${IOS ? 'Sur iPhone, ajoute d’abord D365 à l’écran d’accueil (Partager, puis Sur l’écran d’accueil) et ouvre l’app depuis son icône.' : 'Ce navigateur ne permet pas les notifications.'}</p>`;
  if (Notification.permission === 'denied') return '<p>Les notifications de D365 sont bloquées. Autorise-les dans les réglages de ton appareil.</p>';
  return ls.get('notif') ? '<p>« C’est l’heure », chaque jour à 21h sur cet appareil.</p><div class="rang"><button class="btn" data-notif="essai">Envoyer un essai</button><button class="btn clair" data-notif="retirer">Désactiver</button></div>'
    : '<p>« C’est l’heure », chaque jour à 21h, heure de Paris.</p><button class="btn" data-notif="activer">Activer</button>';
}
const LOCAL = () => !ls.get('mdp');   // journal gardé seulement sur cet appareil
let connexion = false;
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`, ecart = (a, b) => Math.round((date(b) - date(a)) / 864e5);
function vueReglages() {
  const sauve = ls.get('sauve'), depuis = sauve && ecart(sauve, auj());
  const sync = LOCAL() ? (connexion ? `<h2>Synchronisation</h2><p id="etat-sync">${esc(etatSync || 'Entre le même mot de passe sur chaque appareil pour retrouver ton journal partout.')}</p><form id="connexion"><label>Mot de passe<input class="champ" type="password" name="mdp" autocomplete="current-password" required></label><button class="btn">Connecter</button></form>` : '<button class="lien discret" data-connexion>J’ai un mot de passe</button>')
    : `<h2>Synchronisation</h2><p id="etat-sync">${esc(etatSync)}</p><div class="rang"><button class="btn" data-sync>Synchroniser</button><button class="btn clair" data-oublier>Déconnecter cet appareil</button></div>`;
  const sauvegarde = LOCAL() ? `Ton journal n’existe que sur cet appareil. Exporte-le de temps en temps pour ne rien perdre. ${sauve ? (depuis ? `Dernière sauvegarde il y a ${pluriel(depuis, 'jour')}.` : 'Dernière sauvegarde aujourd’hui.') : 'Aucune sauvegarde pour l’instant.'}` : 'Un fichier avec tes journées et les photos présentes sur cet appareil.';
  return `<div class="reg"><h1 class="grand">Réglages</h1>${LOCAL() ? '' : sync}
  <h2>Notification</h2>${vueNotif()}
  <h2>Sauvegarde</h2><p>${sauvegarde}</p><div class="rang"><button class="btn ${LOCAL() ? '' : 'clair'}" data-exporter>Exporter</button><button class="btn clair" data-importer>Importer</button></div>${essais().length ? `<h2>Essais 2026</h2><p>${pluriel(essais().length, 'jour')} d’essai, déjà caché${essais().length > 1 ? 's' : ''} de l’année. Tu peux les effacer pour de bon.</p><button class="btn clair" data-actions="essais">Effacer les essais 2026</button>` : ''}${LOCAL() ? sync : ''}<p class="version">Version ${VERSION}</p></div>`;
}
// Journal local : un seul conseil à la fois, au bon moment
const aInstaller = () => LOCAL() && IOS && !navigator.standalone;
const installer = () => aInstaller() ? '<div class="conseil"><p>Avant de commencer, touche Partager, puis « Sur l’écran d’accueil ». Ouvre ensuite D365 depuis son icône : ton journal y restera.</p></div>' : '';
function conseil() {
  if (!LOCAL() || aInstaller()) return '';
  const n = [...jours].filter(([j, e]) => rempli(e) && visible(j)).length, sauve = ls.get('sauve'), tard = ls.get('tard');
  if (n < 7 || (sauve && ecart(sauve, auj()) < 30) || (tard && ecart(tard, auj()) < 7)) return '';
  return '<div class="conseil"><p>Ton journal n’existe que sur cet appareil. Garde une copie pour ne rien perdre.</p><div class="rang"><button class="btn" data-exporter>Exporter</button><button class="btn clair" data-tard>Plus tard</button></div></div>';
}
let chiffresAvant = '';
function dessiner() {
  const foc = document.activeElement?.matches?.('.curseur');
  if (ecran === 'reglages' && $('#connexion input')?.value) return;   // ne pas effacer une saisie
  vue.className = ecran; vue.innerHTML = ecran === 'jour' ? vueJour() : ecran === 'lecture' ? vueLecture() : ecran === 'annee' ? vueAnnee() : vueReglages();
  const surJour = ecran === 'jour' || ecran === 'lecture';
  $('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor;
  $('#barre').innerHTML = surJour ? `<b>${rang(jour)}</b>${ecran === 'jour' ? `<span>${date(jour).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</span>` : `<span>${date(jour).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</span>`}` : ecran === 'annee' ? `<b>${annee}</b>` : 'Réglages';
  document.querySelectorAll('nav button').forEach(b => b.toggleAttribute('aria-current', b.dataset.vue === (ecran === 'lecture' ? 'annee' : ecran)));
  $('#barre').classList.toggle('surjour', surJour); placer(); etirer(); defiler(); if (surJour) rouler(); if (foc) vue.querySelector('.curseur')?.focus({ preventScroll: true });
  hauteur($('#texte')); majLecture(); if (surJour) completer(jour); const p = surJour && jours.get(jour)?.photo; if (p) montrerPhoto(p.id);
}

/* ---- Mouvement ---- */
const CALME = matchMedia('(prefers-reduced-motion: reduce)');
// Passage animé entre deux états de l'écran, quand le navigateur sait le faire
function passage(f, apres) {
  if (!document.startViewTransition || CALME.matches || document.hidden) { f(); apres?.(); return; }
  const h = document.documentElement; h.classList.add('passe'); const t = passage.t = document.startViewTransition(f); t.updateCallbackDone.catch(e => console.error(e)); t.ready.catch(() => {}); const fin = () => { apres?.(); if (passage.t === t) h.classList.remove('passe'); }; t.finished.then(fin, fin);
}
// Les pastilles du menu et du sélecteur glissent vers le choix actif
function placer() { for (const [z, b] of [['nav', 'nav [aria-current]'], ['.choix', '.choix [aria-pressed=true]']]) { const c = $(z), a = $(b); if (c && a) { c.style.setProperty('--x', a.offsetLeft + 'px'); c.style.setProperty('--l', a.offsetWidth + 'px'); } } }
// « /365 » occupe exactement la largeur que le numéro laisse libre, sans jamais dépasser sa taille
function etirer() {
  const z = vue.querySelector('.numero'); if (!z) return; const [b, t] = z.children, max = parseFloat(getComputedStyle(b).fontSize);
  t.style.fontSize = '100px'; const large = t.getBoundingClientRect().width / 100, libre = z.clientWidth - b.offsetWidth - b.offsetLeft - max * .07;   // la marge laisse la place à la pente de l'italique
  t.style.fontSize = Math.max(17, Math.min(max, libre / (large + .04))) + 'px';
}
// Seuls les chiffres du numéro qui changent défilent
function rouler() {
  const l = [...vue.querySelectorAll('.numero b i')], n = l.map(x => x.textContent).join(''), avant = chiffresAvant.padStart(n.length); chiffresAvant = n;
  if (CALME.matches || n === avant) return; const sens = +n >= +avant ? 1 : -1;
  l.forEach((x, i) => n[i] !== avant[i] && x.animate([{ transform: `translateY(${sens * 45}%)`, opacity: 0, filter: 'blur(14px)' }, { transform: 'none', opacity: 1, filter: 'none' }], { duration: 800, delay: i * 90, easing: 'cubic-bezier(.2,.9,.25,1)', fill: 'backwards' }));
}
// Les jours apparaissent en vague
function vague() {
  if (CALME.matches) return;
  vue.querySelectorAll('.mosaique .plein').forEach(b => { const [, m, d] = b.dataset.jour.split('-').map(Number); b.animate([{ transform: 'scale(.2)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 480, delay: (m + d) * 9, easing: 'cubic-bezier(.34,1.45,.64,1)', fill: 'backwards' }); });
}
// Au défilement : la photo glisse plus lentement, puis le numéro passe dans la barre du haut
let prevu = false;
function defiler() {
  prevu = false; const y = scrollY, t = vue.querySelector('.tete,.an,.grand'), st = document.documentElement.style;
  st.setProperty('--y', Math.max(0, y)); st.setProperty('--tire', Math.max(0, -y) / 400);
  $('#barre').classList.toggle('vue', !!t && y > 20 && t.getBoundingClientRect().bottom < 70);
}
addEventListener('scroll', () => { if (!prevu) { prevu = true; requestAnimationFrame(defiler); } }, { passive: true });
addEventListener('resize', () => { placer(); etirer(); }); addEventListener('touchstart', () => {}, { passive: true });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { $('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor; });

/* ---- Curseur de la note ---- */
let glisse = null;
function regler(c, v) { c.dataset.v = v; c.style.setProperty('--v', v); v ? c.style.setProperty('--c', couleur(v)) : c.style.removeProperty('--c'); c.querySelector('.bouton').textContent = v || ''; c.setAttribute('aria-valuenow', v); c.setAttribute('aria-valuetext', v ? v + ' sur 10' : 'Pas encore noté'); }
const garderNote = v => { if (nouveauJour()) return dire('Un nouveau jour a commencé.'); if ((jours.get(jour)?.note || 0) !== v) noter(jour, { note: v || null }, true); };
const valeur = (c, x) => { const b = c.getBoundingClientRect(); return Math.max(0, Math.min(10, Math.round((x - b.left - 30) / (b.width - 60) * 10))); };
vue.addEventListener('pointerdown', e => { const c = e.target.closest('.curseur:not(.fixe)'); if (!c || e.button) return; glisse = { c, x: e.clientX, avant: +c.dataset.v }; try { c.setPointerCapture(e.pointerId); } catch {} c.classList.add('glisse'); });
vue.addEventListener('pointermove', e => { if (glisse && (glisse.bouge ||= Math.abs(e.clientX - glisse.x) > 4)) regler(glisse.c, valeur(glisse.c, e.clientX)); });
vue.addEventListener('pointerup', e => { if (!glisse) return; const { c } = glisse; glisse = null; c.classList.remove('glisse'); regler(c, valeur(c, e.clientX)); garderNote(+c.dataset.v); });
vue.addEventListener('pointercancel', () => { if (!glisse) return; const { c, avant } = glisse; glisse = null; c.classList.remove('glisse'); regler(c, avant); });
vue.addEventListener('keydown', e => { const c = e.target.closest?.('.curseur:not(.fixe)'); if (!c) return; const v = +c.dataset.v, n = { ArrowRight: v + 1, ArrowUp: v + 1, ArrowLeft: v - 1, ArrowDown: v - 1, Home: 0, End: 10 }[e.key]; if (n == null) return; e.preventDefault(); regler(c, Math.max(0, Math.min(10, n))); garderNote(+c.dataset.v); });

const hauteur = t => { if (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; } };
let hautAnnee = 0;
const aller = (e, j, cle) => {
  if (ecran === 'annee') hautAnnee = scrollY;
  const de = ecran, quitte = jour, retour = de === 'lecture' && e === 'annee', caseDe = x => vue.querySelector(`.mosaique [data-jour="${x}"]`);
  ecran = e; jour = j || auj(); if (e === 'lecture') annee = +jour.slice(0, 4);
  son.pause(); let liee = de === 'annee' && cle; if (liee) liee.style.viewTransitionName = 'tete';   // la case touchée devient l'écran du jour, et inversement
  passage(() => { if (liee) liee.style.viewTransitionName = ''; dessiner(); scrollTo(0, retour ? hautAnnee : 0); defiler(); if (retour && (liee = caseDe(quitte))) liee.style.viewTransitionName = 'tete'; else liee = null; if (e === 'annee' && !retour) vague(); }, () => { if (liee) liee.style.viewTransitionName = ''; });
};
// Minuit est passé : l'écran du jour passe au nouveau jour, sans couper une saisie ou un choix en cours
function nouveauJour() {
  if (dernier === auj() || document.activeElement?.id === 'texte' || $('#recherche').open) return false;
  if (annee === +dernier.slice(0, 4)) annee = +auj().slice(0, 4);
  dernier = auj(); if (ecran === 'jour') jour = auj(); dessiner(); return true;
}

/* ---- Notification de 21h ---- */
const direNotif = (adresse, action) => appel('notif', { method: 'PUT', body: JSON.stringify({ adresse, action }) });
async function abonner() {
  const { cle } = await (await appel('notif')).json(), k = Uint8Array.from(atob(cle.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt());
  const pm = (await navigator.serviceWorker.ready).pushManager, o = { userVisibleOnly: true, applicationServerKey: k };
  let a; try { a = await pm.subscribe(o); } catch (e) { const vieux = await pm.getSubscription(); if (!vieux) throw e; await vieux.unsubscribe(); a = await pm.subscribe(o); }   // clé changée
  await direNotif(a.endpoint, 'activer'); return a;
}
async function desabonner() {
  const a = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); ls.set('notif', null);
  if (a) { await direNotif(a.endpoint, 'retirer').catch(() => {}); await a.unsubscribe(); }
}
async function notif(action) {
  try {
    if (action === 'activer') {
      if (await Notification.requestPermission() !== 'granted') { dessiner(); return dire('Notifications non autorisées.'); }
      await abonner(); ls.set('notif', 1); dire('C’est activé, à 21h chaque jour.');
    } else if (action === 'essai') { await direNotif((await abonner()).endpoint, 'essai'); dire('Essai envoyé.'); }
    else { await desabonner(); dire('Notification désactivée.'); }
  } catch (e) { console.error(e); dire(e.code >= 400 ? e.message : 'Impossible pour le moment. Vérifie ta connexion et réessaie.'); }
  dessiner();
}

/* ---- Sauvegarde ---- */
const b64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(new Blob([b])); });
async function exporter() {
  const photos = {}; for (const [, e] of jours) if (e.photo) { const p = await lire('photos', e.photo.id); if (p) photos[e.photo.id] = await b64(p); }
  const fait = () => { ls.set('sauve', auj()); dessiner(); };
  const f = new File([JSON.stringify({ d365: 1, jours: Object.fromEntries(jours), photos })], `D365-${auj()}.json`, { type: 'application/json' });
  if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer:coarse)').matches) try { await navigator.share({ files: [f] }); return fait(); } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); fait(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function importer(f) {
  try {
    const d = JSON.parse(await f.text()); if (d.d365 !== 1) throw 0; let n = 0;
    for (const [j, e] of Object.entries(d.jours)) if (/^\d{4}-\d\d-\d\d$/.test(j) && j >= (ls.get('debut') || '') && e.maj > (jours.get(j)?.maj || 0)) {
      const p = e.photo && d.photos[e.photo.id]; if (p) await ecrire('photos', e.photo.id, Uint8Array.from(atob(p), c => c.charCodeAt()).buffer);
      const x = { ...e, attente: true }; jours.set(j, x); await ecrire('jours', j, x); n++;
    }
    dessiner(); dire(n ? `${n} jour${n > 1 ? 's' : ''} importé${n > 1 ? 's' : ''}.` : 'Rien de plus récent dans ce fichier.'); synchro();
  } catch { dire('Ce fichier n’est pas une sauvegarde D365.'); }
}

/* ---- Actions ---- */
document.addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return; const d = b.dataset;
  if (b.closest('#actions')) $('#actions').close();
  const modifie = 'coche' in d || 'photo' in d || d.sans || 'musique' in d;
  if (modifie && (ecran !== 'jour' || nouveauJour())) return ecran === 'jour' && dire('Un nouveau jour a commencé.');
  if (d.vue) aller(d.vue);
  else if (d.jour) aller(d.jour === auj() ? 'jour' : 'lecture', d.jour, b.closest('.mosaique') && b);
  else if (d.actions) { $('#actions').innerHTML = d.actions === 'essais' ? '<p class="alerte">Les photos, musiques, notes et textes de 2026 seront supprimés de tous tes appareils et du serveur. C’est irréversible.</p><button class="retire" data-effacer>Effacer définitivement</button><button data-exporter>Exporter d’abord</button><button class="annule">Annuler</button>' : d.actions === 'photo' ? '<button data-photo>Changer la photo</button><button class="retire" data-sans="photo">Retirer la photo</button><button class="annule">Annuler</button>' : '<button data-musique>Changer la musique</button><button class="retire" data-sans="musique">Retirer la musique</button><button class="annule">Annuler</button>'; $('#actions').showModal(); }
  else if (d.an) { annee += +d.an; passage(() => { dessiner(); vague(); }); }
  else if (d.mode) { mode = d.mode; ls.set('mode', mode); const z = $('.choix'), x = [z.style.getPropertyValue('--x'), z.style.getPropertyValue('--l')]; dessiner(); const c = $('.choix'), v = [c.style.getPropertyValue('--x'), c.style.getPropertyValue('--l')]; c.style.setProperty('--x', x[0]); c.style.setProperty('--l', x[1]); c.offsetWidth; c.style.setProperty('--x', v[0]); c.style.setProperty('--l', v[1]); vague(); }
  else if ('photo' in d) { $('#fichier').dataset.jour = jour; $('#fichier').click(); }
  else if ('coche' in d) { const v = !jours.get(jour)?.coche; b.setAttribute('aria-checked', v); noter(jour, { coche: v || null }, true); }
  else if (d.sans) { if (d.sans === 'musique') son.pause(); noter(jour, { [d.sans]: null }); }
  else if ('musique' in d) { son.pause(); $('#recherche').showModal(); if (!$('#resultats').innerHTML) $('#resultats').innerHTML = aide(); $('#q').focus(); $('#q').select(); }
  else if (d.extrait) { if (!son.paused && son.src === d.extrait) son.pause(); else { son.src = d.extrait; son.play().catch(() => dire('Extrait indisponible.')); } }
  else if ('coller' in d) (async () => {
    let t; try { t = await navigator.clipboard.readText(); } catch { $('#q').focus(); return dire('Colle le lien dans le champ de recherche.'); }
    const l = lireLien(t); if (!l) return dire('Pas de lien Apple Music copié pour le moment.');
    $('#q').value = t.trim(); parLien(l);
  })();
  else if ('retrouver' in d) { essayes.delete(jours.get(jour)?.musique?.id); completer(jour); }
  else if (d.choisir) { noter(jour, { musique: trouves[d.choisir] }); $('#recherche').close(); }
  else if (b.id === 'fermer') $('#recherche').close();
  else if ('effacer' in d) effacerEssais();
  else if ('sync' in d) { etatSync = 'Synchronisation…'; dessiner(); synchro(); }
  else if (d.notif) { b.disabled = true; notif(d.notif); }
  else if ('oublier' in d) (async () => { if (ls.get('notif')) await desabonner().catch(() => {}); ls.set('mdp', null); ls.set('seq', null); etatSync = ''; connexion = false; dessiner(); })();
  else if ('exporter' in d) exporter();
  else if ('connexion' in d) { connexion = true; dessiner(); $('#connexion input').focus(); }
  else if ('tard' in d) { ls.set('tard', auj()); dessiner(); }
  else if ('importer' in d) $('#import').click();
});
vue.addEventListener('input', e => { const t = e.target; if (t.id === 'texte') { hauteur(t); noter(t.dataset.pour, { texte: t.value.trim() ? t.value : null }, true); } });
// une mise à jour arrivée pendant la saisie s'affiche après, sans gêner le bouton qu'on vient de toucher
vue.addEventListener('focusout', e => { if (e.target.id === 'texte') setTimeout(() => { if (aRedessiner && document.activeElement?.id !== 'texte') { aRedessiner = false; dessiner(); } }, 300); });
$('#recherche').addEventListener('close', () => { son.pause(); document.body.append($('#message')); });
document.querySelectorAll('dialog').forEach(x => x.addEventListener('click', e => { if (e.target === x) x.close(); }));   // toucher à côté ferme la feuille
$('#q').addEventListener('input', () => { clearTimeout(tempsRech); tempsRech = setTimeout(() => chercher($('#q').value), 600); });
$('#form-rech').addEventListener('submit', e => { e.preventDefault(); clearTimeout(tempsRech); chercher($('#q').value); $('#q').blur(); });
$('#fichier').addEventListener('change', e => { const f = e.target.files[0]; if (f) ajouterPhoto(f, e.target.dataset.jour); e.target.value = ''; });
$('#import').addEventListener('change', e => { const f = e.target.files[0]; if (f) importer(f); e.target.value = ''; });
document.addEventListener('submit', async e => {
  if (e.target.id !== 'connexion') return; e.preventDefault();
  const i = e.target.mdp; ls.set('mdp', i.value.trim()); ls.set('seq', null);
  try { await appel('jours?depuis=999999999'); }
  catch (x) { ls.set('mdp', null); $('#etat-sync').textContent = x.code ? x.message : 'Le serveur ne répond pas. Vérifie ta connexion, ou que l’API est bien déployée.'; return; }
  i.value = ''; etatSync = 'Synchronisation…';
  if (ls.get('notif')) abonner().catch(() => {});
  // tout ce que cet appareil contient déjà part aussi
  for (const [j, x] of jours) if (!x.attente) { const y = { ...x, attente: true }; jours.set(j, y); await ecrire('jours', j, y); }
  navigator.storage?.persist?.(); dessiner(); synchro();
});
// Au retour dans l'app : nouveau jour si minuit est passé, puis synchro
document.addEventListener('visibilitychange', () => { if (document.hidden) return; nouveauJour(); synchro(); majApp(); });
addEventListener('online', synchro);
setInterval(nouveauJour, 20000);
// Pas de zoom, comme une vraie app (Safari ignore en partie le réglage de la page)
['gesturestart', 'gesturechange'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
// L'app peut rester ouverte des jours : à chaque retour, on charge la nouvelle version s'il y en a une
async function majApp() {
  if (VERSION === 'locale' || !navigator.onLine) return;
  try {
    const v = (await (await fetch('index.html', { cache: 'no-store' })).text()).match(/app\.js\?v=([0-9a-f]+)/)?.[1];
    if (!v || v === VERSION || ls.get('recharge') === v || $('#recherche').open || document.activeElement?.matches?.('input,textarea') || !son.paused) return;
    ls.set('recharge', v); location.reload();
  } catch {}
}

try { const b = await base; await new Promise((ok, ko) => { const r = b.transaction('jours').objectStore('jours').openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return ok(); jours.set(c.key, c.value); c.continue(); }; r.onerror = ko; }); }
catch { dire('Le stockage est bloqué : désactive la navigation privée.'); }
dessiner(); synchro(); majApp(); navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'aujourdhui') { $('#recherche').close(); aller('jour', auj()); } });
  if (ls.get('notif') && Notification.permission === 'granted') abonner().catch(() => {});   // l'adresse de l'appareil peut changer
}
