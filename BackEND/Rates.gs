/******************************************************
 * MasterCAL Pro — Rates.gs
 * Admin tab "Rates & Charges" (Standalone app): read and change the rates in the MASTER sheet without
 * opening the Google Sheet.
 *
 *   CALCULATOR_TEMPLATE AY:BL  product table  (MAXIMUM BA:BE · CAPITALIZED BF:BI · CATEGORY BJ:BL)
 *   CALCULATOR_TEMPLATE AR:AT  minimum service charge slabs (category · facility value from · minimum)
 *   Charges A:C                 charges (category · charge · amount)
 *
 * Only cells that hold a plain value can be changed (a formula cell is shown locked). Every change is
 * written to the hidden _RATES_LOG sheet (who, when, old, new). After saving, the master version is
 * bumped (the PWA users' sheet copies refresh) and the Standalone app is published with the new rates.
 ******************************************************/

var RATES_SHEET = "CALCULATOR_TEMPLATE", RATES_LOG_SHEET = "_RATES_LOG", RATES_CHARGES_SHEET = "Charges";
var RATES_FIRST_ROW = 3;   /* AY2 = "PRODUCTS" header, products from row 3 */
var RATES_FIELDS = [
  { col: "BA", label: "Exposure",          t: "pct",   group: "max" },
  { col: "BB", label: "Period (months)",   t: "int",   group: "max" },
  { col: "BC", label: "Last bulk rental",  t: "pct",   group: "max" },
  { col: "BD", label: "BIC",               t: "pct",   group: "max" },
  { col: "BE", label: "Stamp duty",        t: "pct",   group: "max" },
  { col: "BF", label: "Stamp duty",        t: "yesno", group: "cap" },
  { col: "BG", label: "Insurance",         t: "yesno", group: "cap" },
  { col: "BH", label: "BIC",               t: "yesno", group: "cap" },
  { col: "BI", label: "Finance charges",   t: "money", group: "cap" },
  { col: "BJ", label: "Mode",              t: "list",  group: "cat" },
  { col: "BK", label: "Type",              t: "list",  group: "cat" },
  { col: "BL", label: "Charges category",  t: "list",  group: "cat" }
];
var RATES_GROUP_NAME = { max: "Maximum", cap: "Capitalised", cat: "Category" };

function ratesColNum_(a) { var n = 0; for (var i = 0; i < a.length; i++) n = n * 26 + (a.charCodeAt(i) - 64); return n; }
function ratesPlain_(v) { return v instanceof Date ? v.toISOString() : v; }
function ratesUniq_(list) {
  var out = [];
  list.forEach(function (v) { v = String(v == null ? "" : v).trim(); if (v && out.indexOf(v) < 0) out.push(v); });
  return out;
}
function ratesFmt_(t, v) {
  if (v === "" || v == null) return "";
  if (t === "yesno" || t === "list") return String(v);
  var n = Number(v); if (isNaN(n)) return String(v);
  if (t === "pct") return (Math.round(n * 1e6) / 1e4) + "%";
  if (t === "int") return String(Math.round(n));
  return n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/* Everything the screen shows, plus cells = { "SHEET!A1": {t, v, lock, item, opts} } used to check a save. */
function ratesRead_() {
  var ss = master_(), s = ss.getSheetByName(RATES_SHEET);
  if (!s) throw new Error("Sheet '" + RATES_SHEET + "' not found.");
  if (String(s.getRange("AY2").getDisplayValue()).trim().toUpperCase() !== "PRODUCTS")
    throw new Error("CALCULATOR_TEMPLATE AY2 is not 'PRODUCTS': the product table has moved, so the rates cannot be edited here.");
  var cells = {};
  var last = Math.max(s.getLastRow(), RATES_FIRST_ROW);

  /* product table AY:BL */
  var c0 = ratesColNum_("AY"), nC = ratesColNum_("BL") - c0 + 1, nR = last - RATES_FIRST_ROW + 1;
  var pr = s.getRange(RATES_FIRST_ROW, c0, nR, nC), V = pr.getValues(), F = pr.getFormulas();
  var rows = [];
  for (var i = 0; i < nR; i++) { if (String(V[i][0]).trim() === "") break; rows.push(i); }
  /* service charge slabs AR:AT (AR1 = header) */
  var sr = s.getRange(2, ratesColNum_("AR"), Math.max(last - 1, 1), 3), SV = sr.getValues(), SF = sr.getFormulas();
  var catsSvc = ratesUniq_(SV.map(function (r) { return r[0]; }));
  var opts = {};
  RATES_FIELDS.forEach(function (f) {
    if (f.t !== "list") return;
    var j = ratesColNum_(f.col) - c0;
    opts[f.col] = ratesUniq_(rows.map(function (i) { return V[i][j]; }).concat(f.col === "BL" ? catsSvc : []));
  });
  var products = rows.map(function (i) {
    var row = RATES_FIRST_ROW + i, name = String(V[i][0]).trim(), pc = {};
    RATES_FIELDS.forEach(function (f) {
      var j = ratesColNum_(f.col) - c0, v = ratesPlain_(V[i][j]), lock = !!F[i][j];
      if (f.t === "yesno") v = String(v).trim().toUpperCase();
      pc[f.col] = { v: v, lock: lock };
      cells[RATES_SHEET + "!" + f.col + row] = { t: f.t, v: v, lock: lock, opts: opts[f.col],
        item: name + " · " + RATES_GROUP_NAME[f.group] + " " + f.label.toLowerCase() };
    });
    return { name: name, row: row, cells: pc };
  });

  var service = [];
  for (var k = 0; k < SV.length; k++) {
    var cat = String(SV[k][0]).trim(); if (!cat) continue;
    var r2 = k + 2, as = { v: ratesPlain_(SV[k][1]), lock: !!SF[k][1] }, at = { v: ratesPlain_(SV[k][2]), lock: !!SF[k][2] };
    service.push({ row: r2, cat: cat, AS: as, AT: at });
    cells[RATES_SHEET + "!AS" + r2] = { t: "money", v: as.v, lock: as.lock, item: "Service charge · " + cat + " · facility from" };
    cells[RATES_SHEET + "!AT" + r2] = { t: "money", v: at.v, lock: at.lock, item: "Service charge · " + cat + " · from " + ratesFmt_("money", as.v) + " · minimum" };
  }

  var charges = [], ch = ss.getSheetByName(RATES_CHARGES_SHEET);
  if (ch && ch.getLastRow() >= 2) {
    var cr = ch.getRange(2, 1, ch.getLastRow() - 1, 3), CV = cr.getValues(), CF = cr.getFormulas();
    for (var m = 0; m < CV.length; m++) {
      var nm = String(CV[m][1]).trim(); if (!nm) continue;
      var r3 = m + 2, cc = { v: ratesPlain_(CV[m][2]), lock: !!CF[m][2] };
      if (cc.v !== "" && isNaN(Number(cc.v))) continue;   /* not an amount */
      charges.push({ row: r3, cat: String(CV[m][0]).trim(), name: nm, C: cc });
      cells[RATES_CHARGES_SHEET + "!C" + r3] = { t: "money", v: cc.v, lock: cc.lock, item: String(CV[m][0]).trim() + " · " + nm };
    }
  }

  var fields = RATES_FIELDS.map(function (f) { return { col: f.col, label: f.label, t: f.t, group: f.group, opts: opts[f.col] }; });
  return { data: { fields: fields, products: products, service: service, charges: charges, log: ratesLog_(15) }, cells: cells };
}

function ratesLog_(n) {
  var s = master_().getSheetByName(RATES_LOG_SHEET);
  if (!s || s.getLastRow() < 2) return [];
  var cnt = Math.min(n, s.getLastRow() - 1), v = s.getRange(s.getLastRow() - cnt + 1, 1, cnt, 5).getValues();
  return v.reverse().map(function (r) {
    return { when: r[0] instanceof Date ? Utilities.formatDate(r[0], master_().getSpreadsheetTimeZone(), "yyyy-MM-dd HH:mm") : String(r[0]),
             who: String(r[1]), item: String(r[2]), from: String(r[3]), to: String(r[4]) };
  });
}

/* Admin tab: the rates screen */
function adminRates_() { return ratesRead_().data; }

/* Check one new value against the cell's type. Returns the value to write, or throws. */
function ratesClean_(cell, value) {
  if (cell.t === "yesno") {
    var y = String(value).trim().toUpperCase();
    if (y !== "YES" && y !== "NO") throw new Error(cell.item + ": choose YES or NO.");
    return y;
  }
  if (cell.t === "list") {
    var l = String(value).trim();
    if ((cell.opts || []).indexOf(l) < 0) throw new Error(cell.item + ": not one of the listed choices.");
    return l;
  }
  var n = Number(String(value).replace(/,/g, ""));
  if (String(value).trim() === "" || isNaN(n) || n < 0) throw new Error(cell.item + ": enter a number of 0 or more.");
  if (cell.t === "pct" && n > 1) throw new Error(cell.item + ": a percentage must be between 0% and 100%.");
  if (cell.t === "int") n = Math.round(n);
  return n;
}
function ratesSame_(a, b) {
  return String(a) === String(b) || (String(a).trim() !== "" && String(b).trim() !== "" && !isNaN(Number(a)) && Number(a) === Number(b));
}

/* changes: [{ id: "SHEET!A1", value, old }]. All or nothing: every change is checked before anything is written.
   old = the value the admin's screen showed; a cell that changed since then is refused (reload and try again). */
function adminRatesSave_(adminKey, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Error("Nothing to save.");
  if (changes.length > 200) throw new Error("Too many changes at once.");
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var plan = [];
  try {
    var cells = ratesRead_().cells, seen = {};
    changes.forEach(function (c) {
      var id = String(c && c.id || ""), cell = cells[id];
      if (!cell) throw new Error("This value cannot be changed here: " + id);
      if (seen[id]) throw new Error("The same value was sent twice: " + cell.item);
      seen[id] = 1;
      if (cell.lock) throw new Error(cell.item + " is a formula and cannot be changed here.");
      if (!ratesSame_(cell.v, c.old)) throw new Error(cell.item + " was changed by someone else meanwhile (now " + ratesFmt_(cell.t, cell.v) + "). Reload the rates and try again.");
      var v = ratesClean_(cell, c.value);
      if (!ratesSame_(cell.v, v)) plan.push({ id: id, cell: cell, value: v });
    });
    if (!plan.length) throw new Error("No value is different from the sheet.");

    var ss = master_();
    plan.forEach(function (p) {
      var a = p.id.split("!");
      ss.getSheetByName(a[0]).getRange(a[1]).setValue(p.value);
    });
    var log = ss.getSheetByName(RATES_LOG_SHEET);
    if (!log) {
      log = ss.insertSheet(RATES_LOG_SHEET);
      log.getRange(1, 1, 1, 6).setValues([["When", "By", "Item", "Old", "New", "Cell"]]).setFontWeight("bold");
      log.hideSheet();
    }
    var who = ratesWho_(adminKey), now = new Date();
    log.getRange(log.getLastRow() + 1, 1, plan.length, 6).setValues(plan.map(function (p) {
      return [now, who, p.cell.item, ratesFmt_(p.cell.t, p.cell.v), ratesFmt_(p.cell.t, p.value), p.id];
    }));
    SpreadsheetApp.flush();
    bumpMasterVersion_();   /* the PWA users' sheet copies refresh (a script write does not fire the edit trigger) */
  } finally {
    lock.releaseLock();
  }

  /* the Standalone app gets the new rates (same as the "Update app" button) */
  var published = false, pubError = "";
  try { standaloneAdminPublish_(); published = true; }
  catch (e) { pubError = String(e && e.message ? e.message : e); }
  return { saved: plan.length, published: published, publishError: pubError, rates: ratesRead_().data };
}

/* "Name (+9477…)" of the admin, for the change log */
function ratesWho_(key) {
  var name = "";
  try {
    var s = getUsersSheet_(), n = Math.max(s.getLastRow(), 1), d = s.getRange(1, 1, n, 2).getValues();
    for (var i = 1; i < n; i++) if (normEmail_(d[i][0]) === normEmail_(key)) { name = String(d[i][1] || "").trim(); break; }
  } catch (e) {}
  var phone = ""; try { phone = keyToPhone_(key); } catch (e) {}
  return (name ? name + " " : "") + (phone ? "(" + phone + ")" : String(key));
}
