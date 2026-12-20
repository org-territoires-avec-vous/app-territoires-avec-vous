// Compression d’une photo dans le navigateur avant l’envoi (BT-05, T11).
// Une photo de téléphone (8 Mo) part à moins de 1 Mo : redimensionnée (1600 px
// au plus grand côté), réencodée en WebP (JPEG si le navigateur ne sait pas),
// qualité puis dimensions réduites jusqu’à passer sous la limite.
// Le réencodage retire aussi les métadonnées (dont la position GPS).

async function encoder(source, largeur, hauteur, type, qualite) {
  const toile = document.createElement('canvas');
  toile.width = largeur;
  toile.height = hauteur;
  toile.getContext('2d').drawImage(source, 0, 0, largeur, hauteur);
  return new Promise((resolve) => { toile.toBlob(resolve, type, qualite); });
}

export async function compresser(fichier, { maxOctets = 1_000_000, maxCote = 1600 } = {}) {
  const image = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  try {
    let echelle = Math.min(1, maxCote / Math.max(image.width, image.height));
    // WebP s’il est produit pour de vrai (un navigateur qui ne sait pas rend du PNG).
    const essai = await encoder(image, 1, 1, 'image/webp', 0.8);
    const type = essai?.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    for (let tour = 0; tour < 8; tour += 1) {
      const l = Math.max(1, Math.round(image.width * echelle));
      const h = Math.max(1, Math.round(image.height * echelle));
      for (const qualite of [0.82, 0.7, 0.55]) {
        const blob = await encoder(image, l, h, type, qualite);
        if (blob && blob.size <= maxOctets) return blob;
      }
      echelle *= 0.75;
    }
    throw new Error('photo impossible à réduire sous la taille maximale');
  } finally {
    image.close();
  }
}

// Envoi complet depuis la console : demande, envoi direct au stockage, confirmation.
// `options` : celles de compresser (la photo de fond du bureau garde 2 400 px).
// `espace` : « fichiers » (la commune) ou « territoire/fichiers » (l’intercommunalité).
export async function envoyerPhoto(base, fichier, usage, texteAlt = null, options = undefined, espace = 'fichiers') {
  return envoyerFichier(base, await compresser(fichier, options), usage, texteAlt, espace);
}

// Même chemin sans compression (vidéo MP4 : envoyée telle quelle, décision 0041).
export async function envoyerFichier(base, blob, usage, texteAlt = null, espace = 'fichiers') {
  const json = (r) => r.json().then((corps) => { if (!r.ok) throw new Error(corps.erreur ?? `HTTP ${r.status}`); return corps; });
  const poster = (chemin, corps) => fetch(base + chemin, {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps),
  }).then(json);
  const d = await poster(`api/admin/${espace}/envoi`, { usage, type: blob.type, taille: blob.size });
  const put = await fetch(d.url, { method: 'PUT', headers: d.en_tetes, body: blob });
  if (!put.ok) throw new Error(`envoi refusé par le stockage (HTTP ${put.status})`);
  return poster(`api/admin/${espace}/confirmer`, { cle: d.cle, texte_alt: texteAlt });
}

// Icône d’installation de la commune (décision 0048) : PNG carré 512 px, fond
// blanc, logo centré dans les 60 % du milieu (zone sûre d’une icône « maskable »
// que le téléphone découpe en cercle ou en carré arrondi).
export async function iconeDepuis(fichier, cote = 512) {
  const image = await createImageBitmap(fichier);
  try {
    const toile = document.createElement('canvas');
    toile.width = cote; toile.height = cote;
    const ctx = toile.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cote, cote);
    const echelle = (cote * 0.6) / Math.max(image.width, image.height);
    const l = image.width * echelle; const h = image.height * echelle;
    ctx.drawImage(image, (cote - l) / 2, (cote - h) / 2, l, h);
    return await new Promise((resolve) => { toile.toBlob(resolve, 'image/png'); });
  } finally {
    image.close();
  }
}

// Vignette d’un portrait d’élu (T32, comme MAT, ADR-0041) : carré de 360 px pris
// en haut de la photo (là où est le visage), en WebP (JPEG à défaut). La grille
// charge la vignette ; le portrait ne l’est qu’à l’ouverture d’une fiche.
export async function vignetteDepuis(fichier, cote = 360) {
  const image = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  try {
    const c = Math.min(image.width, image.height);
    const toile = document.createElement('canvas');
    toile.width = cote; toile.height = cote;
    toile.getContext('2d').drawImage(image, (image.width - c) / 2, 0, c, c, 0, 0, cote, cote);
    const enBlob = (type) => new Promise((resolve) => { toile.toBlob(resolve, type, 0.82); });
    const webp = await enBlob('image/webp');
    return webp?.type === 'image/webp' ? webp : enBlob('image/jpeg');
  } finally {
    image.close();
  }
}
