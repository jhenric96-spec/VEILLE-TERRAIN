/* ---------- Tableau de bord : agrégats de GMS - AUDIT (22/12/2026) ----------
   Moteur commun au serveur (données de l'application), à l'ordinateur (historique Kobo, outils/cube-kobo-gms.mjs)
   et au navigateur (fusion des cubes). Aucun nom de fonction ne commence autrement que par « tdb » : le fichier est
   chargé dans le même espace que Code.gs.

   Un « cube » additionne les visites par mois × magasin × merchandiser, les relevés positifs par mois × magasin ×
   question (une réponse NON se déduit du nombre de visites), et le nombre de fois où chaque question a été posée par mois. Tout y est additif (comptes, sommes, histogrammes de prix) : on peut fusionner l'historique
   Kobo, les archives et l'onglet en cours sans relire les visites.

   Règles de calcul (rapport mensuel de veille, calées sur septembre 2026) :
   - DN d'une référence = visites où elle est présente / visites où sa question existait (mois où elle était
     posée ; à la fusion, les visites d'une source (Kobo, application, archive) qui ne la posait pas ce mois-là sont
     retirées : « nonPosees », ex. FAYA absente du questionnaire Kobo) ;
   - présence d'une marque = visites où au moins une de ses références (ou sa question « PRESENCE ») est à OUI ;
   - 1er prix = prix le plus fréquent (> 17 F), le plus bas en cas d'égalité ; prix moyen sur les mêmes relevés ;
   - part de linéaire = somme par visite de round(facing / facing total du segment, 2) ÷ visites où le segment a des
     facings ; parts supérieures à 100 % écartées (saisies aberrantes). */
const TDB_VERSION = 16;
const TDB_PRIX_MIN = 17;

// Marques commerciales : nom du groupe Kobo sans le format ; regroupements validés à la main ici
const TDB_MARQUES = {
  'PRESSEA SELECTION 100%': 'PRESSEA 100%', 'PRESSEA FRESH': 'PRESSEA', 'MINI PRESSEA': 'PRESSEA', 'PRESSEA MINI': 'PRESSEA',
  'LA PETILLANTE KIRENE': 'KIRENE', 'LA PETILLANTE': 'KIRENE', 'KIRENE LA PREMIUM': 'KIRENE',
  'CASAMANCAISE GAZEUSE': 'CASAMANCAISE', 'SOLEA GAZEUSE': 'SOLEA', '3X ENERGY': '3X', 'AUCHAN PETILLANTE': 'AUCHAN',
  'TAMPICO CITRUS': 'TAMPICO', 'SAMA O': "SAMA'O", 'JET VANILLE': 'JET',   // noms TRADI. (28/12/2026)
  'VALENCIA ABTAL': 'VALENCIA', 'VALENCIA TWIST': 'VALENCIA',
};
// Présséa 1L 100 % suivie à part de Présséa 1L (demande du 22/12/2026)
const TDB_SIAGRO = ['KIRENE', 'PRESSEA', 'PRESSEA 100%', 'CANDIA', "CANDY'UP", 'FAYA'];

/* Présences regroupées sur plusieurs rayons (tuiles du haut, demande du 22/12/2026) : une visite compte si au moins
   une des références retenues est présente. Kirène = eau plate en PET (tout sauf le verre) + La Pétillante en PET ;
   Présséa = toutes ses références (1L, Sélection 100 %, canettes 25 cl, Fresh 33 cl PET, Mini briquettes). */
const TDB_REGROUPEMENTS = [
  { cle: 'KIRENE', regle: d => d.marque === 'KIRENE' && !/VERRE/.test(d.l) && (d.rayon === 'EAU PLATE' || (d.rayon === 'EAU GAZEUSE' && /PETILLANTE/.test(d.l))) },
  { cle: 'PRESSEA', regle: d => ['PRESSEA 1L', 'PRESSEA SELECTION 100% 1L', 'PRESSEA 25CL CANETTE', 'PRESSEA FRESH 25CL CANETTE', 'PRESSEA FRESH 33CL PET', 'MINI PRESSEA 200ML BRIQUETTE'].indexOf(d.groupe) >= 0 },
];

/* Format d'une référence (carte « Présence par formats », demande du 22/12/2026) : contenance lue dans le libellé,
   rangée dans une classe fixe (30 / 33 / 35 cl = 33 cl ; 0,5 / 0,6 L = 50 cl ; 1,25 / 1,5 L = 1,5 L ; 10 / 11 L = 10 L),
   le verre à part. Classe fixe = même clé quelle que soit la source. Renvoie { cle, ml } ou null (contenance absente). */
const TDB_CLASSES_FORMAT = [[90, 110, '10 cl'], [120, 130, '12,5 cl'], [170, 180, '17,5 cl'], [190, 210, '20 cl'], [225, 260, '25 cl'],
  [290, 360, '33 cl'], [450, 620, '50 cl'], [700, 800, '75 cl'], [950, 1050, '1 L'], [1200, 1600, '1,5 L'], [4000, 5000, '4,5 L'],
  [9000, 12000, '10 L'], [18000, 20000, '19 L']];
// Regroupements propres à un rayon (demande du 22/12/2026) : en eau plate, 75 cl verre et 1 L avec le 1,5 L, 4,5 L avec le 10 L
const TDB_FORMATS_RAYON = { 'EAU PLATE': { '75 cl verre': '1,5 L', '1 L': '1,5 L', '4,5 L': '10 L' } };
// Tranches par rayon [min ml, max ml, format affiché] (demandes du 24/12/2026) : eau gazeuse, 75 cl et plus = 1,5 L ;
// boissons aux fruits PET, moins de 500 ml = « 330ML »
const TDB_FORMATS_SEUIL = { 'EAU GAZEUSE': [[750, Infinity, '1,5 L']], 'BOISSON AUX FRUITS PET + SACHET': [[0, 499, '330ML']],
  'JUS CANETTE': [[0, 100000, 'Canette']],
  'LAIT BLANC': [[0, 309, '20 cl']] };   // lait blanc : moins de 31 cl = « 20 cl » (28/12/2026)   // jus canette : tous les formats dans « Canette » (28/12/2026)
function tdbFormat(libelle, rayon) {
  const s = String(libelle || '').toUpperCase(), m = s.match(/(\d+(?:[,.]\d+)?)\s?(ML|CL|L)\b/);
  if (!m) return null;
  const ml = Math.round(Number(m[1].replace(',', '.')) * (m[2] === 'L' ? 1000 : m[2] === 'CL' ? 10 : 1));
  const c = TDB_CLASSES_FORMAT.find(x => ml >= x[0] && ml <= x[1]);
  const lib = c ? c[2] : ml >= 1000 ? String(ml / 1000).replace('.', ',') + ' L' : String(ml / 10).replace('.', ',') + ' cl';
  const verre = /VERRE/.test(s), cle = lib + (verre ? ' verre' : '');
  const tranche = (TDB_FORMATS_SEUIL[rayon] || []).find(t => ml >= t[0] && ml <= t[1]);
  if (tranche) return { cle: tranche[2], ml: tranche[0] === 0 ? tranche[1] : tranche[0] };
  const vers = (TDB_FORMATS_RAYON[rayon] || {})[cle];
  return vers ? tdbFormat(vers) : { cle, ml: (c ? (c[0] + c[1]) / 2 : ml) + (verre ? 1 : 0) };
}

/* Anciens noms de références -> nom actuel (demande du 28/12/2026) : les relevés sous l'ancien nom sont comptés sous
   le nouveau. Kobo « PRESSEA FRESH ORANGE 25CL CANETTE » = application « PRESSEA ORANGE 25CL CANETTE » (jamais posées
   ensemble dans une même visite). */
// Règles appliquées dans l'ordre (une règle peut reprendre le résultat de la précédente)
const TDB_ALIAS = [[/^PRESSEA FRESH (.+ 25CL CANETTE)$/, 'PRESSEA $1'],
  [/^PRESSEA ANANAS COCO 25CL CANETTE$/, 'PRESSEA COCO ANANAS 25CL CANETTE']];   // nom affiché demandé le 28/12/2026
function tdbNomActuel(l) {
  for (let i = 0; i < TDB_ALIAS.length; i++) if (TDB_ALIAS[i][0].test(l)) l = l.replace(TDB_ALIAS[i][0], TDB_ALIAS[i][1]);
  return l;
}

function tdbMarque(groupe) {
  let m = String(groupe || '').toUpperCase().replace(/^PRESENCE\s+/, '')
    .replace(/\b\d+([,.]\d+)?\s?(L|CL|ML)\b/g, ' ')
    .replace(/\b(CANETTE|PET|BRIQUE|BRIQUETTE|BERLINGOT|SACHET|NECTAR|VERRE|BOUTEILLE|FORMAT|ENTIER|DEMI|ECREME)\b/g, ' ')
    .replace(/[()+>]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^JUS (?!$)/, '');
  if (TDB_MARQUES[m]) return TDB_MARQUES[m];
  const k = Object.keys(TDB_MARQUES).find(x => m.indexOf(x + ' ') === 0);
  return k ? TDB_MARQUES[k] : m;
}

// Rayon : sans accents ni précision entre parenthèses, « JUS NECTAR 1L » de Kobo = « JUS NECTAR » de l'application
function tdbRayon(r) {
  return String(r || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s*\(.*$/, '').replace(/^JUS NECTAR 1L$/, 'JUS NECTAR').trim();
}

// Dictionnaire : [{ l, type: 'produit' | 'groupe' | 'total', rayon, groupe, marque, total }]
// produits = lignes de l'onglet « Produits GMS » ({rayon, marque (= groupe), produit, total}) ; kobo = structure Kobo
function tdbDictionnaire(produits, kobo) {
  const dico = [], vus = {};
  const ajouter = x => { if (!x.l || vus[x.type + '|' + x.l]) return; vus[x.type + '|' + x.l] = 1; dico.push(x); };
  (produits || []).forEach(p => {
    ajouter({ l: p.produit, type: 'produit', rayon: tdbRayon(p.rayon), groupe: p.marque || '', marque: tdbMarque(p.marque || p.produit), total: p.total || '' });
    if (p.marque) ajouter({ l: p.marque, type: 'groupe', rayon: tdbRayon(p.rayon), groupe: p.marque, marque: tdbMarque(p.marque), total: '' });
    if (p.total) ajouter({ l: p.total, type: 'total', rayon: tdbRayon(p.rayon), groupe: '', marque: '', total: '' });
  });
  (kobo || []).forEach(p => {
    const rayon = tdbRayon(p.categorie);
    if (/^(Produit|Parfum)/.test(p.nature)) ajouter({ l: p.question, type: 'produit', rayon, groupe: p.depend_de || '', marque: tdbMarque(p.depend_de || p.question), total: p.total || '' });
    else ajouter({ l: p.question, type: 'groupe', rayon, groupe: p.question, marque: tdbMarque(p.question), total: '' });
  });
  // Nom actuel sans colonne à lui (ex. PRESSEA COCO ANANAS 25CL CANETTE) : entrée ajoutée pour l'affichage, aucune colonne lue
  dico.filter(d => d.type === 'produit' && tdbNomActuel(d.l) !== d.l).forEach(d => ajouter(Object.assign({}, d, { l: tdbNomActuel(d.l) })));
  return dico;
}

const tdbOui = v => /^oui$/i.test(String(v == null ? '' : v).trim());
const tdbVide = v => v === '' || v === null || v === undefined;
const tdbNombre = v => { if (tdbVide(v)) return NaN; const n = Number(String(v).replace(',', '.')); return n; };
function tdbMois(v) {
  if (v instanceof Date) return isNaN(v) ? '' : v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2);
  const m = String(v || '').match(/^(\d{4})-(\d{2})/);
  if (m) return m[1] + '-' + m[2];
  const f = String(v || '').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return f ? f[3] + '-' + f[2] : '';
}

// Cube vide, au format échangé (tableaux d'index : compact en JSON)
function tdbVideCube(source) { return { v: TDB_VERSION, source: source || '', mois: [], mag: [], merch: [], q: [], visites: [], faits: [], posees: [], nonPosees: [] }; }

/* Agrège des lignes au format de l'onglet GMS - AUDIT ou de l'export Excel de Kobo (en-têtes = libellés ;
   ENSEIGNE et MAGASIN peuvent être répétés : la première valeur non vide compte). */
function tdbCube(entetes, lignes, dico, source) {
  const e = entetes.map(x => String(x == null ? '' : x).trim());
  const cols = k => e.reduce((a, x, i) => (x === k ? a.concat(i) : a), []);
  // Valeur brute : une date lue dans la Sheet reste une Date (sa forme texte ne donne pas le mois)
  const brut = (l, idx) => { for (let i = 0; i < idx.length; i++) { const v = l[idx[i]]; if (!tdbVide(v) && String(v).trim() !== '') return v; } return ''; };
  const premier = (l, idx) => { for (let i = 0; i < idx.length; i++) { const v = l[idx[i]]; if (!tdbVide(v) && String(v).trim() !== '') return String(v).trim(); } return ''; };
  const iDate = cols('DATE'), iStart = cols('start'), iMerch = cols('NOM MERCHANDISEUR'), iCanal = cols('CANAL'), iEns = cols('ENSEIGNE'), iMag = cols('MAGASIN');
  const pos = {}; e.forEach((x, i) => { if (!(x in pos)) pos[x] = i; });
  // Questions présentes dans ces en-têtes
  const groupeCol = g => (('PRESENCE ' + g) in pos ? pos['PRESENCE ' + g] : g in pos ? pos[g] : -1);
  const qs = [];
  dico.forEach(d => {
    if (d.type === 'produit' && d.l in pos) qs.push({ d, i: pos[d.l], prix: pos['PRIX ' + d.l], pa: pos['PA ' + d.l], facing: pos['FACING ' + d.l], tot: d.total in pos ? pos[d.total] : undefined, g: d.groupe ? groupeCol(d.groupe) : -1 });
    if (d.type === 'groupe' && d.l in pos) qs.push({ d, i: pos[d.l] });
    if (d.type === 'total' && d.l in pos) qs.push({ d, i: pos[d.l] });
  });
  // Présence d'une marque : tous rayons (m|MARQUE) et par rayon (r|RAYON|MARQUE, ex. Kirène en eau plate)
  const marques = {};
  qs.forEach(x => {
    if (x.d.type === 'total' || !x.d.marque) return;
    (marques['m|' + x.d.marque] = marques['m|' + x.d.marque] || []).push(x);
    if (x.d.rayon) (marques['r|' + x.d.rayon + '|' + x.d.marque] = marques['r|' + x.d.rayon + '|' + x.d.marque] || []).push(x);
  });
  // Présence d'une marque dans un format du rayon (f|RAYON|FORMAT|MARQUE) : au moins une référence de ce format à OUI
  const formats = {};
  qs.forEach(x => {
    if (x.d.type !== 'produit' || !x.d.marque || !x.d.rayon) return;
    const f = tdbFormat(x.d.l, x.d.rayon) || tdbFormat(x.d.groupe, x.d.rayon);
    if (f) (formats['f|' + x.d.rayon + '|' + f.cle + '|' + x.d.marque] = formats['f|' + x.d.rayon + '|' + f.cle + '|' + x.d.marque] || []).push(x);
  });

  const regroupes = TDB_REGROUPEMENTS.map(r => ({ k: 'c|' + r.cle, qs: qs.filter(x => x.d.type === 'produit' && r.regle(x.d)) })).filter(r => r.qs.length)
    .concat(Object.keys(formats).map(k => ({ k, qs: formats[k] })));
  const c = tdbVideCube(source), idx = { mois: {}, mag: {}, merch: {}, q: {} };
  const index = (dim, cle, val) => { if (!(cle in idx[dim])) { idx[dim][cle] = c[dim].length; c[dim].push(val); } return idx[dim][cle]; };
  const visites = {}, faits = {}, posees = {};
  // faits : [oui, partSomme (%), partN, prix] ; total de segment : [visites avec facings, somme des facings totaux, 0, {}]
  let mk = '', fk = '';
  const fait = q => { const k = fk + '|' + q; return faits[k] || (faits[k] = [0, 0, 0, {}]); };
  const poser = q => { const k = mk + '|' + q; posees[k] = (posees[k] || 0) + 1; };
  lignes.forEach(l => {
    const mois = tdbMois(brut(l, iDate) || brut(l, iStart));
    const mag = premier(l, iMag);
    if (!mois || !mag) return;
    const ens = premier(l, iEns), canal = premier(l, iCanal), merch = premier(l, iMerch).toUpperCase().replace(/\s+/g, ' ');
    mk = String(index('mois', mois, mois));
    fk = mk + '|' + index('mag', mag.toUpperCase(), [mag, ens, canal]);
    const vk = fk + '|' + index('merch', merch, merch);
    visites[vk] = (visites[vk] || 0) + 1;
    const marquesVues = {};
    qs.forEach(x => {
      const v = l[x.i], d = x.d;
      if (d.type === 'total') {
        const t = tdbNombre(v);
        if (t > 0) { const f = fait(index('q', 't|' + d.l, ['t', d.l])); f[0]++; f[1] += t; }
        return;
      }
      const demandee = !tdbVide(v) || (x.g >= 0 && !tdbVide(l[x.g]));
      if (!demandee) return;
      const nom = d.type === 'groupe' ? d.l : tdbNomActuel(d.l);
      const qi = index('q', (d.type === 'groupe' ? 'g|' : 'p|') + nom, [d.type === 'groupe' ? 'g' : 'p', nom]);
      poser(qi);
      if (!tdbOui(v)) return;
      const f = fait(qi);
      f[0]++;
      if (d.marque) { marquesVues['m|' + d.marque] = 1; if (d.rayon) marquesVues['r|' + d.rayon + '|' + d.marque] = 1; }
      if (d.type !== 'produit') return;
      const p = x.prix === undefined ? NaN : tdbNombre(l[x.prix]);
      if (p > TDB_PRIX_MIN) f[3][p] = (f[3][p] || 0) + 1;
      // Prix d'achat (TRADI. : PA … au colis) : histogramme à part, clé a|PRODUIT
      const pa = x.pa === undefined ? NaN : tdbNombre(l[x.pa]);
      if (pa > TDB_PRIX_MIN) { const fp = fait(index('q', 'a|' + nom, ['a', nom])); fp[0]++; fp[3][pa] = (fp[3][pa] || 0) + 1; }
      const fa = x.facing === undefined ? NaN : tdbNombre(l[x.facing]), t = x.tot === undefined ? NaN : tdbNombre(l[x.tot]);
      if (fa > 0 && t > 0) { const part = Math.round(fa / t * 100); if (part <= 100) { f[1] += part; f[2]++; } }
    });
    Object.keys(marques).forEach(m => {
      if (!marques[m].some(x => !tdbVide(l[x.i]) || (x.g >= 0 && !tdbVide(l[x.g])))) return;
      const qi = index('q', m, m.split('|'));
      poser(qi);
      if (marquesVues[m]) fait(qi)[0]++;
    });
    regroupes.forEach(r => {
      if (!r.qs.some(x => !tdbVide(l[x.i]) || (x.g >= 0 && !tdbVide(l[x.g])))) return;
      const qi = index('q', r.k, r.k.split('|'));
      poser(qi);
      if (r.qs.some(x => tdbOui(l[x.i]))) fait(qi)[0]++;
    });
  });
  return tdbSortie(c, visites, faits, posees);
}
function tdbSortie(c, visites, faits, posees, nonPosees) {
  Object.keys(visites).forEach(k => c.visites.push(k.split('|').map(Number).concat(visites[k])));
  Object.keys(faits).forEach(k => {
    const f = faits[k], prix = [];
    Object.keys(f[3]).forEach(p => prix.push(Number(p), f[3][p]));
    c.faits.push(k.split('|').map(Number).concat(f.slice(0, 3), prix.length ? [prix] : []));
  });
  Object.keys(posees).forEach(k => c.posees.push(k.split('|').map(Number).concat(posees[k])));
  Object.keys(nonPosees || {}).forEach(k => c.nonPosees.push(k.split('|').map(Number).concat(nonPosees[k])));
  return c;
}

/* ---------- TRADI. - AUDIT (page TRADI., 28/12/2026) ----------
   Même moteur que GMS. Les produits du questionnaire TRADI. (rayons EAU PLATE, JUS, LAIT, BOISSON ENERGISANTE) sont
   rangés dans les rayons de GMS pour garder les mêmes règles de formats et de boutons. Le point de vente tient le rôle
   du magasin, le TYPE PDV celui de l'enseigne et la zone (DAKAR 1 … 5, MBOUR, THIES) celui du canal.
   1er prix = PV (prix de vente à l'unité) ; PA (prix d'achat au colis) à part, clé a|PRODUIT. */
function tdbRayonTradi(rayon, produit) {
  const r = tdbRayon(rayon), s = String(produit || '').toUpperCase();
  if (r === 'JUS') return /CANETTE/.test(s) ? 'JUS CANETTE' : /\b1\s?L\b/.test(s) ? 'JUS NECTAR' : /\bPET\b|SACHET/.test(s) ? 'BOISSON AUX FRUITS PET + SACHET' : 'JUS PETITS FORMATS';
  if (r === 'LAIT') return /EDGE|VANILLE|COCO|FRAISE|CHOCO|AROM/.test(s) ? 'LAIT AROMATISE' : 'LAIT BLANC';
  return r;
}
/* Unités par colis (demande du 28/12/2026) : le PA est relevé au colis, la marge du détaillant se calcule à l'unité
   (marge = PV unité - PA colis / unités). Règles dans l'ordre ; la colonne « UNITES PAR COLIS » de l'onglet
   « Produits TRADI », si elle est remplie, passe avant. 33 cl et 0,5 L = 12 (eau, jus PET 33 cl), hors boissons énergisantes. */
const TDB_COLIS_TRADI = [[/CANETTE/, 24], [/^JET VANILLE/, 30], [/EDGE/, 24], [/^MINI PRESSEA|^CASAMANCAISE LE JUS 200ML/, 24],
  [/^FADA/, 28], [/^X PLUS/, 16], [/^TAMPICO 150ML/, 30], [/^BRIDEL ENTIER 500ML/, 12], [/^BRIDEL DEMI ECREME 500ML/, 24],
  [/^CANDIA .*\b500ML\b/, 12], [/^CANDIA .*\b200ML\b/, 24], [/^REAKTOR|^JET 7/, 12], [/^BRIDEL .*\b250ML\b/, 24],   // 28/12/2026
  [/^CANDIA .*\b1L\b/, 12], [/^PRESSEA 1L\b/, 12], [/^CASAMANCAISE LE JUS 1L\b/, 6], [/\b10L\b/, 1], [/\b1,5L\b/, 6]];
function tdbColisTradi(l, rayon) {
  const s = String(l || '').toUpperCase(), r = TDB_COLIS_TRADI.find(x => x[0].test(s));
  if (r) return r[1];
  if (rayon !== 'BOISSON ENERGISANTE' && rayon !== 'LAIT BLANC' && /\b(30|33|35)CL\b|\b330ML\b|\b0,5L\b/.test(s)) return 12;
  return null;
}
// produits = lignes de l'onglet « Produits TRADI » ({ rayon, marque, produit, colis })
function tdbDictionnaireTradi(produits) {
  const dico = [], vus = {};
  (produits || []).forEach(p => {
    const l = String(p.produit || '').toUpperCase().replace(/\s+/g, ' ').trim();
    if (!l || vus[l]) return;
    vus[l] = 1;
    const rayon = tdbRayonTradi(p.rayon, l);
    dico.push({ l, type: 'produit', rayon, groupe: '', marque: tdbMarque(p.marque || l), total: '', colis: Number(p.colis) > 0 ? Number(p.colis) : tdbColisTradi(l, rayon) });
  });
  return dico;
}
// Zone d'un secteur Kobo : « DAKAR 1 / MEDINA » -> DAKAR 1 ; « REGIONS / THIES » -> THIES
function tdbZone(s) {
  const p = String(s || '').toUpperCase().split('/').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return !p.length ? '' : p[0] === 'REGIONS' && p[1] ? p[1] : p[0];
}
/* Lignes de TRADI. - AUDIT (application) ou de l'export Kobo. pdvs = { 'NOM OU CODE EN MAJUSCULES': [nom, secteur] }
   (onglet « Points de vente TRADI ») ; une colonne SECTEUR dans les lignes passe avant. Hors liste : tenancier (- adresse). */
function tdbCubeTradi(entetes, lignes, dico, source, pdvs) {
  const e = entetes.map(x => String(x == null ? '' : x).trim()), col = k => e.indexOf(k);
  const iPdv = col('POINT DE VENTE'), iTen = col('NOM & PRENOM TENANCIER'), iAdr = col('ADRESSE'), iType = col('TYPE PDV'), iSect = col('SECTEUR');
  const pv = dico.filter(d => d.type === 'produit' && col('PV ' + d.l) >= 0 && col('PRIX ' + d.l) < 0).map(d => [d.l, col('PV ' + d.l)]);
  const val = (l, i) => (i < 0 || tdbVide(l[i]) ? '' : String(l[i]).replace(/\s+/g, ' ').trim());
  const lig = lignes.map(l => {
    let nom = val(l, iPdv), connu = nom && !/^HORS[ _]LISTE$/i.test(nom) ? (pdvs || {})[nom.toUpperCase()] : null;
    if (!nom || /^HORS[ _]LISTE$/i.test(nom)) { nom = val(l, iTen); const a = val(l, iAdr); if (nom && a) nom += ' - ' + a; }
    if (connu) nom = connu[0];
    const zone = tdbZone(val(l, iSect) || (connu ? connu[1] : '')) || 'NON RENSEIGNÉ';
    return l.concat([nom.toUpperCase(), val(l, iType).toUpperCase(), zone], pv.map(x => l[x[1]]));
  });
  // Colonnes MAGASIN / ENSEIGNE / CANAL éventuelles de l'onglet écartées : seules les valeurs calculées ici comptent
  const ent = e.map(x => (['MAGASIN', 'ENSEIGNE', 'CANAL'].indexOf(x) >= 0 ? '_' + x : x));
  return tdbCube(ent.concat(['MAGASIN', 'ENSEIGNE', 'CANAL'], pv.map(x => 'PRIX ' + x[0])), lig, dico, source);
}

/* ---------- FRIGOS (page FRIGOS, 29/12/2026) ----------
   HORECA - FRIGOS et TRADI. - FRIGOS (application) et historique Kobo, même format de cube que GMS : mag = [point de
   vente, enseigne (HORECA) ou zone (TRADI.), circuit]. Faits [oui, somme, n] par mois × point de vente × question :
   - e|FRIGO, e|CAN COOLER : n = visites où le nombre est renseigné, somme = équipements comptés, oui = au moins un ;
   - k|PHOTOS : n = visites avec au moins un équipement, oui = photos AVANT et APRÈS de chaque équipement déclaré
     (4 au plus, comme le questionnaire), somme = photos prises ; k|PHOTOS ATTENDUES : somme = photos demandées ;
   - pm|MERCHANDISER : même règle que k|PHOTOS, par merchandiser.
   pdvs (TRADI.) = { 'NOM OU CODE EN MAJUSCULES': [nom, secteur] } ; une colonne SECTEUR dans les lignes passe avant.
   GMS (30/12/2026 : relevé « Équipements » de GMS - AUDIT et de Kobo) : magasin = MAGASIN, groupe = ENSEIGNE ; les visites
   sans frigo ni can cooler sont ignorées (magasins non équipés, hors du parc). */
const TDB_EQUIPEMENTS = ['FRIGO', 'CAN COOLER'];
// Colonnes d'un onglet ou export FRIGOS, et lecture d'une ligne : date, point de vente, enseigne / zone, merchandiser
function tdbColonnesFrigos(entetes) {
  const e = entetes.map(x => String(x == null ? '' : x).trim()), col = k => e.indexOf(k);
  const k = { e, iDate: col('DATE'), iStart: col('start'), iMerch: col('NOM MERCHANDISEUR'), iEns: col('ENSEIGNE'), iPdv: col('POINT DE VENTE'), iSect: col('SECTEUR'),
    iId: col('_id'), iEcart: col('_ecart_avant_apres_s'),
    iMag: e.reduce((a, x, i) => (x === 'MAGASIN' ? a.concat(i) : a), []), iEnsT: e.reduce((a, x, i) => (x === 'ENSEIGNE' ? a.concat(i) : a), []),
    iResto: e.reduce((a, x, i) => (/^RESTAURANT(\.\d+)?$/.test(x) ? a.concat(i) : a), []),
    iNb: { FRIGO: e.findIndex(x => /^NOMBRE DE FRIGOS/.test(x)), 'CAN COOLER': e.findIndex(x => /^NOMBRE DE CAN COOLER/.test(x)) }, photos: {} };
  // photos[équipement][numéro] = { AVANT: [colonnes], APRES: [colonnes] } (photo Kobo ou lien _URL de l'application)
  e.forEach((x, i) => {
    const m = x.match(/^PHOTO (FRIGO|CAN COOLER) : (\d) - (AVANT|APRES)/);
    if (!m) return;
    const t = k.photos[m[1]] = k.photos[m[1]] || {}, p = t[m[2]] = t[m[2]] || { AVANT: [], APRES: [] };
    p[m[3]].push(i);
  });
  return k;
}
const tdbValF = (l, i) => (i < 0 || tdbVide(l[i]) ? '' : String(l[i]).replace(/\s+/g, ' ').trim());
function tdbLigneFrigos(k, l, circuit, pdvs) {
  const val = tdbValF;
  const d = k.iDate >= 0 && !tdbVide(l[k.iDate]) && String(l[k.iDate]).trim() !== '' ? l[k.iDate] : k.iStart >= 0 ? l[k.iStart] : '';
  let nom = '', groupe = '';
  if (circuit === 'HORECA') { nom = k.iResto.map(i => val(l, i)).filter(Boolean)[0] || ''; groupe = val(l, k.iEns).toUpperCase() || 'NON RENSEIGNÉ'; }
  else if (circuit === 'GMS') { nom = k.iMag.map(i => val(l, i)).filter(Boolean)[0] || ''; groupe = (k.iEnsT.map(i => val(l, i)).filter(Boolean)[0] || '').toUpperCase() || 'NON RENSEIGNÉ'; }
  else {
    const brut = val(l, k.iPdv), connu = (pdvs || {})[brut.toUpperCase()];
    nom = connu ? connu[0] : brut;
    groupe = tdbZone(val(l, k.iSect) || (connu ? connu[1] : '')) || 'NON RENSEIGNÉ';
  }
  return { date: d, mois: tdbMois(d), nom: nom.toUpperCase(), groupe, merch: val(l, k.iMerch).toUpperCase() || 'NON RENSEIGNÉ' };
}
function tdbCubeFrigos(entetes, lignes, source, circuit, pdvs) {
  const K = tdbColonnesFrigos(entetes), iNb = K.iNb, photos = K.photos, val = tdbValF;
  const c = tdbVideCube(source), idx = { mois: {}, mag: {}, merch: {}, q: {} };
  const index = (dim, cle, v) => { if (!(cle in idx[dim])) { idx[dim][cle] = c[dim].length; c[dim].push(v); } return idx[dim][cle]; };
  const visites = {}, faits = {}, posees = {};
  lignes.forEach(l => {
    const x = tdbLigneFrigos(K, l, circuit, pdvs), mois = x.mois, nom = x.nom, groupe = x.groupe, merch = x.merch;
    if (!mois || !nom) return;
    // GMS : le relevé fait partie de l'audit de tous les magasins ; seuls ceux qui ont un frigo ou un can cooler forment le parc
    if (circuit === 'GMS' && !TDB_EQUIPEMENTS.some(t => tdbNombre(val(l, iNb[t])) > 0)) return;
    const mi = index('mois', mois, mois), gi = index('mag', nom, [nom, groupe, circuit]);
    const vk = mi + '|' + gi + '|' + index('merch', merch, merch);
    visites[vk] = (visites[vk] || 0) + 1;
    const fait = q => {
      const qi = index('q', q.join('|'), q), pk = mi + '|' + qi, fk = mi + '|' + gi + '|' + qi;
      posees[pk] = (posees[pk] || 0) + 1;
      return faits[fk] || (faits[fk] = [0, 0, 0, {}]);
    };
    let attendues = 0, prises = 0, complet = true, equipe = false;
    TDB_EQUIPEMENTS.forEach(t => {
      const n = tdbNombre(val(l, iNb[t]));
      if (!(n >= 0)) return;
      const f = fait(['e', t]); f[2]++; f[1] += n; if (n > 0) { f[0]++; equipe = true; }
      for (let k = 1; k <= Math.min(n, 4); k++) {
        const p = (photos[t] || {})[k];
        ['AVANT', 'APRES'].forEach(mo => { attendues++; if (p && p[mo].some(i => val(l, i))) prises++; else complet = false; });
      }
    });
    if (!equipe) return;
    const fp = fait(['k', 'PHOTOS']); fp[2]++; fp[1] += prises; if (complet) fp[0]++;
    fait(['k', 'PHOTOS ATTENDUES'])[1] += attendues;
    const fm = fait(['pm', merch]); fm[2]++; if (complet) fm[0]++;
  });
  return tdbSortie(c, visites, faits, posees);
}
/* Galerie (29/12/2026) : visites de l'application avec leurs photos (identifiants Drive), par équipement déclaré.
   [{ id, date 'AAAA-MM-JJ', mois, nom, groupe, circuit, merch, ecart (s, plus petit écart avant / après), equipements:
   [{ type, num, avant, apres }] }]. L'historique Kobo n'a pas de lien vers les photos. */
function tdbVisitesFrigos(entetes, lignes, circuit, pdvs) {
  const K = tdbColonnesFrigos(entetes), res = [];
  const idDe = v => (String(v || '').match(/\/d\/([A-Za-z0-9_-]{20,})/) || String(v || '').match(/[?&]id=([A-Za-z0-9_-]{20,})/) || [])[1] || '';
  const jour = v => (v instanceof Date ? (isNaN(v) ? '' : v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2)) : (String(v || '').match(/^\d{4}-\d{2}-\d{2}/) || [''])[0]
    || String(v || '').replace(/^(\d{2})\/(\d{2})\/(\d{4}).*$/, '$3-$2-$1').slice(0, 10));
  lignes.forEach(l => {
    const x = tdbLigneFrigos(K, l, circuit, pdvs);
    if (!x.mois || !x.nom) return;
    const equipements = [];
    TDB_EQUIPEMENTS.forEach(t => {
      const n = Math.min(4, tdbNombre(tdbValF(l, K.iNb[t])) || 0), p = K.photos[t] || {};
      for (let k = 1; k <= n; k++) {
        const ph = p[k] || { AVANT: [], APRES: [] }, id = mo => ph[mo].map(i => idDe(l[i])).filter(Boolean)[0] || '';
        equipements.push({ type: t, num: k, avant: id('AVANT'), apres: id('APRES') });
      }
    });
    if (!equipements.some(q => q.avant || q.apres)) return;
    const ec = K.iEcart >= 0 ? tdbNombre(l[K.iEcart]) : NaN;
    res.push({ id: K.iId >= 0 ? tdbValF(l, K.iId) : '', date: jour(x.date), mois: x.mois, nom: x.nom, groupe: x.groupe, circuit, merch: x.merch, ecart: ec >= 0 ? ec : null, equipements });
  });
  return res.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/* Indicateurs FRIGOS d'un cube filtré (même filtre que tdbIndicateurs). Taux = oui ÷ n. Parc = dernier nombre relevé
   dans chaque point de vente sur la période (moyenne arrondie du dernier mois s'il y a eu plusieurs visites). */
function tdbFrigos(c, filtre) {
  filtre = filtre || {};
  const dans = (liste, v) => !liste || !liste.length || liste.indexOf(v) >= 0;
  const moisOk = c.mois.map(m => (!filtre.du || m >= filtre.du) && (!filtre.au || m <= filtre.au));
  const magOk = c.mag.map(([nom, ens, canal]) => dans(filtre.canaux, canal) && dans(filtre.enseignes, ens) && dans(filtre.magasins, nom));
  const merchOk = c.merch.map(m => dans(filtre.merch, m));
  const r = { visites: 0, magasins: 0, mois: [], q: {}, parMois: {}, parMag: {}, parGroupe: {}, parMerch: {}, parc: {} };
  const paire = {};
  c.visites.forEach(([mi, gi, ri, n]) => {
    if (!moisOk[mi] || !magOk[gi] || !merchOk[ri]) return;
    const m = c.mois[mi], g = c.mag[gi], merch = c.merch[ri];
    paire[mi + '|' + gi] = 1; r.visites += n;
    const pmo = r.parMois[m] || (r.parMois[m] = { visites: 0, magasins: 0, mags: {}, q: {} });
    pmo.visites += n; pmo.mags[g[0]] = 1;
    const pm = r.parMag[g[0]] || (r.parMag[g[0]] = { nom: g[0], groupe: g[1], circuit: g[2], visites: 0, premier: m, dernier: '', q: {}, dernierQ: {} });
    pm.visites += n; if (m > pm.dernier) pm.dernier = m; if (m < pm.premier) pm.premier = m;
    const pg = r.parGroupe[g[1]] || (r.parGroupe[g[1]] = { groupe: g[1], circuits: {}, visites: 0, magasins: 0, mags: {}, q: {}, parc: {} });
    pg.visites += n; pg.mags[g[0]] = 1; pg.circuits[g[2]] = 1;
    const pr = r.parMerch[merch] || (r.parMerch[merch] = { merch, visites: 0, magasins: 0, mags: {} });
    pr.visites += n; pr.mags[g[0]] = 1;
  });
  const ajouter = (o, k, f) => { const a = o[k] || (o[k] = { oui: 0, somme: 0, n: 0 }); a.oui += f[3]; a.somme += f[4]; a.n += f[5]; };
  c.faits.forEach(f => {
    if (!paire[f[0] + '|' + f[1]]) return;
    const k = c.q[f[2]].join('|'), m = c.mois[f[0]], g = c.mag[f[1]], pm = r.parMag[g[0]];
    ajouter(r.q, k, f); ajouter(r.parMois[m].q, k, f); ajouter(pm.q, k, f); ajouter(r.parGroupe[g[1]].q, k, f);
    if (m === pm.dernier) ajouter(pm.dernierQ, k, f);
  });
  const parc = (o, p) => TDB_EQUIPEMENTS.forEach(t => {
    const a = p.dernierQ['e|' + t], x = o[t] || (o[t] = { total: 0, pdv: 0, equipes: 0 });
    if (!a || !a.n) return;
    const v = Math.round(a.somme / a.n); x.total += v; x.pdv++; if (v > 0) x.equipes++;
  });
  Object.keys(r.parMag).forEach(k => { const p = r.parMag[k]; p.parc = {}; parc(p.parc, p); parc(r.parc, p); parc(r.parGroupe[p.groupe].parc, p); });
  TDB_EQUIPEMENTS.forEach(t => { r.parc[t] = r.parc[t] || { total: 0, pdv: 0, equipes: 0 }; });
  Object.keys(r.parGroupe).forEach(k => { const g = r.parGroupe[k]; g.magasins = Object.keys(g.mags).length; g.circuits = Object.keys(g.circuits).sort(); delete g.mags; });
  Object.keys(r.parMerch).forEach(k => { const x = r.parMerch[k]; x.magasins = Object.keys(x.mags).length; delete x.mags; });
  Object.keys(r.parMois).forEach(k => { const x = r.parMois[k]; x.magasins = Object.keys(x.mags).length; delete x.mags; });
  r.magasins = Object.keys(r.parMag).length;
  r.mois = Object.keys(r.parMois).sort();
  return r;
}

// Additionne des cubes (dimensions réindexées par libellé)
function tdbFusion(cubes) {
  const c = tdbVideCube(cubes.map(x => x.source).filter(Boolean).join(' + ')), idx = { mois: {}, mag: {}, merch: {}, q: {} };
  const cle = (dim, val) => (dim === 'mag' ? String(val[0]).toUpperCase() : dim === 'q' ? val.join('|') : String(val));
  const index = (dim, val) => { const k = cle(dim, val); if (!(k in idx[dim])) { idx[dim][k] = c[dim].length; c[dim].push(val); } return idx[dim][k]; };
  const visites = {}, faits = {}, posees = {}, nonPosees = {}, mapes = [];
  cubes.forEach(x => {
    const m = {}; ['mois', 'mag', 'merch', 'q'].forEach(dim => { m[dim] = x[dim].map(v => index(dim, v)); });
    mapes.push(m);
    x.visites.forEach(v => { const k = [m.mois[v[0]], m.mag[v[1]], m.merch[v[2]]].join('|'); visites[k] = (visites[k] || 0) + v[3]; });
    x.faits.forEach(f => {
      const k = [m.mois[f[0]], m.mag[f[1]], m.q[f[2]]].join('|');
      const a = faits[k] || (faits[k] = [0, 0, 0, {}]);
      for (let i = 0; i < 3; i++) a[i] += f[3 + i];
      const p = f[6] || [];
      for (let i = 0; i < p.length; i += 2) a[3][p[i]] = (a[3][p[i]] || 0) + p[i + 1];
    });
    (x.posees || []).forEach(p => { const k = m.mois[p[0]] + '|' + m.q[p[1]]; posees[k] = (posees[k] || 0) + p[2]; });
    (x.nonPosees || []).forEach(p => { const k = [m.mois[p[0]], m.mag[p[1]], m.q[p[2]]].join('|'); nonPosees[k] = (nonPosees[k] || 0) + p[3]; });
  });
  // Questions qu'une source ne posait pas un mois où une autre les posait : ses visites sortent du dénominateur
  if (cubes.length > 1) {
    const poseesMois = {}; // mois -> { q: 1 } toutes sources
    Object.keys(posees).forEach(k => { const [mi, qi] = k.split('|'); (poseesMois[mi] = poseesMois[mi] || {})[qi] = 1; });
    cubes.forEach((x, n) => {
      const mm = mapes[n], chez = {}, vis = {};
      (x.posees || []).forEach(p => { chez[mm.mois[p[0]] + '|' + mm.q[p[1]]] = 1; });
      x.visites.forEach(v => { const k = mm.mois[v[0]] + '|' + mm.mag[v[1]]; vis[k] = (vis[k] || 0) + v[3]; });
      Object.keys(vis).forEach(k => {
        const mi = k.split('|')[0];
        Object.keys(poseesMois[mi] || {}).forEach(qi => { if (!chez[mi + '|' + qi]) { const kk = k + '|' + qi; nonPosees[kk] = (nonPosees[kk] || 0) + vis[k]; } });
      });
    });
  }
  return tdbSortie(c, visites, faits, posees, nonPosees);
}

// Découpe un cube par année (historique Kobo : chaque année est chargée seulement si la période la demande)
function tdbParAnnee(c) {
  const res = {};
  const de = mi => String(c.mois[mi]).slice(0, 4);
  const pour = a => res[a] || (res[a] = { v: c.v, source: c.source + ' ' + a, mois: c.mois, mag: c.mag, merch: c.merch, q: c.q, visites: [], faits: [], posees: [], nonPosees: [] });
  c.visites.forEach(v => pour(de(v[0])).visites.push(v));
  c.faits.forEach(f => pour(de(f[0])).faits.push(f));
  c.posees.forEach(p => pour(de(p[0])).posees.push(p));
  (c.nonPosees || []).forEach(p => pour(de(p[0])).nonPosees.push(p));
  Object.keys(res).forEach(a => { res[a] = tdbFusion([res[a]]); res[a].source = c.source + ' ' + a; });
  return res;
}

// Dictionnaire de l'application complété par celui de Kobo (produits retirés depuis)
function tdbDicoFusion(a, b) {
  const vus = {}; a.forEach(x => { vus[x.type + '|' + x.l] = 1; });
  return a.concat((b || []).filter(x => !vus[x.type + '|' + x.l]));
}

/* Indicateurs d'un cube filtré. filtre : { du: 'AAAA-MM', au: 'AAAA-MM', canaux: [], enseignes: [], magasins: [], merch: [] }
   (listes vides = tout). Le filtre merchandiser retient les mois × magasins qu'il a visités (les relevés ne sont pas
   ventilés par merchandiser : un magasin n'a presque toujours qu'un merchandiser par mois).
   Renvoie { visites, magasins, mois: [...], q: { 'p|KIRENE 33CL': { oui, posees, visites, dn, prix: {mode, moy, min, max, n},
   lineaire, parMois: { 'AAAA-MM': { oui, visites, dn, prixMode, lineaire } } } } } */
function tdbIndicateurs(c, filtre, dico) {
  filtre = filtre || {};
  const dans = (liste, v) => !liste || !liste.length || liste.indexOf(v) >= 0;
  const moisOk = c.mois.map(m => (!filtre.du || m >= filtre.du) && (!filtre.au || m <= filtre.au));
  const magOk = c.mag.map(([nom, ens, canal]) => dans(filtre.canaux, canal) && dans(filtre.enseignes, ens) && dans(filtre.magasins, nom));
  const merchOk = c.merch.map(m => dans(filtre.merch, m));
  const paire = {}, visMois = {}, mags = {}, magMois = {};
  let visites = 0;
  c.visites.forEach(([mi, gi, ri, n]) => {
    if (!moisOk[mi] || !magOk[gi] || !merchOk[ri]) return;
    paire[mi + '|' + gi] = 1; visites += n; visMois[mi] = (visMois[mi] || 0) + n; mags[gi] = 1;
  });
  const totalDe = {}; (dico || []).forEach(d => { if (d.type === 'produit' && d.total) totalDe['p|' + d.l] = 't|' + d.total; });
  const res = {}, tot = {};
  const acc = (o, k) => o[k] || (o[k] = { oui: 0, ps: 0, pn: 0, prix: {}, parMois: {} });
  c.faits.forEach(f => {
    if (!paire[f[0] + '|' + f[1]]) return;
    const q = c.q[f[2]], k = q.join('|'), a = acc(q[0] === 't' ? tot : res, k), m = c.mois[f[0]];
    const pm = a.parMois[m] || (a.parMois[m] = { oui: 0, ps: 0, pn: 0, prix: {} });
    [a, pm].forEach(x => { x.oui += f[3]; x.ps += f[4]; x.pn += f[5]; const p = f[6] || []; for (let i = 0; i < p.length; i += 2) x.prix[p[i]] = (x.prix[p[i]] || 0) + p[i + 1]; });
  });
  const visDe = m => visMois[c.mois.indexOf(m)] || 0;
  // Visites où la question n'existait pas (filtrées comme les visites)
  const horsQM = {};
  (c.nonPosees || []).forEach(([mi, gi, qi, n]) => {
    if (!paire[mi + '|' + gi]) return;
    const k = c.q[qi].join('|'), m = c.mois[mi];
    (horsQM[k] = horsQM[k] || {})[m] = (horsQM[k][m] || 0) + n;
  });
  // Dénominateur : visites des mois où la question existait, moins celles des sources qui ne la posaient pas
  const baseM = (k, m) => Math.max(0, visDe(m) - ((horsQM[k] || {})[m] || 0));
  const base = k => Object.keys(poseesQM[k] || {}).reduce((n, m) => n + baseM(k, m), 0);
  const pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : null);
  const poseesQ = {}, poseesQM = {};
  c.posees.forEach(([mi, qi, n]) => { if (!moisOk[mi]) return; const q = c.q[qi], k = q.join('|'); poseesQ[k] = (poseesQ[k] || 0) + n; (poseesQM[k] = poseesQM[k] || {})[c.mois[mi]] = 1; });
  // Prix : 1er prix (le plus relevé), médiane et fourchette habituelle (10 % – 90 % des relevés, hors saisies extrêmes)
  const stats = h => {
    let n = 0, s = 0, mode = null, nm = 0, min = null, max = null;
    const ps = Object.keys(h).map(Number).sort((x, y) => x - y);
    ps.forEach(p => { const k = h[p]; n += k; s += p * k; if (k > nm) { nm = k; mode = p; } if (min === null) min = p; max = p; });
    const quantile = f => { let c = 0; for (const p of ps) { c += h[p]; if (c >= f * n) return p; } return null; };
    return { n, moy: n ? Math.round(s / n) : null, mode, min, max, p10: n ? quantile(0.1) : null, med: n ? quantile(0.5) : null, p90: n ? quantile(0.9) : null };
  };
  const sortie = { visites, magasins: Object.keys(mags).length, mois: c.mois.filter((m, i) => visMois[i]).sort(), q: {}, totaux: {} };
  Object.keys(res).forEach(k => {
    const a = res[k], t = tot[totalDe[k]];
    const lin = (x, tt) => (tt && tt.oui && x.pn ? Math.round(x.ps / tt.oui) : null);
    const o = { oui: a.oui, posees: poseesQ[k] || 0, visites: base(k), dn: pct(a.oui, base(k)), prix: stats(a.prix), lineaire: lin(a, t), parMois: {} };
    Object.keys(a.parMois).forEach(m => {
      const x = a.parMois[m], v = baseM(k, m), tm = t && t.parMois[m];
      o.parMois[m] = { oui: x.oui, visites: v, dn: pct(x.oui, v), prixMode: stats(x.prix).mode, prixMoy: stats(x.prix).moy, prixMed: stats(x.prix).med, lineaire: lin(x, tm) };
    });
    // Mois où la question existait sans aucune réponse OUI : DN à 0 (et non absente)
    Object.keys(poseesQM[k] || {}).forEach(m => { if (!o.parMois[m] && baseM(k, m)) o.parMois[m] = { oui: 0, visites: baseM(k, m), dn: 0, prixMode: null, prixMoy: null, lineaire: null }; });
    sortie.q[k] = o;
  });
  Object.keys(poseesQ).forEach(k => { if (!sortie.q[k] && base(k)) sortie.q[k] = { oui: 0, posees: poseesQ[k], visites: base(k), dn: 0, prix: stats({}), lineaire: null, parMois: {} }; });
  Object.keys(tot).forEach(k => { sortie.totaux[k] = { visites: tot[k].oui, moyenne: tot[k].oui ? Math.round(tot[k].ps / tot[k].oui) : null }; });
  return sortie;
}

if (typeof module !== 'undefined') module.exports = { TDB_REGROUPEMENTS, tdbCubeFrigos, tdbFrigos, tdbVisitesFrigos,tdbColisTradi, tdbRayonTradi, tdbDictionnaireTradi, tdbZone, tdbCubeTradi, tdbFormat, tdbNomActuel, tdbDicoFusion, tdbCube, tdbFusion, tdbParAnnee, tdbIndicateurs, tdbDictionnaire, tdbMarque, TDB_SIAGRO, TDB_VERSION };
