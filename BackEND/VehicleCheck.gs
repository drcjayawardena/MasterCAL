/******************************************************
 * MasterCAL Pro
 * VehicleCheck.gs — "Vehicle Checking" tab
 *
 * checkVehicle  args = [ make, model, year, grade? ]
 * A grade (e.g. "S", "Hybrid Z") keeps only the ads whose title names it.
 * Looks up ads for that vehicle on ikman.lk and riyasewana.com and returns
 * a short summary (how many ads, lowest / middle / highest price) plus the
 * ads themselves, newest first as the sites list them.
 *
 * ikman.lk: the search page carries its results as JSON (window.initialData).
 * Riyasewana changes its search routes and listing markup periodically. The
 * parser below accepts the current category route and both legacy and current
 * listing anchors. If access is blocked, the app shows a link to the search.
 * Answers are cached for 30 minutes.
 ******************************************************/

const VC_CACHE_SECONDS = 1800;
const VC_LIST_CACHE_SECONDS = 21600;   /* ikman make / model / year lists: 6 h (CacheService maximum) */
const VC_MAX_ADS = 25;
const VC_RIYA_MAX_ADS = 40;   /* riyasewana shows about 40 ads a page */
const VC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/* App vehicle type -> ikman.lk category (+ body filter). */
const VC_IKMAN_CATS = {
  "Car": { cat: "cars" }, "SUV / Jeep": { cat: "cars", body: "suv-4x4" }, "Cab / Pickup": { cat: "cars" },
  "Van / MPV": { cat: "vans" }, "Lorry": { cat: "lorries" }, "Three Wheeler": { cat: "three-wheelers" }, "Motorcycle": { cat: "motorbikes-scooters" }
};

/* App vehicle type -> riyasewana.com category ("Buy Three Wheels" = /search/three-wheels/...). */
const VC_RIYA_CATS = {
  "Car": "cars", "SUV / Jeep": "suvs", "Cab / Pickup": "pickups",
  "Van / MPV": "vans", "Lorry": "lorries", "Three Wheeler": "three-wheels", "Motorcycle": "motorcycles"
};

function vcKey_(k) {
  k = String(k || "").trim().toLowerCase();
  return /^[a-z0-9-]{1,60}$/.test(k) ? k : "";
}

/* ikman.lk path for a type + brand key + model key ("suzuki", "suzuki-wagonr-fx").
   Returns "" for an unknown type. */
function vcIkmanPath_(type, brandKey, modelKey) {
  const c = VC_IKMAN_CATS[String(type || "")];
  if (!c) return "";
  const b = vcKey_(brandKey), m = vcKey_(modelKey);
  let p = c.cat;
  if (b) p += "/" + b;
  if (b && m && m.indexOf(b + "-") === 0) p += "/" + m.slice(b.length + 1);
  return p;
}

/* vcIkman  args = [ type, brandKey?, modelKey? ]
   The makes (brands), the models of the chosen brand and the years ikman.lk has
   ads for, read from its search page filters. Lets the Vehicle Checking dropdowns
   match ikman exactly. */
function vcIkmanInfo_(type, brandKey, modelKey) {
  const path = vcIkmanPath_(type, brandKey, modelKey);
  if (!path) throw new Error("Unknown vehicle type.");
  const c = VC_IKMAN_CATS[String(type)];
  const url = "https://ikman.lk/en/ads/sri-lanka/" + path + (c.body ? "?enum.body=" + c.body : "");

  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  /* Version the key to discard cached lists created by older ikman parsers. */
  const ck = "vci2_" + url;
  if (cache) { try { const hit = cache.get(ck); if (hit) return JSON.parse(hit); } catch (e) {} }

  const res = vcFetch_(url);
  if (res.getResponseCode() !== 200) throw new Error("ikman.lk is not answering right now (HTTP " + res.getResponseCode() + ").");
  const html = res.getContentText();
  const i = html.indexOf("window.initialData = ");
  if (i < 0) throw new Error("ikman.lk page format changed.");
  var d;
  try { d = JSON.parse(html.slice(i + 21, html.indexOf("</script>", i)).trim().replace(/;\s*$/, "")); }
  catch (e) { throw new Error("ikman.lk page format changed."); }
  const dyn = (d && d.serp && d.serp.filtersMeta && d.serp.filtersMeta.dynamic) || [];
  const find = function (k) { return dyn.filter(function (f) { return f.key === k; })[0] || null; };

  const list = function (vals) {
    return (vals || []).filter(function (v) { return v.count > 0 && !/(^|-)other-model$/.test(v.key); })
      .map(function (v) { return { key: String(v.key), label: String(v.label), count: Number(v.count) }; });
  };
  const brandF = find("brand"), yearF = find("model_year");
  const b = vcKey_(brandKey);
  const sel = brandF && b ? (brandF.values || []).filter(function (v) { return v.key === b; })[0] : null;
  const out = {
    url: url,
    brands: list(brandF && brandF.values),
    models: sel ? list(sel.children) : [],
    years: yearF && yearF.minimum ? { min: Number(yearF.minimum), max: Number(yearF.maximum) } : null
  };
  /* Do not keep an empty brand list: the frontend would silently use its local
     fallback (which has no ad counts) for the full cache lifetime. */
  if (cache && out.brands.length) { try { cache.put(ck, JSON.stringify(out), VC_LIST_CACHE_SECONDS); } catch (e) {} }
  return out;
}

/* Does an ad title name the grade as whole words? ("S" matches "Aqua S Grade" but not the s in "Prius") */
function vcTitleHasGrade_(title, grade) {
  const g = String(grade || "").toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  if (!g) return true;
  const t = " " + String(title || "").toLowerCase().replace(/[^a-z0-9+]+/g, " ") + " ";
  return t.indexOf(" " + g + " ") >= 0;
}

/* vcGradeYears  args = [ type, brandKey, modelKey, make, model, grade, minYear, maxYear ]
   Which model years really have ads for this grade on ikman.lk. Asks ikman once per year (all at the same
   time) and counts the ads whose title names the grade. Used to fill the Year dropdown, so a grade + year
   that has no ads is not offered. Answer = { years: [ { y, n } ] } (n = ads found), or { years: [] } when
   ikman could not be read. Cached for 6 hours. */
function vcGradeYears_(type, brandKey, modelKey, make, model, grade, minY, maxY) {
  make = String(make || "").trim().slice(0, 40);
  model = String(model || "").trim().slice(0, 40);
  grade = String(grade || "").trim().slice(0, 30);
  minY = Number(minY); maxY = Number(maxY);
  const now = new Date().getFullYear();
  if (!make || !model || !grade) throw new Error("Select a make, model and grade.");
  if (!(minY >= 1980 && maxY >= minY && maxY <= now + 1 && maxY - minY <= 40)) throw new Error("Invalid year range.");

  const c = VC_IKMAN_CATS[String(type)] || VC_IKMAN_CATS["Car"];
  const ikPath = vcKey_(modelKey) ? vcIkmanPath_(type, brandKey, modelKey) : "";
  const base = "https://ikman.lk/en/ads/sri-lanka/" + (ikPath || (c.cat + "/" + vcSlug_(make) + "/" + vcSlug_(model)));
  const body = c.body ? "&enum.body=" + c.body : "";

  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  const ck = "vgy1_" + (base + "|" + grade + "|" + minY + "|" + maxY).toLowerCase().replace(/\s+/g, " ");
  if (cache) { try { const hit = cache.get(ck); if (hit) return JSON.parse(hit); } catch (e) {} }

  const years = [];
  for (var y = maxY; y >= minY; y--) years.push(y);
  const reqs = years.map(function (yr) {
    return { url: base + "?sort=date&order=desc&numeric.model_year.minimum=" + yr + "&numeric.model_year.maximum=" + yr + body,
             muteHttpExceptions: true, followRedirects: true,
             headers: { "User-Agent": VC_UA, "Accept-Language": "en-US,en;q=0.9" } };
  });
  const resps = UrlFetchApp.fetchAll(reqs);
  var read = 0;
  const found = [];
  resps.forEach(function (r, i) {
    if (r.getResponseCode() !== 200) return;
    const d = vcIkmanParse_(r.getContentText());
    if (!d) return;
    read++;
    const n = d.ads.filter(function (a) { return vcFits_(a.title, model, "") && vcTitleHasGrade_(a.title, grade); }).length;
    if (n > 0) found.push({ y: years[i], n: n });
  });
  /* if ikman answered for hardly any year, the answer is not trustworthy: tell the app to use its own list */
  const out = { years: read >= Math.ceil(years.length / 2) ? found : [] };
  if (cache && out.years.length) { try { cache.put(ck, JSON.stringify(out), VC_LIST_CACHE_SECONDS); } catch (e) {} }
  return out;
}

function checkVehicle_(make, model, year, grade, type, brandKey, modelKey) {
  make  = String(make  || "").trim().slice(0, 40);
  model = String(model || "").trim().slice(0, 40);
  year  = String(year  || "").trim();
  grade = String(grade || "").trim().slice(0, 30);
  if (!make || !model) throw new Error("Please select a make and model.");
  if (year && !/^(19|20)\d\d$/.test(year)) throw new Error("Please enter a valid year (e.g. 2015).");
  /* ikman.lk's own path for this model when the app picked it from ikman's list */
  const ikPath = vcKey_(modelKey) ? vcIkmanPath_(type, brandKey, modelKey) : "";
  const ikBody = ikPath ? (VC_IKMAN_CATS[String(type)].body || "") : "";

  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  const ck = "vc9_" + (make + "|" + model + "|" + year + "|" + grade + "|" + ikPath + "|" + type).toLowerCase().replace(/\s+/g, " ");
  if (cache) { try { const hit = cache.get(ck); if (hit) return JSON.parse(hit); } catch (e) {} }

  const out = {
    make: make, model: model, year: year, grade: grade,
    ikman: vcGrade_(vcSafe_(function () { return vcIkman_(make, model, year, ikPath, ikBody); }), grade),
    riyasewana: vcGrade_(vcSafe_(function () { return vcRiyasewana_(make, model, year, type); }), grade)
  };
  if (cache) { try { cache.put(ck, JSON.stringify(out), VC_CACHE_SECONDS); } catch (e) {} }
  /* the company's own valuation guide is read fresh every time (not cached with the ads), so a sheet edit shows at once */
  out.company = vcSafe_(function () { return vcValGuide_(make, model, year); });
  out.valGrades = vcValGrades_();
  return out;
}

/* Company valuation guide: sheet "ValGuid" in the master spreadsheet.
   Columns: VEHICLE TYPE | MAKE | MODEL | YEAR | REG.No. | VALUATION (more value columns may follow; the rightmost one with a number wins).
   Returns only the rows of this make + model + year (none when no year is given). An exact model name is preferred
   over a near one (e.g. "VITZ" before "VITZ RS" when the app asks for Vitz). */
function vcValGuide_(make, model, year) {
  year = String(year || "").trim();
  if (!year) return { rows: [] };
  const sh = master_().getSheetByName("ValGuid");
  if (!sh) return { rows: [] };
  const last = sh.getLastRow(), cols = sh.getLastColumn();
  if (last < 2 || cols < 4) return { rows: [] };
  const disp = sh.getRange(1, 1, last, cols).getDisplayValues();
  const vals = sh.getRange(1, 1, last, cols).getValues();
  const norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); };
  const head = disp[0].map(norm);
  const col = function (names, dflt) { for (let c = 0; c < cols; c++) if (names.indexOf(head[c]) >= 0) return c; return dflt; };
  const cMake = col(["make"], 1), cModel = col(["model"], 2), cYear = col(["year", "yom"], 3), cReg = col(["reg no", "reg"], 4);
  const valueCols = [];
  for (let c = 0; c < cols; c++) if (c > Math.max(cMake, cModel, cYear, cReg)) valueCols.push(c);

  const wMake = norm(make), wModel = norm(model);
  const has = function (words, txt) { return words.every(function (w) { return (" " + txt + " ").indexOf(" " + w + " ") >= 0; }); };
  const exact = [], near = [];
  for (let r = 1; r < last; r++) {
    const row = disp[r], m = norm(row[cModel]);
    const mk = norm(row[cMake]);
    /* "MARUTI" in the sheet = "Maruti Suzuki" in the app (all words of the shorter name are in the longer one) */
    if (!mk || !m || (mk !== wMake && !has(mk.split(" "), wMake) && !has(wMake.split(" "), mk))) continue;
    if (String(row[cYear]).replace(/\D/g, "") !== year) continue;
    const isExact = m === wModel;
    if (!isExact && !has(m.split(" "), wModel) && !has(wModel.split(" "), m)) continue;
    let value = 0;
    for (let i = valueCols.length - 1; i >= 0; i--) {
      const c = valueCols[i], n = typeof vals[r][c] === "number" ? vals[r][c] : Number(String(row[c]).replace(/[^\d.]/g, ""));
      if (n > 0) { value = Math.round(n); break; }
    }
    if (!value) continue;
    (isExact ? exact : near).push({ make: String(row[cMake]).trim(), model: String(row[cModel]).trim(), year: year,
                                    reg: String(row[cReg] || "").trim(), value: value });
  }
  return { rows: (exact.length ? exact : near).slice(0, 10) };
}

function vcSafe_(fn) {
  try { return fn(); }
  catch (e) { return { error: String(e && e.message ? e.message : e), ads: [] }; }
}

function vcSlug_(s) { return String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }

function vcFetch_(url) {
  return UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true,
    headers: { "User-Agent": VC_UA, "Accept-Language": "en-US,en;q=0.9" } });
}

/* Looks like a normal browser page load (some sites refuse requests without these headers). */
function vcFetchBrowser_(url, referer) {
  return UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true,
    headers: {
      "User-Agent": VC_UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Referer": referer || "https://riyasewana.com/",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "same-origin", "Sec-Fetch-User": "?1"
    } });
}

/* "Rs 8,550,000" -> 8550000 (0 when there is no price) */
function vcPrice_(t) {
  const d = String(t || "").replace(/[^\d]/g, "");
  return d ? Number(d) : 0;
}

/* Does an ad title fit the search? (model words and, when given, the year) */
function vcFits_(title, model, year) {
  const t = " " + String(title).toLowerCase().replace(/[^a-z0-9]+/g, " ") + " ";
  if (year && t.indexOf(" " + year + " ") < 0) return false;
  return vcSlug_(model).split("-").every(function (w) { return t.indexOf(w) >= 0; });
}

/* Keep only the ads whose title names the grade as whole words: "S" matches
   "Aqua S Grade" and "Aqua S-Grade" but not the s inside "Prius". */
function vcGrade_(r, grade) {
  if (!grade || !r || !r.ads) return r;
  const g = String(grade).toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  if (!g) return r;
  r.ads = r.ads.filter(function (a) {
    const t = " " + String(a.title).toLowerCase().replace(/[^a-z0-9+]+/g, " ") + " ";
    return t.indexOf(" " + g + " ") >= 0;
  });
  r.summary = vcSummary_(r.ads);
  return r;
}

/* Count + lowest / middle / highest price of a list of ads. */
function vcSummary_(ads) {
  const p = ads.map(function (a) { return a.priceValue; }).filter(function (v) { return v > 0; })
               .sort(function (a, b) { return a - b; });
  return { count: ads.length, priced: p.length,
           min: p.length ? p[0] : 0, max: p.length ? p[p.length - 1] : 0,
           median: p.length ? (p.length % 2 ? p[(p.length - 1) / 2] : Math.round((p[p.length / 2 - 1] + p[p.length / 2]) / 2)) : 0 };
}

/* ---------- ikman.lk ---------- */

function vcIkmanData_(url) {
  const res = vcFetch_(url);
  if (res.getResponseCode() !== 200) return null;
  return vcIkmanParse_(res.getContentText());
}

/* the ads JSON inside an ikman.lk search page (null when the page has none) */
function vcIkmanParse_(html) {
  const i = html.indexOf("window.initialData = ");
  if (i < 0) return null;
  const j = html.indexOf("</script>", i);
  var d;
  try { d = JSON.parse(html.slice(i + 21, j).trim().replace(/;\s*$/, "")); } catch (e) { return null; }
  const data = d && d.serp && d.serp.ads && d.serp.ads.data;
  return data && data.ads ? data : null;
}

function vcIkman_(make, model, year, ikPath, ikBody) {
  const yq = year ? "&numeric.model_year.minimum=" + year + "&numeric.model_year.maximum=" + year : "";
  const q = encodeURIComponent(make + " " + model);
  const tries = [
    "https://ikman.lk/en/ads/sri-lanka/cars/" + vcSlug_(make) + "/" + vcSlug_(model) + "?sort=date&order=desc" + yq,
    "https://ikman.lk/en/ads/sri-lanka/cars?query=" + q + "&sort=date&order=desc" + yq,
    "https://ikman.lk/en/ads/sri-lanka/vehicles?query=" + q + (year ? "%20" + year : "") + "&sort=date&order=desc"
  ];
  /* ikman's own model page first (its slugs differ from ours, e.g. "wagonr-fx") */
  if (ikPath) tries.unshift("https://ikman.lk/en/ads/sri-lanka/" + ikPath + "?sort=date&order=desc" + yq +
                            (ikBody ? "&enum.body=" + ikBody : ""));
  var data = null, used = tries[tries.length - 1];
  for (var k = 0; k < tries.length && !data; k++) {
    const d = vcIkmanData_(tries[k]);
    if (d && d.ads.some(function (a) { return vcFits_(a.title, model, year); })) { data = d; used = tries[k]; }
  }
  const ads = [];
  ((data && data.ads) || []).forEach(function (a) {
    if (ads.length >= VC_MAX_ADS || !vcFits_(a.title, model, year)) return;   /* drops featured ads of other years */
    const when = vcWhen_(a);
    ads.push({ title: String(a.title || ""), price: String(a.price || ""), priceValue: vcPrice_(a.price),
               details: String(a.details || ""), location: String(a.location || ""), when: when,
               age: vcAgeMinutes_(when),
               url: "https://ikman.lk/en/ad/" + encodeURIComponent(String(a.slug || "")),
               imgs: vcIkmanImgs_(a) });
  });
  /* newest first: featured / top ads come first on ikman even when they are old */
  ads.sort(function (x, y) { return x.age - y.age; });
  return { site: "ikman.lk", searchUrl: used, ads: ads, summary: vcSummary_(ads) };
}

/* How long ago an ikman ad was posted or bumped up: "7 hours", "just now", "2 days".
   timeStamp is "bump_up" for a bumped ad; then lastBumpUpDate holds the age. */
function vcWhen_(a) {
  const t = String(a.timeStamp || "");
  return /_/.test(t) ? String(a.lastBumpUpDate || "") : t;
}

/* "7 hours" -> 420 minutes (unknown -> very old, so it sorts last) */
function vcAgeMinutes_(when) {
  const t = String(when || "").toLowerCase();
  if (/just now|now/.test(t)) return 0;
  const m = t.match(/(\d+)\s*(min|hour|day|week|month|year)/);
  if (!m) return 1e9;
  const per = { min: 1, hour: 60, day: 1440, week: 10080, month: 43200, year: 525600 };
  return Number(m[1]) * per[m[2]];
}

/* The ad's photos (up to 8) as base addresses: the app adds the size ("/620/466/fitted.jpg"). The Market tab shows
   the first one in the ads list and compares all of them with a customer's photos. */
function vcIkmanImgs_(a) {
  const im = a && a.images, slug = String(a && a.slug || "").replace(/[^a-z0-9-]/gi, "");
  if (!im || !im.ids || !/^https:\/\/[a-z0-9.-]+$/i.test(String(im.base_uri || ""))) return [];
  return im.ids.slice(0, 8).filter(function (id) { return /^[0-9a-f-]{20,40}$/i.test(id); })
    .map(function (id) { return im.base_uri + "/" + slug + "/" + id; });
}

/* ---------- riyasewana.com ---------- */

function vcRiyasewana_(make, model, year, type) {
  /* Riyasewana supports a year range as the final route segment (for example,
     /search/cars/toyota/aqua/2015-2015). The category follows the vehicle type; an unknown type searches every
     category (/search/<make>/<model>). */
  const cat = VC_RIYA_CATS[String(type || "")];
  const path = "/search/" + (cat ? cat + "/" : "") + vcSlug_(make) + "/" + vcSlug_(model) + (year ? "/" + year + "-" + year : "");
  const url = "https://riyasewana.com" + path;
  /* riyasewana.com refuses our server (Cloudflare). Google Translate's web page proxy (riyasewana-com.translate.goog)
     is let in, but it passes on our User-Agent, and Apps Script always adds "+https://script.google.com" to it, which
     riyasewana refuses. So the proxy page is read through the Jina reader (r.jina.ai: a free page reader that loads it
     as a normal browser and returns the HTML). Then the proxy directly, then riyasewana itself, in case one of them
     starts working. The ad titles and prices are English already. */
  const viaUrl = "https://riyasewana-com.translate.goog" + path + "?_x_tr_sl=si&_x_tr_tl=en&_x_tr_hl=en";
  const challenge = function (h) { return !/\/buy\//.test(h) && /Attention Required|cf-browser-verification|challenge-platform|Just a moment|captcha|unusual traffic/i.test(h); };
  const tries = [
    function () { return UrlFetchApp.fetch("https://r.jina.ai/" + viaUrl, { muteHttpExceptions: true, followRedirects: true,
                    headers: { "X-Return-Format": "html", "X-Timeout": "20" } }); },
    function () { return vcFetchBrowser_(viaUrl, "https://translate.google.com/"); },
    function () { return vcFetchBrowser_(url); }
  ];
  let html = "", codes = [];
  for (let i = 0; i < tries.length && (!html || challenge(html)); i++) {
    try {
      const res = tries[i](), code = res.getResponseCode();
      codes.push(code);
      html = code === 200 ? res.getContentText() : "";
      if (html && !/\/buy\//.test(html) && !/No (matching )?(ads|results|vehicles) found|0 Search Results/i.test(html) && i < tries.length - 1) html = "";
    } catch (e) { codes.push("error"); html = ""; }
  }
  if (!html || challenge(html)) {
    /* why = a short, harmless reason the app shows, so the cause can be seen */
    const why = html ? "a bot-check page" : "HTTP " + codes.join(" / ");
    return { site: "riyasewana.com", searchUrl: url, blocked: true, why: why, ads: [], summary: vcSummary_([]) };
  }
  /* Each ad card has two /buy/ links (photo and title): one record per ad address. The title is taken from the
     link's title attribute or text; the price, km and year from the card text after the link. */
  const cut = html.search(/Price Trend in Sri Lanka/i);   /* monthly averages at the bottom, not ads */
  if (cut > 0) html = html.slice(0, cut);
  const links = [], linkRe = /<a\b([^>]*\bhref\s*=\s*["']([^"']*\/buy\/[^"']*)["'][^>]*)>([\s\S]*?)<\/a\s*>/gi;
  var m;
  while ((m = linkRe.exec(html)) && links.length < 400) links.push({ start: m.index, end: linkRe.lastIndex, attrs: m[1], href: m[2], body: m[3] });
  const byUrl = {}, order = [];
  links.forEach(function (a, i) {
    const p = a.href.replace(/&amp;/g, "&").match(/\/buy\/([^?#"']+)/);
    if (!p) return;
    const adUrl = "https://riyasewana.com/buy/" + p[1];
    const next = links[i + 1];
    const text = vcText_(html.slice(a.start, Math.min(html.length, a.end + 2200, next ? next.start : html.length)));
    const attrTitle = a.attrs.match(/\btitle\s*=\s*(["'])(.*?)\1/i);
    if (!byUrl[adUrl]) { byUrl[adUrl] = { title: "", price: "", priceValue: 0, km: "", year: "", url: adUrl }; order.push(adUrl); }
    const o = byUrl[adUrl];
    if (!o.title) o.title = vcText_(attrTitle ? attrTitle[2] : a.body);
    if (!o.priceValue) {
      const pm = text.match(/Rs\.?\s*[\d,]{5,}/i);
      if (pm) { o.price = pm[0].replace(/\s+/g, " ").trim(); o.priceValue = vcPrice_(pm[0]); }
    }
    if (!o.km) { const k = text.match(/[\d,.]+\s*km\b/i); if (k) o.km = k[0]; }
    /* the ad's main photo: the list shows the small copy ("/thumb/thumb<name>"), the full one is "/uploads/<name>" */
    if (!o.img) { const t = (a.body + " " + text).match(/riyasewana\.com\/thumb\/thumb([a-z0-9-]+\.jpe?g)/i) || a.body.match(/\/thumb\/thumb([a-z0-9-]+\.jpe?g)/i); if (t) o.img = t[1]; }
    if (!o.year) { const y = text.match(/\b(?:19|20)\d{2}\b/); if (y) o.year = y[0]; }
  });
  const ads = [];
  order.forEach(function (u) {
    const a = byUrl[u];
    if (ads.length >= VC_RIYA_MAX_ADS || !a.title || !vcFits_(a.title, model, "")) return;
    /* the year: the one in the title (riyasewana titles end with it), otherwise the first year in the card */
    const ty = a.title.match(/\b(?:19|20)\d{2}\b/g);
    const adYear = ty ? ty[ty.length - 1] : a.year;
    if (year && adYear && adYear !== String(year)) return;   /* promoted ads of other years at the top of the page */
    ads.push({ title: a.title, price: a.price, priceValue: a.priceValue, details: a.km || adYear || "", location: "", when: "", url: a.url,
               thumb: a.img ? "https://riyasewana.com/thumb/thumb" + a.img : "", imgs: a.img ? ["https://riyasewana.com/uploads/" + a.img] : [] });
  });
  const out = { site: "riyasewana.com", searchUrl: url, ads: ads, summary: vcSummary_(ads) };
  /* The page loaded but nothing was recognised: say how much came back, so the parser can be fixed */
  if (!ads.length) out.why = "page loaded (" + html.length + " chars, " + order.length + " ads found) but no matching ads";
  return out;
}

/* Decode the HTML entities commonly used in listing titles and card text. */
function vcText_(html) {
  return String(html || "").replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/\s+/g, " ").trim();
}

/* ==================================================================
   CR BOOK SCAN (Valuations tab "Scan CR book")
   The app sends a photo (or PDF) of the vehicle registration certificate; Google Drive's free OCR
   turns it into text: the photo is uploaded as a Google Doc (Drive converts it with OCR), the text is
   read, and the Doc is deleted at once. Nothing is kept. The app finds Make (12), Model (13),
   YOM (19) and the chassis / engine numbers in the text.
   Needs the Drive advanced service (appsscript.json "dependencies").
   ================================================================== */
function crScan_(b64, mime) {
  b64 = String(b64 || "");
  if (!b64) throw new Error("No photo was received.");
  if (b64.length > 9 * 1024 * 1024) throw new Error("The photo is too large. Please take it again.");
  mime = /^(image\/(jpeg|png|gif|bmp|webp)|application\/pdf)$/.test(String(mime)) ? String(mime) : "image/jpeg";
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), mime, "cr-scan");
  let id = "";
  try {
    const f = Drive.Files.create({ name: "MasterCAL CR scan (temporary)", mimeType: "application/vnd.google-apps.document" },
                                 blob, { ocrLanguage: "en", fields: "id" });
    id = f.id;
    const r = UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/files/" + id + "/export?mimeType=text%2Fplain",
                                { headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error("Google OCR could not read the photo (" + r.getResponseCode() + ").");
    return { text: r.getContentText("UTF-8") };
  } finally {
    if (id) {
      try { Drive.Files.remove(id); }
      catch (e) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e2) {} }
    }
  }
}


/* =========================================================
   VALUATION GRADES (Market tab, set in the Admin tab "Valuation grades & exposure")
   Each grade: val = company valuation as % of the estimated market value, exp = maximum exposure as % of that valuation.
   Kept in the Script property VC_VAL_GRADES (JSON); the defaults below until an admin saves.
========================================================= */
const VC_VAL_GRADES_DEFAULT = [
  { g: "A", val: 130, exp: 60 }, { g: "B", val: 130, exp: 60 }, { g: "C", val: 117, exp: 60 },
  { g: "D", val: 100, exp: 50 }, { g: "Z", val: 100, exp: 50 }
];
function vcValGradesClean_(list) {
  if (!Array.isArray(list)) throw new Error("No grades were sent.");
  const seen = {}, out = [];
  list.slice(0, 12).forEach(function (x) {
    const g = String(x && x.g || "").trim().toUpperCase(), val = Number(x && x.val), exp = Number(x && x.exp);
    if (!/^[A-Z][A-Z0-9+]{0,2}$/.test(g)) throw new Error("Grade \"" + g + "\": use a letter (A–Z).");
    if (seen[g]) throw new Error("Grade " + g + " is listed twice.");
    if (!(val >= 10 && val <= 300)) throw new Error("Grade " + g + ": the valuation % must be 10–300.");
    if (!(exp >= 0 && exp <= 100)) throw new Error("Grade " + g + ": the maximum exposure % must be 0–100.");
    seen[g] = 1; out.push({ g: g, val: Math.round(val * 100) / 100, exp: Math.round(exp * 100) / 100 });
  });
  if (!out.length) throw new Error("Add at least one grade.");
  return out;
}
function vcValGrades_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("VC_VAL_GRADES");
    if (raw) return vcValGradesClean_(JSON.parse(raw));
  } catch (e) {}
  return VC_VAL_GRADES_DEFAULT;
}
function adminValGradesSave_(adminKey, list) {
  const clean = vcValGradesClean_(list);
  PropertiesService.getScriptProperties().setProperty("VC_VAL_GRADES", JSON.stringify(clean));
  PropertiesService.getScriptProperties().setProperty("VC_VAL_GRADES_BY", String(adminKey || "") + " " + new Date().toISOString());
  return clean;
}
