/* Tableaux de bord VEILLE TERRAIN — GMS (22/12/2026).
   Lit les chiffres agrégés du serveur (action « tableauBord », clé de lecture) : historique Kobo par année, archives et
   onglet GMS - AUDIT. Tous les calculs passent par le moteur commun (moteur.js = serveur/Tableau.gs), recalé sur le
   rapport mensuel de veille. Aucune donnée dans ce fichier : l'adresse du serveur et la clé arrivent par le lien
   d'accès (#u=…&k=…), gardées sur l'appareil. */
'use strict';

const CONFIG_CLE = 'tdb-config';
// Courbe de la carte « Présence des marques » : couleur fixe par marque (validée le 22/12/2026 pour l'eau plate),
// puis, dans les autres rayons, la même suite de couleurs dans l'ordre (nos marques d'abord, puis les concurrents)
const PALETTE_MARQUES = ['#044ADB', '#00b894', '#8e44ad', '#f2a600', '#e84393'];
const COULEUR_MARQUE = { KIRENE: '#044ADB', CASAMANCAISE: '#00b894', SEO: '#8e44ad', "O'ROYAL": '#f2a600', "SAMA'O": '#e84393' };
// Couleurs d'une liste de marques : la couleur fixe de la marque, sinon la première couleur libre de la palette
function couleursPour(marques) {
  const prises = new Set(marques.map(m => COULEUR_MARQUE[m]).filter(Boolean)), libres = PALETTE_MARQUES.filter(c => !prises.has(c));
  return marques.map(m => COULEUR_MARQUE[m] || libres.shift() || 'var(--neutre)');
}
// Références comparées : 5 au plus ; chacune garde sa couleur tant qu'elle reste choisie
function basculerReference(ref) {
  const i = E.references.findIndex(x => x.ref === ref);
  if (i >= 0) { E.references.splice(i, 1); return; }
  if (E.references.length >= PALETTE_MARQUES.length) { alert(`${PALETTE_MARQUES.length} références au plus : retirez-en une avant d'en ajouter une autre.`); return; }
  const prises = new Set(E.references.map(x => x.couleur));
  E.references.push({ ref, couleur: PALETTE_MARQUES.find(c => !prises.has(c)) });
}
const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const MOIS_LONGS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const NOS_MARQUES = new Set(TDB_SIAGRO);
// Tuiles du haut (ordre et libellés validés le 22/12/2026)
const TUILES_GMS = [
  { cle: 'c|KIRENE', lib: 'Présence Kirène', detail: 'Eau plate en PET (33 cl, 0,5 L, 1,5 L, 10 L, 19 L) et La Pétillante en PET' },
  { cle: 'c|PRESSEA', lib: 'Présence Présséa', detail: 'Présséa 1L, Sélection 100 % 1L, canettes 25 cl, Fresh 33 cl PET et Mini Présséa 200 ml' },
  { cle: 'r|LAIT BLANC|CANDIA', lib: 'Présence Candia · lait blanc', detail: 'Rayon lait blanc' },
  { cle: "r|LAIT AROMATISE|CANDY'UP", lib: "Présence Candy'Up · lait aromatisé", detail: 'Rayon lait aromatisé' },
  { cle: 'r|BOISSON ENERGISANTE|FAYA', lib: 'Présence Faya · boisson énergisante', detail: 'Rayon boisson énergisante' },
];
// Page TRADI. (28/12/2026) : nos marques dans chaque rayon du questionnaire TRADI. - AUDIT
const TUILES_TRADI = [
  { cle: 'r|EAU PLATE|KIRENE', lib: 'Présence Kirène', detail: 'Eau plate : 33 cl, 0,5 L, 1,5 L et 10 L' },
  { cle: 'm|PRESSEA', lib: 'Présence Présséa', detail: 'Présséa 1L, canette 25 cl, Fresh 33 cl PET et Mini Présséa 200 ml' },
  { cle: 'r|LAIT BLANC|CANDIA', lib: 'Présence Candia · lait blanc', detail: 'Demi-écrémé et entier, 1 L, 500 ml et 200 ml' },
  { cle: 'r|LAIT AROMATISE|CANDIA', lib: 'Présence Candia · lait aromatisé', detail: 'Candia Edge vanille et coco 200 ml' },
  { cle: 'r|BOISSON ENERGISANTE|FAYA', lib: 'Présence Faya · boisson énergisante', detail: 'Faya 330 ml canette' },
];
// Ce qui change d'une page à l'autre : tuiles, noms des filtres, prix (GMS : prix en rayon ; TRADI. : PV à l'unité et PA au colis)
const PAGES = {
  gms: { nom: 'GMS', tuiles: TUILES_GMS, canal: 'Canal', enseigne: 'Enseigne', magasin: 'Magasin', tous: ['Tous', 'Toutes', 'Tous'], magasins: 'Magasins visités', tradi: false },
  tradi: { nom: 'TRADI.', tuiles: TUILES_TRADI, canal: 'Zone', enseigne: 'Type de PDV', magasin: 'Point de vente', tous: ['Toutes', 'Tous', 'Tous'], magasins: 'PDV visités', tradi: true },
  frigos: { nom: 'FRIGOS', tuiles: [], canal: 'Circuit', enseigne: 'Enseigne / zone', magasin: 'Point de vente', tous: ['Tous', 'Toutes', 'Tous'], magasins: 'PDV visités', frigos: true },
};
const PERIODES = [['1m', 'Dernier mois'], ['3m', '3 derniers mois'], ['6m', '6 derniers mois'], ['12m', '12 derniers mois'], ['annee', 'Année en cours'], ['perso', 'Personnalisée']];

const E = {
  page: 'gms', memo: {},
  config: null, cubes: {}, annees: new Set(), disponibles: [], dico: [], cube: null, chargement: false,
  periode: '3m', du: '', au: '', canal: '', enseigne: '', magasin: '', rayon: '', marque: '', references: [],
  tri: { col: 'dn', sens: -1 }, vues: {},
};

/* ---------- Outils ---------- */
function el(tag, attrs, ...enfants) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const e of enfants.flat()) if (e !== null && e !== undefined && e !== false) n.append(e.nodeType ? e : document.createTextNode(String(e)));
  return n;
}
const NS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, ...enfants) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const e of enfants.flat()) if (e !== null && e !== undefined) n.append(e.nodeType ? e : document.createTextNode(String(e)));
  return n;
}
const visible = v => v !== null && v !== undefined && Math.round(v) > 0;   // DN affichée « 0 % » = masquée partout (24/12/2026)
const pct = v => (v === null || v === undefined ? '–' : `${Math.round(v)} %`);
const prixF = v => (v === null || v === undefined ? '–' : `${Math.round(v).toLocaleString('fr-FR')} F`);
const nombre = v => Number(v || 0).toLocaleString('fr-FR');
const ecartPts = (a, b) => (a === null || a === undefined || b === null || b === undefined ? null : Math.round((a - b) * 10) / 10);
const fleche = d => (d === null ? '' : d > 0 ? `▲ +${String(d).replace('.', ',')} pt` : d < 0 ? `▼ ${String(d).replace('.', ',')} pt` : '= stable');
// Marge du détaillant (TRADI., demande du 28/12/2026) : PV unité − PA colis ÷ unités du colis ; taux = marge ÷ PV unité (% du prix de vente, décision du 28/12/2026)
function marge(pv, pa, colis) {
  if (pv === null || pv === undefined || pa === null || pa === undefined || !colis) return null;
  const pau = pa / colis, m = pv - pau;
  return { pv, pa, colis, pau, m, taux: pv ? m / pv * 100 : null };
}
const tauxF = v => (v === null || v === undefined ? '–' : `${Math.round(v)} %`);
const nomMois = m => { const [a, n] = m.split('-'); return `${MOIS_COURTS[Number(n) - 1]} ${a.slice(2)}`; };
const nomMoisListe = m => { const [a, n] = m.split('-'); return `${MOIS_COURTS[Number(n) - 1]} ${a}`; }; // listes Du / Au : place comptée
const nomMoisLong = m => { const [a, n] = m.split('-'); return `${MOIS_LONGS[Number(n) - 1]} ${a}`; };
const ajoutMois = (m, k) => { const [a, n] = m.split('-').map(Number); const t = a * 12 + n - 1 + k; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const ecartMois = (a, b) => { const [x, y] = a.split('-').map(Number), [u, v] = b.split('-').map(Number); return (u * 12 + v) - (x * 12 + y); };
const casse = s => String(s || '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (t, a, b) => a + b.toUpperCase());
const casseNom = s => (/^(TRADI\.|HORECA|[A-Z]{2,4})$/.test(String(s)) ? String(s) : casse(s));   // sigles gardés : KFC, TRADI., HORECA
const nomPdv = s => casse(s).replace(/\b(Kfc|Hlm|Zac|Kpc)\b/g, m => m.toUpperCase());   // noms de points de vente : sigles gardés
// En jus nectar, Présséa = la gamme 1L, distincte de Présséa 1L 100 %
const nomMarque = (m, rayon) => (rayon === 'JUS NECTAR' && m === 'PRESSEA' ? 'Présséa 1L' : { KIRENE: 'Kirène', PRESSEA: 'Présséa', 'PRESSEA 100%': 'Présséa 1L 100%', SEO: 'Séo', 'CASAMANCAISE LE JUS': 'Casamançaise Le Jus', CASAMANCAISE: 'Casamançaise', "CANDY'UP": "Candy'Up", '3X': '3X' }[m] || casse(m));
// Libellés affichés des rayons (demande du 24/12/2026) ; les clés des données ne changent pas
const NOMS_RAYONS = { 'JUS NECTAR': 'Jus 1L', 'BOISSON AUX FRUITS PET + SACHET': 'Boisson Aux Fruits PET' };
// Boutons de comparaison par rayon (cartes Présence par formats et Prix par format, demande du 24/12/2026)
const COMPARAISONS = { 'JUS NECTAR': [{ cle: 'v|PRESSEA|CASAMANCAISE LE JUS', lib: 'Présséa 1L vs Casa. Jus 1L' }],
  // v|* = toutes les références du rayon, bouton « Tous » (28/12/2026)
  'JUS PETITS FORMATS': [{ cle: 'v|*', lib: 'Tous' }], 'JUS CANETTE': [{ cle: 'v|*', lib: 'Tous' }], 'LAIT AROMATISE': [{ cle: 'v|*', lib: 'Tous' }] };
// Rayons sans boutons de format : « Tous » puis nos marques (jus petits formats, jus canette, lait aromatisé)
const SANS_FORMATS = new Set(['JUS PETITS FORMATS', 'JUS CANETTE', 'LAIT AROMATISE']);
const ordreBoutons = (rayon, nos, vs) => (SANS_FORMATS.has(rayon) ? [...vs, ...nos] : [...nos, ...vs]);
const comparaisonsDe = rayon => (COMPARAISONS[rayon] || []).map(x => x.cle);
const nomChoix = (x, rayon) => (x.startsWith('v|') ? (COMPARAISONS[rayon] || []).find(c => c.cle === x).lib : x.startsWith('m|') ? nomMarque(x.slice(2), rayon) : x);
// Une référence correspond-elle au bouton choisi (format, une de nos marques « m|… » ou comparaison « v|… ») ?
const dansChoix = (d, x, rayon) => (x === 'v|*' ? true : x.startsWith('m|') ? d.marque === x.slice(2) : x.startsWith('v|') ? x.split('|').slice(1).includes(d.marque)
  : (tdbFormat(d.l, rayon) || tdbFormat(d.groupe, rayon) || {}).cle === x);
const nomRayon = r => NOMS_RAYONS[r] || casse(r).replace(/\bPet\b/, 'PET');

// Flèches d'évolution : ▲ en vert (hausse), ▼ en rouge (baisse), demande du 23/12/2026 ; seule l'icône est colorée
function colorerFleches(racine) {
  const w = document.createTreeWalker(racine, NodeFilter.SHOW_TEXT), noeuds = [];
  while (w.nextNode()) if (/[▲▼]/.test(w.currentNode.nodeValue) && !(w.currentNode.parentNode.namespaceURI === NS)) noeuds.push(w.currentNode);
  noeuds.forEach(n => n.replaceWith(...n.nodeValue.split(/([▲▼])/).filter(Boolean).map(t => (t === '▲' ? el('span', { class: 'hausse', 'aria-label': 'hausse' }, t) : t === '▼' ? el('span', { class: 'baisse', 'aria-label': 'baisse' }, t) : document.createTextNode(t)))));
}

/* ---------- Infobulle (valeur d'abord, libellé ensuite ; textContent seulement) ---------- */
const bulle = document.getElementById('infobulle');
function montrerBulle(ev, titre, lignes) {
  bulle.replaceChildren(el('div', { class: 't' }, titre), ...lignes.map(([c, v, l]) => el('div', { class: 'l' }, c ? el('i', { style: `background:${c}` }) : null, el('b', {}, v), el('span', { class: 'discret' }, l || ''))));
  colorerFleches(bulle);
  bulle.hidden = false;
  const r = bulle.getBoundingClientRect(), x = ev.clientX + 14, y = ev.clientY + 14;
  bulle.style.left = `${Math.min(x, window.innerWidth - r.width - 8)}px`;
  bulle.style.top = `${y + r.height > window.innerHeight - 8 ? ev.clientY - r.height - 10 : y}px`;
}
const cacherBulle = () => { bulle.hidden = true; };

/* ---------- Connexion et chargement ---------- */
function lireConfig() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('u') && h.get('k')) {
    localStorage.setItem(CONFIG_CLE, JSON.stringify({ url: h.get('u'), cle: h.get('k') }));
    history.replaceState(null, '', location.pathname + location.search);   // la clé ne reste pas dans l'adresse
  }
  try { return JSON.parse(localStorage.getItem(CONFIG_CLE) || 'null'); } catch (e) { return null; }
}
function ecranConnexion(message) {
  const url = el('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/…/exec', 'aria-label': 'Adresse du serveur' });
  const cle = el('input', { type: 'password', placeholder: 'Clé de lecture', 'aria-label': 'Clé de lecture' });
  document.getElementById('tdb').replaceChildren(el('section', { class: 'connexion' },
    el('h2', {}, 'Accès aux tableaux de bord'),
    el('p', { class: 'discret' }, 'Ouvrez le lien d\'accès fourni par votre responsable, ou saisissez l\'adresse du serveur et la clé de lecture.'),
    message ? el('p', { class: 'erreur' }, message) : null,
    url, cle,
    el('button', { onclick: () => { localStorage.setItem(CONFIG_CLE, JSON.stringify({ url: url.value.trim(), cle: cle.value.trim() })); demarrer(); } }, 'Ouvrir')));
}
async function charger(annees) {
  const manquantes = annees.filter(a => !E.annees.has(a));
  if (!manquantes.length && E.cube) return;
  E.chargement = true; etat();
  try {
    const rep = await fetch(E.config.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'tableauBord', page: E.page, jeton: E.config.cle, annees: [...new Set([...E.annees, ...manquantes])] }) });
    const j = await rep.json();
    if (!j.ok) throw new Error(j.erreur || 'refus du serveur');
    // Chaque source remplace sa version précédente (l'onglet en cours est renvoyé à chaque appel)
    for (const c of j.cubes) E.cubes[c.source] = c;
    manquantes.forEach(a => E.annees.add(a));
    E.disponibles = j.disponibles || [];
    E.dico = j.dico || [];
    E.galerie = j.galerie || [];   // page FRIGOS : visites de l'application avec photos
    E.cube = tdbFusion(Object.values(E.cubes));
    E.maj = new Date();
  } finally { E.chargement = false; etat(); }
}
function etat() {
  const n = E.cube ? E.cube.visites.reduce((s, v) => s + v[3], 0) : 0;
  document.getElementById('etat').textContent = E.chargement ? 'Chargement des données…'
    : E.cube ? `${nombre(n)} visites chargées · mis à jour à ${E.maj.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '';
  document.getElementById('tdb').classList.toggle('chargement', E.chargement && !!E.cube);
}

/* ---------- Période et filtres ---------- */
function bornes() {
  const mois = E.cube.mois.slice().sort(), dernier = mois[mois.length - 1];
  if (E.periode === 'perso' && E.du && E.au) return [E.du <= E.au ? E.du : E.au, E.du <= E.au ? E.au : E.du];
  if (E.periode === 'annee') return [dernier.slice(0, 4) + '-01', dernier];
  const n = { '1m': 1, '3m': 3, '6m': 6, '12m': 12 }[E.periode] || 3;
  return [ajoutMois(dernier, 1 - n), dernier];
}
function filtre(du, au, sauf) {
  return { du, au, canaux: E.canal ? [E.canal] : [], enseignes: E.enseigne && sauf !== 'enseigne' ? [E.enseigne] : [],
    magasins: E.magasin && sauf !== 'enseigne' ? [E.magasin] : [] };
}
// Années à charger pour la période et sa période de comparaison (et les 12 mois de l'évolution)
function anneesUtiles(du, au) {
  const debut = ajoutMois(du, -Math.max(ecartMois(du, au) + 1, 12)), res = [];
  for (let a = Number(debut.slice(0, 4)); a <= Number(au.slice(0, 4)); a++) res.push(String(a));
  return res.filter(a => !E.disponibles.length || E.disponibles.includes(a) || a >= String(new Date().getFullYear()));
}

function barreFiltres(du, au, chiffres) {
  const moisIdx = new Set(E.cube.mois.map((m, i) => (m >= du && m <= au ? i : -1)).filter(i => i >= 0));
  const vus = new Set(E.cube.visites.filter(v => moisIdx.has(v[0])).map(v => v[1]));
  const mags = E.cube.mag.filter((m, i) => vus.has(i) || m[0] === E.magasin);
  const options = (vals, actuel, tous) => [el('option', { value: '' }, tous), ...vals.map(v => el('option', { value: v, selected: v === actuel }, casseNom(v)))];
  const uniques = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, 'fr'));
  const canaux = uniques(mags.map(m => m[2]).concat(E.canal));
  const enseignes = uniques(mags.filter(m => !E.canal || m[2] === E.canal).map(m => m[1]).concat(E.enseigne));
  const magasins = uniques(mags.filter(m => (!E.canal || m[2] === E.canal) && (!E.enseigne || m[1] === E.enseigne)).map(m => m[0]));
  const changer = (cle, reinit = []) => ev => { E[cle] = ev.target.value; reinit.forEach(k => { E[k] = ''; }); actualiser(); };
  const mois = E.cube.mois.slice().sort().reverse();
  const champ = (lib, ctrl, souple) => el('label', { class: 'filtre' + (souple ? ' souple' : '') }, el('span', {}, lib), ctrl);
  const sel = (attrs, opts) => el('select', attrs, opts);
  const rayons = rayonsDisponibles();
  // Une seule ligne centrée (libellé à gauche de chaque liste), puis les rayons
  return el('section', { class: 'filtres', 'aria-label': 'Filtres' }, chiffres || null, el('div', { class: 'filtres-droite' }, el('div', { class: 'ligne-filtres' },
    champ('Période', sel({ onchange: ev => { E.periode = ev.target.value; if (E.periode === 'perso') { E.du = du; E.au = au; } actualiser(); } }, PERIODES.map(([v, l]) => el('option', { value: v, selected: v === E.periode }, l)))),
    E.periode === 'perso' ? [
      champ('Du', sel({ onchange: ev => { E.du = ev.target.value; actualiser(); } }, mois.map(m => el('option', { value: m, selected: m === du }, nomMoisListe(m))))),
      champ('Au', sel({ onchange: ev => { E.au = ev.target.value; actualiser(); } }, mois.map(m => el('option', { value: m, selected: m === au }, nomMoisListe(m))))),
    ] : null,
    champ(PG().canal, sel({ onchange: changer('canal', ['enseigne', 'magasin']) }, options(canaux, E.canal, PG().tous[0])), true),
    champ(PG().enseigne, sel({ onchange: changer('enseigne', ['magasin']) }, options(enseignes, E.enseigne, PG().tous[1])), true),
    champ(PG().magasin, sel({ onchange: changer('magasin') }, options(magasins, E.magasin, PG().tous[2])), true),
    (E.canal || E.enseigne || E.magasin) ? el('button', { class: 'lien-reinit', title: `Tout afficher (retirer ${[PG().canal, PG().enseigne, PG().magasin].join(', ').toLowerCase()})`, 'aria-label': 'Tout afficher', onclick: () => { E.canal = E.enseigne = E.magasin = ''; actualiser(); } }, '✕') : null),
    !rayons.length ? null : el('div', { class: 'rayons', role: 'group', 'aria-label': 'Rayon' }, rayons.map(r => el('button', { 'aria-pressed': String(r === E.rayon), onclick: () => { E.rayon = r; E.marque = ''; E.references = []; actualiser(); } }, nomRayon(r))))));
}

/* ---------- Pages GMS / TRADI. : chaque page garde ses données et ses filtres ---------- */
const PG = () => PAGES[E.page];
const ETAT_PAGE = ['cubes', 'annees', 'disponibles', 'dico', 'galerie', 'cube', 'maj', 'canal', 'enseigne', 'magasin', 'rayon', 'references'];
function changerPage(p) {
  if (p === E.page || !PAGES[p] || E.chargement) return;
  E.memo[E.page] = Object.fromEntries(ETAT_PAGE.map(k => [k, E[k]]));
  E.page = p;
  Object.assign(E, E.memo[p] || { cubes: {}, annees: new Set(), disponibles: [], dico: [], galerie: [], cube: null, maj: null, canal: '', enseigne: '', magasin: '', rayon: '', references: [] });
  try { sessionStorage.setItem('tdb-page', p); } catch (e) { /* navigation privée */ }
  marquerOnglets();
  if (E.cube) { etat(); actualiser(); return; }
  document.getElementById('tdb').replaceChildren(el('p', { class: 'vide' }, `Chargement de la page ${PG().nom}…`));
  const an = new Date().getFullYear();
  charger([String(an - 1), String(an)]).then(actualiser).catch(err => document.getElementById('tdb').replaceChildren(el('p', { class: 'erreur' }, `Chargement impossible : ${err.message}. Vérifiez la connexion puis rechargez la page.`)));
}
function marquerOnglets() {
  document.querySelectorAll('.onglets-tdb [data-page]').forEach(b => {
    const actif = b.dataset.page === E.page;
    b.classList.toggle('actif', actif);
    if (actif) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.title = `VEILLE TERRAIN · ${PG().nom} · Tableaux de bord`;
}

/* ---------- Données dérivées ---------- */
function rayonsDisponibles() {
  const vus = new Set(E.cube.q.filter(q => q[0] === 'r').map(q => q[1]));
  const ordre = [...new Set(E.dico.filter(d => d.type === 'produit' && d.rayon).map(d => d.rayon))];
  return ordre.filter(r => vus.has(r)).concat([...vus].filter(r => !ordre.includes(r)));
}
function marquesDuRayon(I, rayon) {
  const res = [];
  for (const [k, v] of Object.entries(I.q)) {
    const p = k.split('|');
    if (p[0] === 'r' && p[1] === rayon && v.posees > 0) res.push({ marque: p[2], dn: v.dn, v });
  }
  return res.sort((a, b) => b.dn - a.dn || a.marque.localeCompare(b.marque));
}
/* ---------- Graphiques ---------- */
// Barres horizontales classées : nos marques en bleu Kirène, les autres en gris ; valeur au bout de la barre
// Largeur réelle d'un libellé (police des graphiques : 11 px, gras pour nos marques)
const mesurer = (() => { let ctx = null; return (t, gras) => {
  ctx = ctx || document.createElement('canvas').getContext('2d');
  ctx.font = `${gras ? '600 ' : ''}11px ${getComputedStyle(document.body).fontFamily}`;
  return ctx.measureText(t).width; }; })();
// Libellé coupé (…) seulement s'il dépasse la place disponible
function couperLibelle(t, place, gras) {
  if (mesurer(t, gras) <= place) return t;
  let c = t; while (c.length > 1 && mesurer(c + '…', gras) > place) c = c.slice(0, -1);
  return c.trimEnd() + '…';
}
function barres(conteneur, items, { titre, max = 100, format = pct, surClic } = {}) {
  // Zone des libellés à la taille du plus long nom (au plus la moitié du graphique), marge de 12 px à gauche :
  // le nom ne touche jamais le bord de la carte (demande du 28/12/2026)
  const W = Math.max(conteneur.clientWidth, 280), marge = 12, ecart = 8, droite = 56, h = 18, pas = 30, H = items.length * pas + 8;
  const besoin = Math.max(0, ...items.map(it => mesurer(it.libelle, it.accent))) + marge + ecart;
  const lib = Math.round(Math.min(Math.max(besoin, 90), W * 0.5)), place = lib - marge - ecart;
  const x = v => lib + (W - lib - droite) * Math.max(0, Math.min(1, (v || 0) / max));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': titre });
  items.forEach((it, i) => {
    const y = 4 + i * pas, x1 = x(it.valeur), lb = couperLibelle(it.libelle, place, it.accent);
    const larg = Math.max(0, x1 - lib), r = Math.min(4, larg);
    const g = sv('g', { class: 'cible', tabindex: 0, role: 'listitem', 'aria-label': `${it.libelle} : ${format(it.valeur)}` },
      sv('rect', { x: 0, y: y - 4, width: W, height: pas, fill: 'transparent' }),
      sv('text', { x: lib - ecart, y: y + h / 2 + 4, 'text-anchor': 'end', style: it.accent ? 'fill:var(--encre);font-weight:600' : null }, lb),
      larg > 0 ? sv('path', { class: 'barre', fill: it.accent ? 'var(--kirene)' : 'var(--neutre)',
        d: `M${lib},${y} h${larg - r} a${r},${r} 0 0 1 ${r},${r} v${h - 2 * r} a${r},${r} 0 0 1 ${-r},${r} h${-(larg - r)} z` }) : null,
      sv('text', { class: 'val', x: x1 + 6, y: y + h / 2 + 4 }, format(it.valeur)));
    const montrer = ev => { g.classList.add('survol'); montrerBulle(ev, it.libelle, [[null, format(it.valeur), it.detail || '']]); };
    g.addEventListener('pointermove', montrer);
    g.addEventListener('pointerleave', () => { g.classList.remove('survol'); cacherBulle(); });
    g.addEventListener('focus', () => { const b = g.getBoundingClientRect(); montrer({ clientX: b.left + lib, clientY: b.top }); });
    g.addEventListener('blur', () => { g.classList.remove('survol'); cacherBulle(); });
    if (surClic) { g.style.cursor = 'pointer'; g.addEventListener('click', () => surClic(it)); g.addEventListener('keydown', ev => { if (ev.key === 'Enter') surClic(it); }); }
    svg.append(g);
  });
  conteneur.replaceChildren(svg);
}

// Courbes mensuelles sur un seul axe ; réticule qui suit le mois le plus proche ; noms en bout de courbe s'ils ne se chevauchent pas
function courbes(conteneur, mois, series, { titre, format = pct, min = 0, max = 100 } = {}) {
  const W = Math.max(conteneur.clientWidth, 280), H = 230, g = 40, d = series.length > 1 ? Math.min(210, Math.max(118, Math.max(...series.map(s => s.nom.length)) * 6.6 + 56)) : 52, hT = 12, b = 26;
  const vals = series.flatMap(s => s.valeurs.filter(v => v !== null && v !== undefined));
  if (!vals.length) { conteneur.replaceChildren(el('p', { class: 'vide' }, 'Pas de relevé sur la période.')); return; }
  if (max === null) {   // échelle « ronde » pour les prix
    const lo = Math.min(...vals), hi = Math.max(...vals), pas0 = Math.pow(10, Math.floor(Math.log10(Math.max(hi - lo, 10))));
    min = Math.max(0, Math.floor(lo / pas0) * pas0 - pas0); max = Math.ceil(hi / pas0) * pas0 + pas0;
  }
  const X = i => g + (mois.length === 1 ? (W - g - d) / 2 : i * (W - g - d) / (mois.length - 1));
  const Y = v => hT + (H - hT - b) * (1 - (v - min) / (max - min || 1));
  const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img', 'aria-label': titre });
  for (let k = 0; k <= 4; k++) {
    const v = min + (max - min) * k / 4, y = Y(v);
    svg.append(sv('line', { class: k ? 'grille-l' : 'axe', x1: g, x2: W - d + 6, y1: y, y2: y }), sv('text', { x: g - 6, y: y + 4, 'text-anchor': 'end' }, format(v)));
  }
  const pasLib = Math.max(1, Math.ceil(mois.length / Math.max(2, Math.floor((W - g - d) / 52))));
  mois.forEach((m, i) => { if ((mois.length - 1 - i) % pasLib === 0) svg.append(sv('text', { x: X(i), y: H - 8, 'text-anchor': 'middle' }, nomMois(m))); });
  const fins = [];
  series.forEach(s => {
    let chemin = '', leve = true;
    s.valeurs.forEach((v, i) => { if (v === null || v === undefined) { leve = true; return; } chemin += `${leve ? 'M' : 'L'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; leve = false; });
    svg.append(sv('path', { d: chemin, fill: 'none', stroke: s.couleur, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const iFin = s.valeurs.map((v, i) => (v === null || v === undefined ? -1 : i)).filter(i => i >= 0).pop();
    if (iFin !== undefined) {
      svg.append(sv('circle', { cx: X(iFin), cy: Y(s.valeurs[iFin]), r: 4, fill: s.couleur, stroke: 'var(--surface)', 'stroke-width': 2 }));
      fins.push({ s, x: X(iFin), y: Y(s.valeurs[iFin]), v: s.valeurs[iFin] });
    }
  });
  // Noms en bout de courbe seulement s'ils sont bien séparés (sinon légende + infobulle)
  fins.sort((a, c) => a.y - c.y);
  const separes = fins.every((f, i) => !i || f.y - fins[i - 1].y >= 14);
  if (separes) fins.forEach(f => svg.append(sv('text', { class: 'val', x: f.x + 8, y: f.y + 4 }, series.length > 1 ? `${f.s.nom} ${format(f.v)}` : format(f.v))));
  // Réticule
  const reticule = sv('line', { x1: 0, x2: 0, y1: hT, y2: H - b, stroke: 'var(--axe)', 'stroke-width': 1, visibility: 'hidden' });
  const zone = sv('rect', { x: g, y: 0, width: W - g - d + 6, height: H - b, fill: 'transparent', tabindex: 0, 'aria-label': `${titre} : survol pour les valeurs` });
  const montrer = (ev, i) => {
    reticule.setAttribute('x1', X(i)); reticule.setAttribute('x2', X(i)); reticule.setAttribute('visibility', 'visible');
    montrerBulle(ev, nomMoisLong(mois[i]), series.map(s => [s.couleur, format(s.valeurs[i]), s.nom]));
  };
  zone.addEventListener('pointermove', ev => {
    const r = svg.getBoundingClientRect(), xs = (ev.clientX - r.left) * W / r.width;
    let i = 0; mois.forEach((m, k) => { if (Math.abs(X(k) - xs) < Math.abs(X(i) - xs)) i = k; });
    montrer(ev, i);
  });
  zone.addEventListener('pointerleave', () => { reticule.setAttribute('visibility', 'hidden'); cacherBulle(); });
  zone.addEventListener('focus', () => { const r = svg.getBoundingClientRect(); montrer({ clientX: r.right - d, clientY: r.top + 20 }, mois.length - 1); });
  zone.addEventListener('blur', () => { reticule.setAttribute('visibility', 'hidden'); cacherBulle(); });
  svg.append(reticule, zone);
  const legende = series.length > 1 ? el('div', { class: 'legende' }, series.map(s => el('span', {}, el('i', { style: `background:${s.couleur}` }), s.nom))) : null;
  conteneur.replaceChildren(...[legende, svg].filter(Boolean));
}

// Vue tableau de chaque graphique (les valeurs restent lisibles sans survol)
function tableSimple(entetes, lignes) {
  return el('div', { class: 'tableau-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, entetes.map((t, i) => el('th', { class: i ? null : 'g' }, t)))),
    el('tbody', {}, lignes.map(l => el('tr', {}, l.map((v, i) => el('td', { class: i ? null : 'g' }, v)))))));
}
function carte(titre, sousTitre, { large, id } = {}) {
  const corps = el('div', { class: 'corps' });
  const c = el('section', { class: 'carte' + (large ? ' large' : ''), id },
    el('div', { class: 'carte-tete' }, el('div', {}, el('h2', {}, titre), sousTitre ? el('p', { class: 'sous' }, sousTitre) : null)), corps);
  return { c, corps };
}
// Trois vues au choix (Tableau, Graphique, Courbe) : boutons groupés dans l'en-tête de la carte
function avecVues(cte, vues, defaut) {
  const cle = cte.c.id || cte.c.querySelector('h2').textContent;
  if (!vues.some(v => v.nom === E.vues[cle])) E.vues[cle] = defaut;
  const groupe = el('div', { class: 'vues', role: 'group', 'aria-label': 'Affichage' }, vues.map(v =>
    el('button', { class: 'basculer', 'aria-pressed': String(E.vues[cle] === v.nom), onclick: () => { E.vues[cle] = v.nom; actualiser(); } }, v.nom)));
  cte.c.querySelector('.carte-tete').append(groupe);
  E.aDessiner.push(() => vues.find(v => v.nom === E.vues[cle]).dessiner(cte.corps));
}
function avecBascule(cte, dessiner, table) {
  const cle = cte.c.id || cte.c.querySelector('h2').textContent;
  const bouton = el('button', { class: 'basculer', 'aria-pressed': String(!!E.vues[cle]) }, E.vues[cle] ? 'Graphique' : 'Tableau');
  bouton.addEventListener('click', () => { E.vues[cle] = !E.vues[cle]; actualiser(); });
  cte.c.querySelector('.carte-tete').append(bouton);
  E.aDessiner.push(() => (E.vues[cle] ? cte.corps.replaceChildren(table()) : dessiner(cte.corps)));
}

/* ---------- Vue GMS ---------- */
function tuile(lib, val, delta, nous) {
  return el('div', { class: 'tuile' + (nous ? ' nous' : '') }, el('div', { class: 'lib' }, lib), el('div', { class: 'val' }, val), el('div', { class: 'delta' }, delta || '\u00a0'));
}
function actualiser() {
  if (!E.cube || !E.cube.mois.length) { document.getElementById('tdb').replaceChildren(el('p', { class: 'vide' }, 'Aucune visite reçue pour le moment.')); return; }
  if (PG().frigos) { actualiserFrigos(); return; }
  const [du, au] = bornes(), n = ecartMois(du, au) + 1, pdu = ajoutMois(du, -n), pau = ajoutMois(du, -1);
  const utiles = anneesUtiles(du, au);
  if (utiles.some(a => !E.annees.has(a) && (E.disponibles.includes(a)))) { charger(utiles).then(actualiser).catch(err => alert('Chargement impossible : ' + err.message)); }
  const I = tdbIndicateurs(E.cube, filtre(du, au), E.dico), P = tdbIndicateurs(E.cube, filtre(pdu, pau), E.dico);
  const rayons = rayonsDisponibles();
  if (!rayons.includes(E.rayon)) E.rayon = rayons[0] || '';
  const periodeTxt = du === au ? nomMoisLong(du) : `${nomMoisLong(du)} → ${nomMoisLong(au)}`, compTxt = `vs ${pdu === pau ? nomMoisLong(pdu) : `${nomMois(pdu)} → ${nomMois(pau)}`}`;
  E.aDessiner = [];
  const main = document.getElementById('tdb');
  // Visites et magasins : à gauche des filtres, l'un au-dessus de l'autre
  const chiffre = (lib, val, delta, titre) => el('div', { class: 'chiffre', title: titre || '' }, el('div', { class: 'l1' }, el('span', { class: 'lib' }, lib), el('b', {}, val)), el('div', { class: 'delta' }, delta || '\u00a0'));
  const chiffres = el('div', { class: 'chiffres', 'aria-label': 'Volume de la période' },
    chiffre('Visites', nombre(I.visites), P.visites ? `période préc. : ${nombre(P.visites)}` : '', `${periodeTxt} · ${compTxt}`),
    chiffre(PG().magasins, nombre(I.magasins), P.magasins ? `période préc. : ${nombre(P.magasins)}` : '', `${periodeTxt} · ${compTxt}`));
  const enfants = [barreFiltres(du, au, chiffres)];
  if (!I.visites) { main.replaceChildren(...enfants, el('p', { class: 'vide' }, `Aucune visite pour ces filtres (${periodeTxt}).`)); return; }

  // Indicateurs : présence de nos marques (Kirène et Présséa regroupées sur plusieurs rayons, voir TDB_REGROUPEMENTS)
  const tuiles = [];
  for (const t of PG().tuiles) {
    const v = I.q[t.cle];
    if (!v || !v.posees) continue;
    const prev = P.q[t.cle];
    // Référence récente (ex. FAYA, absente de Kobo) : préciser sur combien de visites elle a été mesurée
    const base = v.visites < I.visites ? `sur ${nombre(v.visites)} visites` : '';
    const comp = prev && prev.posees ? `${fleche(ecartPts(v.dn, prev.dn))} ${compTxt}` : '';
    const x = tuile(t.lib, pct(v.dn), [comp, base].filter(Boolean).join(' · '), true);
    x.title = t.detail;
    tuiles.push(x);
  }
  enfants.push(el('section', { class: 'tuiles', 'aria-label': 'Indicateurs clés' }, tuiles));

  const grille = el('div', { class: 'grille' });
  // 1. Présence des marques dans le rayon
  const marques = marquesDuRayon(I, E.rayon).filter(x => visible(x.dn)), Pm = Object.fromEntries(marquesDuRayon(P, E.rayon).map(x => [x.marque, x.dn]));
  const c1 = carte(`Présence des marques · ${nomRayon(E.rayon)}`, `Part des visites où la marque est vue · ${periodeTxt}`, { id: 'presence' });
  const items = marques.slice(0, 14).map(x => ({ libelle: nomMarque(x.marque, E.rayon), cle: x.marque, valeur: x.dn, accent: NOS_MARQUES.has(x.marque),
    detail: `${nombre(x.v.oui)} visites sur ${nombre(I.visites)}${Pm[x.marque] !== undefined ? ` · ${fleche(ecartPts(x.dn, Pm[x.marque]))} ${compTxt}` : ''}` }));
  // Courbe : présence mois par mois sur les 12 derniers mois jusqu'à la fin de la période
  const moisC = Array.from({ length: 12 }, (_, i) => ajoutMois(au, i - 11));
  const IC = tdbIndicateurs(E.cube, filtre(moisC[0], moisC[moisC.length - 1]), E.dico), moisCo = moisC.filter(m => IC.mois.includes(m));
  const choix = marques.map(x => x.marque), fixes = choix.filter(m => COULEUR_MARQUE[m]);
  const marquesC = (fixes.length ? Object.keys(COULEUR_MARQUE).filter(m => choix.includes(m))
    : choix.filter(m => NOS_MARQUES.has(m)).concat(choix.filter(m => !NOS_MARQUES.has(m)))).slice(0, 5);
  const coulC = couleursPour(marquesC), seriesC = marquesC.map((m, i) => {
    const q = IC.q[`r|${E.rayon}|${m}`];
    return { nom: nomMarque(m, E.rayon), couleur: coulC[i], valeurs: moisCo.map(mm => (q && q.parMois[mm] ? q.parMois[mm].dn : null)) };
  });
  const titre1 = c1.c.querySelector('h2').textContent;
  avecVues(c1, [
    { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tableSimple(['Marque', 'Présence', compTxt, 'Visites'], marques.map(x => [nomMarque(x.marque, E.rayon), pct(x.dn), fleche(ecartPts(x.dn, Pm[x.marque])), nombre(x.v.oui)]))) },
    { nom: 'Graphique', dessiner: corps => { barres(corps, items, { titre: titre1 });
      if (marques.length > 14) corps.append(el('p', { class: 'note' }, `${marques.length - 14} autres marques dans la vue tableau.`)); } },
    { nom: 'Courbe', dessiner: corps => { courbes(corps, moisCo, seriesC, { titre: `${titre1} · par mois` });
      corps.append(el('p', { class: 'note' }, `Par mois · 12 derniers mois jusqu'à ${nomMoisLong(au)}.`)); } },
  ], 'Graphique');
  grille.append(c1.c);

  // 2. Présence par formats : un bouton par format du rayon, les marques de ce format classées
  const fin12 = au, debut12 = ajoutMois(au, -11), I12 = tdbIndicateurs(E.cube, filtre(debut12, fin12), E.dico);
  const mois12 = Array.from({ length: 12 }, (_, i) => ajoutMois(debut12, i)).filter(m => I12.mois.includes(m));
  const parFormat = {};
  for (const [k, v] of Object.entries(I.q)) {
    const p = k.split('|');
    if (p[0] === 'f' && p[1] === E.rayon && v.posees > 0 && visible(v.dn)) (parFormat[p[2]] = parFormat[p[2]] || []).push({ marque: p[3], dn: v.dn, v });
  }
  const formats = SANS_FORMATS.has(E.rayon) ? [] : Object.keys(parFormat).sort((a, b) => tdbFormat(a).ml - tdbFormat(b).ml);
  const nosM = marques.filter(x => NOS_MARQUES.has(x.marque)).map(x => 'm|' + x.marque), autresM = ordreBoutons(E.rayon, nosM, comparaisonsDe(E.rayon));
  const Pf = k => (P.q[k] && P.q[k].posees ? P.q[k].dn : undefined);
  const c2 = carte(`Présence par formats · ${nomRayon(E.rayon)}`, `Part des visites où la référence est vue · ${periodeTxt}`, { id: 'formats' });
  if (formats.length || autresM.length) {
    E.formats = E.formats || {};
    // Par défaut : le format le plus vu du rayon
    // Boutons « nos marques » du rayon (ex. Kirène en eau plate) : toutes nos références du rayon
    if (![...formats, ...autresM].includes(E.formats[E.rayon])) E.formats[E.rayon] = formats.slice().sort((a, b) => parFormat[b].reduce((s, x) => s + x.v.oui, 0) - parFormat[a].reduce((s, x) => s + x.v.oui, 0))[0] || autresM[0];
    const fCh = E.formats[E.rayon];
    const refsDe = f => E.dico.filter(d => d.type === 'produit' && d.rayon === E.rayon && (tdbFormat(d.l, E.rayon) || tdbFormat(d.groupe, E.rayon) || {}).cle === f).map(d => d.l);
    c2.corps.before(el('div', { class: 'vues formats', role: 'group', 'aria-label': 'Format' }, formats.map(f =>
      el('button', { class: 'basculer', 'aria-pressed': String(f === fCh), title: refsDe(f).join(' · '), onclick: () => { E.formats[E.rayon] = f; actualiser(); } }, f)),
      autresM.map(m => el('button', { class: 'basculer nos', 'aria-pressed': String(m === fCh), onclick: () => { E.formats[E.rayon] = m; actualiser(); } }, nomChoix(m, E.rayon)))));
    // Barres = références (marque + format), de la plus présente à la moins présente (demande du 23/12/2026) :
    // bouton format = toutes les références de ce format ; bouton Kirène = nos références du rayon
    const refsC = E.dico.filter(d => d.type === 'produit' && d.rayon === E.rayon && I.q['p|' + d.l] && visible(I.q['p|' + d.l].dn) && dansChoix(d, fCh, E.rayon))
      .map(d => ({ d, q: I.q['p|' + d.l] })).sort((x, y) => y.q.dn - x.q.dn || x.d.l.localeCompare(y.d.l));
    const itemsC = refsC.slice(0, 20).map(({ d, q }) => {
      const pr = Pf('p|' + d.l);
      return { libelle: d.l, valeur: q.dn, accent: NOS_MARQUES.has(d.marque), detail: `${nombre(q.oui)} visites sur ${nombre(q.visites)}${pr !== undefined ? ` · ${fleche(ecartPts(q.dn, pr))} ${compTxt}` : ''}` };
    });
    E.aDessiner.push(() => { barres(c2.corps, itemsC, { titre: `${c2.c.querySelector('h2').textContent} · ${nomChoix(fCh, E.rayon)}` });
      if (refsC.length > 20) c2.corps.append(el('p', { class: 'note' }, `${refsC.length - 20} autres références dans le tableau Références.`)); });
  } else c2.corps.append(el('p', { class: 'vide' }, 'Aucun format relevé dans ce rayon.'));
  grille.append(c2.c);

  // 3. 1er prix par format (et nos références) : graphique, et tableau vs période précédente (demande du 23/12/2026)
  const fmtDe = d => (tdbFormat(d.l, E.rayon) || tdbFormat(d.groupe, E.rayon) || {}).cle;
  const avecPrix = E.dico.filter(d => d.type === 'produit' && d.rayon === E.rayon && I.q['p|' + d.l] && I.q['p|' + d.l].prix.n && visible(I.q['p|' + d.l].dn));
  const formatsP = SANS_FORMATS.has(E.rayon) ? [] : [...new Set(avecPrix.map(fmtDe).filter(Boolean))].sort((a, b) => tdbFormat(a).ml - tdbFormat(b).ml);
  const nosP = [...new Set(avecPrix.filter(d => NOS_MARQUES.has(d.marque)).map(d => 'm|' + d.marque))];
  const tradi = PG().tradi, paDe = ref => { const a = I.q['a|' + ref]; return a && a.prix.n ? a.prix.mode : null; };
  // Marge d'une référence sur une période (prix les plus relevés : PV unité et PA colis)
  const margeDe = (d, X) => { const q = X.q['p|' + d.l], a = X.q['a|' + d.l]; return marge(q && q.prix.n ? q.prix.mode : null, a && a.prix.n ? a.prix.mode : null, d.colis); };
  const c3 = carte(`${tradi ? 'Prix et marge détaillant' : 'Prix'} par format · ${nomRayon(E.rayon)}`, `${tradi ? 'Marge par unité = PV unité − PA colis ÷ unités du colis (prix les plus relevés)' : 'Prix le plus relevé'} · ${periodeTxt} · période préc. : ${compTxt.replace(/^vs /, '')}`, { id: 'prix' });
  const autresP = ordreBoutons(E.rayon, nosP, comparaisonsDe(E.rayon).filter(v => avecPrix.some(d => dansChoix(d, v, E.rayon))));
  if (formatsP.length || autresP.length) {
    E.formatsPrix = E.formatsPrix || {};
    if (![...formatsP, ...autresP].includes(E.formatsPrix[E.rayon])) E.formatsPrix[E.rayon] = [...formatsP, ...autresP].includes((E.formats || {})[E.rayon]) ? E.formats[E.rayon] : (formatsP[0] || autresP[0]);
    const pCh = E.formatsPrix[E.rayon];
    const nomBouton = x => nomChoix(x, E.rayon);
    c3.corps.before(el('div', { class: 'vues formats', role: 'group', 'aria-label': 'Format' }, [...formatsP, ...autresP].map(f =>
      el('button', { class: 'basculer' + (/^[mv]\|/.test(f) ? ' nos' : ''), 'aria-pressed': String(f === pCh), onclick: () => { E.formatsPrix[E.rayon] = f; actualiser(); } }, nomBouton(f)))));
    // Toujours du prix le moins élevé au plus élevé (demande du 24/12/2026)
    const lignesP = avecPrix.filter(d => dansChoix(d, pCh, E.rayon)).map(d => {
      const q = I.q['p|' + d.l], pq = P.q['p|' + d.l], avant = pq && pq.prix.n ? pq.prix.mode : null;
      return { d, prix: q.prix.mode, avant, n: q.prix.n, mg: tradi ? margeDe(d, I) : null, mgAvant: tradi ? margeDe(d, P) : null };
    }).sort((x, y) => (x.prix - y.prix) || x.d.l.localeCompare(y.d.l));
    const ecartF = (a, b) => (b === null ? '–' : a === b ? '=' : `${a > b ? '+' : '−'}${Math.abs(a - b).toLocaleString('fr-FR')} F`);
    const maxP = Math.max(...lignesP.map(x => x.prix)) * 1.08;
    const titre3 = c3.c.querySelector('h2').textContent + ' · ' + nomBouton(pCh);
    // TRADI. : la marge du détaillant d'abord (de la plus forte à la plus faible), puis le prix de vente
    const lignesM = lignesP.filter(x => x.mg).sort((x, y) => y.mg.m - x.mg.m || x.d.l.localeCompare(y.d.l));
    const sansColis = lignesP.filter(x => !x.d.colis).map(x => x.d.l);
    const vueMarge = { nom: 'Marge', dessiner: corps => {
      if (lignesM.length) barres(corps, lignesM.slice(0, 20).map(x => ({ libelle: x.d.l, valeur: x.mg.m, accent: NOS_MARQUES.has(x.d.marque),
        detail: `acheté ${prixF(x.mg.pa)} le colis de ${x.mg.colis} = ${prixF(x.mg.pau)} l'unité · vendu ${prixF(x.mg.pv)} · marge ${tauxF(x.mg.taux)} du PV${x.mgAvant ? ` · ${compTxt} : ${prixF(x.mgAvant.m)}` : ''}` })),
        { titre: `Marge détaillant · ${nomRayon(E.rayon)} · ${nomBouton(pCh)}`, max: Math.max(1, ...lignesM.map(x => x.mg.m)) * 1.08, format: prixF });
      else corps.replaceChildren(el('p', { class: 'vide' }, 'Marge non calculable : prix d\'achat ou unités par colis manquants.'));
      if (sansColis.length) corps.append(el('p', { class: 'note' }, `Unités par colis inconnues (marge non calculée) : ${sansColis.join(', ')}.`));
    } };
    const ecartM = (a, b) => (!a || !b ? '–' : ecartF(Math.round(a.m), Math.round(b.m)));
    avecVues(c3, [
      ...(tradi ? [vueMarge] : []),
      { nom: tradi ? 'Prix de vente' : 'Graphique', dessiner: corps => barres(corps, lignesP.slice(0, 20).map(x => ({ libelle: x.d.l, valeur: x.prix, accent: NOS_MARQUES.has(x.d.marque),
        detail: `${nombre(x.n)} relevés${tradi && paDe(x.d.l) !== null ? ` · PA colis : ${prixF(paDe(x.d.l))}` : ''}${x.avant !== null ? ` · ${compTxt} : ${prixF(x.avant)} (${ecartF(x.prix, x.avant)})` : ''}` })), { titre: titre3, max: maxP, format: prixF }) },
      { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tradi
        ? tableSimple(['Référence', 'PV unité', 'PA colis', 'Unités', 'PA unité', 'Marge / unité', 'Marge (% du PV)', `Marge ${compTxt}`, 'Relevés de PV'],
          lignesP.map(x => [x.d.l, prixF(x.prix), prixF(paDe(x.d.l)), x.d.colis || '–', x.mg ? prixF(x.mg.pau) : '–', x.mg ? prixF(x.mg.m) : '–', tauxF(x.mg && x.mg.taux), ecartM(x.mg, x.mgAvant), nombre(x.n)]))
        : tableSimple(['Référence', '1er prix', 'Période préc.', 'Écart', 'Relevés de prix'],
          lignesP.map(x => [x.d.l, prixF(x.prix), prixF(x.avant), ecartF(x.prix, x.avant), nombre(x.n)]))) },
    ], tradi ? 'Marge' : 'Graphique');
  } else c3.corps.append(el('p', { class: 'vide' }, 'Aucun prix relevé dans ce rayon.'));
  grille.append(c3.c);
  enfants.push(grille);

  // 4. Références du rayon : DN, prix, linéaire
  const refsTous = E.dico.filter(d => d.type === 'produit' && d.rayon === E.rayon).map(d => {
    const q = I.q['p|' + d.l], p = P.q['p|' + d.l];
    if (!q || !q.posees || !visible(q.dn)) return null;
    return { d, ref: d.l, marque: d.marque, dn: q.dn, evol: p && p.posees ? ecartPts(q.dn, p.dn) : null, prix1: q.prix.mode, pa: paDe(d.l), ...(tradi ? (mg => ({ marge: mg ? mg.m : null, taux: mg ? mg.taux : null }))(margeDe(d, I)) : {}), prixMed: q.prix.med, fourchette: q.prix.p10, f2: q.prix.p90, n: q.prix.n, lin: q.lineaire, q };
  }).filter(Boolean);
  // Filtre du tableau (demande du 24/12/2026) : Tous, un format, ou une de nos marques (ex. Kirène)
  const formatsR = SANS_FORMATS.has(E.rayon) ? [] : [...new Set(refsTous.map(r => fmtDe(r.d)).filter(Boolean))].sort((a, b) => tdbFormat(a).ml - tdbFormat(b).ml);
  const nosR = [...new Set(refsTous.filter(r => NOS_MARQUES.has(r.marque)).map(r => 'm|' + r.marque))]
    .concat(comparaisonsDe(E.rayon).filter(v => v !== 'v|*' && refsTous.some(r => dansChoix(r.d, v, E.rayon))));
  E.filtreRefs = E.filtreRefs || {};
  if (!['', ...formatsR, ...nosR].includes(E.filtreRefs[E.rayon])) E.filtreRefs[E.rayon] = '';
  const fR = E.filtreRefs[E.rayon];
  const refs = refsTous.filter(r => !fR || dansChoix(r.d, fR, E.rayon));
  const col = E.tri.col;
  refs.sort((a, b) => ((a[col] ?? -1) < (b[col] ?? -1) ? -1 : (a[col] ?? -1) > (b[col] ?? -1) ? 1 : 0) * E.tri.sens || a.ref.localeCompare(b.ref));
  const c4 = carte(`Références · ${nomRayon(E.rayon)}`, tradi ? `${periodeTxt} · DN = part des visites où la référence est présente · PV = prix de vente à l'unité le plus relevé · PA = prix d'achat du colis le plus relevé · marge = PV − PA ÷ unités du colis`
    : `${periodeTxt} · DN = part des visites où la référence est présente · 1er prix = prix le plus relevé · linéaire = part des facings du segment`, { large: true, id: 'references' });
  c4.corps.append(el('div', { class: 'vues formats', role: 'group', 'aria-label': 'Filtrer les références' }, ['', ...formatsR, ...nosR].map(f =>
    el('button', { class: 'basculer' + (/^[mv]\|/.test(f) ? ' nos' : ''), 'aria-pressed': String(f === fR), onclick: () => { E.filtreRefs[E.rayon] = f; actualiser(); } },
      f === '' ? 'Tous' : nomChoix(f, E.rayon)))));
  // TRADI. : pas de facings (pas de linéaire) ; PV unité et PA colis
  const colonnes = tradi ? [['ref', 'Référence'], ['marque', 'Marque'], ['dn', 'DN'], ['evol', compTxt], ['prix1', 'PV unité'], ['pa', 'PA colis'], ['marge', 'Marge / unité'], ['taux', 'Marge (% du PV)'], ['n', 'Relevés de PV']]
    : [['ref', 'Référence'], ['marque', 'Marque'], ['dn', 'DN'], ['evol', compTxt], ['prix1', '1er prix'], ['fourchette', 'Fourchette habituelle'], ['lin', 'Linéaire'], ['n', 'Relevés de prix']];
  const fmt = { ref: v => v, marque: v => nomMarque(v, E.rayon), dn: pct, evol: fleche, prix1: prixF, pa: prixF, marge: prixF, taux: tauxF, prixMed: prixF, fourchette: (v, r) => (v === null ? '–' : v === r.f2 ? prixF(v) : `${Math.round(v).toLocaleString('fr-FR')} – ${prixF(r.f2)}`), lin: pct, n: nombre };
  c4.corps.append(el('div', { class: 'tableau-wrap' }, el('table', {},
    el('thead', {}, el('tr', {}, colonnes.map(([k, t], i) => el('th', { class: i < 2 ? 'g' : null, 'aria-sort': col === k ? (E.tri.sens < 0 ? 'descending' : 'ascending') : null,
      onclick: () => { E.tri = { col: k, sens: col === k ? -E.tri.sens : (i < 2 ? 1 : -1) }; actualiser(); } }, t)))),
    el('tbody', {}, refs.map(r => { const ch = E.references.find(x => x.ref === r.ref);
      return el('tr', { class: [NOS_MARQUES.has(r.marque) ? 'nous' : '', ch ? 'choisi' : ''].join(' ').trim() || null, tabindex: 0, 'aria-selected': String(!!ch),
      onclick: () => { basculerReference(r.ref); actualiser(); document.getElementById('detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
      onkeydown: ev => { if (ev.key === 'Enter') ev.currentTarget.click(); } },
      colonnes.map(([k], i) => el('td', { class: i < 2 ? 'g' : null }, i === 0 && ch ? el('i', { class: 'pastille', style: `background:${ch.couleur}` }) : null, fmt[k](r[k], r)))); })))));
  if (!refs.length) c4.corps.querySelector('.tableau-wrap').replaceWith(el('p', { class: 'vide' }, 'Aucune référence relevée.'));
  c4.corps.append(el('p', { class: 'note' }, tradi
    ? 'Cliquez une ou plusieurs références (5 au plus) pour les comparer sur 12 mois ; un second clic retire la référence. Marge du détaillant par unité = PV unité − PA colis ÷ unités du colis ; marge en % = marge ÷ PV unité. Prix les plus relevés, au-dessus de 17 F seulement.'
    : 'Cliquez une ou plusieurs références (5 au plus) pour les comparer sur 12 mois ; un second clic retire la référence. Fourchette habituelle = 80 % des prix relevés (les 10 % les plus bas et les plus hauts, souvent des erreurs de saisie, sont écartés). Prix au-dessus de 17 F seulement ; parts de linéaire supérieures à 100 % écartées.'));
  enfants.push(el('div', { class: 'grille' }, c4.c));

  // 5. Comparaison des références choisies : DN et 1er prix par mois (deux graphiques, jamais deux axes)
  E.references = E.references.filter(x => refsTous.some(r => r.ref === x.ref));
  if (E.references.length) {
    const ch = E.references, seul = ch.length === 1;
    const serie = cle => ch.map(x => { const q = I12.q['p|' + x.ref] || { parMois: {} }; return { nom: x.ref, couleur: x.couleur, valeurs: mois12.map(m => (q.parMois[m] ? q.parMois[m][cle] : null)) }; });
    const sDn = serie('dn'), sPrix = serie('prixMode');
    const g2 = el('div', { class: 'grille', id: 'detail' });
    const nom = seul ? ch[0].ref : 'Comparaison';
    const cd = carte(`${nom} · DN par mois`, `12 derniers mois jusqu'à ${nomMoisLong(au)}${seul ? '' : ` · ${ch.length} références`}`, { id: 'detail-dn' });
    avecBascule(cd, corps => courbes(corps, mois12, sDn, { titre: cd.c.querySelector('h2').textContent }),
      () => tableSimple(['Mois', ...sDn.map(x => x.nom)], mois12.map((m, i) => [nomMoisLong(m), ...sDn.map(x => pct(x.valeurs[i]))])));
    const cp = carte(`${nom} · ${tradi ? 'PV unité' : '1er prix'} par mois`, tradi ? 'Prix de vente à l\'unité le plus relevé chaque mois' : 'Prix le plus relevé chaque mois', { id: 'detail-prix' });
    avecBascule(cp, corps => courbes(corps, mois12, sPrix, { titre: cp.c.querySelector('h2').textContent, format: prixF, max: null }),
      () => tableSimple(['Mois', ...sPrix.map(x => x.nom)], mois12.map((m, i) => [nomMoisLong(m), ...sPrix.map(x => prixF(x.valeurs[i]))])));
    if (tradi) {   // marge par mois : PV et PA les plus relevés de chaque mois
      const sMarge = ch.map(x => { const q = I12.q['p|' + x.ref] || { parMois: {} }, a = I12.q['a|' + x.ref] || { parMois: {} }, d = E.dico.find(y => y.type === 'produit' && y.l === x.ref) || {};
        return { nom: x.ref, couleur: x.couleur, valeurs: mois12.map(m => { const g = marge(q.parMois[m] ? q.parMois[m].prixMode : null, a.parMois[m] ? a.parMois[m].prixMode : null, d.colis); return g ? Math.round(g.m) : null; }) }; });
      const cm = carte(`${nom} · Marge détaillant par mois`, 'Marge par unité = PV unité − PA colis ÷ unités du colis', { id: 'detail-marge' });
      avecBascule(cm, corps => courbes(corps, mois12, sMarge, { titre: cm.c.querySelector('h2').textContent, format: prixF, max: null }),
        () => tableSimple(['Mois', ...sMarge.map(x => x.nom)], mois12.map((m, i) => [nomMoisLong(m), ...sMarge.map(x => prixF(x.valeurs[i]))])));
      g2.append(cm.c);
    }
    const effacer = el('button', { class: 'basculer', onclick: () => { E.references = []; actualiser(); } }, 'Effacer la sélection');
    cd.c.querySelector('.carte-tete').append(effacer);
    g2.prepend(cd.c, cp.c);
    enfants.push(g2);
  }
  const sources = Object.keys(E.cubes).map(s => s.replace(/^GMS - AUDIT - archive /, 'archive ').replace(/ TRADI\./, '')).sort().join(', ');
  enfants.push(el('p', { class: 'note' }, `Sources : ${sources}.`));
  main.replaceChildren(...enfants);
  E.aDessiner.forEach(f => f());
  colorerFleches(main);
}

/* ---------- Galerie photos avant / après (page FRIGOS, 29/12/2026) ----------
   Visites de l'application (l'historique Kobo n'a pas de lien vers les photos), les plus récentes d'abord, filtrées
   comme la page. Miniatures demandées au serveur (action photoFrigo) au fur et à mesure, 6 à la fois, gardées en mémoire. */
const PHOTOS_TDB = new Map(), FILE_PHOTOS = [];
let photosEnCours = 0;
const ECART_COURT_S = 180;   // même seuil que le suivi terrain (SUIVI_ECART_PHOTOS_S)
function photoSuivante() { while (photosEnCours < 6 && FILE_PHOTOS.length) { photosEnCours++; FILE_PHOTOS.shift()(); } }
function photoFrigo(id, taille) {
  const k = id + '|' + taille;
  if (!PHOTOS_TDB.has(k)) PHOTOS_TDB.set(k, new Promise((res, rej) => {
    FILE_PHOTOS.push(() => fetch(E.config.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'photoFrigo', jeton: E.config.cle, id, taille }) })
      .then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.erreur || 'refus du serveur'); res(j.data); })
      .catch(err => { PHOTOS_TDB.delete(k); rej(err); })
      .finally(() => { photosEnCours--; photoSuivante(); }));
    photoSuivante();
  }));
  return PHOTOS_TDB.get(k);
}
const nomEquip = q => `${q.type === 'FRIGO' ? 'Frigo' : 'Can cooler'} ${q.num}`;
const dateLongue = j => { const [a, m, d] = String(j).split('-'); return a && m && d ? `${Number(d)} ${MOIS_LONGS[Number(m) - 1]} ${a}` : j; };
const dureeTxt = s => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.round(s % 3600 / 60)).padStart(2, '0')}`);
// Image chargée à la demande ; emplacement gris tant qu'elle arrive
function imagePhoto(id, alt, taille, surClic) {
  if (!id) return el('div', { class: 'photo-vide' }, 'Photo manquante');
  const img = el('img', { alt, 'data-photo': id, 'data-taille': String(taille) });
  if (surClic) { img.tabIndex = 0; img.addEventListener('click', surClic); img.addEventListener('keydown', ev => { if (ev.key === 'Enter') surClic(); }); }
  return img;
}
function chargerPhotos(racine) {
  racine.querySelectorAll('img[data-photo]:not([src])').forEach(img => photoFrigo(img.dataset.photo, Number(img.dataset.taille)).then(src => { img.src = src; })
    .catch(() => img.replaceWith(el('div', { class: 'photo-vide' }, 'Photo indisponible'))));
}
// Agrandissement : avant et après côte à côte, en grand
function loupe(v, q) {
  const dlg = el('dialog', { class: 'loupe', 'aria-label': `${nomPdv(v.nom)} · ${nomEquip(q)}` },
    el('div', { class: 'loupe-tete' }, el('div', {}, el('strong', {}, nomPdv(v.nom)), el('span', { class: 'discret' }, ` · ${nomEquip(q)} · ${dateLongue(v.date)}`)),
      el('button', { class: 'basculer', onclick: () => dlg.close() }, 'Fermer')),
    el('div', { class: 'loupe-paire' }, ['avant', 'apres'].map(mo => el('figure', {}, imagePhoto(q[mo], `${nomEquip(q)} ${mo === 'avant' ? 'avant' : 'après'}`, 1600),
      el('figcaption', {}, mo === 'avant' ? 'AVANT réaménagement' : 'APRÈS réaménagement')))));
  dlg.addEventListener('click', ev => { if (ev.target === dlg) dlg.close(); });
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  chargerPhotos(dlg);
}
function carteGalerie(du, au, periodeTxt) {
  const toutes = (E.galerie || []).filter(v => v.mois >= du && v.mois <= au && (!E.canal || v.circuit === E.canal) && (!E.enseigne || v.groupe === E.enseigne) && (!E.magasin || v.nom === E.magasin));
  const courte = v => v.ecart !== null && v.ecart < ECART_COURT_S, nCourt = toutes.filter(courte).length, nEcart = toutes.filter(v => v.ecart !== null).length;
  if (!nCourt) E.filtreGalerie = '';
  const visites = E.filtreGalerie === 'court' ? toutes.filter(courte) : toutes;
  const cg = carte('Photos avant / après', `${nombre(toutes.length)} visite${toutes.length > 1 ? 's' : ''} avec photos · ${periodeTxt} · les plus récentes d'abord · cliquez une photo pour l'agrandir`, { large: true, id: 'frigos-galerie' });
  E.nGalerie = E.nGalerie || 6;
  if (nEcart) {
    const ecarts = toutes.filter(v => v.ecart !== null).map(v => v.ecart).sort((a, b) => a - b), med = ecarts[Math.floor(ecarts.length / 2)];
    cg.corps.append(el('div', { class: 'galerie-bilan' },
      el('p', {}, el('b', {}, `${nombre(nCourt)} visite${nCourt > 1 ? 's' : ''} sur ${nombre(nEcart)}`), ` avec moins de ${ECART_COURT_S / 60} minutes entre la photo avant et la photo après · écart médian : ${dureeTxt(med)}`),
      nCourt ? el('div', { class: 'vues', role: 'group', 'aria-label': 'Visites affichées' }, [['', 'Toutes'], ['court', `À vérifier (${nombre(nCourt)})`]].map(([k, t]) =>
        el('button', { class: 'basculer', 'aria-pressed': String((E.filtreGalerie || '') === k), onclick: () => { E.filtreGalerie = k; E.nGalerie = 6; actualiser(); } }, t))) : null));
  }
  if (!visites.length) {
    cg.corps.append(el('p', { class: 'vide' }, (E.galerie || []).length ? 'Aucune visite avec photos pour ces filtres sur la période.'
      : 'Aucune photo pour le moment : elles arrivent avec les visites saisies dans l\'application.'));
  } else {
    cg.corps.append(el('div', { class: 'galerie' }, visites.slice(0, E.nGalerie).map(v => {
      const court = v.ecart !== null && v.ecart < ECART_COURT_S;
      return el('article', { class: 'visite-ph' },
        el('div', { class: 'visite-tete' }, el('h3', {}, nomPdv(v.nom)),
          v.ecart !== null ? el('span', { class: 'ecart' + (court ? ' court' : ''), title: 'Plus petit écart entre la photo avant et la photo après d\'un même équipement' },
            `avant → après : ${dureeTxt(v.ecart)}${court ? ' · à vérifier' : ''}`) : null),
        el('p', { class: 'meta' }, `${casseNom(v.groupe)} · ${casseNom(v.circuit)} · ${dateLongue(v.date)} · ${casse(v.merch)}`),
        v.equipements.map(q => el('div', { class: 'equip' }, v.equipements.length > 1 ? el('div', { class: 'equip-nom' }, nomEquip(q)) : null,
          el('div', { class: 'paire' }, ['avant', 'apres'].map(mo => el('figure', {}, imagePhoto(q[mo], `${nomPdv(v.nom)} · ${nomEquip(q)} ${mo === 'avant' ? 'avant' : 'après'}`, 640, () => loupe(v, q)),
            el('figcaption', {}, mo === 'avant' ? 'Avant' : 'Après')))))));
    })));
    if (visites.length > E.nGalerie) cg.corps.append(el('div', { class: 'plus' }, el('button', { class: 'basculer', onclick: () => { E.nGalerie += 6; actualiser(); } },
      `Voir ${Math.min(6, visites.length - E.nGalerie)} visite${Math.min(6, visites.length - E.nGalerie) > 1 ? 's' : ''} de plus (${nombre(visites.length - E.nGalerie)} restantes)`)));
    cg.corps.append(el('p', { class: 'note' }, `Photos des visites saisies dans l'application VEILLE TERRAIN ; l'historique Kobo n'a pas de lien vers ses photos. « À vérifier » : moins de ${ECART_COURT_S / 60} minutes entre la photo avant et la photo après, trop peu pour un réaménagement.`));
  }
  E.aDessiner.push(() => chargerPhotos(cg.corps));
  return cg.c;
}

/* ---------- Vue FRIGOS (29/12/2026) ----------
   Les PDV audités sont tous équipés et les photos avant / après sont obligatoires (Kobo et application) : la page suit la
   couverture du parc (PDV équipés visités ou non), la fréquence de passage et le parc de frigos. PDV connus = PDV visités
   au moins une fois depuis le début de l'historique jusqu'à la fin de la période (mêmes filtres). Calculs : tdbFrigos. */
const COULEUR_CIRCUIT = { GMS: '#8e44ad', 'TRADI.': '#044ADB', HORECA: '#00b894' };
const unDec = v => (v === null || v === undefined || !isFinite(v) ? '–' : (Math.round(v * 10) / 10).toLocaleString('fr-FR'));
const tauxQ = a => (a && a.n ? Math.round(a.oui / a.n * 1000) / 10 : null);
const couverture = (X, H) => (H.magasins ? Math.round(X.magasins / H.magasins * 1000) / 10 : null);
const passages = X => (X.magasins ? X.visites / X.magasins : null);
function actualiserFrigos() {
  const [du, au] = bornes(), n = ecartMois(du, au) + 1, pdu = ajoutMois(du, -n), pau = ajoutMois(du, -1);
  const utiles = anneesUtiles(du, au);
  if (utiles.some(a => !E.annees.has(a) && E.disponibles.includes(a))) { charger(utiles).then(actualiser).catch(err => alert('Chargement impossible : ' + err.message)); }
  const debut = E.cube.mois.slice().sort()[0];
  const I = tdbFrigos(E.cube, filtre(du, au)), P = tdbFrigos(E.cube, filtre(pdu, pau));
  const H = tdbFrigos(E.cube, filtre(debut, au)), HP = pau >= debut ? tdbFrigos(E.cube, filtre(debut, pau)) : { magasins: 0 };
  const periodeTxt = du === au ? nomMoisLong(du) : `${nomMoisLong(du)} → ${nomMoisLong(au)}`, compTxt = `vs ${pdu === pau ? nomMoisLong(pdu) : `${nomMois(pdu)} → ${nomMois(pau)}`}`;
  E.aDessiner = [];
  const main = document.getElementById('tdb');
  const chiffre = (lib, val, delta, titre) => el('div', { class: 'chiffre', title: titre || '' }, el('div', { class: 'l1' }, el('span', { class: 'lib' }, lib), el('b', {}, val)), el('div', { class: 'delta' }, delta || '\u00a0'));
  const chiffres = el('div', { class: 'chiffres', 'aria-label': 'Volume de la période' },
    chiffre('Visites', nombre(I.visites), P.visites ? `période préc. : ${nombre(P.visites)}` : '', `${periodeTxt} · ${compTxt}`),
    chiffre(PG().magasins, nombre(I.magasins), P.visites ? `période préc. : ${nombre(P.magasins)}` : '', `${periodeTxt} · ${compTxt}`));
  const periodeG = periodeTxt;
  const enfants = [barreFiltres(du, au, chiffres), el('div', { class: 'grille' }, carteGalerie(du, au, periodeG))];
  if (!H.magasins) { main.replaceChildren(...enfants, el('p', { class: 'vide' }, `Aucune visite pour ces filtres (${periodeTxt}).`)); return; }

  // Indicateurs clés
  const cI = couverture(I, H), cP = P.visites ? couverture(P, HP) : null;
  const t1 = tuile('Couverture du parc', pct(cI), `${nombre(I.magasins)} PDV visités sur ${nombre(H.magasins)}${cP !== null ? ` · ${fleche(ecartPts(cI, cP))} ${compTxt}` : ''}`, true);
  t1.title = 'PDV visités sur la période ÷ PDV équipés connus (visités au moins une fois depuis le début de l\'historique)';
  const t2 = tuile('PDV non visités', nombre(H.magasins - I.magasins), P.visites ? `période préc. : ${nombre(HP.magasins - P.magasins)}` : '', true);
  t2.title = 'PDV équipés connus sans visite sur la période : liste dans le tableau Points de vente';
  const t3 = tuile('Passages par PDV', unDec(passages(I)), P.visites ? `période préc. : ${unDec(passages(P))}` : '', true);
  t3.title = 'Visites ÷ PDV visités sur la période';
  const cc = I.parc['CAN COOLER'].total;
  const t4 = tuile('Frigos suivis', nombre(I.parc.FRIGO.total), `dans ${nombre(I.parc.FRIGO.pdv)} PDV visités${cc ? ` · ${nombre(cc)} can cooler${cc > 1 ? 's' : ''}` : ''}`, true);
  t4.title = 'Dernier nombre de frigos relevé dans chaque PDV visité sur la période';
  enfants.push(el('section', { class: 'tuiles', 'aria-label': 'Indicateurs clés' }, [t1, t2, t3, t4]));

  // 1 et 2. Visites et couverture par mois, par circuit (12 derniers mois)
  const mois12 = Array.from({ length: 12 }, (_, i) => ajoutMois(au, i - 11)).filter(m => m >= debut);
  const circuits = ['GMS', 'TRADI.', 'HORECA'].filter(c => Object.values(H.parMag).some(p => p.circuit === c));
  const parCircuit = circuits.map(c => {
    const f = Object.assign(filtre(mois12[0], au), { canaux: [c] }), X = tdbFrigos(E.cube, f), Hc = tdbFrigos(E.cube, Object.assign(filtre(debut, au), { canaux: [c] }));
    const connus = m => Object.values(Hc.parMag).filter(p => p.premier <= m).length;
    // Avant la première visite du circuit (ex. HORECA suivi depuis septembre 2026) : pas de point, plutôt qu'un 0
    const debutC = Object.values(Hc.parMag).reduce((a, p) => (p.premier < a ? p.premier : a), '9999-99');
    return { c, X, visites: mois12.map(m => (m < debutC ? null : X.parMois[m] ? X.parMois[m].visites : 0)),
      couv: mois12.map(m => { const k = connus(m); return k ? Math.round((X.parMois[m] ? X.parMois[m].magasins : 0) / k * 1000) / 10 : null; }) };
  });
  const serie = (x, cle) => ({ nom: casseNom(x.c), couleur: COULEUR_CIRCUIT[x.c] || 'var(--neutre)', valeurs: x[cle] });
  const grille = el('div', { class: 'grille' });
  const c1 = carte('Visites par mois', `Par circuit · 12 derniers mois jusqu'à ${nomMoisLong(au)}`, { id: 'frigos-visites' });
  avecVues(c1, [
    { nom: 'Courbe', dessiner: corps => courbes(corps, mois12, parCircuit.map(x => serie(x, 'visites')), { titre: 'Visites par mois', format: nombre, max: null }) },
    { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tableSimple(['Mois', ...parCircuit.map(x => casseNom(x.c)), ...(parCircuit.length > 1 ? ['Total'] : [])],
      mois12.map((m, i) => [nomMoisLong(m), ...parCircuit.map(x => (x.visites[i] === null ? '–' : nombre(x.visites[i]))), ...(parCircuit.length > 1 ? [nombre(parCircuit.reduce((s, x) => s + (x.visites[i] || 0), 0))] : [])]))) },
  ], 'Courbe');
  const c2 = carte('Couverture du parc par mois', 'PDV visités dans le mois ÷ PDV équipés connus à ce mois · par circuit', { id: 'frigos-couverture' });
  avecVues(c2, [
    { nom: 'Courbe', dessiner: corps => courbes(corps, mois12, parCircuit.map(x => serie(x, 'couv')), { titre: 'Couverture du parc par mois' }) },
    { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tableSimple(['Mois', ...parCircuit.map(x => casseNom(x.c))], mois12.map((m, i) => [nomMoisLong(m), ...parCircuit.map(x => pct(x.couv[i]))]))) },
  ], 'Courbe');
  grille.append(c1.c, c2.c);

  // 3. Par enseigne (HORECA) ou zone (TRADI.)
  const groupes = Object.values(H.parGroupe).map(g => {
    const x = I.parGroupe[g.groupe];
    const r = { groupe: g.groupe, circuit: g.circuits.join(', '), connus: g.magasins, visites: x ? x.visites : 0, vus: x ? x.magasins : 0, frigos: x ? x.parc.FRIGO.total : 0 };
    r.couv = r.connus ? Math.round(r.vus / r.connus * 1000) / 10 : null; r.pass = r.vus ? r.visites / r.vus : null;
    return r;
  }).sort((a, b) => b.couv - a.couv || b.connus - a.connus);
  const c3 = carte('Couverture par enseigne / zone', `Enseignes GMS et HORECA, zones TRADI. · ${periodeTxt}`, { id: 'frigos-groupes' });
  avecVues(c3, [
    { nom: 'Graphique', dessiner: corps => { barres(corps, groupes.map(g => ({ libelle: casseNom(g.groupe), cle: g.groupe, valeur: g.couv, accent: true,
      detail: `${nombre(g.vus)} PDV visités sur ${nombre(g.connus)} · ${nombre(g.visites)} visites` })), { titre: 'Couverture par enseigne / zone',
      surClic: it => { E.enseigne = it.cle; E.magasin = ''; actualiser(); } });
      corps.append(el('p', { class: 'note' }, 'Cliquez une barre pour filtrer la page sur cette enseigne ou zone.')); } },
    { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tableSimple(['Enseigne / zone', 'Circuit', 'PDV connus', 'PDV visités', 'Couverture', 'Visites', 'Passages / PDV', 'Frigos suivis'],
      groupes.map(g => [casseNom(g.groupe), casseNom(g.circuit), nombre(g.connus), nombre(g.vus), pct(g.couv), nombre(g.visites), unDec(g.pass), nombre(g.frigos)]))) },
  ], 'Graphique');

  // 4. Activité par merchandiser
  const merch = Object.values(I.parMerch).map(x => ({ merch: x.merch, visites: x.visites, vus: x.magasins, pass: x.magasins ? x.visites / x.magasins : null, photos: tauxQ(I.q['pm|' + x.merch]) }))
    .sort((a, b) => b.visites - a.visites || a.merch.localeCompare(b.merch));
  const c4 = carte('Activité par merchandiser', `${periodeTxt} · photos complètes = photos avant et après de chaque équipement déclaré`, { id: 'frigos-merch' });
  const maxV = Math.max(1, ...merch.map(x => x.visites));
  avecVues(c4, [
    { nom: 'Tableau', dessiner: corps => corps.replaceChildren(tableSimple(['Merchandiser', 'Visites', 'PDV visités', 'Passages / PDV', 'Photos complètes'],
      merch.map(x => [casse(x.merch), nombre(x.visites), nombre(x.vus), unDec(x.pass), pct(x.photos)]))) },
    { nom: 'Graphique', dessiner: corps => barres(corps, merch.map(x => ({ libelle: casse(x.merch), valeur: x.visites, accent: true, detail: `${nombre(x.vus)} PDV visités` })),
      { titre: 'Visites par merchandiser', max: maxV, format: nombre }) },
  ], 'Tableau');
  if (!merch.length) c4.corps.append(el('p', { class: 'vide' }, 'Aucune visite sur la période.'));
  grille.append(c3.c, c4.c);
  enfants.push(grille);

  // 5. Points de vente : visités ou non sur la période, du plus ancien passage au plus récent par défaut
  E.triF = E.triF || { col: 'dernier', sens: 1 };
  E.filtrePdv = E.filtrePdv || '';
  const pdvTous = Object.values(H.parMag).map(p => {
    const x = I.parMag[p.nom];
    return { nom: p.nom, groupe: p.groupe, circuit: p.circuit, visites: x ? x.visites : 0, dernier: p.dernier, frigos: p.parc.FRIGO.total, cc: p.parc['CAN COOLER'].total, vu: !!x };
  });
  const pdvs = pdvTous.filter(p => !E.filtrePdv || (E.filtrePdv === 'non' ? !p.vu : p.vu));
  const col = E.triF.col;
  pdvs.sort((a, b) => ((a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * E.triF.sens) || a.nom.localeCompare(b.nom));
  const c5 = carte('Points de vente', `${periodeTxt} · dernière visite connue, même avant la période · frigos et can coolers = dernier nombre relevé`, { large: true, id: 'frigos-pdv' });
  const nNon = pdvTous.filter(p => !p.vu).length;
  c5.corps.append(el('div', { class: 'vues formats', role: 'group', 'aria-label': 'Filtrer les points de vente' },
    [['', `Tous (${nombre(pdvTous.length)})`], ['non', `Non visités (${nombre(nNon)})`], ['oui', `Visités (${nombre(pdvTous.length - nNon)})`]].map(([v, t]) =>
      el('button', { class: 'basculer', 'aria-pressed': String(E.filtrePdv === v), onclick: () => { E.filtrePdv = v; actualiser(); } }, t))));
  const colonnes = [['nom', 'Point de vente'], ['groupe', 'Enseigne / zone'], ['circuit', 'Circuit'], ['visites', 'Visites'], ['dernier', 'Dernière visite'], ['frigos', 'Frigos'], ['cc', 'Can coolers']];
  const fmt = { nom: nomPdv, groupe: casseNom, circuit: casseNom, visites: nombre, dernier: nomMoisListe, frigos: nombre, cc: nombre };
  c5.corps.append(pdvs.length ? el('div', { class: 'tableau-wrap' }, el('table', {},
    el('thead', {}, el('tr', {}, colonnes.map(([k, t], i) => el('th', { class: i < 3 ? 'g' : null, 'aria-sort': col === k ? (E.triF.sens < 0 ? 'descending' : 'ascending') : null,
      onclick: () => { E.triF = { col: k, sens: col === k ? -E.triF.sens : (i < 3 || k === 'dernier' ? 1 : -1) }; actualiser(); } }, t)))),
    el('tbody', {}, pdvs.map(p => el('tr', { class: p.vu ? null : 'non-visite', title: p.vu ? null : 'Non visité sur la période' },
      colonnes.map(([k], i) => el('td', { class: i < 3 ? 'g' : null }, fmt[k](p[k])))))))) : el('p', { class: 'vide' }, 'Aucun point de vente.'));
  const photos = tauxQ(I.q['k|PHOTOS']);
  c5.corps.append(el('p', { class: 'note' }, `Cliquez un en-tête pour trier. Lignes en gris : PDV non visités sur la période. Dernière visite au mois près.${photos !== null ? ` Photos avant / après complètes sur ${pct(photos)} des visites de la période (obligatoires dans Kobo et l'application).` : ''}`));
  enfants.push(el('div', { class: 'grille' }, c5.c));
  const sources = Object.keys(E.cubes).map(s => s.replace(/^Kobo FRIGOS/, 'Kobo')).sort().join(', ');
  enfants.push(el('p', { class: 'note' }, `Sources : ${sources}.`));
  main.replaceChildren(...enfants);
  E.aDessiner.forEach(f => f());
  colorerFleches(main);
}

/* ---------- Démarrage ---------- */
let attente = null;
window.addEventListener('resize', () => { clearTimeout(attente); attente = setTimeout(() => { if (E.cube) actualiser(); }, 200); });
document.querySelectorAll('.onglets-tdb [data-page]').forEach(b => b.addEventListener('click', () => changerPage(b.dataset.page)));
async function demarrer() {
  E.config = lireConfig();
  try { const p = sessionStorage.getItem('tdb-page'); if (PAGES[p]) E.page = p; } catch (e) { /* navigation privée */ }
  marquerOnglets();
  if (!E.config || !E.config.url || !E.config.cle) { ecranConnexion(); return; }
  const an = new Date().getFullYear();
  try { await charger([String(an - 1), String(an)]); }
  catch (err) {
    if (/clé/i.test(err.message)) { localStorage.removeItem(CONFIG_CLE); ecranConnexion('Clé refusée par le serveur.'); return; }
    document.getElementById('tdb').replaceChildren(el('p', { class: 'erreur' }, `Chargement impossible : ${err.message}. Vérifiez la connexion puis rechargez la page.`));
    return;
  }
  actualiser();
}
if (!window.__TDB_TEST) demarrer();
