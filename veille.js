/* Veille GMS basée sur le catalogue produits : une étape par catégorie, photos du rayon,
   assortiment et prix repris de la dernière visite. Les facings sont saisis à la main par l'agent.
   Données envoyées en format long (une ligne par référence relevée).
   S'appuie sur app.js (h, DB, toast, Reglages…) et recensement.js (catalogue). */
'use strict';

const Veille = (() => {
  const FORM = 'veille-gms';
  const TITRE = 'Veille GMS';
  // Catégories suspendues (Recensement.SUSPENDUES, ex. BOISSON GAZEUSE depuis le 23/11/2026) : ni étape, ni reprise, ni envoi
  const CATEGORIES = ['EAU PLATE', 'EAU GAZEUSE', 'JUS 100%', 'JUS NECTAR', 'JUS BOISSON AUX FRUITS', 'LAIT BLANC', 'LAIT AROMATISE', 'BOISSON GAZEUSE', 'BOISSON ENERGISANTE']
    .filter(c => !Recensement.SUSPENDUES.includes(c));
  const actif = p => CATEGORIES.includes(p.CATEGORIE);
  const ETAPES = ['IDENTIFICATION', ...CATEGORIES, 'EQUIPEMENTS'];
  const ETAPE_EQUIP = ETAPES.length - 1;
  // Équipements repris de l'ancien formulaire Kobo : photos avant / après réaménagement de chaque appareil
  const EQUIPEMENTS = [
    { cle: 'frigos', nom: 'FRIGO', titre: 'Nombre de frigos présents', aide: 'Frigos PEPSI / PEPSI MAX / 7 UP / MIRINDA / KIRENE / PRESSEA. 0 s’il n’y en a pas. Pour chaque frigo : une photo avant et une photo après réaménagement.' },
    { cle: 'canCoolers', nom: 'CAN COOLER', titre: 'Nombre de can coolers présents', aide: 'Can coolers PEPSI / 7 UP. 0 s’il n’y en a pas. Pour chaque appareil : une photo avant et une photo après réaménagement.' },
  ];
  const NB_MAX_EQUIP = 4;
  const MOMENTS = ['AVANT', 'APRES'];
  const AGE_MAX_JOURS = 120;
  // Une même catégorie peut être exposée à plusieurs endroits du magasin : chaque photo est rattachée à un emplacement.
  const EMPLACEMENTS = ['RAYON PRINCIPAL', 'FRIGO', 'DEVANTURE CAISSE', 'TETE DE GONDOLE', 'ILOT / PALETTE', 'AUTRE'];
  const empDe = (f, c, i) => ((f.emp || {})[c] || [])[i] || EMPLACEMENTS[0];
  // Seul le rayon principal entre dans le facing total ; les autres emplacements sont des emplacements secondaires.
  const EMPLACEMENT_PRINCIPAL = EMPLACEMENTS[0];
  
  /* Magasins et merchandisers : onglets « Magasins » et « Merchandisers » de la Google Sheet (référentiels),
     à défaut les listes de l'ancien formulaire Kobo. Les codes magasin restent ceux de Kobo (CANAL/ENSEIGNE/MAGASIN),
     ce qui garde le lien avec l'historique. */
  const F = () => FORMS.gms;
  // Facings saisis à la main par les agents, sur tous les téléphones (décision du 20/11/2026) : le mode « par photo » n'est plus proposé
  const modeFacing = () => 'saisie';
  const SEUIL_GPS_M = 300;            // au-delà, la position est signalée comme éloignée du magasin
  const ECART_PRIX = 0.3;             // fourchette automatique : ±30 % autour du prix du marché ou du dernier prix
  let REF = null;                     // référentiels téléchargés { magasins: [...], merchandisers: [...] }
  async function chargerReferentiels() { REF = (await DB.diversLire('referentiels')) || null; magasinsCache = null; }
  const champMerch = () => F().sections[0].champs.find(c => c.t === 'select_one' && !c.casc);
  const merchKobo = () => F().listes[champMerch().liste] || [];
  const merchandisers = () => (REF && REF.merchandisers && REF.merchandisers.length ? REF.merchandisers.map(m => [m.code, m.nom]) : merchKobo());
  const nomMerch = code => ((merchandisers().find(m => m[0] === code) || merchKobo().find(m => m[0] === code) || [])[1]) || '';
  let magasinsCache = null, magasinsKoboCache = null;
  function magasinsKobo() {
    if (!magasinsKoboCache) magasinsKoboCache = F().cascade.options.map(o => ({
      cle: o.map(p => p[1]).join('/'), nom: o[o.length - 1][2], chemin: o.slice(0, -1).map(p => p[2]), recherche: o.cle, lat: null, lon: null,
    }));
    return magasinsKoboCache;
  }
  function magasins() {
    if (!magasinsCache) {
      magasinsCache = REF && REF.magasins && REF.magasins.length
        ? REF.magasins.map(m => ({ cle: m.code, nom: m.magasin, chemin: [m.canal, m.enseigne].filter(Boolean),
            recherche: sansAccents([m.canal, m.enseigne, m.magasin].join(' ')), lat: m.lat, lon: m.lon }))
          .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'))
        : magasinsKobo();
    }
    return magasinsCache;
  }
  // Recherche aussi dans la liste Kobo : une ancienne visite peut concerner un magasin désactivé depuis
  const magasin = cle => magasins().find(m => m.cle === cle) || magasinsKobo().find(m => m.cle === cle);

  async function telechargerReferentiels() {
    const r = Reglages.lire();
    if (!r.url || !navigator.onLine) return;
    try {
      const j = await appelServeur(r.url, { action: 'referentiels', jeton: r.jeton });
      if (!j.ok || (!j.magasins && !j.merchandisers && !j.restaurants && !j.pdvTradi)) return;   // onglets pas encore créés : listes intégrées conservées
      await DB.diversMettre('referentiels', { magasins: j.magasins || [], merchandisers: j.merchandisers || [], restaurants: j.restaurants || [], pdvTradi: j.pdvTradi || [], maj: maintenant() });
      await chargerReferentiels();
    } catch (e) { /* nouvel essai à la prochaine synchronisation */ }
  }

  // Bouton des paramètres : crée / complète les onglets Magasins et Merchandisers à partir des listes Kobo,
  // avec les coordonnées GPS relevées lors des visites Kobo.
  async function initialiserReferentiels() {
    const r = Reglages.lire();
    if (!navigator.onLine) throw new Error('Pas de réseau : réessayez une fois connecté.');
    // Les onglets Magasins / Merchandisers n'existent qu'à partir du script serveur 2.0
    const ping = await appelServeur(r.url, { action: 'ping', jeton: r.jeton });
    if (!ping.ok) throw new Error(ping.erreur || 'serveur injoignable');
    if (!ping.version || Number(ping.version) < 2) {
      const id = (r.url.match(/\/s\/([^/]+)\/exec/) || [])[1] || '';
      throw new Error(`L'adresse utilisée par l'application (…${id.slice(-8)}/exec) sert encore le script en version ${ping.version || 'ancienne'} `
        + '(2.0 nécessaire). Dans Apps Script : 1) vérifiez que la ligne VERSION_SERVEUR indique 2.0 et enregistrez (Ctrl+S) ; '
        + `2) Déployer > Gérer les déploiements : modifiez (✏) le déploiement dont l'adresse se termine par …${id.slice(-8)}/exec, `
        + 'choisissez Version « Nouvelle version », puis Déployer. Si vous avez créé un nouveau déploiement avec une autre adresse, '
        + 'collez plutôt cette nouvelle adresse dans le champ « Adresse du serveur » ci-dessus, puis partagez le nouveau QR code.');
    }
    const liste = [];
    for (const m of magasinsKobo()) {
      const hk = await DB.histLire(`gms|${m.cle}`);
      const [lat, lon] = String((hk && hk.valeurs.LOCALISATION_PDV) || '').split(' ').map(Number);
      liste.push({ code: m.cle, canal: m.chemin[0] || '', enseigne: m.chemin[1] || m.chemin[0] || '', magasin: m.nom,
        lat: lat && Math.abs(lat) <= 90 ? lat : '', lon: lon && Math.abs(lon) <= 180 ? lon : '' });
    }
    const j = await appelServeur(r.url, { action: 'initReferentiels', jeton: r.jeton, magasins: liste,
      merchandisers: merchKobo().map(([code, nom]) => ({ code, nom })) });
    if (!j.ok) throw new Error(j.erreur || 'refus du serveur');
    await telechargerReferentiels();
    return { magasins: j.magasinsAjoutes, merchandisers: j.merchandisersAjoutes, gpsRemplis: j.gpsRemplis, gpsManquants: j.gpsManquants, avecGps: liste.filter(x => x.lat).length, total: liste.length };
  }

  // Veille sur catalogue ARCHIVÉE le 20/12/2026 (remplacée par AUDIT GMS, questionnaire Kobo) : plus de carte à l'accueil ;
  // les fiches déjà commencées restent ouvrables et sont envoyées. Les tests de ce module la réactivent.
  const ARCHIVE = window.__VEILLE_ACTIVE !== true;

  let V = null;   // visite en cours : { fiche, cat, parId, etape, montrer, minuteur }

  // Un prix à 0 (rencontré dans l'historique Kobo) n'est pas un prix : il reste à saisir.
  const prixValide = x => (vide(x) || !(Number(x) > 0) ? '' : Number(x));

  /* ---------- Historique : dernière visite du magasin ---------- */

  // Facing repris : nombre entier >= 0, sinon vide (à saisir)
  const facingValide = x => (vide(x) || !(Number(x) >= 0) ? '' : Math.round(Number(x)));

  function depuisKobo(valeurs, cat) {
    const lignes = {};
    for (const p of cat) {
      if (p.KOBO_PRESENCE && valeurs[p.KOBO_PRESENCE] === 'oui') {
        lignes[p.ID] = { prix: prixValide(valeurs[p.KOBO_PRIX]), facing: p.KOBO_FACING ? facingValide(valeurs[p.KOBO_FACING]) : '' };
      }
    }
    return lignes;
  }

  async function derniereVisite(cleMag, exclureId, cat) {
    const cands = [];
    for (const f of await DB.tout()) {
      if (f.form !== FORM || f.id === exclureId || f.statut === 'brouillon' || f.valeurs.MAGASIN !== cleMag) continue;
      const lignes = {};
      for (const id in f.lignes) if (f.lignes[id].present === true) lignes[id] = { prix: f.lignes[id].prix, facing: f.lignes[id].facing };
      cands.push({ date: f.valeurs.DATE, source: 'appareil', par: nomMerch(f.valeurs.MERCH), lignes });
    }
    const s = await DB.histLire(`${FORM}|${cleMag}`);
    if (s) cands.push({ date: s.date, source: 'serveur', par: s.par || '', lignes: s.lignes });
    const k = await DB.histLire(`gms|${cleMag}`);
    if (k) cands.push({ date: k.date, source: 'Kobo', par: k.par || '', lignes: depuisKobo(k.valeurs, cat) });
    cands.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.source === 'appareil') - (a.source === 'appareil'));
    const limite = new Date(Date.now() - AGE_MAX_JOURS * 86400000).toISOString().slice(0, 10);
    return cands[0] && cands[0].date >= limite && Object.keys(cands[0].lignes).length ? cands[0] : null;
  }

  async function telechargerHistorique({ force = false } = {}) {
    const r = Reglages.lire();
    if (!r.url || !navigator.onLine) return;
    if (!force && r.histVeilleMaj && Date.now() - new Date(r.histVeilleMaj) < 6 * 3600 * 1000) return;
    try {
      const j = await appelServeur(r.url, { action: 'historiqueVeille', jeton: r.jeton });
      if (!j.ok) return;
      await DB.histMettre((j.visites || []).map(v => ({ cle: `${FORM}|${v.magasin}`, form: FORM, magasin: v.magasin, date: v.date, par: v.par, lignes: v.lignes })));
      if ((j.visites || []).length) Reglages.maj(x => { x.histVeilleMaj = maintenant(); });   // vide : nouvel essai au prochain envoi
    } catch (e) { /* nouvel essai à la prochaine synchronisation */ }
  }

  /* ---------- Accueil ---------- */

  async function carte() {
    await chargerReferentiels();
    const cat = await Recensement.catalogue();
    const r = Reglages.lire();
    const quand = Recensement.dateMajCatalogue();
    if (cat.length && r.url) {
      return h('section', { class: 'carte-form' },
        h('div', {}, h('h2', {}, TITRE),
          h('p', { class: 'discret' }, `${CATEGORIES.length} catégories · ${cat.filter(p => p.STATUT !== 'EXCLU').length} références · facings ${modeFacing() === 'photo' ? 'par photo' : 'saisis'}`),
          quand ? h('p', { class: 'discret' }, `Catalogue mis à jour ${quand}`) : null),
        h('div', { class: 'carte-actions' },
          h('button', { class: 'btn primaire', onclick: nouvelle }, '+ Nouvelle visite'),
          Recensement.boutonActualiser(async () => { await telechargerReferentiels(); await telechargerHistorique({ force: true }); })));
    }
    return h('section', { class: 'carte-form' },
      h('div', {}, h('h2', {}, TITRE),
        h('p', { class: 'discret' }, cat.length
          ? `${CATEGORIES.length} catégories · ${cat.filter(p => p.STATUT !== 'EXCLU').length} références · facings ${modeFacing() === 'photo' ? 'par photo' : 'saisis'}`
          : Reglages.lire().url ? 'Catalogue pas encore chargé sur cet appareil.' : 'Catalogue non chargé : scannez d\'abord le QR code de connexion.')),
      cat.length || !Reglages.lire().url
        ? h('button', { class: 'btn primaire', disabled: !cat.length, onclick: nouvelle }, '+ Nouvelle visite')
        : h('button', { class: 'btn primaire', onclick: async ev => {
            ev.target.disabled = true; ev.target.textContent = 'Chargement…';
            await Recensement.telechargerCatalogue({ silencieux: false });
            await Veille.telechargerHistorique({ force: true });
            afficherAccueil();
          } }, '⟳ Charger le catalogue'));
  }

  function resume(f) {
    const m = magasin(f.valeurs.MAGASIN);
    const n = Object.values(f.lignes || {}).filter(l => l.present === true).length;
    return { titre: m ? m.nom : 'Magasin non choisi', detail: [dateFr(f.valeurs.DATE), nomMerch(f.valeurs.MERCH), `${n} réf.`].filter(Boolean).join(' · ') };
  }

  /* ---------- Création / ouverture ---------- */

  async function nouvelle() {
    const memo = ((Reglages.lire().memo || {})[FORM]) || {};
    const fiche = {
      id: uuid(), form: FORM, statut: 'brouillon', creeLe: maintenant(), modifieLe: maintenant(), appareil: idAppareil(),
      valeurs: { DATE: aujourdhui(), MERCH: memo.MERCH || '', MAGASIN: '', GPS: '', DEBUT: maintenant() },
      lignes: {}, confirme: {}, photos: {}, liens: {}, emp: {}, absentes: {}, inconnus: [], prerempli: null, totaux: {},
      equip: { frigos: '', canCoolers: '', photos: {}, liens: {} },
    };
    await DB.mettre(fiche);
    ouvrir(fiche.id, true);
  }

  async function ouvrir(id, nouvelleVisite = false) {
    await chargerReferentiels();
    const fiche = await DB.lire(id);
    fiche.equip = fiche.equip || { frigos: '', canCoolers: '', photos: {}, liens: {} };   // visites créées avant l'étape Équipements
    // Brouillon rouvert (30/12/2026) : la position prise au magasin est gardée (l'effacer la faisait reprendre là où se
    // trouvait le téléphone à la réouverture). Capturée seulement si absente ; l'écart au magasin reste signalé.
    const brouillon = !nouvelleVisite && fiche.statut === 'brouillon';
    const cat = (await Recensement.catalogue()).filter(p => p.STATUT !== 'EXCLU' && p.ID && !String(p.ID).startsWith('(') && actif(p));
    V = { fiche, cat, parId: Object.fromEntries(cat.map(p => [p.ID, p])), etape: 0, montrer: false, mini: await Recensement.miniatures() };
    if (fiche.ia && iaActive()) CATEGORIES.forEach(c => appliquerIA(fiche, c, V.parId));   // analyses arrivées visite fermée
    V.gpsAnciens = await positionsPrecedentes(fiche.id);
    history.pushState({ vue: 'veille' }, '');
    construire();
    if ((nouvelleVisite || brouillon) && !fiche.valeurs.GPS) capturerGps();
  }

  function sauver() {
    V.fiche.modifieLe = maintenant();
    clearTimeout(V.minuteur);
    const fiche = V.fiche;
    V.minuteur = setTimeout(() => DB.mettre(fiche), 400);
  }

  /* ---------- Contrôles ---------- */

  const uniteDe = p => `${p.CATEGORIE}|${p.MARQUE}`;
  // photos[c] (sur l'appareil) et liens[c] (déjà envoyées) sont parallèles ; après envoi, seules les liens restent.
  const photosDe = c => Math.max((V.fiche.photos[c] || []).length, (V.fiche.liens[c] || []).filter(Boolean).length);

  function unitesAVerifier() {
    const res = new Set();
    if (!V.fiche.prerempli) return res;
    for (const id in V.fiche.lignes) {
      const l = V.fiche.lignes[id], p = V.parId[id];
      if (l.repris && p && !V.fiche.absentes[p.CATEGORIE] && !V.fiche.confirme[uniteDe(p)]) res.add(uniteDe(p));
    }
    return res;
  }

  // Produit de la gamme confirmé absent par l'agent (n'était pas à la dernière visite) : exporté « PRESENT NON »
  const absentConfirme = l => !!(l && l.verifie && !l.repris && l.present === false);

  // Pour chaque marque reprise de la dernière visite : ses autres produits du catalogue non relevés,
  // encore sans réponse ou confirmés absents. { marque: [ids] }
  function gammesAConfirmer(c) {
    const f = V.fiche, marques = new Set(), res = {};
    for (const id in f.lignes) { const p = V.parId[id]; if (p && p.CATEGORIE === c && f.lignes[id].repris) marques.add(p.MARQUE); }
    if (!marques.size) return res;
    V.cat.filter(p => p.CATEGORIE === c && marques.has(p.MARQUE) && (!f.lignes[p.ID] || absentConfirme(f.lignes[p.ID])))
      .sort((a, b) => a.NOM_SYSTEME.localeCompare(b.NOM_SYSTEME))
      .forEach(p => { (res[p.MARQUE] = res[p.MARQUE] || []).push(p.ID); });
    return res;
  }

  const photoEquip = (f, cle) => !!(f.equip.photos[cle] || f.equip.liens[cle]);

  /* ---------- Éviter de compter un produit deux fois ----------
     1. Prise guidée : chaque module suivant recouvre le précédent d'une bande de largeur fixe (RECOUVREMENT),
        enregistrée avec la photo. Règle de comptage : un produit dont le centre est dans cette bande
        appartient à la photo précédente et n'est pas recompté.
     2. Empreinte visuelle : une photo presque identique à une photo déjà prise (même module photographié
        deux fois) est signalée avant d'être ajoutée. */
  const RECOUVREMENT = 0.15;
  const SEUIL_DOUBLON = 5;   // bits différents sur 64

  // Empreinte « dHash » : 64 bits comparant la luminosité de pixels voisins sur une image réduite à 9×8
  function empreinte(data) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement('canvas'); cv.width = 9; cv.height = 8;
        const g = cv.getContext('2d'); g.drawImage(img, 0, 0, 9, 8);
        const d = g.getImageData(0, 0, 9, 8).data;
        const lum = i => d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
        let bits = '';
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits += lum((y * 9 + x) * 4) > lum((y * 9 + x + 1) * 4) ? '1' : '0';
        res(bits);
      };
      img.onerror = () => res('');
      img.src = data;
    });
  }
  const ecart = (a, b) => { let n = 0; for (let i = 0; i < 64; i++) if (a[i] !== b[i]) n++; return n; };

  const cameraDispo = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const metaDe = (f, c, i) => ((f.meta || {})[c] || [])[i] || { prise: 'libre', direction: '', recouvrement: 0 };

  // Caméra intégrée : le bord du module précédent s'affiche en transparence pour cadrer le suivant.
  async function cameraGuidee(c, e) {
    let flux;
    try {
      flux = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (err) { toast('Caméra indisponible : utilisez « Appareil photo du téléphone »', 5000); return; }
    const f = V.fiche;
    let direction = V.direction || 'droite';
    const video = h('video', { autoplay: true, playsinline: true, muted: true });
    video.srcObject = flux;
    const guide = h('div', { class: 'camera-guide' });
    const scene = h('div', { class: 'camera-scene' }, video, guide);
    const cadre = h('div', { class: 'camera-cadre' }, scene);
    const info = h('p', { class: 'camera-info' });
    const flash = h('div', { class: 'camera-flash' });
    const dirs = h('div', { class: 'puces camera-dir' },
      h('button', { type: 'button', 'data-dir': 'droite' }, 'Suite à droite →'),
      h('button', { type: 'button', 'data-dir': 'bas' }, 'Suite en dessous ↓'));
    const indices = () => (f.photos[c] || []).map((x, i) => i).filter(i => empDe(f, c, i) === e && f.photos[c][i]);
    // La vidéo est affichée en entier (contain) : la bande guide doit suivre le rectangle réellement visible.
    const placer = () => {
      if (!video.videoWidth) return;
      const W = cadre.clientWidth, H = cadre.clientHeight, r = video.videoWidth / video.videoHeight;
      const w = Math.min(W, H * r), hh = w / r;
      Object.assign(scene.style, { width: w + 'px', height: hh + 'px', left: (W - w) / 2 + 'px', top: (H - hh) / 2 + 'px' });
    };
    const maj = () => {
      const idx = indices();
      const prec = idx.length ? f.photos[c][idx[idx.length - 1]] : null;
      guide.hidden = !prec; dirs.hidden = !prec;
      if (prec) {
        guide.className = 'camera-guide ' + direction;
        guide.style.backgroundImage = `url(${prec})`;
        guide.style.setProperty('--recouvrement', (RECOUVREMENT * 100) + '%');
        guide.style.setProperty('--zoom', (100 / RECOUVREMENT) + '%');
      }
      dirs.querySelectorAll('button').forEach(b => b.classList.toggle('actif', b.dataset.dir === direction));
      info.textContent = prec
        ? `Module ${idx.length + 1} : faites coïncider la bande transparente avec le ${direction === 'droite' ? 'bord droit' : 'bas'} du module ${idx.length}. Les produits de cette bande ne seront pas recomptés.`
        : 'Module 1 : cadrez le premier module en entier, de face.';
    };
    const fermer = () => { flux.getTracks().forEach(t => t.stop()); window.removeEventListener('resize', placer); voile.remove(); rendre(); };
    const declencher = async () => {
      if (!video.videoWidth) return;
      const cv = document.createElement('canvas');
      const r = Math.min(1, 2000 / Math.max(video.videoWidth, video.videoHeight));
      cv.width = Math.round(video.videoWidth * r); cv.height = Math.round(video.videoHeight * r);
      cv.getContext('2d').drawImage(video, 0, 0, cv.width, cv.height);
      const suite = indices().length > 0;
      flash.classList.remove('actif'); void flash.offsetWidth; flash.classList.add('actif');
      const ok = await ajouterPhoto(c, e, cv.toDataURL('image/jpeg', 0.8),
        { prise: 'guidee', direction: suite ? direction : '', recouvrement: suite ? RECOUVREMENT : 0 });
      if (ok) { V.direction = direction; maj(); toast(`Module ${indices().length} enregistré`, 1500); }
    };
    dirs.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) { direction = b.dataset.dir; maj(); } });
    video.addEventListener('loadedmetadata', placer);
    window.addEventListener('resize', placer);
    const voile = h('div', { class: 'camera', role: 'dialog', 'aria-label': 'Prise de vue guidée' },
      h('div', { class: 'camera-haut' }, h('strong', {}, `${c} · ${e}`), h('button', { class: 'btn petit', onclick: fermer }, 'Terminer')),
      cadre, info, dirs,
      h('button', { class: 'camera-declencheur', 'aria-label': 'Prendre la photo', onclick: declencher }), flash);
    document.body.append(voile);
    maj();
  }

  // Ajoute une photo à un emplacement, après contrôle de doublon. Renvoie false si le merchandiser renonce.
  async function ajouterPhoto(c, e, data, meta) {
    const f = V.fiche;
    f.emp = f.emp || {}; f.meta = f.meta || {};
    const n = (f.photos[c] || []).length;
    f.emp[c] = Array.from({ length: n }, (x, i) => empDe(f, c, i));
    f.meta[c] = Array.from({ length: n }, (x, i) => ((f.meta[c] || [])[i]) || { prise: 'libre' });
    const hash = await empreinte(data);
    if (hash) {
      for (const c2 of Object.keys(f.meta)) {
        const k = (f.meta[c2] || []).findIndex(m => m && m.hash && ecart(m.hash, hash) <= SEUIL_DOUBLON);
        if (k < 0) continue;
        const ok = confirm(`Cette photo est presque identique à la photo ${numeroModule(f, c2, k)} « ${empDe(f, c2, k)} » de ${c2}.\n`
          + 'Si c\'est le même module, ses produits seraient comptés deux fois.\n\nOK = la garder quand même · Annuler = ne pas l\'ajouter');
        if (!ok) return false;
        break;
      }
    }
    (f.photos[c] = f.photos[c] || []).push(data);
    f.emp[c].push(e);
    f.meta[c].push(Object.assign({ hash, uid: uuid() }, meta));
    sauver();
    analyser(c, f.photos[c].length - 1);   // seulement si l'analyse est activée dans les paramètres (désactivée par défaut)
    return true;
  }

  /* ---------- Analyse des photos par l'IA (en ligne) ----------
     Chaque photo est envoyée au serveur, qui la fait analyser (Gemini aujourd'hui, notre propre moteur demain).
     Le résultat est une PROPOSITION : produits reconnus ajoutés et marqués « IA », doutes à vérifier,
     produits de la dernière visite non vus signalés (jamais retirés d'office). Le merchandiser valide toujours.
     Sans réseau, ou si l'IA est indisponible, la saisie reste celle d'avant. */
  const IA_PAUSE_MS = 6 * 3600 * 1000;        // serveur sans IA : nouvel essai 6 heures plus tard
  const IA_DELAI_MS = 150 * 1000;             // attente maximale d'une analyse (Google peut être lent quand il est chargé)
  const IA_RELANCES = () => window.__IA_RELANCES || [60, 180, 300];   // nouveaux essais automatiques d'une photo non analysée (secondes)
  const ORDRE_CONFIANCE = { haute: 3, moyenne: 2, basse: 1 };
  const iaEnCours = new Set();                 // identifiants des photos en cours d'analyse
  // Depuis le 04/12/2026 (1.28.0) : analyse DÉSACTIVÉE par défaut. Le merchandiser saisit 100 % des données ; les photos
  // du rayon et ses saisies servent à entraîner l'IA locale en back office. Réactivable dans les paramètres (iaListe).
  const iaActive = () => {
    const r = Reglages.lire();
    return r.iaListe === true && !!r.url && !(r.iaIndispo && Date.now() - new Date(r.iaIndispo) < IA_PAUSE_MS);
  };

  function reduireData(data, max, qualite) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => {
        const r = Math.min(1, max / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * r); cv.height = Math.round(img.height * r);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        res(cv.toDataURL('image/jpeg', qualite));
      };
      img.onerror = () => rej(new Error('image'));
      img.src = data;
    });
  }

  async function analyser(c, i) {
    const f = V.fiche, mt = metaDe(f, c, i), data = (f.photos[c] || [])[i];
    if (!iaActive() || !navigator.onLine || !data || !mt.uid || iaEnCours.has(mt.uid)) return;
    if (f.ia && f.ia[mt.uid] && f.ia[mt.uid].statut === 'ok') return;
    const id = f.id, r = Reglages.lire();
    iaEnCours.add(mt.uid);
    redessinerIA(c);
    let res;
    try {
      const derniers = Object.keys(f.lignes).filter(x => f.lignes[x].repris && V.parId[x] && V.parId[x].CATEGORIE === c);
      res = await appelServeur(r.url, { action: 'analysePhoto', jeton: r.jeton, id, appareil: idAppareil(), magasin: f.valeurs.MAGASIN, categorie: c,
        emplacement: empDe(f, c, i), module: numeroModule(f, c, i), recouvrement: mt.recouvrement || 0, direction: mt.direction || '', derniers,
        data: await reduireData(data, 1600, 0.75) }, IA_DELAI_MS);
    } catch (e) { res = { ok: false, raison: e.name === 'AbortError' ? 'délai dépassé' : 'pas de réseau' }; }
    iaEnCours.delete(mt.uid);
    // Serveur sans IA (clé non configurée, ancienne version) : on n'insiste pas pendant 6 heures
    if (!res.ok && (res.raison === 'non configuré' || /Action inconnue/.test(res.erreur || ''))) Reglages.maj(x => { x.iaIndispo = maintenant(); });
    const resultat = res.ok
      ? { statut: 'ok', c, produits: res.produits || [], inconnus: res.inconnus || [], qualite: res.qualite_photo || '', modele: res.modele || '' }
      : { statut: 'echec', c, raison: res.raison || res.erreur || 'erreur' };
    // La visite a pu être fermée entre-temps : le résultat est rangé dans la fiche enregistrée et appliqué à la réouverture
    if (V && V.fiche.id === id) {
      (V.fiche.ia = V.fiche.ia || {})[mt.uid] = resultat;
      appliquerIA(V.fiche, c, V.parId);
      sauver();
      // Nouvel essai automatique en cas de saturation ou de coupure, jamais en cas de quota épuisé (il ne ferait que l'aggraver)
      if (!res.ok && res.raison !== 'non configuré' && !/quota/i.test(res.raison || '') && !/Action inconnue/.test(res.erreur || '')) relancerPlusTard(c, mt.uid);
      redessinerIA(c, res.ok);
    } else {
      const fiche = await DB.lire(id);
      if (!fiche || fiche.statut === 'envoyee') return;
      (fiche.ia = fiche.ia || {})[mt.uid] = resultat;
      await DB.mettre(fiche);
    }
  }

  // Photo non analysée (Google surchargé, réseau, délai) : nouvel essai automatique tant que la visite est ouverte,
  // sans que le merchandiser ait à toucher « Analyser les photos » (3 essais : après 1, 3 et 5 minutes)
  function relancerPlusTard(c, uid) {
    V.iaRelances = V.iaRelances || {};
    const n = V.iaRelances[uid] || 0;
    if (n >= IA_RELANCES().length) return;
    V.iaRelances[uid] = n + 1;
    (V.iaRelanceA = V.iaRelanceA || {})[uid] = Date.now() + IA_RELANCES()[n] * 1000;
    const fiche = V.fiche.id;
    setTimeout(() => {
      if (!V || V.fiche.id !== fiche) return;   // visite fermée : le bouton « Analyser les photos » reste disponible à la réouverture
      const i = ((V.fiche.meta || {})[c] || []).findIndex(m => m && m.uid === uid);
      if (i >= 0) analyser(c, i);
    }, IA_RELANCES()[n] * 1000);
  }

  // Redessine l'étape si elle est affichée, sans couper une saisie en cours (repris quand le champ est quitté)
  function redessinerIA(c, nouveau) {
    if (!V || V.etape !== CATEGORIES.indexOf(c) + 1) { majNav(); return; }
    const actif = document.activeElement;
    if (actif && actif.tagName === 'INPUT' && V.corps.contains(actif)) {
      V.iaARedessiner = true;
      if (nouveau) toast('🤖 Liste mise à jour par l\'IA', 2000);
      return;
    }
    rendre();
  }

  // Synthèse des analyses d'une catégorie (photos encore présentes) : par référence, facing rayon principal / hors rayon,
  // prix lu, meilleure confiance ; plus l'état des analyses.
  function agregerIA(f, c) {
    const agg = {}, inconnus = [];
    let total = 0, ok = 0, echecs = 0, enCours = 0, raison = '';
    const metas = (f.meta || {})[c] || [];
    metas.forEach((mt, i) => {
      if (!mt || !mt.uid || !((f.photos[c] || [])[i] || (f.liens[c] || [])[i])) return;
      total++;
      if (iaEnCours.has(mt.uid)) { enCours++; return; }
      const a = (f.ia || {})[mt.uid];
      if (!a) return;
      if (a.statut !== 'ok') { echecs++; raison = a.raison; return; }
      ok++;
      const principal = empDe(f, c, i) === EMPLACEMENT_PRINCIPAL;
      for (const x of a.produits) {
        const s = agg[x.ref] = agg[x.ref] || { facing: 0, facingSec: 0, prix: null, confiance: 'basse', doute_avec: null };
        if (principal) s.facing += x.facing || 0; else s.facingSec += x.facing || 0;
        if (!s.prix && x.prix) s.prix = x.prix;
        if (ORDRE_CONFIANCE[x.confiance] > ORDRE_CONFIANCE[s.confiance] || (x.confiance === s.confiance && !s.doute_avec)) {
          s.confiance = x.confiance; s.doute_avec = x.doute_avec || null;
        }
      }
      inconnus.push(...a.inconnus);
    });
    return { agg, inconnus, total, ok, echecs, enCours, raison, complet: total > 0 && ok === total };
  }

  // Applique la synthèse à la liste. Idempotent : rejoué après chaque analyse, suppression de photo ou réouverture.
  // - référence reconnue (confiance haute ou moyenne) absente de la liste : ajoutée, marquée « parIA » ;
  // - prix lu : rempli seulement si le champ est vide ou s'il contient encore la valeur proposée par l'IA (jamais les facings) ;
  // - un produit retiré par le merchandiser n'est plus jamais reproposé dans cette visite (iaRejets).
  function appliquerIA(f, c, parId) {
    const { agg } = agregerIA(f, c);
    f.iaRejets = f.iaRejets || {};
    for (const id in f.lignes) {          // références qui ne sont plus reconnues (photo supprimée)
      const l = f.lignes[id];
      if (!parId[id] || parId[id].CATEGORIE !== c || !l.ia || agg[id] || l.ia.corrige) continue;
      if (l.parIA && !l.touche) delete f.lignes[id]; else delete l.ia;
    }
    for (const id in agg) {
      const s = agg[id];
      if (!parId[id] || f.iaRejets[id]) continue;
      let l = f.lignes[id];
      if (!l) {
        if (s.confiance === 'basse') continue;   // simple suggestion, affichée sous les photos
        l = f.lignes[id] = { present: true, prix: '', facing: '', parIA: true };
      }
      l.ia = { confiance: s.confiance, doute_avec: s.doute_avec, facing: s.facing, facingSec: s.facingSec, prix: s.prix };
      if (l.present === false) continue;     // marqué absent par le merchandiser : on ne le contredit pas
      const remplir = (champ, val, memo) => {
        if (val === null || val === undefined || val === '') return;
        if (vide(l[champ]) || l[champ] === l[memo]) { l[champ] = val; l[memo] = val; }
      };
      // Facings : jamais pré-remplis, l'agent compte lui-même ; le comptage de l'IA reste dans l.ia (colonne FACING_IA) pour la mesurer
      if (s.prix && !l.repris) remplir('prix', s.prix, 'iaPrix');   // produit repris : l'agent relève le prix (le dernier est rappelé sous la case)
    }
  }

  // Bloc « Analyse IA » sous les photos : état, suggestions à faible confiance, produits hors catalogue repérés
  function blocIA(c) {
    const f = V.fiche;
    const r = Reglages.lire();
    if (r.iaListe !== true || !r.url) return null;
    const g = agregerIA(f, c);
    if (!g.total || (!iaActive() && !g.ok)) return null;   // serveur sans IA : rien à afficher, saisie classique
    const aRelancer = ((f.meta || {})[c] || []).some((mt, i) => mt && mt.uid && (f.photos[c] || [])[i] && !iaEnCours.has(mt.uid)
      && !((f.ia || {})[mt.uid] && f.ia[mt.uid].statut === 'ok'));
    const reconnus = Object.keys(g.agg).filter(id => f.lignes[id] && f.lignes[id].ia);
    const doutes = reconnus.filter(id => g.agg[id].confiance !== 'haute').length;
    const nonVus = g.complet ? Object.keys(f.lignes).filter(id => V.parId[id] && V.parId[id].CATEGORIE === c && f.lignes[id].repris
      && f.lignes[id].present !== false && !g.agg[id]).length : 0;
    const suggestions = Object.keys(g.agg).filter(id => !f.lignes[id] && V.parId[id] && !(f.iaRejets || {})[id]);
    let etat;
    if (g.enCours) etat = `🤖 Analyse de ${g.enCours} photo(s) en cours… vous pouvez continuer.`;
    else if (g.ok) etat = `🤖 ${reconnus.length} produit(s) reconnu(s)` + (doutes ? ` · ${doutes} à vérifier` : '') + (nonVus ? ` · ${nonVus} non vu(s) sur les photos` : '')
      + (g.echecs ? ` · ${g.echecs} photo(s) non analysée(s)` : '');
    else if (g.echecs) {
      // Nouvel essai automatique prévu pour une photo de cette catégorie ?
      const prochain = ((f.meta || {})[c] || []).map(m => m && (V.iaRelanceA || {})[m.uid]).filter(x => x && x > Date.now()).sort()[0];
      etat = prochain
        ? `🤖 Analyse impossible pour l'instant (${g.raison}) : nouvel essai automatique dans ${Math.max(1, Math.round((prochain - Date.now()) / 60000))} min. Vous pouvez continuer.`
        : `🤖 Analyse impossible (${g.raison}) : saisie classique.`;
    }
    else etat = navigator.onLine ? '🤖 Photos pas encore analysées.' : '🤖 Hors ligne : l\'analyse se fera quand le réseau reviendra (bouton ci-dessous).';
    return h('div', { class: 'bloc-ia' },
      h('p', { class: 'ia-etat' }, etat),
      g.ok ? h('small', { class: 'discret' }, 'Proposition de l\'IA : vérifiez chaque produit, corrigez les prix, retirez ce qui est faux.') : null,
      suggestions.length ? h('div', { class: 'ia-suggestions' }, h('small', {}, 'L\'IA pense aussi voir (peu sûr) :'),
        suggestions.map(id => h('button', { type: 'button', class: 'btn petit', 'data-act': 'ia-ajouter', 'data-v': id }, '+ ' + V.parId[id].NOM_SYSTEME))) : null,
      g.inconnus.length ? h('small', { class: 'discret' }, 'Hors catalogue repérés : ' + g.inconnus.map(x => x.description).slice(0, 5).join(' · ')
        + ' → si c\'est exact, utilisez « Produit absent du catalogue ».') : null,
      aRelancer && iaActive() && navigator.onLine && !g.enCours ? h('button', { type: 'button', class: 'btn petit', 'data-act': 'ia-analyser', 'data-v': c }, '🤖 Analyser les photos') : null);
  }

  // Liste des problèmes bloquants, par étape
  function problemes() {
    const f = V.fiche, pb = ETAPES.map(() => []);
    if (!f.valeurs.MERCH) pb[0].push('merchandiser');
    if (!f.valeurs.MAGASIN) pb[0].push('magasin');
    if (!f.valeurs.GPS) pb[0].push('position GPS');
    const aVerif = unitesAVerifier();
    CATEGORIES.forEach((c, i) => {
      if (f.absentes[c]) return;
      if (!photosDe(c)) pb[i + 1].push('photo du rayon');
      // Prix et facings facultatifs depuis le 04/12/2026 (magasins sans prix affichés ni facing relevable).
      // Facing total : facultatif, mais s'il est saisi il ne peut pas être inférieur aux facings des produits relevés.
      const sommes = totauxFacing(f, V.parId);
      for (const s of Recensement.SEGMENTS.filter(x => x.cat === c)) {
        const v = (f.totaux || {})[s.nom];
        if (!vide(v) && Number(v) < (sommes[s.nom] || 0)) pb[i + 1].push(`facing total ${s.nom} inférieur aux produits relevés (${sommes[s.nom]})`);
      }
      aVerif.forEach(u => { if (u.startsWith(c + '|')) pb[i + 1].push('marque ' + u.split('|')[1] + ' à vérifier'); });
      // Autres produits des marques reprises laissés sans réponse : considérés absents à la fin de la visite (non bloquant)
    });
    // Équipements : nombre obligatoire (0 compris), puis photo avant et après pour chaque appareil
    for (const q of EQUIPEMENTS) {
      const n = f.equip[q.cle];
      if (n === '' || n == null) { pb[ETAPE_EQUIP].push(q.titre.toLowerCase()); continue; }
      for (let k = 1; k <= n; k++) {
        for (const m of MOMENTS) if (!photoEquip(f, `${q.nom} ${k} ${m}`)) pb[ETAPE_EQUIP].push(`photo ${q.nom} ${k} ${m.toLowerCase()}`);
      }
    }
    return pb;
  }

  /* ---------- Écran ---------- */

  function construire() {
    vider();
    const nav = h('button', { class: 'nav-etape', onclick: sommaire });
    V.nav = nav;
    V.corps = h('main', { class: 'editeur' });
    V.prec = h('button', { class: 'btn', onclick: () => aller(V.etape - 1) }, '← Précédent');
    V.suiv = h('button', { class: 'btn primaire', onclick: () => (V.etape === ETAPES.length - 1 ? terminer() : aller(V.etape + 1)) });
    racineApp.append(
      h('header', { class: 'barre collante' }, h('button', { class: 'btn-icone', 'aria-label': 'Retour', onclick: () => history.back() }, '←'), nav),
      V.corps, h('footer', { class: 'pied' }, V.prec, V.suiv));
    V.corps.addEventListener('click', surClic);
    V.corps.addEventListener('input', surSaisie);
    // Touche « Suivant » du clavier : passe au champ chiffré suivant (prix → facing → produit suivant → facings totaux)
    V.corps.addEventListener('keydown', ev => {
      const t = ev.target;
      if (ev.key !== 'Enter' || t.tagName !== 'INPUT' || !(t.dataset.ref || t.dataset.total)) return;
      ev.preventDefault();
      const champs = [...V.corps.querySelectorAll('input[data-ref], input[data-total]')];
      const suivant = champs[champs.indexOf(t) + 1];
      if (suivant) { suivant.focus(); suivant.select(); } else t.blur();
    });
    V.corps.addEventListener('change', surChangement);
    // Liste mise à jour par l'IA pendant une saisie : redessinée quand le champ est quitté
    V.corps.addEventListener('focusout', () => setTimeout(() => {
      if (!V || !V.iaARedessiner) return;
      const a = document.activeElement;
      if (a && a.tagName === 'INPUT' && V.corps.contains(a)) return;
      V.iaARedessiner = false; rendre();
    }, 250));
    aller(0);
  }

  function aller(i) {
    if (i < 0 || i >= ETAPES.length) return;
    V.etape = i;
    rendre();
    window.scrollTo(0, 0);
  }

  function majNav() {
    const pb = problemes();
    const n = pb[V.etape].length;
    V.nav.replaceChildren(h('small', {}, `Étape ${V.etape + 1}/${ETAPES.length}`), h('span', {}, ETAPES[V.etape], ' ▾'),
      h('small', { class: n ? 'a-faire' : 'fait' }, n ? `${n} point(s) à compléter` : '✓ complet'));
    // Ce qui reste à faire sur cet écran, en clair (mis à jour à chaque saisie)
    if (V.reste) {
      const liste = pb[V.etape];
      V.reste.hidden = !liste.length || !!(V.etape > 0 && V.etape < ETAPE_EQUIP && V.fiche.absentes[CATEGORIES[V.etape - 1]]);
      V.reste.replaceChildren(h('strong', {}, `Reste à compléter sur cet écran (${liste.length}) :`),
        h('ul', {}, liste.slice(0, 12).map(x => h('li', {}, x)), liste.length > 12 ? h('li', {}, `… et ${liste.length - 12} autre(s)`) : null));
    }
    V.prec.disabled = V.etape === 0;
    V.suiv.textContent = V.etape === ETAPES.length - 1 ? 'Terminer ✓' : 'Suivant →';
  }

  function sommaire() {
    const pb = problemes();
    const fermer = () => voile.remove();
    const voile = h('div', { class: 'voile', onclick: e => { if (e.target === voile) fermer(); } },
      h('div', { class: 'feuille', role: 'dialog', 'aria-label': 'Étapes' }, h('h3', {}, 'Étapes'),
        ETAPES.map((t, i) => h('button', { class: 'sommaire-ligne' + (i === V.etape ? ' actif' : ''), onclick: () => { fermer(); aller(i); } },
          h('span', {}, `${i + 1}. ${t}`),
          h('small', { class: pb[i].length ? 'a-faire' : 'fait' }, V.fiche.absentes[t] ? 'absente' : pb[i].length ? `${pb[i].length} à compléter` : '✓'))),
        h('button', { class: 'btn', onclick: fermer }, 'Fermer')));
    document.body.append(voile);
  }

  function rendre() {
    const y = window.scrollY;
    V.reste = h('div', { class: 'reste', hidden: true });
    V.corps.replaceChildren(V.etape === 0 ? etapeIdentification() : V.etape === ETAPE_EQUIP ? etapeEquipements() : etapeCategorie(CATEGORIES[V.etape - 1]), V.reste);
    window.scrollTo(0, y);
    majNav();
  }

  /* ----- Identification ----- */

  function etapeIdentification() {
    const f = V.fiche, v = f.valeurs;
    const m = magasin(v.MAGASIN);
    const blocs = [h('h2', { class: 'section-tete' }, 'IDENTIFICATION')];

    blocs.push(blocGps());
    // Position déjà connue mais lieu manquant (réseau revenu, brouillon rouvert…) : redemandé
    if (v.GPS && !(f.lieu && f.lieu.position === v.GPS) && !V.lieuEnCours && !V.gpsMsg) setTimeout(chercherLieu, 0);

    blocs.push(h('div', { class: 'champ' }, h('span', { class: 'champ-lib' }, 'Date', h('span', { class: 'req' }, ' *')),
      h('input', { type: 'date', value: v.DATE, 'data-champ': 'DATE' })));

    blocs.push(h('div', { class: 'champ' + (V.montrer && !v.MERCH ? ' manque' : '') },
      h('span', { class: 'champ-lib' }, 'Merchandiser', h('span', { class: 'req' }, ' *')),
      h('div', { class: 'puces' }, merchandisers().map(([code, lib]) => h('button', { type: 'button', class: v.MERCH === code ? 'actif' : '', 'data-act': 'merch', 'data-v': code }, lib)))));

    const recherche = h('input', { type: 'search', class: 'recherche', placeholder: 'Rechercher (ex. auchan mermoz, shell, edk…)', autocomplete: 'off' });
    const liste = h('div', { class: 'casc-liste' });
    const remplir = () => {
      const mots = sansAccents(recherche.value).split(/\s+/).filter(Boolean);
      const res = magasins().filter(x => mots.every(w => x.recherche.includes(w)));
      liste.replaceChildren(...res.slice(0, 60).map(x => h('button', { type: 'button', class: 'casc-option', 'data-act': 'magasin', 'data-v': x.cle },
        h('strong', {}, x.nom), h('small', {}, x.chemin.join(' › ')))));
    };
    recherche.addEventListener('input', remplir);
    blocs.push(h('div', { class: 'champ' + (V.montrer && !v.MAGASIN ? ' manque' : '') },
      h('span', { class: 'champ-lib' }, 'Magasin', h('span', { class: 'req' }, ' *')),
      m ? h('div', { class: 'casc-choisi' }, h('div', {}, h('strong', {}, m.nom), h('small', { class: 'discret' }, m.chemin.join(' › '))),
        h('button', { class: 'btn petit', 'data-act': 'changer-magasin' }, 'Changer')) : [recherche, liste]));
    if (!m) setTimeout(remplir, 0);

    if (f.prerempli) {
      blocs.push(h('div', { class: 'bandeau-repris' },
        `Produits repris de la visite du ${dateFr(f.prerempli.date)}${f.prerempli.par ? ' (' + f.prerempli.par + ')' : ''} : `,
        `${f.prerempli.nb} référence(s). Dans chaque catégorie : marquez « Absent » les produits qui ne sont plus en rayon, relevez les prix `
        + 'et comptez les facings (ceux de la dernière visite sont rappelés sous chaque case), puis touchez « ✓ Conforme » sous chaque marque vérifiée.'));
    } else if (m) {
      blocs.push(h('div', { class: 'bandeau-repris' }, 'Pas de visite récente connue pour ce magasin : ajoutez les produits présents dans chaque catégorie.'));
    }
    return h('section', {}, blocs);
  }

  // Position (capturée automatiquement à l'ouverture de la visite) et lieu calculé par le serveur, comme l'application AFFICHAGE.
  // Mis à jour seul (majGps) : la recherche du magasin en cours de frappe n'est pas effacée.
  function blocGps() {
    const f = V.fiche, v = f.valeurs, m = magasin(v.MAGASIN);
    const [lat, lon, , acc] = String(v.GPS || '').split(' ').map(Number);
    const l = f.lieu;
    const ligneLieu = (lib, val) => h('div', { class: 'lieu-ligne' }, h('span', { class: 'discret' }, lib), h('strong', {}, val || '—'));
    return h('div', { class: 'champ' + (V.montrer && !v.GPS ? ' manque' : ''), id: 'bloc-gps' },
      h('span', { class: 'champ-lib' }, 'Localisation PDV', h('span', { class: 'req' }, ' *')),
      V.gpsMsg ? h('p', { class: 'attente' }, h('span', { class: 'roue' }), V.gpsMsg) : null,
      v.GPS ? h('div', { class: acc > 50 ? 'avert' : 'ok' }, acc > 50 ? '⚠ Position peu précise' : '✓ Position enregistrée', ` (±${Math.round(acc)} m)`)
        : V.gpsMsg ? null : h('div', { class: 'discret' }, 'Aucune position.'),
      v.GPS && acc > 50 && !V.gpsMsg ? h('small', { class: 'discret' }, 'Éloignez-vous des murs et des toits, puis touchez « Reprendre la position ».') : null,
      (() => {
        const dist = ecartGps(f);
        if (dist === null || dist <= SEUIL_GPS_M) return null;
        return h('div', { class: 'avert' }, `⚠ Position à ${dist >= 1000 ? (dist / 1000).toFixed(1).replace('.', ',') + ' km' : dist + ' m'} du magasin `
          + `${m.nom}. Vérifiez que vous êtes dans le bon magasin, ou reprenez la position une fois sur place.`);
      })(),
      v.GPS ? h('div', { class: 'lieu' },
        l && l.position === v.GPS
          ? [ligneLieu('Département', l.departement), ligneLieu('Commune', l.commune), ligneLieu('Quartier', l.quartier), ligneLieu('Adresse', l.adresse)]
          : h('small', { class: 'discret' }, V.lieuEnCours ? 'Recherche du département, de la commune, du quartier et de l\'adresse…'
            : 'Département, commune, quartier et adresse : complétés automatiquement à l\'envoi de la visite.'),
        h('small', { class: 'discret' }, `${lat.toFixed(6)}, ${lon.toFixed(6)}`)) : null,
      V.gpsMsg ? null : h('button', { class: 'btn', 'data-act': 'gps' }, '📍 Reprendre la position'));
  }
  function majGps() {
    if (!V || V.etape !== 0) { if (V) majNav(); return; }
    const b = document.getElementById('bloc-gps');
    if (b) b.replaceWith(blocGps());
    majNav();
  }

  // Lieu demandé au serveur dès que la position est connue (si réseau) ; sinon le serveur le complète à la réception de la visite
  async function chercherLieu() {
    const f = V.fiche, gps = f.valeurs.GPS, r = Reglages.lire();
    if (!gps || !r.url || !navigator.onLine || (f.lieu && f.lieu.position === gps)) return;
    const [lat, lon] = gps.split(' ').map(Number);
    V.lieuEnCours = true; majGps();
    try {
      const j = await appelServeur(r.url, { action: 'localiser', jeton: r.jeton, lat, lon }, 30000);
      if (j && j.ok && V && V.fiche === f && f.valeurs.GPS === gps && (j.departement || j.commune || j.quartier || j.adresse)) {
        f.lieu = { position: gps, departement: j.departement || '', commune: j.commune || '', quartier: j.quartier || '', adresse: j.adresse || '' };
        sauver();
      }
    } catch (e) { /* hors ligne ou serveur ancien : complété à l'envoi */ }
    if (V && V.fiche === f) { V.lieuEnCours = false; majGps(); }
  }

  /* ---------- Fourchettes de prix ----------
     1. PRIX_MIN / PRIX_MAX saisis dans l'onglet Catalogue (prioritaires) ;
     2. sinon prix du marché (médiane d'au moins 3 magasins, calculée par le serveur) ±30 % ;
     3. sinon dernier prix relevé dans ce magasin ±30 %. */
  function fourchette(id, l, p) {
    p = p || (V && V.parId[id]);
    l = l || (V && V.fiche.lignes[id]);
    if (!p) return null;
    const arrondi = x => Math.round(x / 5) * 5;
    if (p.PRIX_MIN > 0 && p.PRIX_MAX > 0) return { min: p.PRIX_MIN, max: p.PRIX_MAX, source: 'catalogue' };
    if (p.PRIX_MARCHE && p.PRIX_MARCHE.prix > 0) return { min: arrondi(p.PRIX_MARCHE.prix * (1 - ECART_PRIX)), max: arrondi(p.PRIX_MARCHE.prix * (1 + ECART_PRIX)), source: 'marché' };
    if (l && l.repris && Number(l.repris.prix) > 0) return { min: arrondi(l.repris.prix * (1 - ECART_PRIX)), max: arrondi(l.repris.prix * (1 + ECART_PRIX)), source: 'dernier prix' };
    return null;
  }
  function horsFourchette(id, l, p) {
    l = l || (V && V.fiche.lignes[id]);
    const prix = Number(l && l.prix);
    if (!l || l.present !== true || !(prix > 0)) return null;
    const fo = fourchette(id, l, p);
    return fo && (prix < fo.min || prix > fo.max) ? fo : null;
  }
  const texteFourchette = fo => `${fo.min}–${fo.max} F`;

  // Distance (m) entre la position relevée et les coordonnées enregistrées du magasin ; null si l'une manque
  function ecartGps(f) {
    const m = magasin(f.valeurs.MAGASIN);
    if (!m || !m.lat || !m.lon || !f.valeurs.GPS) return null;
    const [lat, lon] = String(f.valeurs.GPS).split(' ').map(Number);
    return Math.round(distance(lat, lon, m.lat, m.lon));
  }

  async function choisirMagasin(cle) {
    const f = V.fiche;
    if (f.valeurs.MAGASIN === cle) return;
    f.valeurs.MAGASIN = cle;
    f.lignes = {}; f.confirme = {}; f.prerempli = null;
    const d = await derniereVisite(cle, f.id, V.cat);
    if (d) {
      let nb = 0;
      for (const id in d.lignes) {
        if (!V.parId[id]) continue;
        const prix = prixValide(d.lignes[id].prix);
        // Prix et facing de la dernière visite : rappelés sous les cases (« dernier : … »), les cases restent vides
        // à relever en rayon (facing le 04/12/2026, prix le 04/12/2026)
        const facing = facingValide(d.lignes[id].facing);
        f.lignes[id] = { present: true, prix: '', facing: '', repris: { prix, facing } };
        nb++;
      }
      f.prerempli = { date: d.date, par: d.par, source: d.source, nb };
      toast(`${nb} référence(s) reprise(s) de la visite du ${dateFr(d.date)}`);
    }
    sauver();
    rendre();
  }

  /* ----- Catégorie ----- */

  function etapeCategorie(c) {
    const f = V.fiche;
    const absente = !!f.absentes[c];
    const aVerif = unitesAVerifier();
    const blocs = [h('div', { class: 'section-tete' }, h('h2', {}, c))];

    blocs.push(h('label', { class: 'case champ' }, h('input', { type: 'checkbox', checked: absente, 'data-act': 'absente', 'data-v': c }),
      ' Aucun produit de cette catégorie dans le magasin'));
    if (absente) return h('section', {}, blocs);
    blocs.push(h('ol', { class: 'pas-categorie' },
      h('li', {}, 'Photos du rayon'),
      h('li', {}, 'Prix et facing de chaque produit présent, s\'ils sont relevables (sinon laissez vide) ; « Absent » s\'il n\'est plus en rayon'),
      h('li', {}, 'Ajout des produits présents qui manquent'),
      h('li', {}, 'Facing total du rayon (en bas de l\'écran)')));

    // Photos du rayon principal (seul emplacement relevé depuis le 23/11/2026 ; les photos d'autres emplacements
    // prises auparavant restent affichées)
    const photos = (f.photos[c] || []).map((data, i) => ({ src: data, i, emp: empDe(f, c, i) }));
    const envoyees = (f.photos[c] || []).length ? 0 : (f.liens[c] || []).filter(Boolean).length;
    const ouverts = new Set([EMPLACEMENT_PRINCIPAL, ...photos.map(p => p.emp)]);
    blocs.push(h('div', { class: 'champ' + (V.montrer && !photosDe(c) ? ' manque' : '') },
      h('span', { class: 'champ-lib' }, 'Photos', h('span', { class: 'req' }, ' *')),
      h('small', { class: 'aide' }, 'Photographiez le rayon principal de la catégorie (en station-service, souvent le frigo boissons) : '
        + 'une photo par module, de face, en entier, porte du frigo ouverte, sans reflet. Ne photographiez pas deux fois le même module. '
        + 'Une palette au pied du rayon fait partie du rayon ; une palette isolée dans une allée ne se relève pas.'),
      h('details', { class: 'consignes' }, h('summary', {}, 'Rayon trop grand pour une seule photo ?'),
        h('ul', {},
          h('li', {}, 'Utilisez la prise guidée : une photo par module, de gauche à droite. Pour le module suivant, faites coïncider '
            + 'la bande transparente avec le bord du module précédent : les produits de cette bande ne seront pas recomptés.'),
          h('li', {}, 'Rayon trop haut : faites d\'abord le haut, puis choisissez « Suite en dessous ↓ » pour le bas.'),
          h('li', {}, 'Avec l\'appareil photo du téléphone (sans guide) : coupez aux montants et aux étagères, sans aucun chevauchement entre deux photos.'),
          h('li', {}, 'Une photo presque identique à une photo déjà prise est signalée : c\'est souvent le même module photographié deux fois.'),
          h('li', {}, 'Reculez autant que l\'allée le permet ; téléphone en hauteur pour un module haut, en largeur pour un module large.'),
          h('li', {}, 'Pas de mode panorama : il déforme le rayon et fausse le comptage.'))),
      EMPLACEMENTS.filter(e => ouverts.has(e)).map(e => {
        const siennes = photos.filter(p => p.emp === e);
        return h('div', { class: 'emplacement' },
          h('div', { class: 'emplacement-tete' }, h('strong', {}, e), h('small', { class: 'discret' }, siennes.length ? `${siennes.length} photo(s)` : 'aucune photo')),
          h('div', { class: 'vignettes' }, siennes.map((p, k) => h('div', { class: 'vignette' }, h('img', { src: p.src, alt: `Photo ${e} module ${k + 1}` }),
            h('span', { class: 'numero-module', title: metaDe(f, c, p.i).prise === 'guidee' ? 'Prise guidée' : 'Photo libre' },
              String(k + 1) + ({ droite: ' →', bas: ' ↓' }[metaDe(f, c, p.i).direction] || '')),
            h('button', { class: 'btn petit danger', 'data-act': 'suppr-photo', 'data-v': c, 'data-i': p.i }, '×')))),
          h('div', { class: 'ligne' },
            cameraDispo() ? h('button', { type: 'button', class: 'btn primaire', 'data-act': 'camera', 'data-v': c, 'data-e': e },
              siennes.length ? '📷 Module suivant (guidé)' : '📷 Prise guidée') : null,
            h('label', { class: 'btn' + (cameraDispo() ? ' petit' : '') }, cameraDispo() ? 'Appareil photo du téléphone' : '📷 Ajouter une photo',
              h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'masque', 'data-photo': c, 'data-emp': e }))));
      }),
      envoyees ? h('small', { class: 'discret' }, `${envoyees} photo(s) déjà envoyée(s)`) : null));
    blocs.push(blocIA(c));

    // Produits relevés, groupés par marque (les produits confirmés absents de la gamme sont affichés à part, plus bas)
    const confirmer = gammesAConfirmer(c);
    const ids = Object.keys(f.lignes).filter(id => V.parId[id] && V.parId[id].CATEGORIE === c && !absentConfirme(f.lignes[id]))
      .sort((a, b) => V.parId[a].MARQUE.localeCompare(V.parId[b].MARQUE) || V.parId[a].NOM_SYSTEME.localeCompare(V.parId[b].NOM_SYSTEME));
    const parMarque = {};
    ids.forEach(id => { (parMarque[V.parId[id].MARQUE] = parMarque[V.parId[id].MARQUE] || []).push(id); });
    const presents = ids.filter(id => f.lignes[id].present === true).length;
    blocs.push(h('p', { class: 'discret' }, `${presents} produit(s) présent(s)` + (ids.length > presents ? ` · ${ids.length - presents} absent(s)` : '')));
    for (const marque in parMarque) {
      const u = `${c}|${marque}`;
      const av = aVerif.has(u);
      blocs.push(h('div', { class: 'groupe' + (av ? ' a-verifier' : '') },
        h('div', { class: 'groupe-tete' }, h('span', { class: 'groupe-nom' }, marque)),
        h('div', { class: 'groupe-corps' }, parMarque[marque].map(id => ligneProduit(id, marque))),
        blocGamme(c, marque, confirmer[marque] || []),
        av ? h('div', { class: 'verif' }, h('span', { class: 'verif-texte' }, `Repris du ${dateFr(f.prerempli.date)} : prix relevés et facings comptés ?`),
          h('button', { class: 'btn petit conforme', 'data-act': 'conforme', 'data-v': u }, '✓ Conforme')) : null));
    }

    // Ajout d'un produit du catalogue
    const recherche = h('input', { type: 'search', class: 'recherche', placeholder: 'Ajouter un produit présent : marque, parfum, format…', autocomplete: 'off' });
    const res = h('div', { class: 'casc-liste' });
    recherche.addEventListener('input', () => {
      const mots = sansAccents(recherche.value).split(/\s+/).filter(Boolean);
      if (!mots.length) { res.replaceChildren(); return; }
      const trouves = V.cat.filter(p => p.CATEGORIE === c && !f.lignes[p.ID] && mots.every(w => p.cle.includes(w)));
      res.replaceChildren(...trouves.slice(0, 30).map(p => h('button', { type: 'button', class: 'casc-option avec-photo', 'data-act': 'ajouter', 'data-v': p.ID },
        (V.mini || {})[p.ID] ? h('img', { class: 'mini-photo', src: V.mini[p.ID].data, alt: '' }) : h('span', { class: 'mini-photo vide' }, '📷'),
        h('span', {}, h('strong', {}, p.NOM_SYSTEME), h('small', {}, p.ID)))),
      trouves.length ? '' : h('p', { class: 'discret' }, 'Introuvable dans le catalogue : utilisez « Produit absent du catalogue ».'));
      listeKobo.hidden = true;
    });
    recherche.addEventListener('search', () => { if (!recherche.value) { res.replaceChildren(); listeKobo.hidden = false; } });
    recherche.addEventListener('input', () => { if (!recherche.value.trim()) listeKobo.hidden = false; });
    // Liste des produits de l'ancien formulaire Kobo (demande du 23/11/2026), par marque : un appui ajoute le produit
    // (sans les produits déjà proposés à confirmer sous leur marque)
    const kobo = V.cat.filter(p => p.CATEGORIE === c && p.KOBO_PRESENCE && !f.lignes[p.ID] && !confirmer[p.MARQUE])
      .sort((a, b) => a.MARQUE.localeCompare(b.MARQUE) || a.NOM_SYSTEME.localeCompare(b.NOM_SYSTEME));
    const koboMarques = {};
    kobo.forEach(p => { (koboMarques[p.MARQUE] = koboMarques[p.MARQUE] || []).push(p); });
    V.marquesOuvertes = V.marquesOuvertes || new Set();
    const listeKobo = h('div', { class: 'liste-kobo' }, kobo.length ? Object.keys(koboMarques).map(m => {
      const d = h('details', { class: 'marque-kobo' }, h('summary', {}, `${m} (${koboMarques[m].length})`),
        h('div', { class: 'casc-liste' }, koboMarques[m].map(p => h('button', { type: 'button', class: 'casc-option avec-photo', 'data-act': 'ajouter', 'data-v': p.ID },
          (V.mini || {})[p.ID] ? h('img', { class: 'mini-photo', src: V.mini[p.ID].data, alt: '' }) : h('span', { class: 'mini-photo vide' }, '📷'),
          h('span', {}, h('strong', {}, p.NOM_SYSTEME), h('small', {}, p.ID))))));
      d.open = V.marquesOuvertes.has(`${c}|${m}`);
      d.addEventListener('toggle', () => { V.marquesOuvertes[d.open ? 'add' : 'delete'](`${c}|${m}`); });
      return d;
    }) : h('p', { class: 'discret' }, 'Tous les produits suivis de cette catégorie sont déjà dans la fiche.'));
    blocs.push(h('div', { class: 'champ' }, h('span', { class: 'champ-lib' }, 'Ajouter un produit présent en rayon'),
      h('small', { class: 'aide' }, 'Choisissez dans la liste des produits suivis (par marque) ou recherchez dans tout le catalogue.'), recherche, res, listeKobo,
      h('button', { class: 'btn', 'data-act': 'inconnu', 'data-v': c }, '+ Produit absent du catalogue')));

    // Produits hors catalogue (à vérifier)
    const inconnus = f.inconnus.filter(x => x.categorie === c);
    if (inconnus.length) {
      blocs.push(h('div', { class: 'groupe' }, h('div', { class: 'groupe-tete' }, h('span', { class: 'groupe-nom' }, 'Hors catalogue (à vérifier)')),
        h('div', { class: 'groupe-corps' }, inconnus.map(x => h('div', { class: 'produit' },
          h('div', { class: 'produit-tete' }, h('span', { class: 'produit-nom' }, x.description + (vide(x.prix) ? '' : ` · ${x.prix} F`)),
            h('button', { class: 'btn petit danger', 'data-act': 'suppr-inconnu', 'data-v': x.id }, 'Retirer')))))));
    }
    // Facing total par segment : saisi à la main (tous les produits du rayon, y compris ceux qui ne sont pas relevés
    // un par un) ; 0 si le segment n'existe pas dans le magasin. Il ne peut pas être inférieur aux facings des produits relevés.
    const segs = Recensement.SEGMENTS.filter(s => s.cat === c);
    if (segs.length) {
      const sommes = totauxFacing(f, V.parId);
      f.totaux = f.totaux || {};
      blocs.push(h('div', { class: 'champ total' },
        h('span', { class: 'champ-lib' }, 'Facing total du rayon'),
        h('small', { class: 'aide' }, 'À remplir en dernier. Pour chaque format, comptez toutes les unités de face du rayon, toutes marques confondues, y compris les produits non relevés ci-dessus. 0 si aucun produit de ce format ; laissez vide si le rayon ne permet pas de compter.'),
        segs.map(s => {
          const v = f.totaux[s.nom];
          const manque = V.montrer && !vide(v) && Number(v) < (sommes[s.nom] || 0);
          return h('label', { class: 'mini ligne-total' + (manque ? ' manque' : '') },
            h('span', { class: 'mini-lib' }, s.nom),
            h('input', { type: 'text', inputmode: 'numeric', enterkeyhint: 'next', value: v ?? '', 'data-total': s.nom, autocomplete: 'off' }),
            h('small', { class: 'mini-info', 'data-somme': s.nom }, `produits relevés : ${sommes[s.nom] || 0}`));
        })));
    }

    return h('section', {}, blocs);
  }

  // Autres produits d'une marque reprise de la dernière visite (demande du 26/11/2026) : chacun est confirmé
  // présent (il rejoint la liste, prix et facing à saisir) ou absent, pour ne rien oublier en rayon.
  function blocGamme(c, marque, liste) {
    if (!liste.length) return null;
    const f = V.fiche;
    const restants = liste.filter(id => !f.lignes[id]).length;
    return h('div', { class: 'gamme' },
      h('div', { class: 'gamme-tete' },
        h('strong', {}, `Autres produits ${marque} : présents aujourd'hui ?`),
        h('small', { class: 'discret' }, restants ? `Absents de la dernière visite. Vérifiez chacun en rayon : sans réponse, ils seront comptés absents (${restants} sans réponse).` : '✓ Tous confirmés')),
      liste.map(id => {
        const p = V.parId[id], abs = !!f.lignes[id];
        const court = p.NOM_SYSTEME.startsWith(marque + ' ') ? p.NOM_SYSTEME.slice(marque.length + 1) : p.NOM_SYSTEME;
        return h('div', { class: 'gamme-ligne' + (abs ? ' repondu' : '') }, vignetteProduit(id), h('span', { class: 'produit-nom' }, court),
          h('span', { class: 'choix' },
            h('button', { type: 'button', class: 'btn petit', 'data-act': 'gamme-present', 'data-v': id }, 'Présent'),
            h('button', { type: 'button', class: 'btn petit' + (abs ? ' actif' : ''), 'data-act': 'gamme-absent', 'data-v': id }, abs ? 'Absent ✓' : 'Absent')));
      }),
      restants > 1 ? h('button', { type: 'button', class: 'btn petit', 'data-act': 'gamme-absents', 'data-v': `${c}|${marque}` },
        `Aucun de ces ${restants} produits en rayon`) : null);
  }

  /* ----- Équipements (frigos, can coolers) ----- */

  function etapeEquipements() {
    const f = V.fiche, e = f.equip;
    const blocs = [h('div', { class: 'section-tete' }, h('h2', {}, 'ÉQUIPEMENTS'))];
    for (const q of EQUIPEMENTS) {
      const n = e[q.cle];
      blocs.push(h('div', { class: 'champ' + (V.montrer && (n === '' || n == null) ? ' manque' : '') },
        h('span', { class: 'champ-lib' }, q.titre, h('span', { class: 'req' }, ' *')),
        h('small', { class: 'aide' }, q.aide),
        h('div', { class: 'puces' }, Array.from({ length: NB_MAX_EQUIP + 1 }, (x, k) =>
          h('button', { type: 'button', class: n === k ? 'actif' : '', 'data-act': 'equip-nb', 'data-v': q.cle, 'data-n': k }, String(k))))));
      for (let k = 1; k <= (Number(n) || 0); k++) {
        blocs.push(h('div', { class: 'champ' }, h('span', { class: 'champ-lib' }, `${q.nom} ${k}`),
          h('div', { class: 'avant-apres' }, MOMENTS.map(m => {
            const cle = `${q.nom} ${k} ${m}`;
            const data = e.photos[cle];
            const manque = V.montrer && !photoEquip(f, cle);
            return h('div', { class: 'emplacement' + (manque ? ' manque' : '') },
              h('div', { class: 'emplacement-tete' }, h('strong', {}, m === 'AVANT' ? 'Avant réaménagement' : 'Après réaménagement')),
              data ? h('div', { class: 'vignette' }, h('img', { src: data, alt: cle }),
                h('button', { class: 'btn petit danger', 'data-act': 'suppr-equip', 'data-v': cle }, '×'))
                : e.liens[cle] ? h('small', { class: 'discret' }, 'Photo envoyée') : null,
              data ? null : h('label', { class: 'btn' }, '📷 Photo',
                h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'masque', 'data-equip': cle })));
          }))));
      }
    }
    return h('section', {}, blocs);
  }

  // Photo de référence du produit, pour ne pas confondre deux références voisines au moment du prix
  function vignetteProduit(id) {
    const m = (V.mini || {})[id];
    if (!m) return h('span', { class: 'mini-photo vide', title: 'Pas encore de photo de référence (recensement)' }, '📷');
    return h('button', { type: 'button', class: 'mini-photo', 'data-act': 'apercu', 'data-v': id, 'aria-label': 'Agrandir la photo' },
      h('img', { src: m.data, alt: V.parId[id] ? V.parId[id].NOM_SYSTEME : id }));
  }

  function apercuProduit(id) {
    const m = (V.mini || {})[id], p = V.parId[id];
    if (!m) return;
    const fermer = () => voile.remove();
    const voile = h('div', { class: 'voile centre', onclick: fermer },
      h('div', { class: 'apercu-produit' }, h('img', { src: m.data, alt: p.NOM_SYSTEME }), h('strong', {}, p.NOM_SYSTEME), h('small', {}, `${p.ID} · ${p.CATEGORIE}`)));
    document.body.append(voile);
  }

  function ligneProduit(id, marque) {
    const l = V.fiche.lignes[id], p = V.parId[id];
    const court = p.NOM_SYSTEME.startsWith(marque + ' ') ? p.NOM_SYSTEME.slice(marque.length + 1) : p.NOM_SYSTEME;
    const absent = l.present === false;
    // Prix et facing rayon facultatifs depuis le 04/12/2026 (magasins sans prix affichés ni facing relevable)
    const manque = () => false;
    const hors = horsFourchette(id);
    const mini = (lib, champ, info) => h('label', { class: 'mini' + (V.montrer && manque(champ) ? ' manque' : '') + (champ === 'prix' && hors ? ' hors' : '') },
      h('span', { class: 'mini-lib' }, lib),
      h('input', { type: 'text', inputmode: 'numeric', enterkeyhint: 'next', value: l[champ] ?? '', 'data-ref': id, 'data-champ': champ, autocomplete: 'off' }),
      champ === 'prix'
        ? h('small', { class: 'mini-info', 'data-info': info || '' }, hors ? texteFourchette(hors) : info || '')
        : info ? h('small', { class: 'mini-info' }, info) : null);
    // Repères IA : reconnu sur la photo, doute entre deux références, ou produit de la dernière visite non vu
    const g = l.ia || absent || !l.repris ? null : agregerIA(V.fiche, p.CATEGORIE);
    const nonVu = g && g.complet && !g.agg[id];
    const doute = l.ia && l.ia.doute_avec && V.parId[l.ia.doute_avec] && !V.fiche.lignes[l.ia.doute_avec] ? V.parId[l.ia.doute_avec] : null;
    const badge = absent ? null : l.ia
      ? h('span', { class: 'badge-ia' + (l.ia.confiance === 'haute' ? '' : ' doute') }, l.ia.confiance === 'haute' ? '🤖 vu' : '🤖 à vérifier')
      : nonVu ? h('span', { class: 'badge-ia non-vu' }, 'non vu sur les photos') : null;
    return h('div', { class: 'produit' + (absent ? ' absent' : '') + (l.ia && l.ia.confiance !== 'haute' ? ' ia-doute' : '') },
      h('div', { class: 'produit-tete' }, vignetteProduit(id), h('span', { class: 'produit-nom' }, court, badge ? ' ' : null, badge),
        h('button', { class: 'btn petit' + (absent ? ' danger' : ''), 'data-act': 'absent', 'data-v': id },
          absent ? 'Absent · remettre' : l.repris || l.verifie ? 'Absent' : 'Retirer')),
      doute && !absent ? h('div', { class: 'ia-doute-choix' }, h('small', {}, 'Ou bien :'),
        h('button', { type: 'button', class: 'btn petit', 'data-act': 'ia-echanger', 'data-v': id }, `c'est ${doute.NOM_SYSTEME}`)) : null,
      absent ? null : h('div', { class: 'valeurs' },
        mini('Prix', 'prix', l.repris ? (vide(l.repris.prix) ? 'prix précédent inconnu' : `dernier : ${l.repris.prix} F`) : null),
        mini('Facing rayon', 'facing', l.repris ? (vide(l.repris.facing) ? 'facing précédent inconnu' : `dernier : ${l.repris.facing}`) : null)));
  }

  /* ----- Événements ----- */

  function toucher(id) {
    const p = V.parId[id];
    if (p && V.fiche.prerempli) V.fiche.confirme[uniteDe(p)] = true;
  }

  function surClic(ev) {
    const b = ev.target.closest('[data-act]');
    if (!b || b.tagName === 'INPUT') return;
    const f = V.fiche, v = b.dataset.v;
    switch (b.dataset.act) {
      case 'gps':
        if (f.valeurs.GPS && !confirm('Remplacer la position enregistrée par la position actuelle ?\n\nOK seulement si vous êtes dans le magasin.')) return;
        capturerGps(); return;
      case 'merch': f.valeurs.MERCH = v; break;
      case 'magasin': choisirMagasin(v); return;
      case 'changer-magasin':
        if (Object.keys(f.lignes).length && !confirm('Changer de magasin efface les produits déjà relevés. Continuer ?')) return;
        f.valeurs.MAGASIN = ''; f.prerempli = null; f.lignes = {}; f.confirme = {};
        break;
      case 'conforme': f.confirme[v] = true; break;
      case 'ajouter': f.lignes[v] = { present: true, prix: '', facing: '' }; toucher(v); break;
      case 'gamme-present': {                       // produit de la gamme vu en rayon : il rejoint la liste, prix et facing à saisir
        f.lignes[v] = { present: true, prix: '', facing: '', verifie: true };
        toucher(v); sauver(); rendre();
        const champ = V.corps.querySelector(`input[data-ref="${v}"][data-champ="prix"]`);
        if (champ) champ.focus();
        return;
      }
      case 'gamme-absent':                           // second appui : la réponse est annulée
        if (absentConfirme(f.lignes[v])) delete f.lignes[v]; else f.lignes[v] = { present: false, verifie: true };
        break;
      case 'gamme-absents': {
        const [c, m] = v.split('|');
        (gammesAConfirmer(c)[m] || []).forEach(id => { if (!f.lignes[id]) f.lignes[id] = { present: false, verifie: true }; });
        break;
      }
      case 'absent': {
        const l = f.lignes[v];
        if (!l.repris && l.verifie) f.lignes[v] = { present: false, verifie: true };   // confirmé présent par erreur : absent
        else if (!l.repris) {                        // ajouté par erreur (ou proposé à tort par l'IA) : on le retire
          if (l.ia) (f.iaRejets = f.iaRejets || {})[v] = true;
          delete f.lignes[v];
        } else l.present = l.present === false;      // repris : bascule présent / absent
        toucher(v);
        break;
      }
      case 'suppr-photo': {
        const i = Number(b.dataset.i);
        f.photos[v].splice(i, 1);
        if (f.liens[v]) f.liens[v].splice(i, 1);
        if (f.emp && f.emp[v]) f.emp[v].splice(i, 1);
        if (f.meta && f.meta[v]) { const [mt] = f.meta[v].splice(i, 1); if (mt && mt.uid && f.ia) delete f.ia[mt.uid]; }
        appliquerIA(f, v, V.parId);                  // les produits vus seulement sur cette photo ne sont plus proposés
        break;
      }
      case 'ia-analyser':
        ((f.meta || {})[v] || []).forEach((mt, i) => { if (mt && mt.uid && !(f.ia && f.ia[mt.uid] && f.ia[mt.uid].statut === 'ok')) analyser(v, i); });
        return;
      case 'ia-ajouter': {                          // suggestion peu sûre confirmée par le merchandiser
        const s = agregerIA(f, V.parId[v].CATEGORIE).agg[v] || {};
        f.lignes[v] = { present: true, prix: s.prix || '', facing: '', parIA: true, touche: true,
          ia: { confiance: s.confiance || 'basse', doute_avec: null, facing: s.facing || 0, facingSec: s.facingSec || 0, prix: s.prix || null } };
        toucher(v);
        break;
      }
      case 'ia-echanger': {                         // l'IA a hésité entre deux références : le merchandiser choisit l'autre
        const l = f.lignes[v], autre = l.ia.doute_avec;
        f.lignes[autre] = { present: true, prix: l.repris ? '' : l.prix, facing: l.facing, facingSec: l.facingSec, touche: true,
          ia: Object.assign({}, l.ia, { confiance: 'haute', doute_avec: null, corrige: v }) };
        (f.iaRejets = f.iaRejets || {})[v] = true;
        if (l.repris) delete l.ia; else delete f.lignes[v];   // repris : reste à confirmer comme les autres produits de la dernière visite
        toucher(autre);
        break;
      }
      case 'camera': cameraGuidee(v, b.dataset.e); return;
      case 'apercu': apercuProduit(v); return;

      case 'equip-nb': {
        const n = Number(b.dataset.n), q = EQUIPEMENTS.find(x => x.cle === v);
        f.equip[v] = n;
        // Les photos des appareils retirés ne sont plus utiles
        for (const cle of Object.keys(f.equip.photos)) {
          const m = cle.match(new RegExp(`^${q.nom} (\\d+) `));
          if (m && Number(m[1]) > n) { delete f.equip.photos[cle]; delete f.equip.liens[cle]; }
        }
        break;
      }
      case 'suppr-equip': delete f.equip.photos[v]; delete f.equip.liens[v]; break;
      case 'inconnu': saisirInconnu(v); return;
      case 'suppr-inconnu': f.inconnus = f.inconnus.filter(x => x.id !== v); break;
      default: return;
    }
    sauver();
    rendre();
  }

  function surSaisie(ev) {
    const t = ev.target;
    if (t.dataset.ref) {
      const val = t.value.replace(/\D/g, '');
      if (val !== t.value) t.value = val;
      V.fiche.lignes[t.dataset.ref][t.dataset.champ] = val === '' ? '' : Number(val);
      V.fiche.lignes[t.dataset.ref].touche = true;   // modifié à la main : l'IA ne le retire plus
      toucher(t.dataset.ref);
      sauver();
      majNav();
      if (t.dataset.champ === 'prix') {     // signalement immédiat d'un prix hors fourchette, sans redessiner
        const lab = t.closest('.mini'), info = lab.querySelector('.mini-info');
        const hors = horsFourchette(t.dataset.ref);
        lab.classList.toggle('hors', !!hors);
        if (info) info.textContent = hors ? texteFourchette(hors) : info.dataset.info || '';
      }
      if (t.dataset.champ === 'facing') {   // somme des produits relevés mise à jour sans redessiner : le curseur reste dans le champ
        const sommes = totauxFacing(V.fiche, V.parId);
        V.corps.querySelectorAll('[data-somme]').forEach(el => { el.textContent = `produits relevés : ${sommes[el.dataset.somme] || 0}`; });
      }
    } else if (t.dataset.total) {           // facing total du rayon, saisi à la main par segment
      const val = t.value.replace(/\D/g, '');
      if (val !== t.value) t.value = val;
      (V.fiche.totaux = V.fiche.totaux || {})[t.dataset.total] = val === '' ? '' : Number(val);
      sauver();
      majNav();
    } else if (t.dataset.champ === 'DATE') { V.fiche.valeurs.DATE = t.value; sauver(); }
  }

  async function surChangement(ev) {
    const t = ev.target;
    if (t.dataset.act === 'absente') {
      V.fiche.absentes[t.dataset.v] = t.checked;
      sauver(); rendre(); return;
    }
    if (t.dataset.equip && t.files[0]) {
      try {
        V.fiche.equip.photos[t.dataset.equip] = await compresserImage(t.files[0], 1600, 0.8);
        delete V.fiche.equip.liens[t.dataset.equip];
        sauver(); rendre();
      } catch (e) { toast('Photo illisible, réessayez'); }
      return;
    }
    if (t.dataset.photo && t.files[0]) {
      const c = t.dataset.photo;
      try {
        const data = await compresserImage(t.files[0], 2000, 0.8);   // résolution suffisante pour compter les facings
        // Photo libre (appareil photo du téléphone) : pas de recouvrement guidé, consigne « aucun chevauchement »
        await ajouterPhoto(c, t.dataset.emp || EMPLACEMENTS[0], data, { prise: 'libre', direction: '', recouvrement: 0 });
        rendre();
      } catch (e) { toast('Photo illisible, réessayez'); }
    }
  }

  function saisirInconnu(c) {
    let photo = null;
    const apercu = h('div', { class: 'photo-apercu' });
    const entree = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'masque' });
    entree.addEventListener('change', async () => {
      if (!entree.files[0]) return;
      photo = await compresserImage(entree.files[0], 1600, 0.85);
      apercu.replaceChildren(h('img', { src: photo, alt: 'Produit' }));
    });
    const desc = h('input', { type: 'text', class: 'maj', placeholder: 'Marque, parfum, format, emballage', autocomplete: 'off' });
    const prix = h('input', { type: 'text', inputmode: 'numeric', class: 'court', placeholder: 'Prix' });
    const fermer = () => voile.remove();
    const voile = h('div', { class: 'voile' }, h('div', { class: 'feuille', role: 'dialog', 'aria-label': 'Produit hors catalogue' },
      h('h3', {}, `Produit hors catalogue · ${c}`),
      h('small', { class: 'aide' }, 'Il ne sera pas compté tant qu\'il n\'est pas validé et ajouté au catalogue.'),
      apercu, h('label', { class: 'btn' }, '📷 Photo de face *', entree),
      h('span', { class: 'champ-lib' }, 'Description *'), desc,
      h('span', { class: 'champ-lib' }, 'Prix relevé'), prix,
      h('div', { class: 'actions-bas' }, h('button', { class: 'btn', onclick: fermer }, 'Annuler'),
        h('button', { class: 'btn primaire', onclick: () => {
          if (!photo || !desc.value.trim()) return toast('Photo et description obligatoires');
          V.fiche.inconnus.push({ id: uuid(), categorie: c, description: sansAccents(desc.value).toUpperCase().trim(), prix: Number(prix.value.replace(/\D/g, '')) || '', photo });
          fermer(); sauver(); rendre();
        } }, 'Ajouter'))));
    document.body.append(voile);
  }

  /* ----- GPS ----- */

  // Positions des visites précédentes de cet appareil (« lat,lon » arrondis) : un téléphone renvoie souvent d'abord
  // sa dernière position connue, celle du magasin précédent ; elle ne doit ni s'afficher ni être enregistrée.
  const cleGps = (lat, lon) => `${Number(lat).toFixed(6)},${Number(lon).toFixed(6)}`;
  async function positionsPrecedentes(idFiche) {
    const s = new Set();
    for (const f of await DB.tout()) {
      if (f.form !== FORM || f.id === idFiche || !f.valeurs.GPS) continue;
      const [lat, lon] = String(f.valeurs.GPS).split(' ');
      s.add(cleGps(lat, lon));
    }
    return s;
  }

  function capturerGps() {
    if (!navigator.geolocation) return toast('GPS indisponible sur cet appareil');
    const fiche = V.fiche;
    const debut = Date.now();
    let meilleur = null;
    V.gpsMsg = 'Recherche de la position…';
    majGps();
    const fin = msg => {
      navigator.geolocation.clearWatch(id); clearTimeout(limite);
      if (!V || V.fiche !== fiche) return;
      V.gpsMsg = '';
      if (meilleur) { fiche.valeurs.GPS = meilleur; fiche.valeurs.GPS_LE = maintenant(); sauver(); } else toast(msg || 'Position introuvable : réessayez à l\'extérieur, loin des murs');
      majGps();
      if (meilleur) chercherLieu();
    };
    const id = navigator.geolocation.watchPosition(p => {
      const c = p.coords;
      // Position en cache (relevée avant cette capture) ou identique à une visite précédente : ignorée, on attend la position actuelle
      if ((p.timestamp && p.timestamp < debut - 5000) || (V && V.gpsAnciens && V.gpsAnciens.has(cleGps(c.latitude, c.longitude)))) {
        if (V && V.fiche === fiche) { V.gpsMsg = 'Recherche de la position actuelle…'; majGps(); }
        return;
      }
      if (!meilleur || c.accuracy < Number(meilleur.split(' ')[3])) meilleur = `${c.latitude} ${c.longitude} ${c.altitude || 0} ${c.accuracy}`;
      if (V && V.fiche === fiche) { V.gpsMsg = `Affinage… ±${Math.round(c.accuracy)} m`; majGps(); }
      if (c.accuracy <= 15) fin();
    }, err => { if (err.code === 1) fin('Autorisez l\'accès à la position dans le navigateur'); else if (err.code !== 3) fin(); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 90000 });
    // Hors ligne, le premier relevé peut être lent : position à ±50 m acceptée après 30 s, sinon attente jusqu'à 90 s
    const attendre = () => {
      if ((meilleur && Number(meilleur.split(' ')[3]) <= 50) || Date.now() - debut >= 90000) fin();
      else limite = setTimeout(attendre, 5000);
    };
    let limite = setTimeout(attendre, 30000);
  }

  /* ----- Fin de visite ----- */

  async function terminer() {
    const pb = problemes();
    const i = pb.findIndex(x => x.length);
    if (i >= 0) {
      V.montrer = true;
      aller(i);
      const total = pb.reduce((t, x) => t + x.length, 0);
      toast(`${total} point(s) à compléter : ${pb[i].slice(0, 3).join(', ')}${pb[i].length > 3 ? '…' : ''}`, 6000);
      return;
    }
    const f = V.fiche;
    // Prix hors fourchette : signalés et confirmés par le merchandiser (une faute de frappe est ainsi rattrapée)
    const hors = Object.keys(f.lignes).filter(id => V.parId[id] && !f.absentes[V.parId[id].CATEGORIE])
      .map(id => ({ id, fo: horsFourchette(id) })).filter(x => x.fo);
    if (hors.length) {
      const detail = hors.slice(0, 8).map(x => `• ${V.parId[x.id].NOM_SYSTEME} : ${f.lignes[x.id].prix} F (habituel ${texteFourchette(x.fo)})`).join('\n');
      const ok = confirm(`${hors.length} prix hors fourchette :\n${detail}${hors.length > 8 ? '\n…' : ''}\n\n`
        + 'OK = ces prix sont justes (ils seront signalés au responsable)\nAnnuler = revenir pour les corriger');
      if (!ok) {
        const c = V.parId[hors[0].id].CATEGORIE;
        aller(CATEGORIES.indexOf(c) + 1);
        return;
      }
    }
    // Produits de la gamme laissés sans réponse : absents (demande du 04/12/2026)
    CATEGORIES.filter(c => !f.absentes[c]).forEach(c => Object.values(gammesAConfirmer(c)).flat()
      .forEach(id => { if (!f.lignes[id]) f.lignes[id] = { present: false, verifie: true, auto: true }; }));
    f.valeurs.FIN = maintenant();
    f.statut = 'finalisee';
    f.finaliseLe = maintenant();
    clearTimeout(V.minuteur);
    await DB.mettre(f);
    Reglages.maj(r => { r.memo = r.memo || {}; r.memo[FORM] = { MERCH: f.valeurs.MERCH }; });
    toast('Visite terminée ✓');
    V = null;
    history.back();
    if (navigator.onLine && Reglages.lire().url) synchroniser({ silencieux: true });
  }

  window.addEventListener('popstate', () => {
    if (!V) return;
    clearTimeout(V.minuteur);
    const f = V.fiche;
    if (f.statut === 'finalisee' && problemes().some(x => x.length)) { f.statut = 'brouillon'; toast('Visite incomplète : replacée dans les brouillons'); }
    DB.mettre(f);
    V = null;
    document.querySelectorAll('.voile').forEach(x => x.remove());
  });

  /* ---------- Export (format long) et envoi ---------- */

  // Somme des facings des références présentes, par segment de facing total
  function totauxFacing(f, parId) {
    const t = {};
    for (const id in f.lignes) {
      const l = f.lignes[id], p = parId[id];
      if (!p || l.present !== true || f.absentes[p.CATEGORIE]) continue;
      const s = Recensement.segmentFacing(p);
      t[s] = (t[s] || 0) + (Number(l.facing) || 0);
    }
    return t;
  }

  function lignesExport(f, cat) {
    const parId = Object.fromEntries(cat.filter(actif).map(p => [p.ID, p]));
    const m = magasin(f.valeurs.MAGASIN) || { nom: '', chemin: [] };
    const [lat, lon, , acc] = String(f.valeurs.GPS || '').split(' ');
    const lieu = f.lieu && f.lieu.position === f.valeurs.GPS ? f.lieu : {};   // vide : complété par le serveur à la réception
    const lignes = Object.entries(f.lignes).filter(([id]) => parId[id]);
    const repris = lignes.filter(([, l]) => l.repris && l.present === true && !vide(l.prix));
    const inchanges = repris.filter(([, l]) => String(l.prix) === String(l.repris.prix));
    const visite = {
      _id: f.id, DATE: f.valeurs.DATE, SOUMIS_LE: f.finaliseLe || '', APPAREIL: f.appareil || '', MERCHANDISEUR: nomMerch(f.valeurs.MERCH),
      CANAL: m.chemin[0] || '', ENSEIGNE: m.chemin[1] || '', MAGASIN: m.nom, MAGASIN_CODE: f.valeurs.MAGASIN,
      LATITUDE: Number(lat) || '', LONGITUDE: Number(lon) || '', PRECISION_GPS: Number(acc) || '', POSITION_PRISE_LE: f.valeurs.GPS ? f.valeurs.GPS_LE || '' : '',
      DEPARTEMENT: lieu.departement || '', COMMUNE: lieu.commune || '', QUARTIER: lieu.quartier || '', ADRESSE: lieu.adresse || '',
      NB_REFS_PRESENTES: lignes.filter(([, l]) => l.present === true).length, NB_HORS_CATALOGUE: f.inconnus.length,
      CATEGORIES_ABSENTES: CATEGORIES.filter(c => f.absentes[c]).join(', '),
      NB_FRIGOS: f.equip ? f.equip.frigos : '', NB_CAN_COOLERS: f.equip ? f.equip.canCoolers : '',
      MODE_FACING: modeFacing() === 'photo' ? 'PHOTO' : 'SAISIE',
      PREREMPLI_DEPUIS: f.prerempli ? f.prerempli.date : '', PREREMPLI_SOURCE: f.prerempli ? f.prerempli.source : '',
      PRIX_INCHANGES_PCT: repris.length ? Math.round(100 * inchanges.length / repris.length) : '',
      DEBUT: f.valeurs.DEBUT || '', FIN: f.valeurs.FIN || '',
      // Supervision : durée de saisie, écart GPS avec le magasin, prix signalés
      DUREE_MIN: f.valeurs.DEBUT && f.valeurs.FIN ? Math.max(0, Math.round((new Date(f.valeurs.FIN) - new Date(f.valeurs.DEBUT)) / 60000)) : '',
      DISTANCE_MAGASIN_M: ecartGps(f) ?? '',
      ALERTE_GPS: ecartGps(f) === null ? '' : ecartGps(f) > SEUIL_GPS_M ? 'OUI' : 'NON',
      NB_PRIX_HORS_FOURCHETTE: lignes.filter(([id, l]) => !f.absentes[parId[id].CATEGORIE] && horsFourchette(id, l, parId[id])).length,
    };
    // Facing total par segment (base de la part de linéaire) : saisi à la main par l'agent ; 0 si la catégorie est absente
    for (const s of Recensement.SEGMENTS) {
      const v = (f.totaux || {})[s.nom];
      visite['FACING_TOTAL ' + s.nom] = !CATEGORIES.includes(s.cat) ? '' : f.absentes[s.cat] ? 0 : vide(v) ? '' : Number(v);
    }
    // Analyse IA : ce que l'IA a proposé, à côté de ce que le merchandiser a validé (mesure de fiabilité, apprentissage du futur moteur)
    const avecIA = Object.values(f.ia || {}).some(a => a.statut === 'ok');
    const iaParCat = {};
    if (avecIA) {
      for (const c of CATEGORIES) iaParCat[c] = agregerIA(f, c);
      visite.IA_PHOTOS_ANALYSEES = Object.values(iaParCat).reduce((t, g) => t + g.ok, 0);
      visite.IA_REJETES = Object.keys(f.iaRejets || {}).join(' ');
    }
    const releves = lignes.filter(([id]) => !f.absentes[parId[id].CATEGORIE]).map(([id, l]) => {
      const p = parId[id];
      const hors = horsFourchette(id, l, p);
      const g = iaParCat[p.CATEGORIE], s = g && g.agg[id];
      const ia = !avecIA ? {} : !g || !g.ok ? { IA_DETECTE: '', IA_CONFIANCE: '', FACING_IA: '', PRIX_IA: '' }
        : { IA_DETECTE: s ? 'OUI' : 'NON', IA_CONFIANCE: s ? s.confiance : '', FACING_IA: s ? s.facing : '', PRIX_IA: s && s.prix ? s.prix : '' };
      // Format allégé (11 colonnes) : magasin, merchandiser, marque, format… se retrouvent dans les onglets
      // Visites (_id_visite) et Catalogue (REF_ID). Le volume de la feuille est divisé par deux.
      return Object.assign({
        _id_visite: f.id, DATE: f.valeurs.DATE, MAGASIN_CODE: f.valeurs.MAGASIN, REF_ID: id, SEGMENT_FACING: Recensement.segmentFacing(p),
        PRESENT: l.present === true ? 'OUI' : 'NON', PRIX: l.present === true ? l.prix : '',
        PRIX_REPRIS: l.present !== true || vide(l.prix) ? '' : l.repris ? (String(l.prix) === String(l.repris.prix) ? 'INCHANGE' : 'MODIFIE') : 'NOUVEAU',
        PRIX_ALERTE: hors ? `HORS FOURCHETTE ${hors.min}-${hors.max}` : '',
        // FACING = facing rayon saisi par l'agent ; FACING_REPRIS = comparaison avec la dernière visite (préremplissage)
        FACING: l.present === true ? l.facing : '',
        FACING_REPRIS: l.present !== true || vide(l.facing) ? '' : l.repris && !vide(l.repris.facing) ? (String(l.facing) === String(l.repris.facing) ? 'INCHANGE' : 'MODIFIE') : 'NOUVEAU',
      }, ia);
    });
    return { visite, releves };
  }

  // Photos d'équipements utiles : seulement pour les appareils déclarés (FRIGO 1 AVANT, FRIGO 1 APRES…)
  function equipCles(f) {
    const cles = [];
    for (const q of EQUIPEMENTS) for (let k = 1; k <= (Number(f.equip[q.cle]) || 0); k++) for (const mo of MOMENTS) cles.push(`${q.nom} ${k} ${mo}`);
    return cles;
  }

  // Numéro du module dans son emplacement : FRIGO 1, FRIGO 2, RAYON PRINCIPAL 1…
  function numeroModule(f, c, i) {
    const e = empDe(f, c, i);
    let n = 0;
    for (let k = 0; k <= i; k++) if (empDe(f, c, k) === e) n++;
    return n;
  }

  // Total des facings comptés par l'IA sur une photo (vide si la photo n'a pas été analysée)
  function facingsIA(f, mt) {
    const a = mt && mt.uid && (f.ia || {})[mt.uid];
    return a && a.statut === 'ok' ? a.produits.reduce((t, x) => t + (x.facing || 0), 0) : '';
  }

  async function nbAEnvoyer() { return (await DB.tout()).filter(f => f.form === FORM && f.statut === 'finalisee').length; }

  async function envoyer(r) {
    await chargerReferentiels();
    const cat = await Recensement.catalogue();
    let ok = 0, erreur = null;   // une fiche refusée n'empêche pas l'envoi des suivantes
    for (const f of (await DB.tout()).filter(x => x.form === FORM && x.statut === 'finalisee')) {
      try {
        const m = magasin(f.valeurs.MAGASIN) || { nom: '' };
        f.equip = f.equip || { frigos: '', canCoolers: '', photos: {}, liens: {} };
        // 1. Photos une par une (évite une requête trop lourde ; reprise possible après coupure)
        for (const c of Object.keys(f.photos)) {
          f.liens[c] = f.liens[c] || [];
          for (let i = 0; i < f.photos[c].length; i++) {
            if (f.liens[c][i] || !f.photos[c][i]) continue;
            const j = await appelServeur(r.url, { action: 'photoVeille', jeton: r.jeton, id: f.id, date: f.valeurs.DATE, magasin: m.nom, categorie: c,
              emplacement: empDe(f, c, i), n: numeroModule(f, c, i), data: f.photos[c][i] });
            if (!j.ok) throw new Error(j.erreur || 'photo refusée');
            f.liens[c][i] = j.lien;
            await DB.mettre(f);
          }
        }
        for (const cle of equipCles(f)) {
          if (f.equip.liens[cle] || !f.equip.photos[cle]) continue;
          const [, nom, k, moment] = cle.match(/^(.*) (\d+) (AVANT|APRES)$/);
          const j = await appelServeur(r.url, { action: 'photoVeille', jeton: r.jeton, id: f.id, date: f.valeurs.DATE, magasin: m.nom, categorie: 'EQUIPEMENTS',
            emplacement: `${nom} ${k}`, n: moment, data: f.equip.photos[cle] });
          if (!j.ok) throw new Error(j.erreur || 'photo refusée');
          f.equip.liens[cle] = j.lien;
          await DB.mettre(f);
        }
        for (const x of f.inconnus) {
          if (x.lien || !x.photo) continue;
          const j = await appelServeur(r.url, { action: 'photoVeille', jeton: r.jeton, id: f.id, date: f.valeurs.DATE, magasin: m.nom, categorie: x.categorie, n: 'hors-catalogue', data: x.photo });
          if (!j.ok) throw new Error(j.erreur || 'photo refusée');
          x.lien = j.lien;
          await DB.mettre(f);
        }
        // 2. La visite et ses relevés
        const { visite, releves } = lignesExport(f, cat);
        const photos = [];
        for (const c in f.liens) f.liens[c].forEach((lien, i) => {
          if (!lien) return;
          const e = empDe(f, c, i);
          const mt = metaDe(f, c, i);
          photos.push({ _id_visite: f.id, DATE: f.valeurs.DATE, MAGASIN: m.nom, CATEGORIE: c, EMPLACEMENT: e, MODULE: numeroModule(f, c, i), MOMENT: '',
            COMPTE_FACING_TOTAL: e === EMPLACEMENT_PRINCIPAL ? 'OUI' : 'NON',
            // Bande déjà comptée sur la photo précédente : ne pas y recompter les produits (centre dans la bande)
            PRISE: mt.prise === 'guidee' ? 'GUIDEE' : 'LIBRE', RECOUVREMENT_COTE: { droite: 'GAUCHE', bas: 'HAUT' }[mt.direction] || '',
            RECOUVREMENT_PCT: mt.recouvrement ? Math.round(mt.recouvrement * 100) : 0,
            LIEN: lien, FACINGS_CALCULES: facingsIA(f, mt) });
        });
        for (const cle of equipCles(f)) {
          const lien = f.equip.liens[cle];
          if (!lien) continue;
          const [, nom, k, moment] = cle.match(/^(.*) (\d+) (AVANT|APRES)$/);
          photos.push({ _id_visite: f.id, DATE: f.valeurs.DATE, MAGASIN: m.nom, CATEGORIE: 'EQUIPEMENTS', EMPLACEMENT: nom, MODULE: Number(k), MOMENT: moment,
            COMPTE_FACING_TOTAL: 'NON', LIEN: lien, FACINGS_CALCULES: '' });
        }
        const inconnus = f.inconnus.map(x => ({ _id: x.id, DATE: f.valeurs.DATE, APPAREIL: f.appareil, CATEGORIE: x.categorie, NOM_PROPOSE: x.description,
          PHOTO: x.lien || '', ORIGINE: 'VEILLE ' + m.nom, PRIX_RELEVE: x.prix }));
        const j = await appelServeur(r.url, { action: 'visite', jeton: r.jeton, visite, releves, photos, inconnus });
        if (!j.ok) throw new Error(j.erreur || 'visite refusée');
        f.statut = 'envoyee'; f.envoyeLe = maintenant();
        f.photos = {}; f.equip.photos = {}; f.inconnus.forEach(x => { x.photo = null; });   // photos libérées : elles sont sur le Drive
        await DB.mettre(f);
        ok++;
      } catch (e) { erreur = erreur || e; }
    }
    if (erreur) { erreur.envoyees = ok; throw erreur; }
    return ok;
  }

  return { FORM, TITRE, carte, resume, ouvrir, nouvelle, nbAEnvoyer, envoyer, telechargerHistorique, lignesExport, depuisKobo, derniereVisite,
    telechargerReferentiels, initialiserReferentiels, chargerReferentiels, merchandisers, nomMerch, fourchette, horsFourchette,
    ARCHIVE, _etat: () => V, _problemes: () => problemes(), _gammes: c => gammesAConfirmer(c) };
})();
window.Veille = Veille;
