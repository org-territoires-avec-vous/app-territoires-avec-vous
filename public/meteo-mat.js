// Fenêtre météo, reprise À L’IDENTIQUE de MAT (js/mat-widgets.js, licence MIT,
// Commune de Mézières-lez-Cléry) — décision 0043. Seules différences : les
// données viennent de /api/meteo (au point de la mairie de la commune), et la
// zone de vigilance est celle du département de la commune (plus « Loiret »).
// Rien d’inventé : une mesure absente s’écrit « – », jamais 0.
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let ZONE = { libelle: 'Département', sur: 'le département' };
let VIGILANCE_CONNUE = false;

// ── Météo ─────────────────────────────────────────────────
const METEO_ICONS = {0:'☀️',1:'🌤️',2:'⛅',3:'☁️',45:'🌫️',48:'🌫️',51:'🌦️',53:'🌦️',55:'🌧️',61:'🌧️',63:'🌧️',65:'🌧️',71:'❄️',73:'❄️',75:'❄️',80:'🌦️',81:'🌧️',82:'⛈️',95:'⛈️',99:'⛈️'};
const METEO_DESC  = {0:'Ciel dégagé',1:'Principalement dégagé',2:'Partiellement nuageux',3:'Couvert',45:'Brouillard',48:'Brouillard givrant',51:'Bruine légère',53:'Bruine modérée',55:'Bruine dense',61:'Pluie légère',63:'Pluie modérée',65:'Pluie forte',71:'Neige légère',73:'Neige modérée',75:'Neige forte',80:'Averses légères',81:'Averses modérées',82:'Averses violentes',95:'Orage',99:'Orage fort'};
const METEO_ALERT_COLORS = {1:'vert',2:'jaune',3:'orange',4:'rouge'};
// Mois en toutes lettres, pour nommer la normale affichée (« Normale de juillet »).
const METEO_MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];

// « de juillet », mais « d'avril », « d'août », « d'octobre » : l'élision est
// obligatoire devant une voyelle. Un simple 'de ' + mois écrivait « Normale de
// août » trois mois par an.
function meteoMoisPrefixe(moisNum) {
  var nom = METEO_MOIS[Number(moisNum) - 1] || '';
  if (!nom) return '';
  return (/^[aeiouyâàéèêîôû]/i.test(nom) ? 'd\'' : 'de ') + nom;
}
const METEO_ALERT_ICONS = {1:'✅',2:'🟡',3:'🟠',4:'🔴'};

function meteoHasAlert(vigilance) {
  return !!(vigilance && Number(vigilance.level || 0) >= 2);
}

function meteoFormatAlertDate(iso, withYear) {
  if (!iso) return 'à préciser';
  var d = new Date(iso);
  if (isNaN(d.getTime())) return 'à préciser';
  return d.toLocaleString('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: withYear ? 'numeric' : undefined,
    hour: '2-digit',
    minute: '2-digit'
  }).replace(',', ' ·');
}

function meteoAlertSummary(vigilance) {
  if (vigilance && vigilance.main_text) return vigilance.main_text;
  if (meteoHasAlert(vigilance)) {
    var statusLabel = vigilance.upcoming ? 'prévue' : 'en cours';
    return 'Vigilance ' + (vigilance.color_label || METEO_ALERT_COLORS[Number(vigilance.level || 0)] || 'météo') + ' ' + statusLabel + ' sur ' + ZONE.sur + '.';
  }
  return 'Situation météo normale sur la commune.';
}

function meteoPhenomenonIcon(vigilance) {
  var id = Number((vigilance || {}).phenomenon_id || 0);
  if (id === 1) return '💨';
  if (id === 2 || id === 4 || id === 9) return '🌊';
  if (id === 3) return '⛈️';
  if (id === 5) return '❄️';
  if (id === 6) return '🥵';
  if (id === 7) return '🥶';
  return METEO_ALERT_ICONS[Number((vigilance || {}).level || 1)] || '⚠️';
}

// Échelle UV de l'OMS, reprise par Météo-France : 1-2 faible, 3-5 modéré,
// 6-7 fort, 8-10 très fort, 11 et plus extrême. Le palier 8 est le même que
// celui des « Prochains risques » et du conseil du jour — une valeur, une
// seule lecture dans toute l'application.
function meteoUvLevel(uv) {
  if (uv == null || isNaN(Number(uv))) return null;
  var v = Number(uv);
  if (v < 3) return { cls: 'uv-1', label: 'faible' };
  if (v < 6) return { cls: 'uv-2', label: 'modéré' };
  if (v < 8) return { cls: 'uv-3', label: 'fort' };
  if (v < 11) return { cls: 'uv-4', label: 'très fort' };
  return { cls: 'uv-5', label: 'extrême' };
}

function meteoUvChip(uv) {
  var lvl = meteoUvLevel(uv);
  if (!lvl) return '<span class="meteo-uv-chip uv-0">UV –</span>';
  var val = Number(uv).toFixed(1);
  return '<span class="meteo-uv-chip ' + lvl.cls + '" aria-label="' + esc('Indice UV ' + val + ', ' + lvl.label) + '">UV ' + val + '</span>';
}

// Durée lisible (« 45 min », « 8 h 30 », « 2 j 4 h ») — pour le compte à rebours
// d'une vigilance. C'est la seule information que l'habitant ne peut pas lire
// lui-même sur les deux dates affichées.
function meteoHumanDelay(ms) {
  var mins = Math.max(0, Math.round(ms / 60000));
  if (mins < 60) return mins + ' min';
  var h = Math.floor(mins / 60);
  var m = mins % 60;
  if (h < 24) return h + ' h' + (m ? ' ' + String(m).padStart(2, '0') : '');
  var d = Math.floor(h / 24);
  var rh = h % 24;
  return d + ' j' + (rh ? ' ' + rh + ' h' : '');
}

// Avancement d'une vigilance : { label, progress }.
// `progress` vaut null quand les dates ne permettent pas de situer l'instant
// présent — la frise est alors omise plutôt que dessinée au hasard.
function meteoAlertProgress(vigilance, nowDate) {
  var v = vigilance || {};
  var now = (nowDate || new Date()).getTime();
  var startMs = v.start ? new Date(v.start).getTime() : NaN;
  var endMs = v.end ? new Date(v.end).getTime() : NaN;
  if (isNaN(startMs) && isNaN(endMs)) return { label: '', progress: null };

  if (!isNaN(startMs) && now < startMs) {
    return { label: '⏳ Débute dans ' + meteoHumanDelay(startMs - now), progress: 0 };
  }
  if (!isNaN(endMs) && now < endMs) {
    var pct = (!isNaN(startMs) && endMs > startMs)
      ? Math.max(0, Math.min(100, ((now - startMs) / (endMs - startMs)) * 100))
      : null;
    return { label: '⏳ Se termine dans ' + meteoHumanDelay(endMs - now), progress: pct };
  }
  // Fin dépassée : Météo-France n'a pas encore levé la vigilance côté API.
  return { label: '⏳ Fin annoncée passée — en attente de mise à jour', progress: 100 };
}

function meteoFindClosestHourlyIndex(times, targetDate) {
  if (!times || !times.length || !targetDate) return -1;
  var targetMs = targetDate.getTime();
  var bestIdx = -1;
  var bestDiff = Infinity;
  for (var i = 0; i < times.length; i++) {
    var dt = new Date(times[i]);
    var ms = dt.getTime();
    if (isNaN(ms)) continue;
    var diff = Math.abs(ms - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function meteoFindFirstFutureIndex(times, nowDate) {
  if (!times || !times.length) return -1;
  var nowMs = nowDate.getTime();
  for (var i = 0; i < times.length; i++) {
    var ms = new Date(times[i]).getTime();
    if (!isNaN(ms) && ms >= nowMs - 30 * 60000) return i;
  }
  return meteoFindClosestHourlyIndex(times, nowDate);
}

// ── Indice du jour dans les tableaux `daily` ────────────────
// ⚠️ PIÈGE : le backend interroge Open-Meteo avec `past_days=1`
// (chatbot-mairie-mezieres/lib/meteo.js), donc `daily[0]` est **HIER** et
// `daily[1]` aujourd'hui. Lire l'indice 0 en croyant lire aujourd'hui a
// produit un bug d'un jour (voir ADR-0007).
// On ne code pas ce décalage en dur : on cherche la date du jour — calculée
// à Paris, pas dans le fuseau du téléphone — dans `daily.time`. Le code reste
// juste si le backend change un jour ses paramètres.
function meteoParisDateKey(dateObj) {
  try {
    // en-CA formate en YYYY-MM-DD, directement comparable à daily.time
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(dateObj || new Date());
  } catch (e) {
    var d = dateObj || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
}

// Renvoie l'indice d'aujourd'hui dans daily.time, ou -1 si introuvable
// (données périmées, réponse partielle…). Les appelants doivent traiter -1
// comme « je ne sais pas » plutôt que de retomber sur 0.
function meteoTodayIndex(daily, nowDate) {
  var times = (daily && daily.time) || [];
  if (!times.length) return -1;
  var today = meteoParisDateKey(nowDate);
  for (var i = 0; i < times.length; i++) {
    if (String(times[i] || '').slice(0, 10) === today) return i;
  }
  return -1;
}

// Minutes écoulées depuis minuit, heure de Paris — pour comparer une heure
// locale d'Open-Meteo (« 2026-07-29T06:32 ») sans dépendre du fuseau du
// téléphone (un habitant en vacances à l'étranger verrait sinon la mauvaise
// phase du jour).
function meteoParisNowMinutes(dateObj) {
  try {
    var parts = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(dateObj || new Date());
    var get = function (type) { var p = parts.find(function (x) { return x.type === type; }); return p ? Number(p.value) : 0; };
    return get('hour') * 60 + get('minute');
  } catch (e) {
    var d = dateObj || new Date();
    return d.getHours() * 60 + d.getMinutes();
  }
}

// « 2026-07-29T06:32 » → 392 (minutes depuis minuit), ou null
function meteoIsoToMinutes(iso) {
  var m = String(iso || '').match(/T(\d{2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function meteoDir(deg) {
  if (deg == null || isNaN(Number(deg))) return '';
  var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return dirs[Math.round((Number(deg) || 0) / 45) % 8];
}

function meteoTrend(valNow, valBefore, seuilFort, seuilMod) {
  if (valBefore == null || valNow == null || isNaN(Number(valBefore)) || isNaN(Number(valNow))) {
    return { ico:'', lbl:'', col:'var(--muted)' };
  }
  var diff = Number(valNow) - Number(valBefore);
  var absDiff = Math.abs(diff);
  if (absDiff < seuilMod * 0.3) return { ico:'➡', lbl:'Stable', col:'#6b7280' };
  if (diff > 0) {
    if (absDiff >= seuilFort) return { ico:'⬆', lbl:'Hausse importante', col:'#dc2626' };
    return { ico:'↗', lbl:'Hausse modérée', col:'#f59e0b' };
  }
  if (absDiff >= seuilFort) return { ico:'⬇', lbl:'Baisse forte', col:'#2563eb' };
  return { ico:'↘', lbl:'Baisse modérée', col:'#60a5fa' };
}

function meteoTrendBadge(trend) {
  if (!trend || !trend.ico) return '';
  return ' <span class="meteo-trend-inline" style="color:' + trend.col + '" title="' + esc(trend.lbl || '') + '">' + trend.ico + '</span>';
}

function meteoBuildHourlyTimeline(hourly, nowDate) {
  var times = (hourly || {}).time || [];
  var start = meteoFindFirstFutureIndex(times, nowDate);
  if (start === -1) return '';
  var slice = [];
  for (var i = start; i < Math.min(start + 12, times.length); i++) {
    var dt = new Date(times[i]);
    if (isNaN(dt.getTime())) continue;
    var mmVal = Number(((((hourly || {}).precipitation || [])[i] || 0)));
    var tempVal = ((hourly || {}).temperature_2m || [])[i];
    slice.push({
      hour: dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h'),
      // Température absente : « – », jamais 0 °C (ADR-0018).
      temp: tempVal != null ? Math.round(tempVal) + '°' : '–',
      prob: Math.round(((hourly || {}).precipitation_probability || [])[i] || 0),
      mm: mmVal,
      wind: Math.round((((hourly || {}).wind_speed_10m || [])[i] || 0)),
      windDir: meteoDir((((hourly || {}).wind_direction_10m || [])[i])),
      windDeg: (((hourly || {}).wind_direction_10m || [])[i] || 0),
      code: ((hourly || {}).weather_code || [])[i]
    });
  }
  if (!slice.length) return '';
  var maxMm = 0;
  slice.forEach(function(item){ maxMm = Math.max(maxMm, Number(item.mm || 0)); });
  if (maxMm <= 0) maxMm = 1;

  return '<div class="meteo-card meteo-hourly-card">'
    + '<h3 class="meteo-card-kicker">🕒 Prochaines 12 heures</h3>'
    // tabindex + nom accessible : sous Chrome, un conteneur défilant sans
    // tabindex est hors d'atteinte au clavier (ADR-0016).
    + '<div class="meteo-hourly-track" tabindex="0" role="group" aria-label="Prévisions heure par heure, liste défilante">'
    + slice.map(function(item){
        var barH = Math.max(5, Math.round((Number(item.mm || 0) / maxMm) * 30));
        return '<div class="meteo-hour-col">'
          + '<div class="meteo-hour-time">' + esc(item.hour) + '</div>'
          + '<div class="meteo-hour-icon">' + (item.code != null ? (METEO_ICONS[item.code] || '🌡️') : '❔') + '</div>'
          + '<div class="meteo-hour-temp">' + esc(item.temp) + '</div>'
          + '<div class="meteo-hour-rain-wrap"><div class="meteo-hour-rain-bar" style="height:' + barH + 'px"></div></div>'
          + '<div class="meteo-hour-rain">' + item.prob + '%</div>'
          + '<div class="meteo-hour-mm">' + (item.mm > 0 ? item.mm.toFixed(1) + ' mm' : '—') + '</div>'
          + '<div class="meteo-hour-wind"><span style="display:inline-block;transform:rotate(' + (item.windDeg + 90) + 'deg)">➜</span> ' + item.wind + (item.windDir ? ' ' + item.windDir : '') + '</div>'
          + '</div>';
      }).join('')
    + '</div>'
    + '<div class="meteo-card-foot">Barres : pluie prévue · % : risque · mm : cumul estimé sur le créneau</div>'
    + '</div>';
}


function meteoGetMoonPhase(nowDate) {
  var lp = 2551443;
  var newMoon = new Date(Date.UTC(1970, 0, 7, 20, 35, 0));
  var phase = (((nowDate.getTime() - newMoon.getTime()) / 1000) % lp + lp) % lp;
  var ratio = phase / lp;
  var phases = [
    { limit: 0.03, icon: '🌑', label: 'Nouvelle lune' },
    { limit: 0.22, icon: '🌒', label: 'Premier croissant' },
    { limit: 0.28, icon: '🌓', label: 'Premier quartier' },
    { limit: 0.47, icon: '🌔', label: 'Lune gibbeuse croissante' },
    { limit: 0.53, icon: '🌕', label: 'Pleine lune' },
    { limit: 0.72, icon: '🌖', label: 'Lune gibbeuse décroissante' },
    { limit: 0.78, icon: '🌗', label: 'Dernier quartier' },
    { limit: 0.97, icon: '🌘', label: 'Dernier croissant' },
    { limit: 1.01, icon: '🌑', label: 'Nouvelle lune' }
  ];
  for (var i = 0; i < phases.length; i++) {
    if (ratio < phases[i].limit) return phases[i];
  }
  return phases[0];
}

function meteoBuildSunBlock(days, nowDate) {
  // daily[0] = hier (past_days=1) : on résout l'indice du jour courant.
  var dayIdx = meteoTodayIndex(days, nowDate);
  if (dayIdx < 0) return '';
  var sunriseIso = (days.sunrise || [])[dayIdx];
  var sunsetIso  = (days.sunset || [])[dayIdx];
  if (!sunriseIso || !sunsetIso) return '';

  var isoToMinutes = meteoIsoToMinutes;
  function minutesToLabel(mins) {
    if (mins == null || isNaN(mins)) return '—';
    var h = String(Math.floor(mins / 60)).padStart(2, '0');
    var m = String(mins % 60).padStart(2, '0');
    return h + 'h' + m;
  }
  var parisNowMinutes = meteoParisNowMinutes;

  var sunriseMins = isoToMinutes(sunriseIso);
  var sunsetMins = isoToMinutes(sunsetIso);
  if (sunriseMins == null || sunsetMins == null || sunsetMins <= sunriseMins) return '';

  var nowMins = parisNowMinutes(nowDate);
  var total = sunsetMins - sunriseMins;
  var progress = ((nowMins - sunriseMins) / total) * 100;
  progress = Math.max(0, Math.min(100, progress));
  var moon = meteoGetMoonPhase(nowDate);

  return '<div class="meteo-card meteo-sun-card">'
    + '<div class="meteo-sun-head">'
    + '<div><h3 class="meteo-card-kicker">☀️ Soleil</h3></div>'
    + '<div class="meteo-moon-chip" title="' + esc(moon.label) + '"><span>' + moon.icon + '</span>' + esc(moon.label) + '</div>'
    + '</div>'
    + '<div class="meteo-sun-row">'
    + '<div><div class="meteo-mini-label">Lever</div><div class="meteo-sun-time">' + esc(minutesToLabel(sunriseMins)) + '</div></div>'
    + '<div class="meteo-sun-progress"><div class="meteo-sun-progress-bar" style="width:' + progress + '%"></div><div class="meteo-sun-progress-dot" style="left:calc(' + progress + '% - 7px)"></div></div>'
    + '<div><div class="meteo-mini-label">Coucher</div><div class="meteo-sun-time">' + esc(minutesToLabel(sunsetMins)) + '</div></div>'
    + '</div>'
    + '</div>';
}

// Risques prévisionnels des 18 prochaines heures, sous forme d'items visuels
// { icon, label, when, value, pct, tone }.
//
// Deux garde-fous contre le bruit — c'est ce que les habitants reprochaient à
// la section « Prochains risques » :
//   1. une vigilance en cours dit déjà son risque : on ne le répète pas ici ;
//   2. l'indice UV ne remonte qu'à partir de 8 (« très fort », seuil des
//      conseils du jour). À 6, l'item s'affichait tous les jours de l'été sans
//      rien apprendre à personne.
function meteoBuildRiskItems(forecast, vigilance, nowDate) {
  var hourly = forecast.hourly || {};
  var daily = forecast.daily || {};
  var times = hourly.time || [];
  var start = meteoFindFirstFutureIndex(times, nowDate);
  var hasAlert = meteoHasAlert(vigilance);
  var phenom = Number((vigilance || {}).phenomenon_id || 0);
  var skipRain = hasAlert && (phenom === 2 || phenom === 3 || phenom === 4);
  var skipWind = hasAlert && (phenom === 1 || phenom === 3);

  var items = [];
  var bestRain = null, bestGust = null;
  for (var i = start; i !== -1 && i < Math.min(start + 18, times.length); i++) {
    var prob = Math.round((hourly.precipitation_probability || [])[i] || 0);
    var mm = Number((hourly.precipitation || [])[i] || 0);
    var gust = Math.round((hourly.wind_gusts_10m || [])[i] || 0);
    if (prob >= 40 || mm >= 0.3) {
      if (!bestRain || prob > bestRain.prob || mm > bestRain.mm) {
        bestRain = { idx: i, prob: prob, mm: mm };
      }
    }
    if (gust >= 35) {
      if (!bestGust || gust > bestGust.gust) bestGust = { idx: i, gust: gust };
    }
  }

  function heure(idx) {
    return new Date(times[idx]).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
  }

  if (bestRain && !skipRain) {
    items.push({
      icon: bestRain.prob >= 70 ? '🌧️' : '🌦️',
      label: 'Pluie',
      when: 'vers ' + heure(bestRain.idx),
      value: bestRain.prob + ' % de risque · ' + bestRain.mm.toFixed(1) + ' mm',
      pct: Math.max(6, Math.min(100, bestRain.prob)),
      tone: (bestRain.prob >= 80 || bestRain.mm >= 3) ? 'high' : (bestRain.prob >= 60 || bestRain.mm >= 1) ? 'mid' : 'low'
    });
  }
  if (bestGust && !skipWind) {
    items.push({
      icon: '💨',
      label: 'Rafales',
      when: 'vers ' + heure(bestGust.idx),
      value: bestGust.gust + ' km/h',
      // Jauge graduée sur 100 km/h : au-delà, le vent est déjà une vigilance.
      pct: Math.max(6, Math.min(100, bestGust.gust)),
      tone: bestGust.gust >= 80 ? 'high' : bestGust.gust >= 60 ? 'mid' : 'low'
    });
  }

  // ⚠️ daily[0] = HIER (past_days=1) — indexer par meteoTodayIndex, jamais en
  // dur. L'ancien code lisait daily[1] en l'annonçant « Demain » : il affichait
  // en fait l'UV du jour même.
  var dayIdx = meteoTodayIndex(daily, nowDate);
  if (dayIdx >= 0) {
    var uvs = daily.uv_index_max || [];
    var uvToday = Number(uvs[dayIdx]);
    var uvTomorrow = Number(uvs[dayIdx + 1]);
    // Avant 14 h, le pic UV du jour est encore devant l'habitant ; après, seul
    // le lendemain a du sens.
    var pick = (meteoParisNowMinutes(nowDate) < 14 * 60 && isFinite(uvToday) && uvToday >= 8)
      ? { uv: uvToday, when: "aujourd'hui" }
      : (isFinite(uvTomorrow) && uvTomorrow >= 8 ? { uv: uvTomorrow, when: 'demain' } : null);
    if (pick) {
      items.push({
        icon: '🧴',
        label: 'UV très fort',
        when: pick.when,
        value: 'Indice ' + pick.uv.toFixed(1) + ' — crème et ombre aux heures chaudes',
        pct: Math.max(6, Math.min(100, Math.round((pick.uv / 11) * 100))),
        tone: pick.uv >= 11 ? 'high' : 'mid'
      });
    }
  }

  return items;
}

function meteoRiskItemHtml(r) {
  return '<div class="meteo-risk-item tone-' + r.tone + '" role="group" aria-label="' + esc(r.label + ' ' + r.when + ' : ' + r.value) + '">'
    + '<span class="meteo-risk-ico" aria-hidden="true">' + r.icon + '</span>'
    + '<span class="meteo-risk-body">'
    + '<span class="meteo-risk-line"><span class="meteo-risk-label">' + esc(r.label) + '</span><span class="meteo-risk-when">' + esc(r.when) + '</span></span>'
    + '<span class="meteo-risk-gauge" aria-hidden="true"><span class="meteo-risk-gauge-fill" style="width:' + r.pct + '%"></span></span>'
    + '<span class="meteo-risk-value">' + esc(r.value) + '</span>'
    + '</span>'
    + '</div>';
}

// Conditions du moment. Ces mesures étaient toutes calculées par
// `loadMeteoDetail` — température, ressenti, humidité, pression, tendances sur
// trois heures — et aucune n'était affichée : sept variables mortes et un lot
// de règles CSS orphelines. Sur un écran de canicule, le **ressenti** est
// justement le chiffre que l'on cherche.
//
// ⚠️ Pas d'« écart aux normales » ici : les normales mensuelles étaient
// codées en dur dans `loadMeteoDetail`, sans source vérifiable. Afficher
// « +6° au-dessus des normales » sur cette base serait une donnée inventée
// (ADR-0018). À reprendre le jour où le backend servira des normales sourcées.
/* Écart à la normale du mois — rendu seulement si TOUT est là et sourcé.
   ────────────────────────────────────────────────────────────────────────
   ⚠️ La comparaison porte sur la MAXIMALE DU JOUR face à la normale des
   maximales. Comparer la température de l'instant à une moyenne mensuelle de
   maximales afficherait « bien en dessous des normales » tous les matins, et
   « au-dessus » tous les après-midis d'été : deux affirmations fausses tirées
   de chiffres justes. C'est l'ancienne version qui faisait cela (ADR-0022).

   Le mois est lu sur le JOUR comparé (`daily.time[dayIdx]`) et non sur l'heure
   du navigateur : le 1er du mois, les deux ne disent pas la même chose.

   Les normales viennent du backend avec leur provenance (`lib/normales.js`) ;
   sans elles, cette ligne n'existe pas — l'app n'invente aucune normale. */
function meteoBuildNormLine(daily, normales, nowDate) {
  if (!normales || !Array.isArray(normales.mois) || !normales.mois.length) return '';
  if (!daily || !daily.temperature_2m_max) return '';

  var dayIdx = meteoTodayIndex(daily, nowDate);   // daily[0] = HIER (ADR-0007)
  if (dayIdx < 0) return '';

  var brut = daily.temperature_2m_max[dayIdx];
  if (brut == null) return '';                    // « – » ailleurs, rien ici : c'est un complément
  var tmaxJour = Number(brut);
  if (!isFinite(tmaxJour)) return '';

  var jour = String((daily.time && daily.time[dayIdx]) || '');
  var m = /^\d{4}-(\d{2})-\d{2}/.exec(jour);
  if (!m) return '';
  var moisNum = Number(m[1]);

  var norme = null;
  for (var i = 0; i < normales.mois.length; i++) {
    if (Number(normales.mois[i].mois) === moisNum) { norme = normales.mois[i]; break; }
  }
  if (!norme || norme.tmax == null || !isFinite(Number(norme.tmax))) return '';

  var ecart = Math.round((tmaxJour - Number(norme.tmax)) * 10) / 10;
  var abs = Math.abs(ecart);
  // Seuil d'emphase : sous 3 °C, l'écart est affiché mais reste neutre. Une
  // pastille rouge à +1,2 °C banaliserait la couleur, comme l'UV à 6 le faisait
  // dans « Prochains risques » avant la v4.77.
  var ton = abs < 3 ? 'tone-neutre' : (ecart > 0 ? 'tone-chaud' : 'tone-froid');
  var libelleEcart = abs < 0.05
    ? 'conforme à la normale'
    : (ecart > 0 ? '+' : '−') + String(abs).replace('.', ',') + ' °C';

  var jeu = normales.jeu ? String(normales.jeu) : '';
  // Provenance écrite sous la valeur : « réanalyse » et non « station », parce
  // qu'ERA5 est une maille de modèle. Le backend le dit (`reanalyse: true`), on
  // le répète à l'habitant plutôt que de le laisser supposer un relevé local.
  //
  // ⚠️ Cette ligne doit tenir sur UNE ligne, y compris en « très grand texte »
  // (`html.font-xl`) : à deux lignes elle poussait la carte de 90 px. La période
  // (1991-2020) a donc rejoint la ligne de sources en pied de fenêtre, où vivent
  // déjà le fournisseur et la licence — chaque fait reste visible, une fois.
  var provenance = 'Normale ' + meteoMoisPrefixe(moisNum) + ' : '
    + String(Math.round(Number(norme.tmax) * 10) / 10).replace('.', ',') + ' °C'
    + (jeu ? ' · ' + (normales.reanalyse ? 'réanalyse ' : '') + jeu : '');

  return '<div class="meteo-now-norm ' + ton + '">'
    + '<div class="meteo-now-norm-main">'
    + '<span class="meteo-mini-label">Maximale prévue aujourd\'hui</span>'
    + '<strong>' + Math.round(tmaxJour) + ' °C</strong>'
    + '<span class="meteo-norm-ecart">' + esc(libelleEcart) + '</span>'
    + '</div>'
    + '<div class="meteo-now-norm-src">' + esc(provenance) + '</div>'
    + '</div>';
}

function meteoBuildNowCard(forecast, nowDate, normales) {
  var cur = (forecast || {}).current || {};
  var hourly = (forecast || {}).hourly || {};
  var daily = (forecast || {}).daily || {};
  var times = hourly.time || [];

  var temp = cur.temperature_2m != null ? Math.round(cur.temperature_2m) : null;
  if (temp == null) return ''; // sans mesure, pas de carte : rien à inventer

  var idxNow = meteoFindClosestHourlyIndex(times, nowDate);
  var idx3h = meteoFindClosestHourlyIndex(times, new Date(nowDate.getTime() - 3 * 3600000));
  var dayIdx = meteoTodayIndex(daily, nowDate);
  function at(arr, i) { return (i !== -1 && arr && arr[i] != null) ? Number(arr[i]) : null; }

  var ressenti = cur.apparent_temperature != null ? Math.round(cur.apparent_temperature) : null;
  var hum = cur.relative_humidity_2m != null ? Math.round(cur.relative_humidity_2m) : at(hourly.relative_humidity_2m, idxNow);
  var pres = cur.pressure_msl != null ? Math.round(cur.pressure_msl) : at(hourly.surface_pressure, idxNow);
  var gust24 = dayIdx >= 0 ? at(daily.wind_gusts_10m_max, dayIdx) : null;
  var vent = cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m) : null;
  var dirCur = meteoDir(cur.wind_direction_10m);
  var code = cur.weather_code;

  var tHum = meteoTrend(hum, at(hourly.relative_humidity_2m, idx3h), 15, 5);
  var tPres = meteoTrend(pres, at(hourly.surface_pressure, idx3h), 5, 1.5);
  // Pas de flèche de tendance sur les rafales : la valeur affichée est le
  // maximum de la journée, pas une mesure de l'instant — une tendance sur un
  // maximum quotidien ne veut rien dire. (Le bloc « Air » en affichait une.)

  function stat(label, valeur, badge) {
    return '<div class="meteo-now-stat">'
      + '<span class="meteo-mini-label">' + esc(label) + '</span>'
      + '<strong>' + (valeur == null ? '–' : esc(valeur)) + (valeur == null ? '' : (badge || '')) + '</strong>'
      + '</div>';
  }

  var desc = (code != null && METEO_DESC[code]) ? METEO_DESC[code] : null;
  var sousTitre = [desc, vent != null ? 'Vent ' + vent + ' km/h' + (dirCur ? ' ' + dirCur : '') : null]
    .filter(Boolean).join(' · ');

  return '<div class="meteo-card meteo-now-card">'
    + '<h3 class="meteo-card-kicker">🌡️ Maintenant</h3>'
    + '<div class="meteo-now-head">'
    + '<span class="meteo-now-ico" aria-hidden="true">' + (code != null ? (METEO_ICONS[code] || '🌡️') : '🌡️') + '</span>'
    + '<span class="meteo-now-temp">' + temp + '<span>°</span></span>'
    + (ressenti != null
        ? '<span class="meteo-now-feels"><span class="meteo-mini-label">Ressenti</span><strong>' + ressenti + '°</strong></span>'
        : '')
    + '</div>'
    + (sousTitre ? '<div class="meteo-now-desc">' + esc(sousTitre) + '</div>' : '')
    + meteoBuildNormLine(daily, normales, nowDate)
    + '<div class="meteo-now-grid">'
    + stat('Humidité', hum != null ? hum + ' %' : null, meteoTrendBadge(tHum))
    + stat('Pression', pres != null ? pres + ' hPa' : null, meteoTrendBadge(tPres))
    // « Rafales · 24 h » passait à la ligne dans sa tuile dès le réglage
    // « grand texte » : la puce médiane offrait un point de coupure de plus.
    + stat('Rafales 24 h', gust24 != null ? Math.round(gust24) + ' km/h' : null, '')
    + '</div>'
    + '</div>';
}

function meteoBuildAlertRiskCard(forecast, vigilance, nowDate) {
  var hasAlert = meteoHasAlert(vigilance);
  var level = hasAlert ? Number(vigilance.level || 2) : 1;
  var riskItems = meteoBuildRiskItems(forecast, vigilance, nowDate);

  var alertHtml;
  if (!hasAlert) {
    // Vigilance non lue (flux absent ou en panne) : on le dit, jamais « pas de vigilance ».
    alertHtml = VIGILANCE_CONNUE
      ? '<div class="meteo-alert-topline"><span class="meteo-alert-chip">✅ Pas de vigilance météo</span></div>'
        + '<div class="meteo-alert-text" style="margin-top:4px">' + esc(meteoAlertSummary(vigilance)) + '</div>'
      : '<div class="meteo-alert-topline"><span class="meteo-alert-chip">ℹ️ Vigilance Météo-France indisponible</span></div>'
        + '<div class="meteo-alert-text" style="margin-top:4px">Consultez vigilance.meteofrance.fr pour connaître la vigilance du département.</div>';
  } else {
    // Le repli automatique de meteoAlertSummary (« Vigilance orange en cours
    // sur le Loiret. ») redit mot pour mot la pastille de niveau : on n'affiche
    // le texte que si Météo-France a réellement fourni un bulletin.
    var bulletin = (vigilance.main_text || '').trim();
    var progression = meteoAlertProgress(vigilance, nowDate);
    var startTxt = meteoFormatAlertDate(vigilance.start, false);
    var endTxt = meteoFormatAlertDate(vigilance.end, false);
    var pct = progression.progress;

    alertHtml = '<div class="meteo-alert-topline">'
      + '<span class="meteo-alert-chip">' + (METEO_ALERT_ICONS[level] || '⚠️') + ' Vigilance ' + esc(vigilance.color_label || METEO_ALERT_COLORS[level] || '') + (vigilance.upcoming ? ' · À venir' : '') + '</span>'
      + '<span class="meteo-alert-zone">📍 ' + esc(ZONE.libelle) + '</span>'
      + '</div>'
      + '<div class="meteo-alert-head">'
      + '<div class="meteo-alert-icon" aria-hidden="true">' + meteoPhenomenonIcon(vigilance) + '</div>'
      + '<div class="meteo-alert-copy">'
      + '<div class="meteo-alert-title">' + esc(vigilance.phenomenon_label || 'Alerte météo') + '</div>'
      + (bulletin ? '<div class="meteo-alert-text">' + esc(bulletin).replace(/\n/g, '<br>') + '</div>' : '')
      + '</div>'
      + '</div>'
      + '<div class="meteo-alert-timeline">'
      + (progression.label ? '<div class="meteo-alert-countdown">' + esc(progression.label) + '</div>' : '')
      + (pct != null
          ? '<div class="meteo-alert-bar" role="img" aria-label="' + esc('Alerte du ' + startTxt + ' au ' + endTxt) + '">'
            + '<div class="meteo-alert-bar-fill" style="width:' + pct + '%"></div>'
            // Pastille bornée : à 0 % comme à 100 %, elle reste dans la barre.
            + '<div class="meteo-alert-bar-dot" style="left:min(calc(100% - 14px), max(0px, calc(' + pct + '% - 7px)))"></div>'
            + '</div>'
          : '')
      + '<div class="meteo-alert-bounds"><span>' + esc(startTxt) + '</span><span>' + esc(endTxt) + '</span></div>'
      + '</div>';
  }

  // Sous une vigilance, une section « Prochains risques » vide dirait
  // « aucun risque notable » juste sous une alerte orange : on l'omet.
  var riskHtml = '';
  if (riskItems.length || !hasAlert) {
    riskHtml = '<div class="meteo-risk-block">'
      + '<h3 class="meteo-card-kicker">⚡ Prochains risques</h3>'
      + '<div class="meteo-risk-list">'
      + (riskItems.length
          ? riskItems.slice(0, 3).map(meteoRiskItemHtml).join('')
          : '<div class="meteo-risk-item meteo-risk-calm">'
            + '<span class="meteo-risk-ico" aria-hidden="true">✅</span>'
            + '<span class="meteo-risk-body">'
            + '<span class="meteo-risk-label">Rien à signaler</span>'
            + '<span class="meteo-risk-value">Aucun risque notable dans les 18 prochaines heures.</span>'
            + '</span></div>')
      + '</div>'
      + '</div>';
  }

  return '<div class="meteo-card meteo-alert-card level-' + level + '">'
    + '<div class="meteo-alert-block">' + alertHtml + '</div>'
    + riskHtml
    + '</div>';
}

function meteoClockLabel(ms) {
  var d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
}

export function rendreMeteo(el, d, env, eau) {
  env = env || {};
  ZONE = d.zone || ZONE;
  VIGILANCE_CONNUE = d.vigilance_etat === 'ok';


  var forecast = d.forecast || {};
  var days = forecast.daily || {};
  var hourly = forecast.hourly || {};
  var vigilance = d.vigilance || null;
  var now = new Date();
  var JOURS = ['Dim','Lun','Mar','Mer','Jeu','Ven','Sam'];

  // Indice du jour courant : daily[0] = hier (past_days=1) — cf. ADR-0007.
  var dayIdx = meteoTodayIndex(days, now);

  var html = '<div class="meteo-premium">';
  // Bulletin relu du cache : on le date en tête, avant toute autre lecture.
  if (d.stale && d.lu_le) {
    html += '<div class="meteo-stale-banner">📡 Hors ligne — dernier bulletin reçu à '
      + esc(meteoClockLabel(d.lu_le)) + '. Les prévisions peuvent avoir changé.</div>';
  }
  html += meteoBuildAlertRiskCard(forecast, vigilance, now);
  html += meteoBuildNowCard(forecast, now, d.normales);
  html += meteoBuildHourlyTimeline(hourly, now);

  html += '<div class="meteo-days-block">'
    + '<h3 class="meteo-card-kicker">📅 Prochains jours</h3>'
    + '<div class="meteo-days-scroll" tabindex="0" role="group" aria-label="Prévisions des prochains jours, liste défilante">'
    + '<div class="meteo-days-track">';
  // Démarre au jour courant (et non à l'indice 1 en dur) : même source de
  // vérité que le reste, robuste si le backend change `past_days`.
  var dStart = dayIdx >= 0 ? dayIdx : 1;
  var nD = Math.min((days.time || []).length, dStart + 10);
  for (var i = dStart; i < nD; i++) {
    var dt = days.time[i] ? new Date(days.time[i]) : new Date();
    var jr = i === dStart ? 'Auj.' : i === dStart + 1 ? 'Dem.' : JOURS[dt.getDay()] + ' ' + dt.getDate();
    // ⚠️ Aucun `|| 0` sur une mesure absente : un code météo manquant devenait
    // le code 0, soit ☀️ « Ciel dégagé », et une température manquante devenait
    // 0 °C. Une donnée qu'on n'a pas s'écrit « – » (ADR-0018).
    var co = (days.weather_code || [])[i];
    var txV = (days.temperature_2m_max || [])[i];
    var tnV = (days.temperature_2m_min || [])[i];
    var plV = (days.precipitation_sum || [])[i];
    var uvV = (days.uv_index_max || [])[i];
    var tx = txV != null ? Math.round(txV) + '°' : '–';
    var tn = tnV != null ? Math.round(tnV) + '°' : '–';
    var pl = plV != null ? parseFloat(plV).toFixed(1) + ' mm' : '–';
    var uv = uvV != null ? Number(uvV) : null;
    var wd = meteoDir((days.wind_direction_10m_dominant || [])[i]);
    var wdDeg = (days.wind_direction_10m_dominant || [])[i] || 0;
    var gust = (days.wind_gusts_10m_max || [])[i] != null ? Math.round((days.wind_gusts_10m_max || [])[i]) + ' km/h' : '–';
    html += '<div class="meteo-day-card">'
      + '<div class="meteo-day-title">' + jr + '</div>'
      + '<div class="meteo-day-icon">' + (co != null ? (METEO_ICONS[co] || '🌡️') : '❔') + '</div>'
      + '<div class="meteo-day-temp"><span>' + tn + '</span><span>' + tx + '</span></div>'
      + '<div class="meteo-day-desc">' + (co != null ? (METEO_DESC[co] || '') : 'Indisponible') + '</div>'
      + '<div class="meteo-day-meta">🌧️ ' + pl + '</div>'
      + '<div class="meteo-day-meta">' + meteoUvChip(uv) + '</div>'
      + '<div class="meteo-day-meta"><span style="display:inline-block;transform:rotate(' + (wdDeg + 90) + 'deg)">➜</span> ' + gust + (wd ? ' ' + wd : '') + '</div>'
      + '</div>';
  }
  html += '</div></div></div>';

  function _envSeuil(val, seuils) {
    if (val == null) return null;
    for (var i = 0; i < seuils.length; i++) { if (val < seuils[i]) return seuils[i]; }
    return null;
  }
  // Retourne un texte lisible sur le palier suivant :
  // sans icône si on est au niveau le plus bas (sûr), avec ⚠️ si on est dans une zone intermédiaire.
  function _envSeuilInfo(val, seuils, niveaux, unit) {
    if (val == null) return '';
    for (var i = 0; i < seuils.length; i++) {
      if (val < seuils[i]) {
        var icon = i === 0 ? '' : '⚠️ ';
        var nextLabel = niveaux && niveaux[i + 1] ? ' (' + niveaux[i + 1] + ')' : '';
        return icon + 'palier suivant : ' + seuils[i] + (unit || '') + nextLabel;
      }
    }
    return '';
  }
  function _pollenPct(val) {
    var zones = [0, 1, 10, 50, 100];
    for (var i = 0; i < zones.length - 1; i++) {
      if (val <= zones[i + 1])
        return (i + (val - zones[i]) / (zones[i + 1] - zones[i])) * 20;

    }
    return 100;
  }
  function _envBar(icon, label, valDisplay, levelLabel, pct, legendItems, border) {
    var p = Math.max(0, Math.min(100, +pct || 0));
    var grad = 'linear-gradient(90deg,#22c55e 0%,#a3e635 20%,#fde047 40%,#fb923c 60%,#ef4444 80%,#b91c1c 100%)';
    return '<div style="padding:10px 14px' + (border ? ';border-top:1px solid var(--border)' : '') + '">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px">'
      + '<span style="font-size:.77rem;color:var(--muted)">' + icon + ' ' + label + '</span>'
      + '<span style="font-size:.77rem;font-weight:800">' + levelLabel + (valDisplay ? ' <span style="font-weight:400;color:var(--muted)">· ' + valDisplay + '</span>' : '') + '</span>'
      + '</div>'
      + '<div style="height:9px;border-radius:999px;background:' + grad + ';position:relative;border:1px solid rgba(0,0,0,.08)">'
      + '<div style="position:absolute;top:50%;left:calc(' + p + '% - 7px);width:14px;height:14px;border-radius:50%;transform:translateY(-50%);background:#fff;border:2.5px solid #1f2937;box-shadow:0 1px 6px rgba(0,0,0,.25)"></div>'
      + '</div>'
      + '<div style="display:flex;justify-content:space-between;margin-top:5px;font-size:.75rem;color:var(--muted)">'
      + legendItems.map(function(l){ return '<span>' + esc(l) + '</span>'; }).join('')
      + '</div>'
      + '</div>';
  }
  var aqiBarHtml = '';
  if (env.aqi && env.aqi.valeur != null) {
    var aqiV = env.aqi.valeur;
    var aqiN = Math.round(+aqiV);
    aqiBarHtml = _envBar('🏭', 'Qualité de l\'air', 'IQA ' + aqiN, esc(env.aqi.label || '–'),
      Math.min(100, Math.max(0, +aqiV)),
      ['Bon', 'Moyen', 'Dégradé', 'Mauvais', 'Très mauv.'], false);
    if (env.aqi.dominant && env.aqi.dominant.label) {
      aqiBarHtml += '<div style="padding:0 14px 10px;margin-top:-3px;font-size:.75rem;color:var(--muted)">↳ Polluant dominant : <span style="font-weight:700;color:var(--text)">' + esc(env.aqi.dominant.label) + '</span></div>';
    }
  }
  var pollenBarHtml = '';
  if (env.pollen && env.pollen.niveau != null) {
    var polV = +env.pollen.niveau;
    pollenBarHtml = _envBar('🌸', 'Pollens', (Math.round(polV * 10) / 10) + ' gr/m³', esc(env.pollen.label || '–'),
      _pollenPct(polV),
      ['Nul', 'Très faible', 'Faible', 'Modéré', 'Élevé'], true);
  }

  function _airRow(label, val, border) {
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 14px;font-size:0.77rem'
      + (border ? ';border-top:1px solid var(--border)' : '') + '">'
      + '<span style="color:var(--muted)">' + label + '</span>'
      + '<span style="font-weight:700">' + val + '</span>'
      + '</div>';
  }

  html += meteoBuildSunBlock(days, now);

  // Rafales et pression ont quitté ce bloc pour la carte « Maintenant » : ce
  // sont des paramètres de vent et de pression, pas de qualité de l'air.
  html += '<div style="margin-top:10px;border-radius:14px;border:1px solid var(--border);background:var(--card)">'
    + '<h3 style="margin:0;padding:9px 14px;font-size:0.82rem;font-weight:900;color:var(--forest);border-bottom:1px solid var(--border)">🌿 Air</h3>'
    + (aqiBarHtml || _airRow('🏭 Qualité de l\'air', '–', false))
    + (pollenBarHtml || _airRow('🌸 Pollens', '–', true))
    + '</div>';

  // ── Conseils du jour (par seuil) — n’apparaît QUE si un paramètre le justifie.
  //    Déterministe (pas d’IA), gestes de bon sens de santé publique, source citée.
  //    Chaque règle est auto-limitante par sa saison (froid l’hiver, UV l’été…).
  //    ⚠️ daily[0] = HIER (past_days=1) : ces trois seuils lisaient la journée
  //    de la veille. Indexer par meteoTodayIndex, jamais en dur.
  var _cons = [];
  var _dj = dayIdx >= 0 ? dayIdx : 1;
  var _txT = (days.temperature_2m_max || [])[_dj];
  var _tnT = (days.temperature_2m_min || [])[_dj];
  var _uvT = (days.uv_index_max || [])[_dj];
  var _aqV = (env && env.aqi) ? env.aqi.valeur : null;
  var _plV = (env && env.pollen) ? env.pollen.niveau : null;
  var _dom = (env && env.aqi && env.aqi.dominant) ? env.aqi.dominant.label : null;
  if (_txT != null && _txT >= 36) _cons.push(['🥵', 'Chaleur extrême : buvez souvent, restez au frais aux heures chaudes, ne laissez jamais un enfant ou un animal seul dans une voiture, et prenez des nouvelles des personnes isolées.']);
  else if (_txT != null && _txT >= 32) _cons.push(['☀️', 'Forte chaleur : buvez régulièrement, fermez volets et fenêtres le jour, gardez une pièce fraîche, pensez aux personnes âgées ou isolées.']);
  if (_tnT != null && _tnT <= -4) _cons.push(['🥶', 'Grand froid : couvrez-vous bien, surveillez le chauffage (risque de monoxyde de carbone), prenez des nouvelles des voisins isolés.']);
  if (_aqV != null && _aqV >= 80) _cons.push(['🏭', 'Air très pollué' + (_dom ? ' (' + _dom + ')' : '') + ' : limitez les efforts physiques intenses en extérieur, même en bonne santé.']);
  else if (_aqV != null && _aqV >= 60) _cons.push(['🏭', 'Air pollué' + (_dom ? ' (' + _dom + ')' : '') + ' : personnes sensibles (asthme, enfants, seniors), évitez les efforts intenses dehors.']);
  if (_plV != null && _plV >= 50) _cons.push(['🌸', 'Pollens élevés : aérez tôt le matin, fenêtres fermées en journée ; pour les allergiques, évitez de tondre et rincez-vous les cheveux le soir.']);
  if (_uvT != null && +_uvT >= 8) _cons.push(['🧴', 'UV très fort : chapeau, lunettes et crème solaire ; évitez le soleil entre 12 h et 16 h.']);
  //    Une vigilance en cours mérite ses propres gestes : sans cela, une alerte
  //    « vent violent » ou « orages » n’était accompagnée d’aucun conseil — aucun
  //    seuil de température ne se déclenchant. Les gestes vivent ICI, dans le bloc
  //    qui existe déjà : pas de second encart de consignes dans la carte d’alerte.
  var _phen = meteoHasAlert(vigilance) ? Number(vigilance.phenomenon_id || 0) : 0;
  var _VIG_CONSEILS = {
    1: ['💨', 'Vent violent : limitez vos déplacements, rangez ou arrimez ce qui peut s’envoler, et ne touchez jamais un fil électrique tombé.'],
    2: ['🌧️', 'Pluie-inondation : ne vous engagez ni à pied ni en voiture sur une route inondée, et éloignez-vous des cours d’eau.'],
    3: ['⛈️', 'Orages : abritez-vous dans un bâtiment en dur, évitez les arbres isolés et reportez les activités de plein air.'],
    4: ['🌊', 'Crues : ne traversez jamais une zone inondée, mettez vos biens en hauteur et suivez la situation sur Vigicrues.'],
    5: ['❄️', 'Neige-verglas : ne prenez la route qu’en cas de nécessité et avec des équipements adaptés ; dégagez le trottoir devant chez vous.'],
    6: ['🥵', 'Canicule : buvez régulièrement sans attendre la soif, fermez volets et fenêtres le jour, aérez la nuit, et prenez des nouvelles des personnes isolées.'],
    7: ['🥶', 'Grand froid : couvrez-vous, surveillez le chauffage (risque de monoxyde de carbone) et prenez des nouvelles des personnes isolées.']
  };
  if (_VIG_CONSEILS[_phen]) {
    var _dejaDit = _cons.some(function(c){ return c[0] === _VIG_CONSEILS[_phen][0]; });
    // La canicule recoupe les seuils 32/36 °C ci-dessus : on ne dit pas deux fois
    // de boire de l’eau.
    if (!_dejaDit && !(_phen === 6 && _cons.some(function(c){ return c[0] === '☀️'; }))) {
      _cons.unshift(_VIG_CONSEILS[_phen]);
    }
  }
  if (_cons.length) {
    html += '<div style="margin-top:10px;border-radius:14px;border:1px solid var(--border);background:var(--card)">'
      + '<h3 style="margin:0;padding:9px 14px;font-size:0.82rem;font-weight:900;color:var(--forest);border-bottom:1px solid var(--border)">💡 Conseils du jour</h3>'
      + _cons.map(function(c, i){
          return '<div style="display:flex;gap:10px;padding:10px 14px;font-size:0.8rem;line-height:1.5;color:var(--text)' + (i ? ';border-top:1px solid var(--border)' : '') + '">'
            + '<span style="flex-shrink:0" aria-hidden="true">' + c[0] + '</span><span>' + esc(c[1]) + '</span></div>';
        }).join('')
      + '<div style="padding:8px 14px 10px;font-size:.75rem;color:var(--muted);border-top:1px solid var(--border)">Recommandations générales — source&nbsp;: Santé publique France / ATMO. En cas de doute, demandez conseil à votre médecin.</div>'
      + '</div>';
  }

  // Attribution et fraîcheur : Open-Meteo est diffusé sous licence CC BY 4.0,
  // et l'habitant doit pouvoir savoir de quand date ce qu'il lit. Les normales
  // viennent du même fournisseur (archive ERA5) : l'attribution les couvre, et
  // ne les mentionne que si elles ont réellement été servies.
  // La période des normales (1991-2020) est écrite ICI et plus dans la carte :
  // là-haut elle faisait passer la provenance sur deux lignes en « grand texte ».
  var _periodeNorm = (d.normales && d.normales.periode && d.normales.periode.debut && d.normales.periode.fin)
    ? ' ' + d.normales.periode.debut + '-' + d.normales.periode.fin : '';
  html += '<div class="meteo-source">Prévisions'
    + (d.normales ? ' et normales' + _periodeNorm : '') + ' ' + esc((d.forecast && d.forecast.source) || 'Open-Meteo') + ' (CC BY 4.0) · vigilance Météo-France'
    + (d.lu_le ? ' — ' + (d.stale ? 'dernier bulletin reçu à ' : 'mis à jour à ') + esc(meteoClockLabel(d.lu_le)) : '')
    + '</div>';

  // Carte « 💧 Eau » et risques, sous la source comme dans MAT (décision 0069).
  if (eau) html += meteoEauHtml(forecast, eau, now);

  html += '</div>';
  el.innerHTML = html;
}


// ── Eau (js/mat-eau8.js de MAT) et risques — décision 0069 ──────────────
// Carte « 💧 Eau » de MAT : cumul de pluie et humidité (prévision au point de
// la mairie), cours d’eau et nappe (stations Hub’Eau choisies automatiquement
// ou par la mairie, nommées : jamais « la Loire » en dur), restrictions
// VigiEau, vigilance crues. Une source absente s’écrit « – » comme dans MAT.
// Écarts avec MAT : le cumul 24 h somme les 24 dernières heures (MAT lisait
// daily[0], c’est-à-dire HIER) ; pas de seuils de crue sous la hauteur (Hub’Eau
// ne les donne pas) ; couleurs assombries pour le contraste AA.
const EAU_RESTRICTIONS = {
  0: ['🟢', 'Aucune restriction', '#15803d', ''],
  1: ['🟡', 'Vigilance', '#a16207', 'Pas d’interdiction — économies d’eau recommandées.'],
  2: ['🟠', 'Alerte', '#c2410c', 'Premières restrictions : arrosage des pelouses, lavage des voitures, remplissage des piscines limités.'],
  3: ['🔴', 'Alerte renforcée', '#b91c1c', 'Restrictions durcies : arrosage, lavage, remplissage interdits sur de larges plages.'],
  4: ['🟣', 'Crise', '#6d28d9', 'Usages essentiels uniquement (santé, sécurité, eau potable).'],
};
const EAU_CRUES = { vert: ['🟢', '#15803d'], jaune: ['🟡', '#a16207'], orange: ['🟠', '#c2410c'], rouge: ['🔴', '#b91c1c'] };
const EAU_NAPPE = { Haut: '#1d4ed8', Normal: '#15803d', Bas: '#c2410c', 'Très bas': '#b91c1c' };
const NUL = '–';

function eauLigne(label, val, border) {
  return '<div class="eau-ligne" style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 14px;font-size:0.77rem'
    + (border ? ';border-top:1px solid var(--border)' : '') + '">'
    + '<span style="color:var(--muted)">' + label + '</span>'
    + '<span style="text-align:right">' + val + '</span>'
    + '</div>';
}
function eauDateCourte(iso) {
  var t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  var p = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  var g = function (k) { var x = p.find(function (y) { return y.type === k; }); return x ? x.value : ''; };
  return /T/.test(iso) ? g('day') + '/' + g('month') + ' à ' + g('hour') + 'h' + g('minute') : g('day') + '/' + g('month');
}
function eauNote(t) {
  return '<br><span style="font-weight:400;color:var(--muted);font-size:0.75rem">' + t + '</span>';
}

// Somme des précipitations horaires des 24 dernières heures ; une heure
// manquante ⇒ « – » (une somme incomplète se lirait comme un cumul exact).
function eauPluie24h(hourly, nowDate) {
  var times = (hourly || {}).time || []; var pr = (hourly || {}).precipitation || [];
  var fin = meteoFindClosestHourlyIndex(times, nowDate);
  if (fin < 23) return null;
  var s = 0;
  for (var i = fin - 23; i <= fin; i++) { if (pr[i] == null || isNaN(Number(pr[i]))) return null; s += Number(pr[i]); }
  return s;
}

export function meteoEauHtml(forecast, e, nowDate) {
  forecast = forecast || {}; e = e || {};
  var hourly = forecast.hourly || {}; var cur = forecast.current || {};
  var times = hourly.time || [];
  var idx = meteoFindClosestHourlyIndex(times, nowDate);
  var idx3h = meteoFindClosestHourlyIndex(times, new Date(nowDate.getTime() - 3 * 3600000));
  var at = function (arr, i) { return i !== -1 && arr && arr[i] != null ? Number(arr[i]) : null; };
  var p24 = eauPluie24h(hourly, nowDate);
  var humCur = cur.relative_humidity_2m != null ? Number(cur.relative_humidity_2m) : at(hourly.relative_humidity_2m, idx);
  var humBef = at(hourly.relative_humidity_2m, idx3h);
  var html = '<div class="meteo-eau" style="border-radius:14px;border:1px solid var(--border);background:var(--card)">'
    + '<h3 style="margin:0;padding:9px 14px;font-size:0.82rem;font-weight:900;color:var(--forest);border-bottom:1px solid var(--border)">💧 Eau</h3>'
    + eauLigne('🌧️ Cumul pluie · 24h', '<span style="font-weight:700">' + (p24 != null ? p24.toFixed(1) + ' mm' : NUL) + '</span>'
      + meteoTrendBadge(meteoTrend(at(hourly.precipitation, idx), at(hourly.precipitation, idx3h), 2, 0.5)), false)
    + eauLigne('💧 Humidité', '<span style="font-weight:700">' + (humCur != null ? Math.round(humCur) + ' %' : NUL) + '</span>'
      + meteoTrendBadge(meteoTrend(humCur, humBef, 15, 5)), true);

  var ce = e.cours_eau;
  if (!ce || ce.etat !== 'masquee') {
    var d = ce && ce.etat === 'ok' ? ce.donnees : null;
    var st = d && d.station;
    var nomCe = st ? (st.cours_eau || st.nom) + (st.commune ? ' · ' + st.commune : '') : 'Cours d’eau';
    var valCe = d ? '<span style="font-weight:700">' + d.hauteur_m.toFixed(2) + ' m</span>'
      + (d.avant ? meteoTrendBadge(meteoTrend(d.hauteur_m, d.avant.hauteur_m, 0.5, 0.05)) : '')
      + eauNote('relevé le ' + esc(eauDateCourte(d.le))) : NUL;
    html += eauLigne('🏞️ ' + esc(nomCe), valCe, true);
  }

  var na = e.nappe;
  if (!na || na.etat !== 'masquee') {
    var n = na && na.etat === 'ok' ? na.donnees : null;
    var nomN = n && n.station && n.station.commune ? 'Nappe · ' + n.station.commune : 'Nappe';
    var fl = n ? (n.tendance === 'hausse' ? ' ↑' : n.tendance === 'baisse' ? ' ↓' : n.tendance === 'stable' ? ' →' : '') : '';
    var valN = n ? '<span style="font-weight:700;color:' + (EAU_NAPPE[n.libelle] || 'var(--text)') + '">' + n.pct + ' % ' + esc(n.libelle) + fl + '</span>'
      + eauNote('relevé le ' + esc(eauDateCourte(n.le))) : NUL;
    html += eauLigne('🌊 ' + esc(nomN), valN, true);
  }

  // Restrictions : « Aucune restriction » n’est écrit QUE si VigiEau le dit (MAT).
  var w = e.eau && e.eau.etat === 'ok' ? e.eau.donnees : null;
  var lien = ' <a href="' + esc((w && w.lien) || 'https://vigieau.gouv.fr') + '" target="_blank" rel="noopener" style="color:var(--leaf);font-weight:700">vigieau.gouv.fr (nouvelle fenêtre)</a>';
  var valR = NUL; var noteR = '';
  if (w && w.niveau != null && EAU_RESTRICTIONS[w.niveau]) {
    var r = EAU_RESTRICTIONS[w.niveau];
    valR = '<span style="font-weight:700;color:' + r[2] + '"><span aria-hidden="true">' + r[0] + '</span> ' + r[1] + '</span>';
    noteR = r[3] ? r[3] + ' Consignes :' + lien : '';
    if (w.plusieurs_zones) noteR = (noteR ? noteR + ' ' : '') + 'Plusieurs zones concernent la commune : vérifiez à votre adresse sur' + lien + '.';
  } else if (w && w.plusieurs_zones) {
    valR = '<span style="font-weight:700;color:#c2410c"><span aria-hidden="true">🟠</span> Selon votre adresse</span>';
    noteR = 'Plusieurs zones de restriction concernent la commune : vérifiez à votre adresse sur' + lien + '.';
  }
  html += eauLigne('🚰 Restrictions', valR, true)
    + (noteR ? '<div style="padding:2px 14px 10px;font-size:0.75rem;color:var(--muted);line-height:1.5">' + noteR + '</div>' : '');

  var cr = e.crues && e.crues.etat === 'ok' ? e.crues.donnees : null;
  var c = cr && EAU_CRUES[cr.couleur];
  html += eauLigne('🚨 Vigilance crues', c
    ? '<span style="font-weight:700;color:' + c[1] + '"><span aria-hidden="true">' + c[0] + '</span> ' + esc(cr.couleur.charAt(0).toUpperCase() + cr.couleur.slice(1)) + '</span>' : NUL, true);
  html += '</div>';

  // Risques connus (Géorisques) : absent de MAT, gardé de T15.
  var rq = e.risques && e.risques.etat === 'ok' ? e.risques.donnees.risques : null;
  html += '<div class="meteo-risques" style="border-radius:14px;border:1px solid var(--border);background:var(--card)">'
    + '<h3 style="margin:0;padding:9px 14px;font-size:0.82rem;font-weight:900;color:var(--forest);border-bottom:1px solid var(--border)">⚠️ Risques connus sur la commune</h3>'
    + (rq == null ? '<p style="margin:0;padding:8px 14px;font-size:0.77rem;color:var(--muted)">Information indisponible pour l’instant.</p>'
      : rq.length ? '<ul style="margin:0;padding:8px 14px 10px 32px;font-size:0.77rem;line-height:1.6">' + rq.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
        : '<p style="margin:0;padding:8px 14px;font-size:0.77rem">Aucun risque recensé par Géorisques.</p>')
    + '</div>';

  var srcs = [];
  if (ce && ce.etat === 'ok') srcs.push('hauteur d’eau Hub’Eau (Vigicrues)');
  if (na && na.etat === 'ok') srcs.push('nappe Hub’Eau (ADES)');
  srcs.push('restrictions VigiEau', 'risques Géorisques');
  html += '<div class="meteo-source">' + srcs.join(' · ') + '</div>';
  return html;
}

// Rendu seul (prévision indisponible) : la carte Eau sans pluie ni humidité.
export function rendreEau(el, forecast, e) {
  el.innerHTML = '<div class="meteo-premium">' + meteoEauHtml(forecast, e, new Date()) + '</div>';
}
