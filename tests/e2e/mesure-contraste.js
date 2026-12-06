// Mesure du « ton sur ton » sur le RENDU (leçon MAT, contraste-global.spec.js) :
//   • texte : contraste ≥ 4,5:1 (≥ 3:1 en grand texte) contre le fond réellement
//     peint derrière lui (fonds semi-transparents compositionnés, jamais pris
//     tels quels : un rgba(255,255,255,.72) n’est pas du blanc) ;
//   • champs et listes : RGAA 3.3 / WCAG 1.4.11, leur forme se distingue de ce
//     qui l’entoure à 3:1 — par leur fond OU leur bordure ;
//   • boutons : leur texte est mesuré ; leur forme se distingue à 1,5:1 au moins
//     (garde-fou « ton sur ton » : un bouton blanc sans bordure sur blanc échoue).
// Un fond en dégradé ou en image ne se mesure pas ici : l’élément est compté
// « non mesuré » et listé, jamais déclaré conforme en silence.
export async function mesurerTonSurTon(page, racine = 'body') {
  return page.evaluate((sel) => {
    const rgba = (s) => {
      // color-mix() se calcule en « color(srgb r g b / a) », composantes de 0 à 1.
      const k = /color\(srgb ([^)]+)\)/.exec(s ?? '');
      if (k) { const [r, g, b, a = 1] = k[1].split(/[ /]+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a }; }
      const m = /rgba?\(([^)]+)\)/.exec(s ?? '');
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const sur = (h, b) => ({ r: h.r * h.a + b.r * (1 - h.a), g: h.g * h.a + b.g * (1 - h.a), b: h.b * h.a + b.b * (1 - h.a), a: 1 });
    const lum = (c) => {
      const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    // Couleurs d’un dégradé (ses arrêts) : on mesure le PIRE cas, partout où le
    // texte peut tomber (leçon MAT : #38bdf8 échouait quand #2563eb passait).
    const arrets = (img) => [...img.matchAll(/color\(srgb [^)]+\)|rgba?\([^)]+\)/g)].map((m) => rgba(m[0])).filter(Boolean);
    // Fonds possibles DERRIÈRE un élément (ses ancêtres, et lui-même si `inclure`) :
    // une liste (plusieurs si un dégradé s’en mêle), ou null pour une image.
    const fondDe = (el, inclure) => {
      const couches = [];
      for (let e = inclure ? el : el.parentElement; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (cs.backgroundImage !== 'none') {
          if (/url\(/.test(cs.backgroundImage)) return null;
          const a = arrets(cs.backgroundImage);
          if (!a.length) return null;
          couches.push(a);
          if (a.every((c) => c.a >= 1)) break;
          continue;
        }
        const c = rgba(cs.backgroundColor);
        if (c && c.a > 0) { couches.push([c]); if (c.a >= 1) break; }
      }
      let fonds = [{ r: 255, g: 255, b: 255, a: 1 }];
      for (const couche of couches.reverse()) fonds = couche.flatMap((c) => fonds.map((f) => sur(c, f)));
      return fonds;
    };
    const pire = (couleur, fonds) => Math.min(...fonds.map((f) => ratio(sur(couleur, f), f)));
    const visible = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
    const nom = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${e.className && typeof e.className === 'string' ? `.${e.className.trim().split(/\s+/).join('.')}` : ''} « ${(e.innerText || e.value || e.getAttribute('aria-label') || '').trim().slice(0, 40)} »`;
    const r = { texte: [], commandes: [], non_mesures: [] };
    const zone = document.querySelector(sel) ?? document.body;

    // Texte : chaque élément qui porte directement du texte.
    for (const e of zone.querySelectorAll('*')) {
      if (!visible(e) || ['SCRIPT', 'STYLE', 'OPTION'].includes(e.tagName)) continue;
      const propre = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();
      if (!propre) continue;
      // Un pictogramme emoji se peint dans ses propres couleurs : `color` ne s’y applique pas.
      if (/^[\p{Extended_Pictographic}\p{Emoji_Component}\uFE0F\u200D\s]+$/u.test(propre)) continue;
      const cs = getComputedStyle(e);
      const fonds = fondDe(e, true);
      if (!fonds) { r.non_mesures.push(nom(e)); continue; }
      const taille = parseFloat(cs.fontSize); const gras = Number(cs.fontWeight) >= 700;
      const seuil = taille >= 24 || (gras && taille >= 18.66) ? 3 : 4.5;
      const x = pire(rgba(cs.color), fonds);
      if (x < seuil) r.texte.push(`${nom(e)} : ${x.toFixed(2)}:1`);
    }
    // Commandes : leur forme se voit (fond ou bordure à 3:1 contre ce qui les entoure).
    for (const e of zone.querySelectorAll('button, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), select, textarea')) {
      // Désactivée : exemptée (WCAG 1.4.11) ; son texte reste mesuré plus haut.
      if (!visible(e) || e.disabled) continue;
      const cs = getComputedStyle(e);
      const derriere = fondDe(e, false);
      const propres = fondDe(e, true);
      if (!derriere || !propres) { r.non_mesures.push(nom(e)); continue; }
      // Pire cas : la teinte de la commande la plus proche de ce qui l’entoure.
      const parFond = Math.min(...propres.flatMap((p) => derriere.map((d) => ratio(p, d))));
      const bordure = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none'
        ? pire(rgba(cs.borderTopColor), derriere) : 0;
      const forme = Math.max(parFond, bordure);
      if (e.tagName === 'BUTTON') {
        // Bouton : son texte l’identifie (WCAG 1.4.11 n’exige alors pas de contour) et ce texte
        // est mesuré plus haut. Bouton nu (lien d’action) ou d’un seul signe (✕) : le signe EST la
        // commande. Sinon, garde-fou « ton sur ton » : sa forme se distingue à 1,5:1 au moins.
        // « Nu » = SANS fond déclaré (transparent) ni bordure : un bouton-texte voulu, comme un onglet.
        // Un fond déclaré identique à ce qui l’entoure, lui, est le blanc sur blanc à refuser.
        const texte = (e.innerText || '').trim();
        const sansFond = (rgba(cs.backgroundColor)?.a ?? 0) === 0 && cs.backgroundImage === 'none';
        if ((sansFond && bordure === 0) || [...texte].length <= 2) continue;
        if (forme < 1.5) r.commandes.push(`${nom(e)} : fond ${parFond.toFixed(2)}:1, bordure ${bordure.toFixed(2)}:1 (ton sur ton)`);
        continue;
      }
      // Champ, liste : rien d’autre que sa forme ne le montre — 3:1 (RGAA 3.3).
      if (forme < 3) r.commandes.push(`${nom(e)} : fond ${parFond.toFixed(2)}:1, bordure ${bordure.toFixed(2)}:1`);
    }
    return r;
  }, racine);
}
