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
var RATES_LAST_ROW = 20;   /* several formulas look the product up in AY1:BJ20 / AY1:BK20 / AY1:BI20: a product below row 20 would not be found */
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
      var nm = String(CV[m][1]).trim();
      if (!nm && String(CV[m][0]).trim() === "") break;   /* first block only: a blank row ends it (another table follows) */
      if (!nm) continue;
      var r3 = m + 2, cc = { v: ratesPlain_(CV[m][2]), lock: !!CF[m][2] };
      if (cc.v !== "" && isNaN(Number(cc.v))) continue;   /* not an amount */
      charges.push({ row: r3, cat: String(CV[m][0]).trim(), name: nm, C: cc });
      cells[RATES_CHARGES_SHEET + "!C" + r3] = { t: "money", v: cc.v, lock: cc.lock, item: String(CV[m][0]).trim() + " · " + nm };
    }
  }

  var fields = RATES_FIELDS.map(function (f) { return { col: f.col, label: f.label, t: f.t, group: f.group, opts: opts[f.col] }; });
  var limits = { maxProducts: RATES_LAST_ROW - RATES_FIRST_ROW + 1, freeProducts: RATES_LAST_ROW - RATES_FIRST_ROW + 1 - products.length };
  return { data: { fields: fields, products: products, service: service, charges: charges, limits: limits, log: ratesLog_(15) }, cells: cells,
           svcEnd: 2 + SV.length, svcRows: service, chargeRows: charges, productCount: products.length, opts: opts };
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

/* changes (from the Admin tab list, saved together, all or nothing — everything is checked before anything is written):
     { kind:"set", id:"SHEET!A1", value, old }     old = the value the admin's screen showed; refused if the cell changed since
     { kind:"addProduct", name, values:{BA..BL} }  next free row of the product table (AY3:BL20)
     { kind:"addSlab", cat, from, min }            minimum service charge slab; the AR:AT list is rewritten sorted
     { kind:"addCharge", cat, name, amount }       Charges: inserted (A:C only) after the last row of that category */
function ratesName_(x, what, max) {
  var t = String(x == null ? "" : x).trim();
  if (!t) throw new Error("Enter the " + what + ".");
  if (t.length > max) throw new Error("The " + what + " is too long.");
  if (/^[=+\-@']/.test(t)) throw new Error("The " + what + " cannot start with = + - @ '");
  return t;
}
function ratesNum_(x, what) {
  var n = Number(String(x == null ? "" : x).replace(/,/g, ""));
  if (String(x == null ? "" : x).trim() === "" || isNaN(n) || n < 0) throw new Error(what + ": enter a number of 0 or more.");
  return n;
}
function adminRatesSave_(adminKey, changes) {
  if (!Array.isArray(changes) || !changes.length) throw new Error("Nothing to save.");
  if (changes.length > 200) throw new Error("Too many changes at once.");
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  var logRows = [];
  try {
    var R = ratesRead_(), cells = R.cells, seen = {}, sets = [], prods = [], slabs = [], chgs = [];
    var prodNames = {}; R.data.products.forEach(function (p) { prodNames[p.name.toUpperCase()] = 1; });
    var chgNames = {}; R.chargeRows.forEach(function (c) { chgNames[String(c.name).toUpperCase()] = 1; });
    var chgCats = ratesUniq_(R.chargeRows.map(function (c) { return c.cat; }));
    var slabKeys = {}; R.svcRows.forEach(function (r) { slabKeys[r.cat + "|" + Number(r.AS.v)] = 1; });
    var svcCats = ratesUniq_(R.svcRows.map(function (r) { return r.cat; }));

    changes.forEach(function (c) {
      var kind = c && c.kind ? String(c.kind) : "set";
      if (kind === "set") {
        var id = String(c.id || ""), cell = cells[id];
        if (!cell) throw new Error("This value cannot be changed here: " + id);
        if (seen[id]) throw new Error("The same value was sent twice: " + cell.item);
        seen[id] = 1;
        if (cell.lock) throw new Error(cell.item + " is a formula and cannot be changed here.");
        if (!ratesSame_(cell.v, c.old)) throw new Error(cell.item + " was changed by someone else meanwhile (now " + ratesFmt_(cell.t, cell.v) + "). Reload the rates and try again.");
        var v = ratesClean_(cell, c.value);
        if (!ratesSame_(cell.v, v)) sets.push({ id: id, cell: cell, value: v });
      } else if (kind === "addProduct") {
        var name = ratesName_(c.name, "product name", 60).toUpperCase();
        if (prodNames[name]) throw new Error(name + " already exists.");
        prodNames[name] = 1;
        var vals = {}, parts = [];
        RATES_FIELDS.forEach(function (f) {
          var fake = { t: f.t, opts: R.opts[f.col], item: name + " · " + RATES_GROUP_NAME[f.group] + " " + f.label.toLowerCase() };
          vals[f.col] = ratesClean_(fake, c.values ? c.values[f.col] : "");
          parts.push((f.group === "cap" ? "Capitalised " + f.label.toLowerCase() : f.label) + " " + ratesFmt_(f.t, vals[f.col]));
        });
        prods.push({ name: name, values: vals, summary: parts.join(", ") });
      } else if (kind === "addSlab") {
        var cat = ratesName_(c.cat, "category name", 80), fr = ratesNum_(c.from, "Facility value from"), mn = ratesNum_(c.min, "Minimum service charge");
        if (slabKeys[cat + "|" + fr]) throw new Error(cat + " already has a slab from " + ratesFmt_("money", fr) + ".");
        slabKeys[cat + "|" + fr] = 1;
        slabs.push({ cat: cat, from: fr, min: mn });
      } else if (kind === "addCharge") {
        var cc = String(c.cat || "").trim(), nm = ratesName_(c.name, "charge name", 60).toUpperCase();
        if (chgCats.indexOf(cc) < 0) throw new Error("Choose one of the listed charge categories.");
        if (chgNames[nm]) throw new Error(nm + " already exists.");
        chgNames[nm] = 1;
        chgs.push({ cat: cc, name: nm, amount: ratesNum_(c.amount, nm) });
      } else throw new Error("Unknown change: " + kind);
    });
    if (!sets.length && !prods.length && !slabs.length && !chgs.length) throw new Error("No value is different from the sheet.");
    if (slabs.length) {
      var sf = master_().getSheetByName(RATES_SHEET).getRange(2, ratesColNum_("AR"), R.svcEnd - 2, 3).getFormulas();
      for (var x = 0; x < sf.length; x++) for (var y = 0; y < 3; y++) if (sf[x][y]) throw new Error("The service charge table has formulas: new slabs cannot be added here.");
    }
    if (prods.length > R.data.limits.freeProducts) throw new Error("The product table is full: only " + R.data.limits.freeProducts + " more product(s) can be added.");

    var ss = master_(), T = ss.getSheetByName(RATES_SHEET), now = new Date(), who = ratesWho_(adminKey);
    var tz = ss.getSpreadsheetTimeZone();

    /* 1) values (before anything moves) */
    sets.forEach(function (p) {
      var a = p.id.split("!");
      ss.getSheetByName(a[0]).getRange(a[1]).setValue(p.value);
      logRows.push([now, who, p.cell.item, ratesFmt_(p.cell.t, p.cell.v), ratesFmt_(p.cell.t, p.value), p.id]);
    });

    /* 2) new products: the next free rows of AY3:BL20, formatted like row 3 */
    var c0 = ratesColNum_("AY"), nC = ratesColNum_("BL") - c0 + 1;
    prods.forEach(function (p, i) {
      var row = RATES_FIRST_ROW + R.productCount + i;
      var line = [p.name, String(p.values.BL).toUpperCase()].concat(RATES_FIELDS.map(function (f) { return p.values[f.col]; }));
      T.getRange(RATES_FIRST_ROW, c0, 1, nC).copyTo(T.getRange(row, c0, 1, nC), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      T.getRange(row, c0, 1, nC).setValues([line]);
      logRows.push([now, who, "New product · " + p.name, "", p.summary, RATES_SHEET + "!AY" + row]);
    });

    /* 3) new service charge slabs: AR:AT rewritten, each category's slabs in order of "facility value from"
          (the app takes the minimum charge with an approximate lookup, which needs that order) */
    if (slabs.length) {
      var n0 = R.svcEnd - 2, block = T.getRange(2, ratesColNum_("AR"), n0, 3).getValues();   /* no formulas: checked above */
      var list = block.filter(function (r) { return String(r[0]).trim() !== ""; });
      slabs.forEach(function (sl) { list.push([sl.cat, sl.from, sl.min]); });
      var order = ratesUniq_(list.map(function (r) { return r[0]; }));
      list.sort(function (a, b) { var d = order.indexOf(String(a[0]).trim()) - order.indexOf(String(b[0]).trim()); return d || Number(a[1]) - Number(b[1]); });
      /* n0 reaches down to the sheet's last row, so the longer list only fills rows that were empty */
      T.getRange(2, ratesColNum_("AR"), list.length, 3).setValues(list);
      var lastOld = 1 + list.length - slabs.length;
      T.getRange(lastOld, ratesColNum_("AR"), 1, 3).copyTo(T.getRange(lastOld + 1, ratesColNum_("AR"), slabs.length, 3), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      slabs.forEach(function (sl) {
        logRows.push([now, who, "New service charge · " + sl.cat, "", "from " + ratesFmt_("money", sl.from) + " → minimum " + ratesFmt_("money", sl.min), RATES_SHEET + "!AR:AT"]);
      });
    }

    /* 4) new charges: cells A:C inserted below the last row of the category (the rows below move down;
          Sheets moves the formulas that point at them, e.g. Charges!A23:B28 and Charges!C20) */
    if (chgs.length) {
      var CH = ss.getSheetByName(RATES_CHARGES_SHEET);
      chgs.forEach(function (ch) {
        var cur = ratesRead_().chargeRows, lastRow = 0;
        cur.forEach(function (r) { if (r.cat === ch.cat) lastRow = Math.max(lastRow, r.row); });
        var at = lastRow + 1;
        CH.getRange(at, 1, 1, 3).insertCells(SpreadsheetApp.Dimension.ROWS);
        CH.getRange(lastRow, 1, 1, 3).copyTo(CH.getRange(at, 1, 1, 3), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
        CH.getRange(at, 1, 1, 3).setValues([[ch.cat, ch.name, ch.amount]]);
        SpreadsheetApp.flush();
        logRows.push([now, who, "New charge · " + ch.cat + " · " + ch.name, "", ratesFmt_("money", ch.amount), RATES_CHARGES_SHEET + "!A" + at]);
      });
    }

    var log = ss.getSheetByName(RATES_LOG_SHEET);
    if (!log) {
      log = ss.insertSheet(RATES_LOG_SHEET);
      log.getRange(1, 1, 1, 6).setValues([["When", "By", "Item", "Old", "New", "Cell"]]).setFontWeight("bold");
      log.hideSheet();
    }
    log.getRange(log.getLastRow() + 1, 1, logRows.length, 6).setValues(logRows);
    SpreadsheetApp.flush();
    bumpMasterVersion_();   /* the PWA users' sheet copies refresh (a script write does not fire the edit trigger) */
  } finally {
    lock.releaseLock();
  }

  /* the Standalone app gets the new rates (same as the "Update app" button) */
  var published = false, pubError = "";
  try { standaloneAdminPublish_(); published = true; }
  catch (e) { pubError = String(e && e.message ? e.message : e); }
  return { saved: logRows.length, published: published, publishError: pubError, rates: ratesRead_().data };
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
