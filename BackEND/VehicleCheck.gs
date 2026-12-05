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

function checkVehicle_(make, model, year, grade, type, brandKey, modelKey, kw) {
  make  = String(make  || "").trim().slice(0, 40);
  model = String(model || "").trim().slice(0, 40);
  year  = String(year  || "").trim();
  grade = String(grade || "").trim().slice(0, 30);
  if (!make || !model) throw new Error("Please select a make and model.");
  if (year && !/^(19|20)\d\d$/.test(year)) throw new Error("Please enter a valid year (e.g. 2015).");
  /* ikman.lk's own path for this model when the app picked it from ikman's list */
  const ikPath = vcKey_(modelKey) ? vcIkmanPath_(type, brandKey, modelKey) : "";
  const ikBody = ikPath ? (VC_IKMAN_CATS[String(type)].body || "") : "";
  /* lorries: Body / Length filters (words in the ad title); then up to 3 ikman pages are read, so enough ads are left */
  kw = vcKwClean_(kw);
  const kwKey = kw ? "|" + kw.body + "|" + kw.length : "";

  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (e) {}
  const ck = "vc7_" + (make + "|" + model + "|" + year + "|" + grade + "|" + ikPath + "|" + type + kwKey).toLowerCase().replace(/\s+/g, " ");
  if (cache) { try { const hit = cache.get(ck); if (hit) return JSON.parse(hit); } catch (e) {} }

  const out = {
    make: make, model: model, year: year, grade: grade,
    ikman: vcKw_(vcGrade_(vcSafe_(function () { return vcIkman_(make, model, year, ikPath, ikBody, kw ? 3 : 1); }), grade), kw),
    riyasewana: vcKw_(vcGrade_(vcSafe_(function () { return vcRiyasewana_(make, model, year, type); }), grade), kw)
  };
  if (cache) { try { cache.put(ck, JSON.stringify(out), VC_CACHE_SECONDS); } catch (e) {} }
  return out;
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

function vcIkman_(make, model, year, ikPath, ikBody, pages) {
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
  /* more pages of the same search (lorry filters keep only some of the ads) */
  var raw = (data && data.ads) || [];
  pages = Math.min(Math.max(Number(pages) || 1, 1), 4);
  if (data && pages > 1) {
    const total = Number(data.paginationData && data.paginationData.total) || 0;
    const more = [];
    for (var pg = 2; pg <= pages && (pg - 1) * 25 < total; pg++) more.push(used + "&page=" + pg);
    if (more.length) {
      const seen = {};
      raw.forEach(function (a) { seen[a.slug] = 1; });
      UrlFetchApp.fetchAll(more.map(function (u) {
        return { url: u, muteHttpExceptions: true, followRedirects: true, headers: { "User-Agent": VC_UA, "Accept-Language": "en-US,en;q=0.9" } };
      })).forEach(function (res) {
        const d = res.getResponseCode() === 200 ? vcIkmanParse_(res.getContentText()) : null;
        ((d && d.ads) || []).forEach(function (a) { if (!seen[a.slug]) { seen[a.slug] = 1; raw.push(a); } });
      });
    }
  }
  const ads = [];
  raw.forEach(function (a) {
    if (ads.length >= VC_MAX_ADS * pages || !vcFits_(a.title, model, year)) return;   /* drops featured ads of other years */
    const when = vcWhen_(a);
    ads.push({ title: String(a.title || ""), price: String(a.price || ""), priceValue: vcPrice_(a.price),
               details: String(a.details || ""), location: String(a.location || ""), when: when,
               age: vcAgeMinutes_(when),
               url: "https://ikman.lk/en/ad/" + encodeURIComponent(String(a.slug || "")) });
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

/* ---------- riyasewana.com ---------- */

function vcRiyasewana_(make, model, year, type) {
  /* Riyasewana supports a year range as the final route segment (for example,
     /search/cars/toyota/aqua/2015-2015). Search there directly when a year was
     selected; otherwise use the model route. */
  /* the category follows the vehicle type; an unknown type searches every category (/search/<make>/<model>) */
  const cat = VC_RIYA_CATS[String(type || "")];
  const url = "https://riyasewana.com/search/" + (cat ? cat + "/" : "") + vcSlug_(make) + "/" + vcSlug_(model) +
              (year ? "/" + year + "-" + year : "");
  const res = vcFetchBrowser_(url);
  const code = res.getResponseCode();
  const html = code === 200 ? res.getContentText() : "";
  const challenge = /Attention Required|cf-browser-verification|challenge-platform|Just a moment|captcha/i.test(html);
  if (!html || challenge) {
    /* why = a short, harmless reason the app shows, so the cause can be seen */
    const why = challenge ? "HTTP 200 but a bot-check page (Cloudflare)" : "HTTP " + code + (code === 200 ? " (empty page)" : "");
    return { site: "riyasewana.com", searchUrl: url, blocked: true, why: why, ads: [], summary: vcSummary_([]) };
  }
  const ads = [];
  /* Legacy cards used <li class="item">; current cards expose /buy/ links.
     Work from each ad link and a bounded surrounding fragment so class-name
     changes do not silently make every result disappear. */
  const links = [];
  const linkRe = /<a\b([^>]*\bhref\s*=\s*["']([^"']*\/buy\/[^"']*)["'][^>]*)>([\s\S]*?)<\/a\s*>/gi;
  var m;
  while ((m = linkRe.exec(html)) && links.length < VC_MAX_ADS * 4) {
    links.push({ start: m.index, end: linkRe.lastIndex, attrs: m[1], href: m[2], body: m[3] });
  }
  /* Keep the old item-based source compatible while also handling /buy/ cards. */
  const legacyItems = html.split(/<li[^>]+class=["'][^"']*\bitem\b[^"']*["']/i).slice(1);
  legacyItems.forEach(function (it) {
    const a = it.match(/<h2[^>]*>\s*<a[^>]+href=["']([^"']+)["'][^>]*(?:title=["']([^"']*)["'])?[^>]*>([\s\S]*?)<\/a>/i);
    if (!a || /\/buy\//i.test(a[1])) return;
    links.push({ start: -1, end: -1, href: a[1], attrs: a[0].slice(0, a[0].indexOf(">") + 1), body: a[3], fragment: it });
  });
  links.forEach(function (a, index) {
    if (ads.length >= VC_MAX_ADS) return;
    const nextLink = links.slice(index + 1).find(function (x) { return x.start >= 0; });
    const end = a.end >= 0 ? Math.min(html.length, a.end + 2200, nextLink ? nextLink.start : html.length) : html.length;
    const fragment = a.fragment || html.slice(a.start >= 0 ? a.start : 0, end);
    const attrTitle = a.attrs.match(/\btitle\s*=\s*(["'])(.*?)\1/i);
    const title = vcText_(attrTitle ? attrTitle[2] : a.body);
    /* Riyasewana puts the manufacture year in the ad card, not reliably in its
       title. Match the model from the title and the year from the card below. */
    if (!title || !vcFits_(title, model, "")) return;
    const text = vcText_(fragment);
    const priceMatch = text.match(/Rs\.?\s*[\d,]+(?:\.\d+)?(?:\s*(?:million|mn|lakhs?))?/i);
    const kmMatch = text.match(/[\d,.]+\s*km\b/i);
    const yearMatch = text.match(/\b(?:19|20)\d{2}\b/);
    if (year && yearMatch && yearMatch[0] !== year) return;
    const price = priceMatch ? priceMatch[0].replace(/\s+/g, " ").trim() : "";
    const absoluteUrl = /^https?:\/\//i.test(a.href) ? a.href : "https://riyasewana.com" + (a.href.charAt(0) === "/" ? "" : "/") + a.href;
    ads.push({ title: title, price: price, priceValue: vcPrice_(price),
               details: kmMatch ? kmMatch[0] : (yearMatch ? yearMatch[0] : ""), location: "", when: "", url: absoluteUrl });
  });
  const out = { site: "riyasewana.com", searchUrl: url, ads: ads, summary: vcSummary_(ads) };
  /* The page loaded but nothing was recognised: say how much came back, so the parser can be fixed */
  if (!ads.length) out.why = "page loaded (" + html.length + " chars, " + links.length + " ad links found) but no matching ads";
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

/* ==================================================================
   LORRIES (Market tab, Vehicle Type = Lorry)
   1. Body / Length filters: only the ads whose title says it ("Freezer", "14.5 ft", "14 1/2", "10/5" ...).
   2. Lorry price guide: the most advertised lorry models on ikman.lk, and the asking prices of each in
      year bands (middle half of the ads + median). Built from ikman once a day and kept in the
      Script Properties, so it opens at once for everyone.
   ================================================================== */
const VC_LORRY_BODIES = {
  "Freezer": /freez|chiller|refrig|\bcool(er|ing)?\b|-\s?\d+\s?°?\s?c\b/i,
  "Closed / Box": /\bclos|\bbox\b|container|covered|wing\s*body|al+u?minium|aluminum/i,
  "Open": /\bopen\b|half\s*body|full\s*body|flat\s*bed/i,
  "Tipper": /tipp|\bdump|tipping/i,
  "Crew cab / Dual purpose": /crew|double\s*cab|\bd\s*\/?\s*cab|du[ae]l\s*-?\s*purpose|\bd\s*\/\s*p\b/i
};
const VC_LORRY_LENGTHS = ["8", "9.5", "10.5", "12.5", "14.5", "16.5", "17.5", "19.5", "20", "22", "24"];

function vcKwClean_(kw) {
  if (!kw || typeof kw !== "object") return null;
  const body = VC_LORRY_BODIES[String(kw.body || "")] ? String(kw.body) : "";
  const length = VC_LORRY_LENGTHS.indexOf(String(kw.length || "")) >= 0 ? String(kw.length) : "";
  return body || length ? { body: body, length: length } : null;
}

/* "14.5" -> 14.5 / 14/5 / 14'5 / 14 1/2 / 14½ ; "20" -> 20 ft / 20 feet / 20' */
function vcLengthRe_(len) {
  const w = String(len).split(".")[0], half = /\.5$/.test(len);
  return half ? new RegExp("(^|[^\\d.])" + w + "\\s*(?:[.\\/',]\\s*5|\\s+1\\s*\\/\\s*2|½)(?!\\d)", "i")
              : new RegExp("(^|[^\\d.])" + w + "\\s*(?:ft|feet|foot|'|\")(?![a-z])", "i");
}

function vcKw_(r, kw) {
  if (!kw || !r || !r.ads) return r;
  const res = [];
  if (kw.body) res.push(VC_LORRY_BODIES[kw.body]);
  if (kw.length) res.push(vcLengthRe_(kw.length));
  const before = r.ads.length;
  r.ads = r.ads.filter(function (a) { return res.every(function (re) { return re.test(String(a.title || "")); }); });
  r.summary = vcSummary_(r.ads);
  if (!r.ads.length && before) r.why = before + " ads found, but none says " + [kw.body, kw.length ? kw.length + " ft" : ""].filter(Boolean).join(" + ") + " in its title";
  return r;
}

const VC_LG_BANDS = [[1970, 2005, "2005 & older"], [2006, 2010, "2006 – 2010"], [2011, 2015, "2011 – 2015"],
                     [2016, 2020, "2016 – 2020"], [2021, 2100, "2021 & newer"]];
const VC_LG_PROP = "VC_LORRY_GUIDE_V1", VC_LG_HOURS = 24, VC_LG_MODELS = 14;

/* vcLorryGuide  args = [ refresh? ]  ->  { at, bands: [label], rows: [ { brand, model, brandKey, modelKey, ads,
   cells: [ { n, total, q1, med, q3 } | null ] } ] } */
function vcLorryGuide_(refresh) {
  const props = PropertiesService.getScriptProperties();
  var old = null;
  try { old = JSON.parse(props.getProperty(VC_LG_PROP) || "null"); } catch (e) {}
  if (old && old.rows && old.rows.length && !(refresh && Date.now() - old.at > 3600e3) && Date.now() - old.at < VC_LG_HOURS * 3600e3) return old;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { if (old) return old; lock.waitLock(60000); }
  try {
    try { const again = JSON.parse(props.getProperty(VC_LG_PROP) || "null"); if (again && again.at !== (old && old.at) && again.rows.length) return again; } catch (e) {}
    const out = vcLorryGuideBuild_();
    if (out.rows.length) { try { props.setProperty(VC_LG_PROP, JSON.stringify(out)); } catch (e) {} }
    else if (old) return old;
    return out;
  } finally { lock.releaseLock(); }
}

function vcFetchAllIkman_(urls) {
  const out = [];
  for (var i = 0; i < urls.length; i += 20) {
    UrlFetchApp.fetchAll(urls.slice(i, i + 20).map(function (u) {
      return { url: u, muteHttpExceptions: true, followRedirects: true, headers: { "User-Agent": VC_UA, "Accept-Language": "en-US,en;q=0.9" } };
    })).forEach(function (res) { out.push(res.getResponseCode() === 200 ? res.getContentText() : ""); });
  }
  return out;
}
function vcIkmanFilters_(html) {
  const i = html.indexOf("window.initialData = ");
  if (i < 0) return null;
  try {
    const d = JSON.parse(html.slice(i + 21, html.indexOf("</script>", i)).trim().replace(/;\s*$/, ""));
    return (d && d.serp && d.serp.filtersMeta && d.serp.filtersMeta.dynamic) || null;
  } catch (e) { return null; }
}
function vcQuart_(p, q) {   /* p sorted */
  const x = (p.length - 1) * q, lo = Math.floor(x), hi = Math.ceil(x);
  return p[lo] + (p[hi] - p[lo]) * (x - lo);
}
const vcR10k_ = function (v) { return Math.round(v / 10000) * 10000; };

function vcLorryGuideBuild_() {
  const base = "https://ikman.lk/en/ads/sri-lanka/lorries";
  /* 1. brands with the most lorry ads */
  const top = vcIkmanFilters_(vcFetchAllIkman_([base])[0] || "") || [];
  const brandF = top.filter(function (f) { return f.key === "brand"; })[0];
  const brands = ((brandF && brandF.values) || []).filter(function (v) { return v.count >= 10; })
    .sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
  /* 2. their models (ikman lists a brand's models on the brand page) */
  const models = [];
  vcFetchAllIkman_(brands.map(function (b) { return base + "/" + b.key; })).forEach(function (html, k) {
    const dyn = vcIkmanFilters_(html) || [];
    const bf = dyn.filter(function (f) { return f.key === "brand"; })[0];
    const me = bf && (bf.values || []).filter(function (v) { return v.key === brands[k].key; })[0];
    ((me && me.children) || []).forEach(function (c) {
      if (c.count >= 8 && !/(^|-)other-model$/.test(c.key))
        models.push({ brand: String(brands[k].label), brandKey: String(brands[k].key), model: String(c.label), modelKey: String(c.key), ads: Number(c.count) });
    });
  });
  models.sort(function (a, b) { return b.ads - a.ads; });
  const rows = models.slice(0, VC_LG_MODELS);
  /* 3. each model in each year band (ikman's own year filter) */
  const urls = [];
  rows.forEach(function (r) {
    const path = base + "/" + r.brandKey + "/" + (r.modelKey.indexOf(r.brandKey + "-") === 0 ? r.modelKey.slice(r.brandKey.length + 1) : r.modelKey);
    VC_LG_BANDS.forEach(function (b) {
      urls.push(path + "?sort=date&order=desc&numeric.model_year.minimum=" + b[0] + "&numeric.model_year.maximum=" + b[1]);
    });
  });
  const pages = vcFetchAllIkman_(urls);
  rows.forEach(function (r, i) {
    r.cells = VC_LG_BANDS.map(function (b, j) {
      const d = pages[i * VC_LG_BANDS.length + j] ? vcIkmanParse_(pages[i * VC_LG_BANDS.length + j]) : null;
      if (!d) return null;
      const p = d.ads.map(function (a) { return vcPrice_(a.price); }).filter(function (v) { return v >= 100000 && v <= 500000000; })
                 .sort(function (x, y) { return x - y; });
      if (!p.length) return null;
      return { n: p.length, total: Number(d.paginationData && d.paginationData.total) || p.length,
               q1: vcR10k_(vcQuart_(p, 0.25)), med: vcR10k_(vcQuart_(p, 0.5)), q3: vcR10k_(vcQuart_(p, 0.75)) };
    });
  });
  return { at: Date.now(), bands: VC_LG_BANDS.map(function (b) { return b[2]; }),
           rows: rows.filter(function (r) { return r.cells.some(Boolean); }) };
}
