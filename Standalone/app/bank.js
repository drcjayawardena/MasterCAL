/*====================================================
  bank.js — "Bank" tab: upload bank statements -> monthly total credits

  Everything happens on this device: the file is read in the browser and is never uploaded or saved.
    - text PDF       : pdf.js reads the text (with its position on the page)
    - scanned PDF    : each page is drawn as a picture and read with OCR (Tesseract.js)
    - photo / scan   : read with OCR
  The libraries are loaded from the CDN only the first time they are needed.

  How a line is understood (works for most Sri Lankan banks without a per-bank format):
    a transaction line starts with a date and has money amounts (1,234.56). The right-most amount is the
    running balance. A line is a CREDIT when previous balance + amount = this balance (DEBIT when minus);
    the statement may list oldest-first or newest-first, both are tried. When there is no balance, the
    "Credit"/"Deposit" column of the header row, or a CR / DR mark after the amount, is used.
====================================================*/
(function () {
  "use strict";
  var PDFJS = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
      PDFJS_WORKER = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
      TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  var MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  var MNAME = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* ---------------- parsing (pure: lines of tokens -> transactions) ---------------- */
  var AMT_RE = /^\(?-?(?:Rs\.?|LKR)?\s*(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})\)?(CR|DR|Cr|Dr|C|D)?$/;
  function amount(str) {
    var s = String(str).replace(/\s+/g, ""), m = s.match(AMT_RE);
    if (m) return { v: Number(m[1].replace(/,/g, "") + "." + m[2]), mark: m[3] ? m[3].charAt(0).toUpperCase() : "" };
    /* a photo / scan read by OCR: "47.,400.00CT", "151.400.00Cr", "69,700.00CK", "£0,000.00" (5 read as £) */
    var t = s.replace(/^\(|\)$/g, ""), mark = "", k;
    if ((k = t.match(/\d(cr|ck|ct|c|dr|d)\.?$/i))) { mark = k[1].charAt(0).toUpperCase(); t = t.slice(0, t.length - k[0].length + 1); }
    t = t.replace(/^(rs\.?|lkr)/i, "").replace(/^[£$§]/, "5");
    if (/^\d/.test(t)) t = t.replace(/[Oo]/g, "0").replace(/(\d)-(\d)/g, "$1.$2");   /* "000.O0", "775-00" */
    var tail = "";
    if ((k = t.match(/^(\d[\d.,]*[.,]\d{2})(\d?[^\d.,]{0,2})$/))) { t = k[1]; tail = k[2]; }   /* "775.006", "775.00K" */
    if ((k = t.match(/^(\d[\d.,]*\d)[.,]$/))) t = k[1] + ".00";   /* "2,899,775." (the cents could not be read) */
    if (!/^\d[\d.,]*$/.test(t) || !(k = t.match(/^(.*\d)[.,](\d{2})$/))) return null;
    var g = k[1].replace(/[.,]+/g, ",").split(",");
    if (g.length < 2 || g[0].length > 3 || g.slice(1).some(function (x) { return x.length !== 3; })) return null;
    if (/\d/.test(tail) && g.length < 3) return null;   /* a stray digit after the cents only on big (balance-size) numbers */
    return { v: Number(g.join("") + "." + k[2]), mark: mark, ocr: true };
  }
  /* Passbooks fill the space before an amount with stars: "**3,000.00", which OCR also reads as
     "*x33.797.05", "*%3", "Kk],500.00" (] = 1): the stars are dropped. */
  function noStars(toks) {
    return toks.map(function (t) {
      var m = String(t.s).match(/^([*%¥#xX×kKFfHhR]+)([\]|lI!]?)([\dOo,.][\dOo.,]*)$/);
      if (!m || !/\d/.test(m[3])) return t;
      var c = (m[2] ? "1" : "") + m[3];
      if (!/^\d/.test(c)) return t;
      if (m[1].indexOf("*") < 0 && m[1].length < 2 && !amount(c)) return t;
      return { s: c, x: t.x, w: t.w, y: t.y, h: t.h };
    });
  }
  /* OCR can split one amount into pieces: "2,359," "775.00Cr" / "40," "000.O00" / "3" "000.00" -> one token */
  function joinAmts(toks) {
    toks = noStars(toks);
    var out = [];
    for (var i = 0; i < toks.length; i++) {
      var t = toks[i], done = false;
      if (/^\d[\d.,]*$/.test(t.s) && (!amount(t.s) || /[.,]$/.test(t.s))) {
        for (var j = i + 1; j < Math.min(toks.length, i + 3) && !done; j++) {
          var nx = toks[j].s, s;
          /* "3" "000.00" (the comma not read, close together): join with a comma */
          if (j === i + 1 && /^\d{1,3}$/.test(t.s) && /^\d{3}[.,]\d\d$/.test(nx) && toks[j].x - (t.x + (t.w || 0)) < 3 * (t.h || 20)) s = t.s + "," + nx;
          else {
            if (!/^[\dOo.,]/.test(nx) || (!/\d[.,]\d/.test(t.s) && !/[.,]$/.test(t.s) && j === i + 1 && amount(nx))) break;
            s = toks.slice(i, j + 1).map(function (x) { return x.s; }).join("");
          }
          if (amount(s)) {
            var last = toks[j];
            out.push({ s: s, x: t.x, w: (last.x + (last.w || 0)) - t.x, y: t.y, h: t.h });
            i = j; done = true;
          }
        }
      }
      if (!done) out.push(t);
    }
    return out;
  }
  /* -> {y, m, d} or null.  dmy: true = day first (Sri Lanka), false = month first */
  function date(str, dmy) {
    var s = String(str).trim().replace(/[,]/g, ""), m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) return ok(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/))) return dmy === false ? ok(yr(m[3]), +m[1], +m[2]) : ok(yr(m[3]), +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})[-\/. ]?([A-Za-z]{3,4})[-\/. ]?(\d{2,4})$/)) && MON[m[2].toLowerCase()]) return ok(yr(m[3]), MON[m[2].toLowerCase()], +m[1]);
    return fuzzy(s) || dotty(s);
    /* passbook dot-matrix dates read by OCR: "04-08~R5", "07-08-%5", "28-08=>25", "06-09-25<FR", "15-08-25)" */
    function dotty(x) {
      var t = x.replace(/^[^0-9A-Za-z]+/, "");
      var mm = t.match(/^([0-9OoDQIlZRSG%]{2})[-~=>_—–]{1,2}([0-9OoDQIlZRSG%]{2})[-~=>_—–]{1,2}([0-9OoDQIlZRSG%]{2})(?![0-9])/);
      if (!mm) return null;
      var MAP = { O: "0", o: "0", D: "0", Q: "0", I: "1", l: "1", Z: "2", R: "2", "%": "2", S: "5", G: "6" };
      var p = [mm[1], mm[2], mm[3]].map(function (q) { return q.split("").map(function (c) { return MAP[c] || c; }).join(""); });
      if (p.some(function (q) { return !/^\d\d$/.test(q); })) return null;
      return dmy === false ? ok(yr(p[2]), +p[0], +p[1]) : ok(yr(p[2]), +p[1], +p[0]);
    }
    /* "02Jun26" read by OCR from a photo: "023un26", "013ul26", "09Ju126", "010ct26", "OBIay26", "ZBitay26".
       The month is what matters; a day that cannot be read is 0 (the line above gives it). */
    function fuzzy(x) {
      var t = x.replace(/[^A-Za-z0-9]/g, ""), y = t.match(/(20\d{2}|\d{2})$/);
      if (t.length < 5 || t.length > 10 || !y) return null;
      var rest = t.slice(0, -y[1].length), mp = rest.slice(2);
      if (mp.length < 2 || mp.length > 5 || !/[A-Za-z]/.test(mp)) return null;
      var n = mp.toLowerCase().replace(/3/g, "j").replace(/0/g, "o").replace(/[1i|]/g, "l").replace(/5/g, "s").replace(/8/g, "b");
      var END = [["un", 6], ["ul", 7], ["ay", 5], ["ct", 10], ["ug", 8], ["ep", 9], ["pt", 9], ["ov", 11], ["ec", 12], ["an", 1], ["eb", 2], ["ar", 3], ["pr", 4]];
      var mo = 0; END.some(function (e) { if (n.slice(-2) === e[0]) { mo = e[1]; return true; } });
      if (!mo) return null;
      var MAP = { O: "0", o: "0", D: "0", Q: "0", I: "1", l: "1", i: "1", Z: "2", z: "2", S: "5", s: "5", B: "8", G: "6", b: "6", g: "9", q: "9" };
      var dd = rest.slice(0, 2).split("").map(function (c) { return MAP[c] || c; }).join("");
      var yy = yr(y[1]), day = /^\d\d$/.test(dd) && +dd >= 1 && +dd <= mdays(yy, mo) ? +dd : 0;
      return yy > 1990 && yy < 2100 ? { y: yy, m: mo, d: day } : null;
    }
    function yr(y) { y = +y; return y < 100 ? 2000 + y : y; }
    function mdays(y, mo) { return new Date(y, mo, 0).getDate(); }
    function ok(y, mo, d) { return y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= mdays(y, mo) ? { y: y, m: mo, d: d } : null; }
  }
  /* a date may be split into tokens: "12", "Jan", "2026" */
  function dateAt(toks, i, dmy) {
    for (var n = 1; n <= 3 && i + n <= toks.length; n++) {
      var d = date(toks.slice(i, i + n).map(function (t) { return t.s; }).join(n > 1 ? " " : ""), dmy) ||
              (n > 1 ? date(toks.slice(i, i + n).map(function (t) { return t.s; }).join(""), dmy) : null);
      if (d) return { d: d, n: n };
    }
    return null;
  }
  /* day-first or month-first? (a part above 12 decides; Sri Lanka default = day first) */
  function guessDmy(lines) {
    var a = 0, b = 0;
    lines.forEach(function (l) { l.slice(0, 3).forEach(function (t) {
      var m = String(t.s).match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}$/);
      if (m) { if (+m[1] > 12) a++; if (+m[2] > 12) b++; }
    }); });
    return !(b > a);
  }
  function headerCols(lines) {
    for (var i = 0; i < lines.length; i++) {
      var txt = lines[i].map(function (t) { return t.s; }).join(" ").toLowerCase();
      if (!/balance/.test(txt) || !/(credit|deposit|paid in|cr\b)/.test(txt)) continue;
      var c = {};
      lines[i].forEach(function (t) {
        var s = t.s.toLowerCase(), x = t.x + (t.w || 0) / 2;
        if (/^(credit|credits|deposit|deposits|cr|lodgement|lodgements)/.test(s) && c.cr == null) c.cr = x;
        else if (/^(debit|debits|w?ithdrawal|w?ithdrawals|thdrawal|dr|payment|payments)/.test(s) && c.dr == null) c.dr = x;   /* OCR may lose the W */
        else if (/^balance/.test(s)) c.bal = x;
      });
      if (c.cr != null) return c;
    }
    return null;
  }

  /* lines: [[{s, x, w}]] in reading order -> { tx: [{y,m,d,text,amt,bal,kind}], how } */
  function parse(lines) {
    var dmy = guessDmy(lines), cols = headerCols(lines), tx = [], lastTx = null;
    lines.forEach(function (toks) {
      if (!toks.length) return;
      var pg = toks.pg, pgy = toks.pgy, pgn = toks.pgn;
      toks = joinAmts(toks);
      var dd = null, at = -1;
      for (var i = 0; i < Math.min(3, toks.length) && !dd; i++) { dd = dateAt(toks, i, dmy); if (dd) at = i; }
      /* a line whose date OCR could not read, with an amount and a balance: kept only if the balances confirm it */
      if (!dd && tx.length && toks.filter(function (t) { return amount(t.s); }).length >= 2) {
        var pv = tx[tx.length - 1]; dd = { d: { y: pv.y, m: pv.m, d: pv.d }, n: 0, none: true };
      }
      if (!dd) {
        /* a description that runs on to the next line (no date, no amount) belongs to the line above */
        if (lastTx && !toks.some(function (t) { return amount(t.s); }) && lastTx.text.length < 80)
          lastTx.text = (lastTx.text + " " + toks.map(function (t) { return t.s; }).join(" ")).trim().slice(0, 80);
        else lastTx = null;
        return;
      }
      lastTx = null;
      var amts = [], words = [];
      toks.forEach(function (t, k) {
        if (k >= at && k < at + dd.n) return;
        var a = amount(t.s);
        if (a) amts.push({ v: a.v, mark: a.mark, x: t.x + (t.w || 0) / 2, dg: String(t.s).replace(/\D/g, "") });
        else if (!date(t.s, dmy) && !(/^(CR|DR)$/i.test(t.s) && amts.length)) words.push(t.s);
        else if (/^(CR|DR)$/i.test(t.s) && amts.length) amts[amts.length - 1].mark = t.s.charAt(0).toUpperCase();
      });
      if (!amts.length) return;
      var prev = tx[tx.length - 1], day = dd.d.d || (prev && prev.m === dd.d.m ? prev.d : 1);
      tx.push(lastTx = { y: dd.d.y, m: dd.d.m, d: day, text: words.join(" ").slice(0, 80), amts: amts, nodate: !!dd.none, pg: pg, pgy: pgy, pgn: pgn });
    });
    fixYears(tx);
    var res = solve(tx, cols);
    if (tx.some(function (t) { return t.nodate && !t.viaBal; })) res = solve(tx.filter(function (t) { return !t.nodate || t.viaBal; }), cols);
    return res;
  }
  /* a year misread by OCR ("26" read as "76", 2076): a line whose year does not follow the lines around it takes
     their year (Dec -> Jan of the next year stays as it is) */
  function fixYears(tx) {
    var maxY = new Date().getFullYear() + 1;
    /* photo pages: the year most lines of the page show is the page's year (a 3 read as 5 / 6 on a few lines);
       a page may run from December into January */
    var byPg = {};
    tx.forEach(function (t) { if (t.pg) { var c = byPg[t.pg] = byPg[t.pg] || {}; c[t.y] = (c[t.y] || 0) + 1; } });
    tx.forEach(function (t) {
      var c = t.pg && byPg[t.pg]; if (!c) return;
      var top = Object.keys(c).sort(function (a, b) { return c[b] - c[a]; })[0] | 0;
      if (t.pgy) { t.y += t.pgy - top; top = t.pgy; }   /* the whole page's year was misread */
      if (t.y !== top && !(t.y === top + 1 && t.m === 1) && !(t.y === top - 1 && t.m === 12)) t.y = top;
    });
    tx.forEach(function (t, i) {
      var p = tx[i - 1], n = tx[i + 1], ref = p || n;
      if (!ref) return;
      var d = t.y - ref.y, fits = d === 0 || (p && d === 1 && p.m === 12 && t.m === 1) || (p && d === -1 && p.m === 1 && t.m === 12) ||
                                  (!p && d === -1 && t.m === 12 && n.m === 1) || (!p && d === 1 && t.m === 1 && n.m === 12);
      if (p && n && p.y === n.y && t.y !== p.y) fits = false;
      /* a new photo page may start in another year (a passbook page from a later year): its first line decides,
         when the next line on that page agrees (inside one page a year change is an OCR misread: 3 / 5) */
      if (!fits && p && t.pg !== p.pg && (!n || n.pg !== t.pg || n.y === t.y)) fits = true;
      if (t.y > maxY) fits = false;
      if (!fits && ref.y <= maxY) t.y = ref.y;
      /* the month misread too: the lines before and after are in one month and the day fits between them */
      if (p && n && p.y === n.y && p.m === n.m && t.y === p.y && t.m !== p.m && t.d >= Math.min(p.d, n.d) && t.d <= Math.max(p.d, n.d)) t.m = p.m;
    });
  }
  function solve(tx, cols) {
    /* balance = right-most amount when the line has 2 or more (or it sits under the Balance column) */
    tx.forEach(function (t) {
      var last = t.amts[t.amts.length - 1];
      var isBal = t.amts.length >= 2 || (cols && cols.bal != null && near(last.x, cols) === "bal");
      t.bal = isBal ? (last.mark === "D" ? -last.v : last.v) : null;   /* "3,235.00Dr" = overdrawn */
      var rest = isBal ? t.amts.slice(0, -1) : t.amts;
      t.cands = rest.filter(function (a) { return a.v > 0; });
      t.zero = rest.filter(function (a) { return !a.v; });   /* "0,000.00": a digit lost by OCR */
    });
    /* 1) balance arithmetic, oldest-first or newest-first */
    function run(order) {
      var hits = 0, res = [], b = order.map(function (t) { return t.bal; });
      /* a guessed amount must not go against the Credit / Debit column it is printed in */
      function side(a, d) { var w = cols && cols.cr != null && cols.dr != null ? near(a.x, cols) : ""; return !(w === "cr" && d < 0 || w === "dr" && d > 0); }
      function exact(t, d) { return t.cands.filter(function (a) { return Math.abs(a.v - Math.abs(d)) < 0.005; })[0]; }
      for (var i = 0; i < order.length; i++) {
        var t = order[i], pb = i ? b[i - 1] : null, kind = "", amt = null, c = null, diff = 0;
        if (pb != null && b[i] != null) { diff = Math.round((b[i] - pb) * 100) / 100; c = exact(t, diff); }
        /* a balance misread (or not read) by OCR: the amount on this line and the next line's balance say what it is */
        var n = order[i + 1], nb = b[i + 1];
        if (!c && pb != null && n && nb != null) {
          var fits = [];
          t.cands.forEach(function (a) { [1, -1].forEach(function (sg) {
            var B = Math.round((pb + sg * a.v) * 100) / 100, d2 = Math.round((nb - B) * 100) / 100;
            /* when a balance was read, the fixed one may differ from it by 2 digits at most */
            var e = b[i] == null ? 0 : lev(Math.abs(b[i]).toFixed(2), Math.abs(B).toFixed(2));
            if (d2 && exact(n, d2) && e <= 2 && side(a, sg)) fits.push({ a: a, sg: sg, B: B, e: e });
          }); });
          fits.sort(function (x, y) { return x.e - y.e; });
          if (fits.length && (fits.length === 1 || fits[1].e > fits[0].e)) { b[i] = fits[0].B; c = fits[0].a; diff = fits[0].sg * c.v; }
        }
        /* one amount misread by OCR ("0,000.00" for 50,000.00): the balances say what it is */
        if (!c && diff && !t.nodate && t.cands.length === 1 && near1(t.cands[0].dg, Math.abs(diff), diff > 0) && side(t.cands[0], diff)) c = { v: Math.abs(diff) };
        if (!c && diff && !t.nodate && !t.cands.length && t.zero.length === 1 && near1(t.zero[0].dg, Math.abs(diff), diff > 0)) c = { v: Math.abs(diff) };
        if (c && diff > 0) { kind = "CR"; amt = c.v; hits++; }
        else if (c && diff < 0) { kind = "DR"; amt = c.v; hits++; }
        res.push({ kind: kind, amt: amt, bal: b[i] });
      }
      return { hits: hits, res: res };
    }
    var fw = run(tx), bw = run(tx.slice().reverse());
    var useBw = bw.hits > fw.hits, r = useBw ? bw.res.slice().reverse() : fw.res, how = {};
    /* a Credit / Debit column the header did not give (OCR misread it): learnt from the lines the balances confirmed */
    var seen = { CR: [], DR: [] };
    tx.forEach(function (t, i) { var a = r[i].kind && t.cands.filter(function (c) { return Math.abs(c.v - r[i].amt) < 0.005; })[0]; if (a) seen[r[i].kind].push(a.x); });
    var mid = function (l) { l = l.slice().sort(function (x, y) { return x - y; }); return l[l.length >> 1]; };
    if (seen.CR.length >= 2 && seen.DR.length >= 2 && Math.abs(mid(seen.CR) - mid(seen.DR)) > 40) {
      var learnt = { cr: cols && cols.cr != null && cols.dr != null ? cols.cr : mid(seen.CR), dr: cols && cols.cr != null && cols.dr != null ? cols.dr : mid(seen.DR), bal: cols ? cols.bal : null };
      cols = learnt;
    } else if (cols && (cols.cr == null || cols.dr == null)) cols = null;   /* one column only: it cannot say credit or debit */
    tx.forEach(function (t, i) {
      var k = r[i].kind, a = r[i].amt;
      if (r[i].bal != null && r[i].bal !== t.bal) { t.bal = r[i].bal; t.balFixed = true; }
      /* 2) the column under the header "Credit" / "Debit"  3) a CR / DR mark */
      t.viaBal = false;
      if (!k && t.cands.length && !t.nodate) {
        var c = t.cands[0];
        if (cols && (cols.cr != null || cols.dr != null)) { var w = near(c.x, cols); if (w === "cr" || w === "dr") { k = w.toUpperCase(); a = c.v; } }
        if (!k && c.mark) { k = c.mark === "C" ? "CR" : "DR"; a = c.v; }
        if (k) how[k === "CR" || k === "DR" ? "column" : ""] = 1;
      } else if (k) { how.balance = 1; t.viaBal = true; }
      t.kind = k || (t.cands.length ? "" : "BAL"); t.amt = a;   /* BAL = balance only (e.g. "Balance B/F") */
    });
    return { tx: tx, how: Object.keys(how).filter(Boolean), newestFirst: useBw };
  }
  function near1(a, b, credit) {   /* the digits read (a) and the amount (b) differ by one digit (added, dropped or misread) */
    a = String(a || ""); var d = b.toFixed(2).replace(/\D/g, "");
    if (lev(a, d) > 1) return false;
    /* a credit, same length, one digit different ("95,000.00" printed, the balances say 92,000): a line OCR did not read
       is just as likely, so the printed credit is kept, unless the read one starts with 0 ("0,000.00") */
    return !credit || a.length !== d.length || /^0/.test(a);
  }
  function lev(x, y) {   /* edit distance between two strings */
    var m = x.length, n = y.length, d = [], i, j;
    for (i = 0; i <= m; i++) { d[i] = [i]; for (j = 1; j <= n; j++) d[i][j] = i ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)) : j; }
    return d[m][n];
  }
  function near(x, cols) {
    var best = "", bd = 1e9;
    ["cr", "dr", "bal"].forEach(function (k) { if (cols[k] != null && Math.abs(cols[k] - x) < bd) { bd = Math.abs(cols[k] - x); best = k; } });
    return best;
  }
  function summary(tx) {
    var by = {};
    tx.forEach(function (t) {
      if (t.kind !== "CR") return;
      var k = t.y + "-" + (t.m < 10 ? "0" : "") + t.m;
      by[k] = by[k] || { key: k, y: t.y, m: t.m, n: 0, total: 0 };
      by[k].n++; by[k].total = Math.round((by[k].total + t.amt) * 100) / 100;
    });
    return Object.keys(by).sort().map(function (k) { return by[k]; });
  }
  window.__mcBank = { parse: parse, summary: summary, date: date, amount: amount, prep: function (im, f, r) { return prep(im, f, r); } };   /* for tests */

  /* ---------------- reading files ---------------- */
  var loaded = {};
  function script(src) {
    if (!loaded[src]) loaded[src] = new Promise(function (ok, no) {
      var s = document.createElement("script"); s.src = src; s.onload = ok;
      s.onerror = function () { delete loaded[src]; no(new Error("Could not load the reader (internet needed the first time).")); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }
  /* tokens -> lines (same baseline), left to right */
  function toLines(items) {
    items.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var lines = [], cur = null;
    items.forEach(function (it) {
      if (!cur || Math.abs(it.y - cur.y) > Math.max(3, it.h * 0.5)) { cur = { y: it.y, t: [] }; lines.push(cur); }
      cur.t.push(it);
    });
    return lines.map(function (l) { return l.t.sort(function (a, b) { return a.x - b.x; }); });
  }
  function pdfLines(buf, say, ask, thumbs) {
    return script(PDFJS).then(function () {
      var lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
      var task = lib.getDocument({ data: buf });
      task.onPassword = function (give, reason) {
        var p = ask(reason === 2 ? "Wrong password. Enter the PDF password again:" : "This PDF has a password (often your NIC or account number). Enter it:");
        if (p === null) { task.destroy(); return; } give(p);
      };
      return task.promise;
    }).then(function (doc) {
      var all = [], pages = [];
      for (var i = 1; i <= doc.numPages; i++) pages.push(i);
      return pages.reduce(function (pr, n) {
        return pr.then(function () {
          say("Reading page " + n + " of " + doc.numPages + "…");
          return doc.getPage(n).then(function (pg) {
            return pageThumb(pg, thumbs, n, doc.numPages).then(function () { return pg.getTextContent(); }).then(function (tc) {
              var vp = pg.getViewport({ scale: 1 }), items = [];
              tc.items.forEach(function (it) {
                var s = String(it.str || "").trim(); if (!s) return;
                /* one pdf text item can hold several words: split, spreading the width */
                var parts = s.split(/\s{2,}/), x = it.transform[4], per = (it.width || 0) / Math.max(1, s.length);
                parts.forEach(function (p) {
                  var off = s.indexOf(p);
                  items.push({ s: p, x: x + off * per, w: p.length * per, y: vp.height - it.transform[5], h: Math.abs(it.transform[3]) || 8 });
                });
              });
              if (items.length < 5) return ocrPage(pg, n, doc.numPages, say).then(function (l) { all = all.concat(l); });
              all = all.concat(splitWords(toLines(items)));
            });
          });
        });
      }, Promise.resolve()).then(function () { return all; });
    });
  }
  /* a picture of a PDF page for the preview (on this device only) */
  function pageThumb(pg, thumbs, n, total) {
    if (!thumbs) return Promise.resolve();
    var vp = pg.getViewport({ scale: 1.6 }), c = document.createElement("canvas");
    c.width = vp.width; c.height = vp.height;
    var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    return pg.render({ canvasContext: g, viewport: vp }).promise.then(function () {
      thumbs.push({ url: c.toDataURL("image/jpeg", 0.85), label: "page " + n + (total > 1 ? " of " + total : "") }); free(c);
    }, function () { free(c); });
  }
  /* "12/01/2026 SALARY" in one item -> separate tokens (positions spread over the item) */
  function splitWords(lines) {
    return lines.map(function (l) {
      var out = [];
      l.forEach(function (t) {
        var ws = t.s.split(/\s+/);
        if (ws.length === 1) { out.push(t); return; }
        var per = (t.w || 0) / Math.max(1, t.s.length), pos = 0;
        ws.forEach(function (w) { var off = t.s.indexOf(w, pos); pos = off + w.length; out.push({ s: w, x: t.x + off * per, w: w.length * per, y: t.y, h: t.h }); });
      });
      return out;
    });
  }
  var worker = null;
  function ocr(img, say, label) {
    return script(TESS).then(function () {
      if (!worker) worker = window.Tesseract.createWorker("eng", 1, {
        logger: function (m) { if (m.status === "recognizing text") say(label + " " + Math.round((m.progress || 0) * 100) + "%"); }
      });
      return worker;
    }).then(function (w) { say(label + "…"); return w.recognize(img); }).then(function (r) {
      var lines = [];
      (r.data.lines || []).forEach(function (ln) {
        lines.push((ln.words || []).map(function (wd) { return { s: wd.text, x: wd.bbox.x0, w: wd.bbox.x1 - wd.bbox.x0, y: wd.bbox.y0, h: wd.bbox.y1 - wd.bbox.y0 }; }));
      });
      return lines;
    });
  }
  function ocrPage(pg, n, total, say) {
    var vp = pg.getViewport({ scale: 2.5 }), c = document.createElement("canvas");
    c.width = vp.width; c.height = vp.height;
    return pg.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise.then(function () {
      return ocr(c, say, "Scanned page " + n + " of " + total + ": reading (OCR)").then(function (l) { free(c); return l; }, function (e) { free(c); throw e; });
    });
  }
  function readFile(f, say, ask, thumbs) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(r.result); }; r.onerror = function () { no(new Error("Could not open " + f.name)); };
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) r.readAsArrayBuffer(f); else r.readAsDataURL(f);
    }).then(function (data) {
      if (typeof data !== "string") return pdfLines(data, say, ask, thumbs);
      return photoLines(data, f.name, say, thumbs);
    });
  }
  /* iPhone Safari has a small total canvas memory: a used canvas is emptied at once, and big phone photos
     (12 MP) are made smaller first; otherwise the next photos come out blank and no text is read. */
  function free(c) { if (c && c.getContext) { c.width = 0; c.height = 0; } }
  function loadImg(url) {
    return new Promise(function (ok) { var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ok(null); }; im.src = url; });
  }
  /* how much of a statement the OCR found: dates + amounts (a sideways or unreadable photo gives ~0) */
  function score(lines) {
    var d = 0, a = 0;
    lines.forEach(function (l) {
      var s = l.map(function (t) { return t.s; }).join(" ");
      if (/\b\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}\b/.test(s)) d++;
      a += (s.match(/\d[\d,]*[.,]\d\d\b/g) || []).length;
    });
    return d * 2 + a;
  }
  /* A phone photo: read it as it is; when little is found, read it again with the light evened out
     (bank passbooks: faint dot-matrix print on dotted paper) and turned sideways both ways, keep the best.
     The way that worked is tried first for the next photo. */
  var lastWay = null;
  function photoLines(url, name, say, thumbs) {
    return loadImg(url).then(function (im) {
      if (!im) return ocr(url, say, name + ": reading (OCR)");
      if (thumbs) {   /* a small copy for the preview, not the full photo */
        try {
          var tk = Math.min(1, 1400 / Math.max(im.width, im.height)), t = document.createElement("canvas");
          t.width = Math.round(im.width * tk); t.height = Math.round(im.height * tk);
          t.getContext("2d").drawImage(im, 0, 0, t.width, t.height);
          thumbs.push({ url: t.toDataURL("image/jpeg", 0.85), label: "" }); free(t);
        } catch (e) {}
      }
      var ways = [{ flat: false, rot: 0 }, { flat: true, rot: 0 }, { flat: true, rot: 90 }, { flat: true, rot: 270 }];
      if (lastWay) ways = [lastWay].concat(ways.filter(function (w) { return w.flat !== lastWay.flat || w.rot !== lastWay.rot; }));
      var best = null, bestS = -1, bestW = null, i = 0;
      function next() {
        if (i >= ways.length || bestS >= 12) { if (bestS >= 12) lastWay = bestW; im.src = ""; return best || []; }
        var w = ways[i++], c = prep(im, w.flat, w.rot);
        if (!c) return next();
        return ocr(c, say, name + (i > 1 ? ": reading again (" + (w.rot ? "turned" : "clearer") + ")" : ": reading (OCR)")).then(function (lines) {
          free(c);
          var sc = score(lines);
          if (sc > bestS) { best = lines; bestS = sc; bestW = w; }
          return next();
        }, function (e) { free(c); if (best) return next(); throw e; });
      }
      return next();
    });
  }
  /* The photo for the OCR (2400 px; small photos enlarged, big phone photos made smaller), the red channel
     (coloured / striped paper turns white, black and blue print stays dark), then the contrast stretched.
     flat: first divide by the paper's own brightness around each point (shadows, light grey print). rot: 90 / 270. */
  function prep(im, flat, rot) {
    var c;
    try {
      var k = Math.min(3, (flat ? 3200 : 2400) / Math.max(im.width, im.height)), W = Math.round(im.width * k), H = Math.round(im.height * k);
      c = document.createElement("canvas");
      if (rot === 90 || rot === 270) { c.width = H; c.height = W; } else { c.width = W; c.height = H; }
      var g = c.getContext("2d"); g.imageSmoothingQuality = "high";
      if (rot) { g.translate(c.width / 2, c.height / 2); g.rotate(-rot * Math.PI / 180); g.drawImage(im, -W / 2, -H / 2, W, H); g.setTransform(1, 0, 0, 1, 0, 0); }
      else g.drawImage(im, 0, 0, W, H);
      var w = c.width, hgt = c.height, d = g.getImageData(0, 0, w, hgt), p = d.data, n = w * hgt, i, x, y;
      var v = new Float32Array(n);
      for (i = 0; i < n; i++) v[i] = p[i * 4];
      if (flat) {
        /* a light 3x3 smoothing joins the dots of dot-matrix print into strokes */
        var sm = new Float32Array(n);
        for (y = 0; y < hgt; y++) for (x = 0; x < w; x++) {
          var acc = 0, m9 = 0;
          for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
            var yy = y + dy, xx = x + dx;
            if (yy >= 0 && yy < hgt && xx >= 0 && xx < w) { var wt = (dx && dy) ? 1 : (dx || dy) ? 2 : 4; acc += v[yy * w + xx] * wt; m9 += wt; }
          }
          sm[y * w + x] = acc / m9;
        }
        v = sm; sm = null;
        /* the paper brightness: the brightest point of each 8x8 block, smoothed, read back with bilinear steps */
        var B = 8, bw = Math.ceil(w / B), bh = Math.ceil(hgt / B), bg = new Float32Array(bw * bh), bx, by;
        for (y = 0; y < hgt; y++) for (x = 0; x < w; x++) { var j = ((y / B) | 0) * bw + ((x / B) | 0); if (v[y * w + x] > bg[j]) bg[j] = v[y * w + x]; }
        var tmp = new Float32Array(bw * bh), R = 3, pass, s2, cnt;
        for (pass = 0; pass < 2; pass++) {
          for (by = 0; by < bh; by++) for (bx = 0; bx < bw; bx++) {   /* max over a 3x3 block area, then a box blur */
            s2 = 0;
            for (y = Math.max(0, by - 1); y <= Math.min(bh - 1, by + 1); y++) for (x = Math.max(0, bx - 1); x <= Math.min(bw - 1, bx + 1); x++) s2 = Math.max(s2, bg[y * bw + x]);
            tmp[by * bw + bx] = s2;
          }
          bg.set(tmp);
        }
        for (pass = 0; pass < 3; pass++) {
          for (by = 0; by < bh; by++) for (bx = 0; bx < bw; bx++) {
            s2 = 0; cnt = 0;
            for (y = Math.max(0, by - R); y <= Math.min(bh - 1, by + R); y++) for (x = Math.max(0, bx - R); x <= Math.min(bw - 1, bx + R); x++) { s2 += bg[y * bw + x]; cnt++; }
            tmp[by * bw + bx] = s2 / cnt;
          }
          bg.set(tmp);
        }
        /* outside the paper (a dark table around the passbook): white, or it turns into grey noise */
        var srt = Array.prototype.slice.call(bg).sort(function (x, y) { return x - y; }), dark = srt[Math.floor(srt.length * 0.9)] * 0.75;
        for (y = 0; y < hgt; y++) {
          var fy = Math.min(bh - 1, Math.max(0, y / B - 0.5)), y0 = fy | 0, y1 = Math.min(bh - 1, y0 + 1), ty = fy - y0;
          for (x = 0; x < w; x++) {
            var fx = Math.min(bw - 1, Math.max(0, x / B - 0.5)), x0 = fx | 0, x1 = Math.min(bw - 1, x0 + 1), tx = fx - x0;
            var b0 = bg[y0 * bw + x0] * (1 - tx) + bg[y0 * bw + x1] * tx, b1 = bg[y1 * bw + x0] * (1 - tx) + bg[y1 * bw + x1] * tx;
            var b = b0 * (1 - ty) + b1 * ty;
            v[y * w + x] = b < dark ? 255 : Math.min(255, v[y * w + x] / Math.max(1, b) * 255);
          }
        }
        bg = tmp = null;
      }
      var h = new Array(256).fill(0), lo = 0, hi = 255, s = 0;
      for (i = 0; i < n; i++) h[v[i] | 0]++;
      var loP = flat ? 0.02 : 0.01, hiP = flat ? 0.5 : 0.05;
      while (lo < 255 && (s += h[lo]) < n * loP) lo++;
      s = 0; while (hi > 0 && (s += h[hi]) < n * hiP) hi--;
      if (hi - lo < 40) { lo = 0; hi = 255; }
      for (i = 0; i < n; i++) { var q = Math.max(0, Math.min(255, (v[i] - lo) * 255 / (hi - lo))); p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = q; }
      g.putImageData(d, 0, 0); d = p = v = null;
      return c;
    } catch (e) { free(c); return null; }
  }

  /* ---------------- the tab ---------------- */
  var panel = document.getElementById("bankPanel");
  if (!panel) return;
  var state = { busy: false, msg: "", files: [], res: null, info: {}, last: "6", prev: [] };
  /* statement photos straight from WhatsApp, without saving them first (owner): copy and press Ctrl+V on the Bank tab,
     or drag them onto the first card. The months are asked first, as with the button. */
  function dtFiles(dt) {
    var fs = dt && dt.files && dt.files.length ? Array.prototype.slice.call(dt.files) :
      (dt && dt.items ? Array.prototype.slice.call(dt.items).filter(function (i) { return i.kind === "file"; }).map(function (i) { return i.getAsFile(); }) : []);
    return fs.filter(function (f) { return f && (/^image\//.test(f.type) || f.type === "application/pdf" || /\.(pdf|jpe?g|png|webp)$/i.test(f.name || "")); });
  }
  function takeFiles(fs) {
    if (!fs.length || state.busy || document.querySelector(".bkAsk")) return;
    askMonths(function () { go(fs); });
  }
  document.addEventListener("paste", function (e) {
    if (!panel.offsetParent) return;   /* only on the Bank tab */
    var fs = dtFiles(e.clipboardData);
    if (!fs.length) return;
    e.preventDefault(); takeFiles(fs);
  });
  function hasFile(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; }
  function onCard(t) { var c = t && t.closest ? t.closest(".bkCard") : null; return c && c === panel.firstChild ? c : null; }
  panel.addEventListener("dragover", function (e) {
    if (!hasFile(e)) return;
    e.preventDefault();
    var c = onCard(e.target); e.dataTransfer.dropEffect = c ? "copy" : "none";
    if (panel.firstChild) panel.firstChild.classList.toggle("bkDrop", !!c);
  });
  panel.addEventListener("dragleave", function (e) { if (panel.firstChild && !panel.firstChild.contains(e.relatedTarget)) panel.firstChild.classList.remove("bkDrop"); });
  panel.addEventListener("drop", function (e) {
    if (!hasFile(e)) return;
    e.preventDefault();
    if (panel.firstChild) panel.firstChild.classList.remove("bkDrop");
    if (onCard(e.target)) takeFiles(dtFiles(e.dataTransfer));
  });
  var css = document.createElement("style");
  css.textContent =
    "#bankPanel .bkCard{background:#fff;border:1px solid #d5dbe3;border-radius:10px;padding:14px;margin-bottom:12px}" +
    "@media (hover:none) and (pointer:coarse){#bankPanel .pcOnly{display:none}}" +
    "#bankPanel .bkCard.bkDrop{outline:3px dashed #1c5e3a;outline-offset:3px;background:#eef7f0}" +
    "#bankPanel h2{margin:0 0 4px;font-size:18px;color:#1c5e3a}#bankPanel .bkNote{font-size:13px;color:#556;margin:0 0 10px}" +
    "#bankPanel .bkPick{display:flex;flex-wrap:wrap;gap:10px;align-items:center}" +
    "#bankPanel .bkBtn{display:inline-block;background:#1c5e3a;color:#fff;border:0;border-radius:8px;padding:11px 18px;font-weight:700;font-size:15px;cursor:pointer}" +
    "#bankPanel .bkBtn.sec{background:#fff;color:#1c5e3a;border:1px solid #1c5e3a}#bankPanel .bkBtn[disabled]{opacity:.6;cursor:default}" +
    "#bankPanel .bkMsg{margin-top:10px;font-size:14px;color:#334}#bankPanel .bkMsg.err{color:#c62828}" +
    "#bankPanel table{width:100%;border-collapse:collapse;font-size:14px}#bankPanel th{background:#1c5e3a;color:#fff;text-align:left;padding:9px 10px;font-size:12px;text-transform:uppercase}" +
    "#bankPanel td{padding:8px 10px;border-bottom:1px solid #eef1f5}#bankPanel td.n,#bankPanel th.n{text-align:right}" +
    "#bankPanel tfoot td{font-weight:800;background:#f3f8f5;color:#1c5e3a}#bankPanel .bkTx td{font-size:12px}#bankPanel .bkTx .cr{color:#1c5e3a;font-weight:700}#bankPanel .bkTx .dr{color:#c62828}" +
    "#bankPanel .bkFiles{font-size:13px;color:#445;margin-top:6px}#bankPanel .bkWarn{font-size:12px;color:#8a5a00;background:#fff8e6;border:1px solid #f1dca6;border-radius:8px;padding:8px 10px;margin-top:10px}" +
    "#bankPanel .bkForm{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px 12px;margin-bottom:12px}" +
    "#bankPanel .bkF{display:flex;flex-direction:column;font-size:12px;color:#445;font-weight:700}" +
    "#bankPanel .bkF input,#bankPanel .bkF select{margin-top:3px;height:40px;line-height:normal;padding:0 10px;border:1px solid #c9d1db;border-radius:6px;font-size:14px;min-width:0;box-sizing:border-box;width:100%;color:#223;background:#fff}#bankPanel .bkF select{font-weight:700;color:#1c5e3a;cursor:pointer}#bankPanel .bkF input{text-transform:uppercase}" +
    "#bankPanel .bkF em{font-style:normal;font-weight:600;font-size:11px}#bankPanel .bkF em.got{color:#1c7a3e}#bankPanel .bkF em.miss{color:#b26a00}" +
    "#bankPanel .bkChk ul{list-style:none;margin:8px 0;padding:0}#bankPanel .bkChk li{padding:6px 0;border-bottom:1px solid #eef1f5;font-size:14px}" +
    "#bankPanel .bkChk li.bad{color:#b3261e}#bankPanel .bkChk li.na{color:#667}#bankPanel .bkChk li.fn{font-weight:700;color:#334;border:0;padding-top:10px}" +
    "#bankPanel .bkOdd tr.off td{color:#8a5a00;background:#fffaf0}#bankPanel .bkOdd input{width:18px;height:18px}" +
    "#bankPanel .bkOdd{table-layout:auto}#bankPanel .bkOdd th,#bankPanel .bkOdd td{padding:8px 6px;font-size:13px;vertical-align:top}" +
    "#bankPanel .bkOdd td.cb,#bankPanel .bkOdd th:first-child{width:46px}#bankPanel .bkOdd td.n{white-space:nowrap;font-weight:700}" +
    "#bankPanel .bkOdd .d{font-size:12px;color:#667}#bankPanel .bkOdd .why{font-size:12px;font-weight:700;color:#b45309;margin-top:2px}" +
    "#bankPanel .bkFold{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;width:100%;background:none;border:0;padding:0;cursor:pointer;text-align:left;font:inherit}" +
    "#bankPanel .bkFoldT{font-size:18px;font-weight:700;color:#1c5e3a}" +
    "#bankPanel .bkVerdict{font-weight:800;padding:9px 12px;border-radius:8px;font-size:15px}#bankPanel .bkVerdict.ok{background:#e7f5ec;color:#1c5e3a}" +
    "#bankPanel .bkVerdict.bad{background:#fdecea;color:#b3261e}#bankPanel .bkVerdict.na{background:#f1f3f6;color:#556}" +
    ".bkOv{position:fixed;inset:0;z-index:99999;background:#0f1a14;display:flex;flex-direction:column;gap:10px;padding:12px;overflow:auto}" +
    ".bkOv img{width:100%;max-width:900px;margin:0 auto;background:#fff;border-radius:6px;-webkit-touch-callout:default}" +
    ".bkOvBar{display:flex;gap:10px;align-items:center;justify-content:space-between;color:#fff;font-size:14px;font-weight:700;max-width:900px;width:100%;margin:0 auto}" +
    ".bkOv .bkBtn{display:inline-block;background:#1c5e3a;color:#fff;border:0;border-radius:8px;padding:11px 18px;font-weight:700;font-size:15px;cursor:pointer}" +
    ".bkOv .bkBtn.sec{background:#fff;color:#1c5e3a}" +
    "#bankPanel .bkPrevs summary{cursor:pointer;list-style:revert}#bankPanel .bkPrevs .bkNote{display:inline;margin:0}" +
    "#bankPanel .bkThumbs{display:flex;gap:10px;overflow-x:auto;padding:10px 2px 4px}" +
    "#bankPanel .bkThumb{flex:0 0 auto;width:130px;background:#f6f8fa;border:1px solid #d5dbe3;border-radius:8px;padding:6px;cursor:pointer;display:flex;flex-direction:column;gap:4px;font:inherit}" +
    "#bankPanel .bkThumb img{width:100%;height:170px;object-fit:cover;object-position:top;background:#fff;border-radius:4px}" +
    "#bankPanel .bkThumb span{font-size:11px;color:#445;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".bkAsk{position:fixed;inset:0;z-index:99999;background:rgba(15,26,20,.55);display:flex;align-items:center;justify-content:center;padding:16px}" +
    ".bkAskBox{background:#fff;border-radius:12px;padding:20px;max-width:360px;width:100%;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.25)}" +
    ".bkAskBox h3{margin:0 0 14px;color:#1c5e3a;font-size:18px}.bkAskBox .bkPick{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}" +
    ".bkAskBox .bkBtn{display:inline-block;background:#1c5e3a;color:#fff;border:0;border-radius:8px;padding:12px 18px;font-weight:700;font-size:15px;cursor:pointer}" +
    ".bkAskSel{width:100%;height:46px;padding:0 12px;border:1px solid #c9d1db;border-radius:8px;font-size:16px;font-weight:700;color:#1c5e3a;background:#fff}.bkAskBox .bkBtn:disabled{opacity:.45;cursor:default}" +
    ".bkAskBox .bkBtn.sec{background:#fff;color:#1c5e3a;border:1px solid #1c5e3a}" +
    ".bkOvBar span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}" +
    "#bankPanel table.bkSt{table-layout:auto}#bankPanel .bkSt td.dsc{word-break:break-word}#bankPanel .bkSt .dt{font-size:11px;color:#667;white-space:nowrap}#bankPanel .bkSt .c{font-size:11px;color:#667}" +
    "#bankPanel .bkSt th,#bankPanel .bkSt td{padding:7px 3px;font-size:11.5px;vertical-align:top}#bankPanel .bkSt th{font-size:10px}#bankPanel .bkSt td:first-child,#bankPanel .bkSt th:first-child{padding-left:6px}#bankPanel .bkSt td:last-child,#bankPanel .bkSt th:last-child{padding-right:6px}#bankPanel .bkSt td.n,#bankPanel .bkSt th.n{white-space:nowrap}" +
    "@media(min-width:600px){#bankPanel .bkSt th,#bankPanel .bkSt td{padding:8px 10px;font-size:13px}}" +
    "#bankPanel .bkSt tr.inf td{background:#fff4e5;color:#8a4b00}#bankPanel .bkSt tr.rev td{background:#fdecea;color:#b3261e}" +
    "#bankPanel .bkSt tr.brk td{background:#eef1f5;color:#556;font-style:italic;text-align:center;font-size:12px}" +
    "#bankPanel .bkSt .why{font-size:11px;font-weight:700;margin-top:2px}#bankPanel .bkSt tfoot td{font-weight:700}" +
    "#bankPanel .bkBarW{display:flex;align-items:center;gap:10px;margin:10px 0 4px;max-width:560px}#bankPanel .bkBar{flex:1;height:12px;background:#e3e9e5;border-radius:6px;overflow:hidden}" +
    "#bankPanel .bkBar i{display:block;height:100%;background:linear-gradient(90deg,#1c5e3a,#2f8f5b);border-radius:6px;transition:width .4s}#bankPanel .bkBarT{font-size:13px;font-weight:700;color:#1c5e3a;white-space:nowrap}" +
    "#bankPanel .bkPrev img{width:100%;max-width:760px;display:block;border:1px solid #e3e7ec;border-radius:6px}";
  document.head.appendChild(css);

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) { if (k === "text") e.textContent = props[k]; else if (k === "on") e.addEventListener(props[k][0], props[k][1]); else e[k] = props[k]; });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function money(v) { return Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function say(t) {
    state.msg = t; var m = document.getElementById("bkMsg"); if (m) { m.textContent = t; m.className = "bkMsg"; }
    var p = /(\d{1,3})\s*%/.exec(t || ""), pg = /page (\d+) of (\d+)/i.exec(t || "");
    if (p) {
      var v = Math.min(100, +p[1]);
      if (pg && +pg[2] > 1) v = ((+pg[1] - 1) + v / 100) / +pg[2] * 100;   /* a scanned PDF: page by page */
      state.pct = Math.max(state.pct || 0, v);   /* a photo read again (turned sideways) does not move the bar back */
    }
    bar();
  }
  /* the reading progress bar: all the chosen files together */
  function barPct() { return state.fn ? Math.min(100, Math.round((state.fi + (state.pct || 0) / 100) / state.fn * 100)) : 0; }
  function bar() {
    var i = document.getElementById("bkBarI"), t = document.getElementById("bkBarT"); if (!i) return;
    var v = barPct(); i.style.width = v + "%";
    if (t) t.textContent = (state.fn > 1 ? "File " + Math.min(state.fi + 1, state.fn) + " of " + state.fn + " · " : "") + v + "%";
  }

  /* Several photos = the pages of one statement. They are put in page order (by the dates on each page;
     the file name when the dates are the same), a page photographed twice is used once, and the lines are joined,
     so the running balance runs on from page to page. PDFs stay as they are. */
  function isPhoto(f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|bmp|gif)$/i.test(f.name); }
  function joinPhotos(files, all, names) {
    var pages = [], rest = [], restNames = [];
    files.forEach(function (f, i) {
      if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|bmp|gif)$/i.test(f.name)) pages.push({ name: names[i], lines: all[i] });
      else { rest.push(all[i]); restNames.push(names[i]); }
    });
    if (pages.length < 2) return { all: all, names: names };
    var seen = {}, kept = [], newest = 0, oldest = 0;
    pages.forEach(function (pg) {
      var tx = parse(pg.lines).tx.filter(function (t) { return t.y; });
      var keys = tx.map(function (t) { return [t.y, t.m, t.d, t.amts.map(function (a) { return a.v; }).join(",")].join("|"); });
      var dup = keys.length && keys.filter(function (k) { return seen[k]; }).length >= keys.length * 0.8;
      if (dup) return;
      keys.forEach(function (k) { seen[k] = 1; });
      if (tx.length) {
        pg.first = dayNo(tx[0]); pg.last = dayNo(tx[tx.length - 1]); if (pg.first > pg.last) newest++; else if (pg.first < pg.last) oldest++;
        pg.mid = median(tx.map(dayNo));   /* one misread date does not move the page */
        /* the page's opening and closing balance, to join it to the page before / after it */
        var bl = tx.filter(function (t) { return t.bal != null; }), f0 = bl[0];
        if (f0 && (f0.kind === "BAL" || ((f0.kind === "CR" || f0.kind === "DR") && f0.amt != null))) pg.open = r2(f0.bal - sgn(f0));
        if (bl.length) pg.close = bl[bl.length - 1].bal;
        var cy = {}; tx.forEach(function (t) { cy[t.y] = (cy[t.y] || 0) + 1; });
        pg.y = +Object.keys(cy).sort(function (a, b) { return cy[b] - cy[a]; })[0];
      }
      kept.push(pg);
    });
    var desc = newest > oldest;   /* newest-first statements: the newest page first */
    var nat = function (a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); };
    /* passbook photos taken page by page (IMG_6224, IMG_6225 ...): a page whose year makes it come after the next page
       in that order had its year misread (dot-matrix 3 read as 5 / 6): it takes the next page's year when its dates fit */
    if (!desc) {
      var byName = kept.filter(function (pg) { return pg.first != null; }).sort(function (a, b) { return nat(a.name, b.name); });
      byName.forEach(function (a, i) {
        var b = byName[i + 1], pv = byName[i - 1];
        if (!b || !(a.y > b.y) || a.first <= b.first) return;
        var sh = Math.round((a.y - b.y) * 365.25);
        if (a.last - sh <= b.first + 3 && (!pv || pv.last <= a.first - sh + 3)) { a.ny = b.y; a.first -= sh; a.last -= sh; a.mid -= sh; }
      });
    }
    kept.sort(function (a, b) {
      var fa = a.mid, fb = b.mid;
      if (fa != null && fb != null && fa !== fb) return desc ? fb - fa : fa - fb;
      return nat(a.name, b.name);
    });
    /* a page whose opening balance is another page's closing balance comes right after that page */
    if (!desc && kept.length > 2) {
      var nextOf = new Map(), hasPrev = new Set();
      kept.forEach(function (a) {
        if (a.close == null) return;
        var bs = kept.filter(function (b) { return b !== a && b.open != null && Math.abs(b.open - a.close) < 0.01; });
        if (bs.length === 1 && !hasPrev.has(bs[0])) { nextOf.set(a, bs[0]); hasPrev.add(bs[0]); }
      });
      var order = [], put = new Set();
      kept.forEach(function (a) {
        if (put.has(a) || hasPrev.has(a)) return;
        for (var c = a; c && !put.has(c); c = nextOf.get(c)) { order.push(c); put.add(c); }
      });
      kept.forEach(function (a) { if (!put.has(a)) order.push(a); });
      kept = order;
    }
    var lines = []; kept.forEach(function (pg, k) { pg.lines.forEach(function (l) { l.pg = k + 1; l.pgy = pg.ny; l.pgn = pg.name; }); lines = lines.concat(pg.lines); });   /* pg: which photo; pgy: its corrected year */
    var label = kept.length + " photo pages" + (pages.length > kept.length ? " (" + (pages.length - kept.length) + " repeated page left out)" : "");
    return { all: [lines].concat(rest), names: [label].concat(restNames) };
  }
  function go(files) {
    if (!files || !files.length || state.busy) return;
    files = Array.prototype.slice.call(files);   /* the file box is emptied right after this call */
    state.busy = true; state.res = null; state.prev = []; state.skip = null; state.fi = 0; state.fn = files.length; state.pct = 0; state.files = Array.prototype.map.call(files, function (f) { return f.name; }); state.msg = "Opening…"; render();
    var all = [], names = state.files.slice();
    Array.prototype.reduce.call(files, function (pr, f, idx) {
      return pr.then(function () {
        var th = []; state.fi = idx; state.pct = 0; bar();
        return readFile(f, say, function (q) { return window.prompt(q); }, th).then(function (lines) {
          all.push(lines);
          /* a photo whose dates and amounts cannot be read (blurred, dark, a shadow, or not a statement page):
             it is named and the reading stops, so a clearer photo can be taken (owner) */
          var nAmt = 0; lines.forEach(function (l) { l.forEach(function (tk) { var a = amount(tk.s); if (a && a.v >= 1 && /\d[.,]\d\d$/.test(tk.s)) nAmt++; }); });
          var bad = isPhoto(f) && !parse(lines.slice()).tx.length && nAmt < 2;
          th.forEach(function (t) { state.prev.push({ url: t.url, label: (bad ? "⚠️ NOT CLEAR — " : "") + f.name + (t.label ? " — " + t.label : "") }); });
          if (bad) { var e = new Error("“" + f.name + "” is not clear — the dates and amounts on it could not be read. Reading stopped. " +
            "Take a clearer photo of this page (flat, good light, no shadow, the whole page in the photo) and choose the files again."); e.unclear = f.name; throw e; }
        });
      });
    }, Promise.resolve()).then(function () {
      /* photos / scans of one statement: join them into one statement, page by page */
      var j = joinPhotos(files, all, names); all = j.all; names = j.names;
      /* each file separately (each has its own balance chain), then together */
      var tx = [], how = {};
      var checks = [];
      all.forEach(function (lines, fi) {
        var p = parse(lines); p.how.forEach(function (h) { how[h] = 1; });
        /* oldest line first; the balances join the lines / pages and fill in what OCR could not read */
        var rc = reconcile(p.newestFirst ? p.tx.slice().reverse() : p.tx.slice());
        tx = tx.concat(rc.tx);
        var c = fileCheck(lines, { tx: rc.tx }, names[fi]);
        c.segs = rc.segs; c.pages = pageStats(rc.tx);
        checks.push(c);
      });
      /* the same line in two uploaded files is counted once */
      var seen = {};
      tx = tx.filter(function (t) { var k = t.bal != null ? [t.y, t.m, t.d, t.amt, t.bal].join("|") : [t.y, t.m, t.d, t.amt, t.text].join("|"); if (seen[k]) return false; seen[k] = 1; return true; });
      tx.sort(function (a, b) { return (a.y - b.y) || (a.m - b.m) || (a.d - b.d); });
      state.info = guessInfo(all);
      flagOdd(tx);
      window.__mcBank.lines = all;   /* for tests */
      /* the statement's end date when it prints one ("Period 01/08/2026 to 30/11/2026", "Balance as at 30/11/2026"):
         the latest clearly written date, up to 45 days after the last line and not in the future */
      var lastTx = tx.length ? Math.max.apply(null, tx.map(dayNo)) : 0, today = Date.now() / 864e5, end = 0;
      all.forEach(function (lines) {
        var dmy = guessDmy(lines);
        lines.forEach(function (l) { l.forEach(function (tk) {
          var w = String(tk.s).trim();
          if (!/^(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{1,2}[-\/. ]?[A-Za-z]{3,4}[-\/. ]?\d{2,4})$/.test(w)) return;
          var d = date(w, dmy); if (!d || !d.y || !d.d) return;
          var n = dayNo(d); if (n > lastTx && n <= lastTx + 45 && n <= today + 1 && n > end) end = n;
        }); });
      });
      state.res = { endDay: end || null, checks: checks, tx: tx, sum: summary(counted(tx)), how: Object.keys(how), unknown: tx.filter(function (t) { return !t.kind; }).length };
      state.busy = false;
      state.msg = tx.length ? "" : "No transactions were found. Is this a bank statement? A clearer scan or the PDF from online banking works best.";
      render();
    }).catch(function (e) {
      state.busy = false; state.msg = "❌ " + (e && e.message || e);
      /* a photo that is not clear: staff may go on without it (e.g. a last page with only the totals) */
      if (e && e.unclear) state.skip = { name: e.unclear, files: files.filter(function (f) { return f.name !== e.unclear; }) };
      render();
      var m = document.getElementById("bkMsg"); if (m) m.className = "bkMsg err";
    });
  }

  /* asked before the statement is chosen (owner): the statement card and the report then use that many months */
  function askMonths(then) {
    var ov, sel = el("select", { className: "bkAskSel" }, [["", "Select"], ["3", "Last 3 months"], ["6", "Last 6 months"]].map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    var ok = el("button", { type: "button", className: "bkBtn", text: "Continue", disabled: true, on: ["click", function () { if (!sel.value) return; state.last = state.asked = sel.value; ov.remove(); then(); }] });
    sel.addEventListener("change", function () { ok.disabled = !sel.value; });
    ov = el("div", { className: "bkAsk" }, [el("div", { className: "bkAskBox" }, [
      el("h3", { text: "How many months do you want?" }), sel,
      el("div", { className: "bkPick", style: "margin-top:14px" }, [ok,
        el("button", { type: "button", className: "bkBtn sec", text: "Cancel", on: ["click", function () { ov.remove(); }] })])])]);
    document.body.appendChild(ov);
    sel.focus();
  }
  function render() {
    panel.textContent = "";
    var inp = el("input", { type: "file", accept: ".pdf,application/pdf,image/*", multiple: true, style: "display:none",
                            on: ["change", function () { go(this.files); this.value = ""; }] });
    panel.appendChild(el("div", { className: "bkCard" }, [
      el("h2", { text: "🏦 Bank statement — monthly credits" }),
      el("p", { className: "bkNote" }, [el("span", { text: "Choose the bank statement (PDF, or a photo / scan). You can choose several files. " }),
        el("span", { className: "pcOnly", text: "From WhatsApp: copy the photo and press Ctrl+V here, or drag it onto this box. " }),   /* not on a phone */
        el("span", { text: "🔒 The statement is read on this device only — it is not uploaded or saved." })]),
      el("div", { className: "bkPick" }, [inp,
        el("button", { type: "button", className: "bkBtn", disabled: state.busy, text: state.busy ? "Reading…" : "📄 Choose statement", on: ["click", function () { askMonths(function () { inp.click(); }); }] }),
        state.res ? el("button", { type: "button", className: "bkBtn sec", text: "Clear", on: ["click", function () { state = { busy: false, msg: "", files: [], res: null, info: {}, last: "6", prev: [] }; render(); }] }) : null]),
      state.files.length ? el("div", { className: "bkFiles", text: "📎 " + state.files.join(", ") }) : null,
      state.busy ? el("div", { className: "bkBarW" }, [el("div", { className: "bkBar" }, [el("i", { id: "bkBarI", style: "width:" + barPct() + "%" })]),
        el("span", { id: "bkBarT", className: "bkBarT", text: barPct() + "%" })]) : null,
      el("div", { className: "bkMsg", id: "bkMsg", text: state.msg }),
      state.skip && state.skip.files.length && !state.busy ? el("div", { className: "bkPick", style: "margin-top:8px" }, [
        el("button", { type: "button", className: "bkBtn sec", text: "▶ Continue without “" + state.skip.name + "”", on: ["click", function () { go(state.skip.files); }] })]) : null]));
    bar();
    var r = state.res;
    if (!r || !r.tx.length) { if (state.prev.length && !state.busy) panel.appendChild(previewCard(state.prev)); return; }
    /* order (owner): report, left out, statement preview, statement, accuracy check (no monthly totals card) */
    panel.appendChild(reportCard(r));
    panel.appendChild(oddCard(r));
    if (state.prev.length) panel.appendChild(previewCard(state.prev));
    var st = statementCard(r); if (st) panel.appendChild(st);
    panel.appendChild(checkCard(r));
  }

  /* ---------------- report (JPEG / PDF / email) ---------------- */
  var BANKS = [[/sampath/i, "SAMPATH BANK PLC"], [/commercial bank/i, "COMMERCIAL BANK OF CEYLON PLC"], [/bank of ceylon|\bboc\b/i, "BANK OF CEYLON"],
    [/people'?s bank/i, "PEOPLE'S BANK"], [/hatton national|\bhnb\b/i, "HATTON NATIONAL BANK PLC"], [/national savings|\bnsb\b/i, "NATIONAL SAVINGS BANK"],
    [/seylan/i, "SEYLAN BANK PLC"], [/national development|\bndb\b/i, "NATIONAL DEVELOPMENT BANK PLC"], [/dfcc/i, "DFCC BANK PLC"],
    [/nations trust/i, "NATIONS TRUST BANK PLC"], [/pan asia/i, "PAN ASIA BANK PLC"], [/union bank/i, "UNION BANK OF COLOMBO PLC"],
    [/amana/i, "AMANA BANK PLC"], [/cargills bank/i, "CARGILLS BANK PLC"], [/sanasa|\bsdb\b/i, "SANASA DEVELOPMENT BANK PLC"],
    [/regional development|\brdb\b|pradeshiya/i, "REGIONAL DEVELOPMENT BANK"], [/hdfc/i, "HDFC BANK"]];
  /* a line as text; a wide gap between words becomes " | " so label and value columns stay apart */
  function lineSegs(toks) {
    var segs = [], cur = null;
    toks.forEach(function (t) {
      var gap = cur ? t.x - cur.end : 0, h = t.h || 8;
      if (!cur || gap > Math.max(h * 1.2, 8)) { cur = { s: t.s, x: t.x, end: t.x + (t.w || 0) }; segs.push(cur); }
      else { cur.s += " " + t.s; cur.end = t.x + (t.w || 0); }
    });
    return segs;
  }
  var LABELS = {
    name: /^(account\s*holder(?:'?s)?(?:\s*name)?|account\s*name|a\/c\s*name|acc(?:ount)?\.?\s*name|customer(?:'?s)?\s*name|customer|name(?:\s*of\s*(?:the\s*)?(?:account\s*holder|customer))?)\b/i,
    branch: /^((?:home\s*|account\s*)?branch(?:\s*name)?)\b/i,
    acc: /^(account\s*(?:no|number|num|#)|a\/c\s*(?:no|number)|acc(?:ount)?\.?\s*no|acct\.?\s*no)\b\.?/i,
    type: /^(account\s*type|a\/c\s*type|acc(?:ount)?\.?\s*type|product(?:\s*(?:name|type))?|account\s*(?:description|category))\b/i
  };
  function isLabel(v) { v = clean(v); return Object.keys(LABELS).some(function (k) { var m = LABELS[k].exec(v); return m && !clean(v.slice(m[0].length)); }); }
  function clean(v) { return String(v || "").replace(/^[\s:\-.|]+|[\s:|]+$/g, "").replace(/\s+/g, " "); }
  function typeOf(v) { return /sav/i.test(v) ? "SAVINGS ACC" : /current/i.test(v) ? "CURRENT ACC" : /fixed|\bfd\b/i.test(v) ? "FIXED DEPOSIT" : clean(v).toUpperCase(); }
  function guessInfo(files) {
    var info = { name: "", bank: "", branch: "", type: "", acc: "" }, found = {}, m;
    var head = [], text = [];
    files.forEach(function (lines) {
      lines.forEach(function (l, i) { var segs = lineSegs(l); text.push(segs.map(function (g) { return g.s; }).join(" | ")); if (i < 80) head.push(segs); });
    });
    var all = text.join("\n");
    function put(k, v, how) { v = clean(v); if (!v || found[k]) return; if (k === "acc") { v = v.replace(/[\s\-]/g, ""); if (!/^\d{6,20}$/.test(v)) return; } if (k === "type") v = typeOf(v); else v = v.toUpperCase(); info[k] = v; found[k] = how; }
    /* 1) "Label : value" (same line, or the line under the label) */
    head.forEach(function (segs, li) {
      segs.forEach(function (g, si) {
        Object.keys(LABELS).forEach(function (k) {
          var mm = LABELS[k].exec(g.s); if (!mm || found[k]) return;
          var rest = clean(g.s.slice(mm[0].length));
          /* "Name : X  Branch : Y" in one segment: stop at the next label */
          rest = rest.split(/\s+(?=(?:account|a\/c|acc|branch|product|customer|name|address|period|date|currency|statement)\b[^:]{0,20}:)/i)[0];
          if (rest) return put(k, rest, "label");
          if (segs[si + 1] && !isLabel(segs[si + 1].s)) return put(k, segs[si + 1].s, "label");
          var nx = head[li + 1] || [];
          var below = nx.filter(function (h) { return h.x < g.end + 10 && h.end > g.x - 10; })[0];
          if (below && !isLabel(below.s)) put(k, below.s, "label");
        });
      });
    });
    /* 2) other clues */
    for (var i = 0; i < BANKS.length; i++) if (BANKS[i][0].test(all)) { put("bank", BANKS[i][1], "name"); break; }
    if (!found.name) head.some(function (segs) { var g = segs[0]; if (g && /^(mr|mrs|ms|miss|dr|rev|master)\.?\s+[A-Za-z]/i.test(g.s)) { put("name", g.s, "title"); return true; } });
    if (!found.branch && (m = /(?:^|[|,]\s*)([A-Za-z][A-Za-z]+(?: [A-Za-z]+)?)\s+branch\b/im.exec(all)) && !/^(home|account|the|your)$/i.test(m[1])) put("branch", m[1], "text");
    if (!found.acc && (m = /(?:account|a\/c|acc)\.?\s*(?:no|number|#)\.?\s*[:\-]?\s*\|?\s*([0-9][0-9\- ]{5,22}[0-9])/i.exec(all))) put("acc", m[1], "text");
    if (!found.type) { if (/savings?/i.test(all)) put("type", "SAVINGS", "text"); else if (/current\s+(account|a\/c|acc)/i.test(all)) put("type", "CURRENT", "text"); }
    info.found = found;
    return info;
  }
  /* accuracy checks for one statement file */
  function fileCheck(lines, p, name) {
    var tx = p.newestFirst ? p.tx.slice().reverse() : p.tx, c = { name: name, lines: 0, viaBal: 0, cr: 0, dr: 0, unknown: 0 };
    tx.forEach(function (t) {
      if (t.kind === "CR") c.cr += t.amt; else if (t.kind === "DR") c.dr += t.amt;
      if (t.kind === "CR" || t.kind === "DR" || t.kind === "") c.lines++;
      if (t.viaBal) c.viaBal++; if (t.kind === "") c.unknown++;
    });
    c.cr = Math.round(c.cr * 100) / 100; c.dr = Math.round(c.dr * 100) / 100;
    /* opening + credits - debits = closing, from the first line whose balance is known to the last one
       (a first / last line that could not be read, e.g. on a photo, does not stop the check) */
    var i0 = -1, i1 = -1;
    tx.forEach(function (t, i) {
      if (t.bal == null) return;
      if (i0 < 0 && (t.kind === "BAL" || ((t.kind === "CR" || t.kind === "DR") && t.amt != null))) i0 = i;
      if (i0 >= 0) i1 = i;
    });
    if (i0 >= 0 && i1 > i0) {
      var f = tx[i0], open = f.kind === "BAL" ? f.bal : f.kind === "CR" ? f.bal - f.amt : f.bal + f.amt, cr = 0, dr = 0;
      for (var k = i0; k <= i1; k++) { if (tx[k].kind === "CR") cr += tx[k].amt; else if (tx[k].kind === "DR") dr += tx[k].amt; }
      c.open = Math.round(open * 100) / 100; c.close = tx[i1].bal;
      c.bcr = Math.round(cr * 100) / 100; c.bdr = Math.round(dr * 100) / 100;
      c.balOk = Math.abs(c.open + c.bcr - c.bdr - c.close) < 0.01;
      if (i0 > 0 || i1 < tx.length - 1) c.range = dstr(tx[i0]) + " to " + dstr(tx[i1]);
    }
    /* the statement's own "Total credits" figure, when it prints one */
    lines.forEach(function (l) {
      if (c.stated != null) return;
      var s = l.map(function (t) { return t.s; }).join(" ");
      if (!/total/i.test(s) || !/(credit|deposit|receipt|\bcr\b|paid\s*in|lodg)/i.test(s) || dateAt(l, 0, true)) return;
      var am = l.map(function (t) { return amount(t.s); }).filter(Boolean).map(function (a) { return a.v; });
      if (!am.length) return;
      var hit = am.filter(function (v) { return Math.abs(v - c.cr) < 0.01; })[0];
      c.stated = hit != null ? hit : am[0]; c.statedOk = hit != null;
    });
    return c;
  }
  /* the running balance joins the lines (and the photo pages) into periods. A value OCR could not read, or read wrong,
     is worked out from the balances on both sides of it; where the balances cannot be joined (a page that does not
     follow the page before it, a long gap) a new period starts and is shown separately. list: oldest line first. */
  function r2(v) { return Math.round(v * 100) / 100; }
  function sgn(t) { return t.kind === "CR" ? t.amt : t.kind === "DR" ? -t.amt : 0; }
  function known(t) { return t.kind === "BAL" || ((t.kind === "CR" || t.kind === "DR") && t.amt != null); }
  function reconcile(list) {
    var out = [], prev = null, pend = [], segs = [], seg = null, okTo = -1, fixes = 0, room = Math.max(3, Math.round(list.length * 0.25));
    function start(t, open) { seg = { n: segs.length + 1, open: r2(open), cr: 0, dr: 0, first: t, last: t, close: null }; segs.push(seg); t.segStart = true; }
    function put(t) {
      out.push(t); t.seg = seg ? seg.n : 0;
      if (!seg) return;
      if (t.kind === "CR") seg.cr += t.amt; else if (t.kind === "DR") seg.dr += t.amt;
      if (t.bal != null) { seg.close = t.bal; seg.last = t; seg.nb = (seg.nb || 0) + 1; }
    }
    function sum(grp) { var s = 0; grp.forEach(function (x) { if (known(x)) s += sgn(x); }); return r2(s); }
    function nextGroup(i) {   /* the next line with a balance, and the lines without one before it */
      for (var j = i + 1; j < list.length; j++) if (list[j].bal != null) return { t: list[j], grp: list.slice(i + 1, j).concat(list[j].kind === "BAL" ? [] : [list[j]]) };
      return null;
    }
    function byNext(i) {   /* the next line's balance agrees with this line's balance and the amounts between */
      var nx = nextGroup(i);
      return !!nx && nx.grp.every(known) && Math.abs(r2(list[i].bal + sum(nx.grp)) - nx.t.bal) < 0.01;
    }
    list.forEach(function (t, i) {
      if (t.bal == null) { pend.push(t); return; }
      var stretch = false;
      var grp = pend.concat(t.kind === "BAL" ? [] : [t]), ok = false, extra = null;
      if (prev && i <= okTo) ok = stretch = true;   /* inside a stretch the balances further on already confirmed */
      else if (prev) {
        var diff = r2(t.bal - prev.bal), unk = grp.filter(function (x) { return !known(x); }), s = sum(grp), miss = r2(diff - s);
        var samePage = t.pg === prev.pg, near = dayNo(t) - dayNo(prev) <= 62;
        ok = !unk.length && Math.abs(miss) < 0.01;
        /* a line whose amount (or credit / debit side) was not read: the two balances say what it is */
        /* the balances on both sides can be trusted: the line before joined the one before it, and the next line
           joins on from this one (a balance misread by OCR would make up an amount that was never there) */
        var both = !!prev.conf && byNext(i);
        if (!ok && unk.length === 1 && Math.abs(miss) >= 0.01 && samePage &&
            (both || unk[0].cands && unk[0].cands.some(function (a) { return lev(a.dg || "", Math.abs(miss).toFixed(2).replace(/\D/g, "")) <= 1; }))) {
          var u = unk[0]; u.kind = miss > 0 ? "CR" : "DR"; u.amt = Math.abs(miss); u.just = "amount"; ok = true; fixes++;
        }
        if (!ok && !unk.length && samePage) {
          /* one credit / debit read on the wrong side */
          var flip = grp.filter(function (x) { return Math.abs(r2(s - 2 * sgn(x)) - diff) < 0.01; })[0];
          if (flip) { flip.kind = flip.kind === "CR" ? "DR" : "CR"; flip.just = "side"; ok = true; fixes++; }
          /* this line's balance misread: the next line's balance agrees with the amounts */
          var nx = !ok && nextGroup(i);
          if (nx && nx.grp.every(known) && Math.abs(r2(prev.bal + s + sum(nx.grp)) - nx.t.bal) < 0.01) { t.bal = r2(prev.bal + s); t.justBal = true; ok = true; fixes++; }
          /* the balances join up again a few lines on with the amounts as read (balances printed out of order, or misread):
             nothing is missing, so nothing is added */
          if (!ok) {
            var acc = r2(prev.bal + s), seenBal = 0;
            for (var j = i + 1; j < list.length && seenBal < 4; j++) {
              var q = list[j]; if (!known(q)) break;
              if (q.kind !== "BAL") acc = r2(acc + sgn(q));
              if (q.bal == null) continue;
              seenBal++;
              if (Math.abs(acc - q.bal) < 0.01) { ok = stretch = true; okTo = j; break; }
            }
          }
          /* a line OCR did not read at all: its amount is the difference between the balances */
          if (!ok && near && both && fixes < room) {
            extra = { y: t.y, m: t.m, d: t.d, text: "Line not readable — worked out from the balances", amts: [], amt: Math.abs(miss), kind: miss > 0 ? "CR" : "DR",
                      bal: null, inferred: true, pg: t.pg, pgn: t.pgn, viaBal: true };
            ok = true; fixes++;
          }
        }
      }
      if (!ok) start(grp[0] || t, t.bal - sum(grp));   /* the first line, or the balances do not join: a new period */
      t.conf = (ok && !stretch) || byNext(i);   /* this balance can be trusted */
      pend.forEach(put); if (extra) put(extra); put(t);
      pend = []; prev = t;
    });
    var sg = seg; seg = null; pend.forEach(put); seg = sg;   /* lines after the last balance: not in the check */
    segs.forEach(function (s) { s.cr = r2(s.cr); s.dr = r2(s.dr); s.ok = s.close != null && Math.abs(s.open + s.cr - s.dr - s.close) < 0.01; });
    return { tx: out, segs: segs };
  }
  /* each photo page on its own: opening + credits − debits = closing, and whether it follows the page before it */
  function pageStats(tx) {
    var pages = [], cur = null;
    tx.forEach(function (t) {
      if (!t.pg) return;
      if (!cur || cur.pg !== t.pg) { cur = { pg: t.pg, name: t.pgn || "", cr: 0, dr: 0, run: 0, fixed: 0, open: null, close: null, first: t, last: t }; pages.push(cur); }
      if (t.kind === "CR") cur.cr += t.amt; else if (t.kind === "DR") cur.dr += t.amt;
      cur.run += sgn(t);
      if (t.inferred || t.just || t.justBal) cur.fixed++;
      if (t.bal != null) {
        if (cur.open == null) cur.open = r2(t.bal - cur.run);
        cur.close = t.bal; cur.ccr = r2(cur.cr); cur.cdr = r2(cur.dr); cur.last = t;
      }
    });
    pages.forEach(function (p, i) {
      p.ok = p.open != null && Math.abs(p.open + p.ccr - p.cdr - p.close) < 0.01;
      var b = pages[i - 1];
      p.joins = !b || b.close == null || p.open == null ? null : Math.abs(p.open - b.close) < 0.01;
      if (b) { p.prevPg = b.pg; p.prevClose = b.close; }
    });
    return pages;
  }
  function checkCard(r) {
    var rows = [], bad = 0, good = 0;
    function row(ok, t, cls) { if (ok === true) good++; else if (ok === false) bad++; rows.push(el("li", { className: cls || (ok === true ? "ok" : ok === false ? "bad" : "na"), text: (ok === true ? "✅ " : ok === false ? "⚠️ " : "➖ ") + t })); }
    function sum(o, cr, dr, c) { return "Opening " + money(o) + " + credits " + money(cr) + " − debits " + money(dr) + " = " + money(o + cr - dr) + (Math.abs(o + cr - dr - c) < 0.01 ? " = closing balance ✔" : " — but the closing balance is " + money(c)); }
    function span(a, b) { return dstr(a) + " to " + dstr(b); }
    r.checks.forEach(function (c) {
      if (r.checks.length > 1 || /photo pages/.test(c.name)) rows.push(el("li", { className: "fn", text: "📎 " + c.name }));
      if (!c.lines) return row(false, "No credit / debit lines were found in this file.");
      if (c.pages && c.pages.length > 1) {
        /* step 4: each photo page */
        c.pages.forEach(function (p) {
          if (p.joins === true) row(null, "Page " + p.pg + " starts with " + money(p.open) + " = the closing balance of page " + p.prevPg + " — the pages join 🔗", "na");
          else if (p.joins === false) row(null, "Page " + p.pg + " starts with " + money(p.open) + ", page " + p.prevPg + " ends with " + money(p.prevClose) + " — they do not join, so page " + p.pg + " starts a separate period", "na");
          if (p.close == null) return row(null, "Page " + p.pg + (p.name ? " (" + p.name + ")" : "") + ": no balance could be read on this page.");
          row(p.ok, "Page " + p.pg + (p.name ? " (" + p.name + ")" : "") + ", " + span(p.first, p.last) + ": " + sum(p.open, p.ccr, p.cdr, p.close) +
            (p.fixed ? " · " + p.fixed + " value" + (p.fixed === 1 ? "" : "s") + " worked out from the balances" : ""));
        });
      } else if (c.balOk != null) row(c.balOk, (c.range ? "(" + c.range + ") " : "") + sum(c.open, c.bcr, c.bdr, c.close));
      else row(null, "Opening / closing balance check not possible (no running balance).");
      /* step 3: the periods the balances join into */
      /* a "period" of one balance only is a balance OCR misread: counted, not listed */
      var all = (c.segs || []).filter(function (s) { return s.close != null; }), segs = all.filter(function (s) { return s.nb > 1; }), lone = all.length - segs.length;
      if (all.length > 1 && c.pages && c.pages.length > 1) {   /* photo pages only: a PDF goes straight to step 5 (owner) */
        rows.push(el("li", { className: "fn", text: "The balances join into " + segs.length + " separate period" + (segs.length === 1 ? "" : "s") + ":" }));
        segs.forEach(function (s, k) { row(s.ok, "Period " + (k + 1) + ", " + span(s.first, s.last) + ": " + sum(s.open, s.cr, s.dr, s.close)); });
        if (lone) row(null, lone + " balance" + (lone === 1 ? "" : "s") + " did not join the lines next to " + (lone === 1 ? "it" : "them") + " (probably not read correctly) — please check against the photo.");
      }
      var fx = r.tx.filter(function (t) { return t.inferred || t.just || t.justBal; }).length;
      if (fx && c === r.checks[r.checks.length - 1]) rows.push(el("li", { className: "na", text: "⚙️ " + fx + " value" + (fx === 1 ? "" : "s") + " could not be read and " + (fx === 1 ? "was" : "were") + " worked out from the balances before and after them (orange in the statement below)." }));
    });
    if (r.unknown) rows.push(el("li", { className: "bad", text: "⚠️ " + r.unknown + " line(s) could not be marked as credit or debit and are not counted." }));
    var head = bad ? "⚠️ Please check — the balances do not add up" : good ? "✅ The figures add up" : "➖ Could not check automatically";
    var open = !!state.chkOpen;
    return el("div", { className: "bkCard bkChk" }, [
      el("button", { type: "button", className: "bkFold", on: ["click", function () { state.chkOpen = !open; render(); }] }, [
        el("span", { className: "bkFoldT", text: (open ? "▾ " : "▸ ") + "Accuracy check" }),
        el("span", { className: "bkVerdict " + (bad ? "bad" : good ? "ok" : "na"), text: head })]),
      open ? el("ul", {}, rows) : null]);
  }
  function mlabel(y, m) { return MNAME[m] + "-" + y; }
  /* every month the statement covers (newest first), 0 where there was no credit */
  /* the newest month, when the statement ends before that month ends (e.g. last line 13-Nov): not a full month */
  function partialMonth(r) {
    var t = null; r.tx.forEach(function (x) { if (!t || dayNo(x) > dayNo(t)) t = x; });
    if (!t) return null;
    if (r.endDay) {   /* the printed end date; in a later month = the newest month with lines is complete */
      var e = new Date(r.endDay * 864e5), ey = e.getUTCFullYear(), em = e.getUTCMonth() + 1;
      if (ey * 12 + em !== t.y * 12 + t.m) return null;
      t = { y: ey, m: em, d: e.getUTCDate() };
    }
    var dim = new Date(Date.UTC(t.y, t.m, 0)).getUTCDate();
    return t.d < dim - 2 ? { y: t.y, m: t.m, last: t } : null;
  }
  function partBox(r) {
    var pm = partialMonth(r); if (!pm) return null;
    var cb = el("input", { type: "checkbox", checked: !!state.withPart, style: "width:20px;height:20px;min-width:0;flex:0 0 auto;margin:0", on: ["change", function () { state.withPart = cb.checked; render(); }] });
    return el("div", { className: "bkWarn", style: "margin:8px 0" }, [
      el("div", { text: "📅 " + mlabel(pm.y, pm.m) + " is not complete — the statement ends on " + dstr(pm.last) + ". " +
        (state.withPart ? "It is counted, because it is ticked below." : "So it is left out, and the last months are counted up to " + mlabel(pm.m === 1 ? pm.y - 1 : pm.y, pm.m === 1 ? 12 : pm.m - 1) + ".") }),
      el("label", { style: "display:flex;gap:8px;align-items:center;justify-content:flex-start;margin-top:8px;font-weight:700;cursor:pointer" }, [cb, el("span", { style: "flex:0 1 auto;text-align:left", text: "Count " + mlabel(pm.y, pm.m) + " anyway" })])]);
  }
  function monthRows(r, last) {
    if (!r.tx.length) return [];
    var by = {}; r.sum.forEach(function (s) { by[s.y * 12 + s.m] = s.total; });
    var lo = 1e9, hi = 0;
    r.tx.forEach(function (t) { var k = t.y * 12 + t.m; if (k < lo) lo = k; if (k > hi) hi = k; });
    var out = [];
    var has = {}; r.tx.forEach(function (t) { has[t.y * 12 + t.m] = 1; });
    /* 3 or more months in a row with no line at all: not in the uploaded pages (passbook pages years apart, or a
       wrong date), so they are left out (not counted as 0). One or two quiet months stay as 0.00. */
    var gap = {}, run = [];
    for (var g = lo; g <= hi + 1; g++) {
      if (g <= hi && !has[g]) { run.push(g); continue; }
      if (run.length >= 3 || (hi - lo > 36 && run.length)) run.forEach(function (q) { gap[q] = 1; });
      run = [];
    }
    var ym = function (k) { var y = Math.floor((k - 1) / 12); return { y: y, m: k - y * 12 }; };
    if (last) {
      /* the last N calendar months; a month not in the uploaded pages shows "-" and is not in the average.
         The last month is left out when the statement ends before that month ends (owner), unless staff tick it in */
      var top = partialMonth(r) && !state.withPart ? hi - 1 : hi;
      for (var q = top; q > top - last; q--) { var a = ym(q); out.push({ y: a.y, m: a.m, total: by[q] || 0, nodata: !!(gap[q] || q < lo) }); }
      return out;
    }
    for (var k = hi; k >= lo; k--) {
      if (gap[k]) continue;
      var b = ym(k); out.push({ y: b.y, m: b.m, total: by[k] || 0 });
    }
    return out;
  }
  /* credits that are not real income: reversals (ATM / card / cheque returns) */
  var REV = /revers|\brev\b|\brvsl\b|\brvs\b|refund|returned|\breturn\b|chargeback|charge back|cancel+ed|\bcancel|unsuccess|failed|\bdispute/i;
  var CARD = /\batm\b|\bpos\b|\bcdm\b|card|eftpos|\bvisa\b|master ?card|cash ?w\/?d|withdraw/i;
  var DEPOSIT = /\bcdm\b|deposit|cash\s*dep|\bchq\b|cheque|salary|ceft|slips|transfer|\btfr\b|remit/i;
  function dayNo(t) { return Date.UTC(t.y, t.m - 1, t.d) / 864e5; }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); var n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : 0; }
  function flagOdd(tx) {
    var used = {};
    tx.forEach(function (t, i) {
      t.ex = "";
      if (t.kind !== "CR") return;
      if (REV.test(t.text)) { t.ex = CARD.test(t.text) ? "ATM / card reversal" : "Reversal / return"; return; }
      /* a deposit (e.g. a cheque) taken back: the same amount debited as "REVERSED" within 3 days */
      for (var q = i + 1; q < tx.length && dayNo(tx[q]) - dayNo(t) <= 3; q++)
        if (tx[q].kind === "DR" && !used[q] && REV.test(tx[q].text) && Math.abs(tx[q].amt - t.amt) < 0.005) { used[q] = 1; t.ex = "Deposit reversed"; return; }
      /* the same amount taken out (ATM / card) within 3 days before, and given back */
      for (var j = i - 1; j >= 0; j--) {
        var d = tx[j], gap = dayNo(t) - dayNo(d);
        if (gap > 3) break;
        if (d.kind === "DR" && !used[j] && Math.abs(d.amt - t.amt) < 0.005 && CARD.test(d.text) && !DEPOSIT.test(t.text)) { used[j] = 1; t.ex = "ATM / card reversal"; return; }
      }
    });
    /* only reversals are left out (owner): a big one-off credit is counted like any other */
    useDefaults(tx);
  }
  /* each credit can be counted or left out by the staff member; the app's own picks are only the starting point */
  function useDefaults(tx) { tx.forEach(function (t) { if (t.kind === "CR") t.use = !t.ex; }); }
  function why(t) { return t.ex || "Left out by staff"; }
  function counted(tx) { return tx.filter(function (t) { return t.kind !== "CR" || t.use; }); }
  function dstr(t) { return (t.d < 10 ? "0" : "") + t.d + "-" + MNAME[t.m] + "-" + t.y; }
  /* excluded credits inside the months shown on the report */
  function excluded(r, rows) {
    var inRows = {}; rows.forEach(function (m) { inRows[m.y * 12 + m.m] = 1; });
    return r.tx.filter(function (t) { return t.kind === "CR" && !t.use && inRows[t.y * 12 + t.m]; });
  }
  function drawReport(info, rows, ex) {
    ex = ex || [];
    var W = 760, P = 20, RH = 34, TH = 30, TR = 28, S = 2;
    var H = P + RH * 5 + 14 + RH + 10 + RH + 14 + TH + TR * Math.max(rows.length, 1) + P + (ex.length ? 18 + 26 + TH + TR * ex.length : 0);
    var c = document.createElement("canvas"); c.width = W * S; c.height = H * S;
    var g = c.getContext("2d"); g.scale(S, S);
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    var x = P, w = W - 2 * P, split = x + Math.round(w * 0.45), y = P;
    function txt(t, tx, ty, align, color, font) { g.font = font || "bold 16px Arial, sans-serif"; g.fillStyle = color || "#111"; g.textAlign = align; g.textBaseline = "middle"; g.fillText(t, tx, ty); }
    function line(x1, y1, x2, y2, dash) { g.beginPath(); g.setLineDash(dash ? [3, 3] : []); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]); }
    g.lineWidth = 1; g.strokeStyle = "#222";
    /* account details */
    [["NAME", info.name], ["BANK", info.bank], ["BRANCH", info.branch], ["ACC TYPE", info.type], ["ACC NO", info.acc]].forEach(function (f, i) {
      var cy = y + RH * i + RH / 2;
      txt(f[0], split - 30, cy, "right"); txt("-", split - 16, cy, "center"); txt(String(f[1] || "").toUpperCase(), split, cy, "left");
      if (i) { g.strokeStyle = "#999"; line(x, y + RH * i, x + w, y + RH * i, true); g.strokeStyle = "#222"; }
    });
    g.strokeRect(x + .5, y + .5, w, RH * 5); y += RH * 5 + 14;
    var total = 0; rows.forEach(function (r) { total += r.total; });
    var n = rows.length, nd = rows.filter(function (r) { return !r.nodata; }).length, avg = nd ? total / nd : 0;
    [["LAST " + n + " MONTHS TOTAL -", total], [nd < n ? "AVERAGE OF " + nd + " MONTH" + (nd === 1 ? "" : "S") + " WITH DATA -" : "LAST " + n + " MONTHS AVERAGE -", avg]].forEach(function (b, i) {
      g.fillStyle = "#d9d9d9"; g.fillRect(x, y, w, RH); g.strokeRect(x + .5, y + .5, w, RH);
      txt(b[0], split - 8, y + RH / 2, "right", "#e00000"); txt(money(b[1]), split + (x + w - split) / 2, y + RH / 2, "center", "#e00000");
      y += RH + (i ? 14 : 10);
    });
    /* months table */
    g.fillStyle = "#1f4e8c"; g.fillRect(x, y, w, TH);
    txt("MONTHS", (x + split) / 2, y + TH / 2, "center", "#fff"); txt("RECEIPTS", split + (x + w - split) / 2, y + TH / 2, "center", "#fff");
    g.strokeRect(x + .5, y + .5, w, TH); line(split + .5, y, split + .5, y + TH);
    y += TH;
    rows.forEach(function (r) {
      txt(mlabel(r.y, r.m), (x + split) / 2, y + TR / 2, "center");
      if (r.nodata) txt("-", split + (x + w - split) / 2, y + TR / 2, "center", "#111", "16px Arial, sans-serif");
      else txt(money(r.total), split + (x + w - split) / 2, y + TR / 2, "center", "#111", "16px Arial, sans-serif");
      g.strokeRect(x + .5, y + .5, w, TR); line(split + .5, y, split + .5, y + TR); y += TR;
    });
    /* credits left out of the totals (also said when there are none) */
    if (ex.length) {
      y += 18;
      var sum = 0; ex.forEach(function (t) { sum += t.amt; });
      txt("NOT INCLUDED IN THE TOTALS ABOVE (" + ex.length + ") — Rs " + money(sum), x, y + 13, "left", "#b45309", "bold 15px Arial, sans-serif");
      y += 26;
      var cx = [x, x + 110, x + 430, x + 565, x + w];
      g.fillStyle = "#7f8c99"; g.fillRect(x, y, w, TH);
      ["DATE", "DESCRIPTION", "AMOUNT", "REASON"].forEach(function (h, i) { txt(h, (cx[i] + cx[i + 1]) / 2, y + TH / 2, "center", "#fff", "bold 14px Arial, sans-serif"); });
      g.strokeRect(x + .5, y + .5, w, TH); y += TH;
      ex.forEach(function (t) {
        var f = "14px Arial, sans-serif", d = String(t.text || "").toUpperCase();
        g.font = f; while (d.length > 3 && g.measureText(d).width > cx[2] - cx[1] - 12) d = d.slice(0, -2);
        if (d !== String(t.text || "").toUpperCase()) d = d.replace(/.$/, "…");
        txt(dstr(t), (cx[0] + cx[1]) / 2, y + TR / 2, "center", "#111", f);
        txt(d, cx[1] + 6, y + TR / 2, "left", "#111", f);
        txt(money(t.amt), cx[3] - 8, y + TR / 2, "right", "#111", f);
        txt(why(t), (cx[3] + cx[4]) / 2, y + TR / 2, "center", "#b45309", "bold 13px Arial, sans-serif");
        g.strokeRect(x + .5, y + .5, w, TR);
        for (var k = 1; k < 4; k++) line(cx[k] + .5, y, cx[k] + .5, y + TR);
        y += TR;
      });
    }
    return c;
  }
  function b64bytes(d) { var s = atob(d.split(",")[1]), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  /* a one-page A4 PDF holding the JPEG */
  /* A4 PDF, one JPEG per page (one canvas or a list of canvases) */
  function pdfFrom(canvases) {
    if (!Array.isArray(canvases)) canvases = [canvases];
    var pw = 595.28, ph = 841.89, m = 36, n = canvases.length;
    var parts = [], len = 0, offs = [];
    function add(x) { if (typeof x === "string") { var a = new Uint8Array(x.length); for (var i = 0; i < x.length; i++) a[i] = x.charCodeAt(i); x = a; } parts.push(x); len += x.length; }
    function obj(k, body) { offs[k - 1] = len; add(k + " 0 obj\n" + body + "\nendobj\n"); }
    add("%PDF-1.4\n");
    /* objects: 1 catalog, 2 pages, then per page: page, contents, image */
    var kids = canvases.map(function (c, i) { return (3 + i * 3) + " 0 R"; }).join(" ");
    obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
    obj(2, "<< /Type /Pages /Kids [" + kids + "] /Count " + n + " >>");
    canvases.forEach(function (canvas, i) {
      var po = 3 + i * 3, jpg = b64bytes(canvas.toDataURL("image/jpeg", 0.92));
      var iw = pw - 2 * m, ih = iw * canvas.height / canvas.width;
      if (ih > ph - 2 * m) { ih = ph - 2 * m; iw = ih * canvas.width / canvas.height; }
      var draw = "q " + iw.toFixed(2) + " 0 0 " + ih.toFixed(2) + " " + m + " " + (ph - m - ih).toFixed(2) + " cm /Im0 Do Q";
      obj(po, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pw + " " + ph + "] /Resources << /XObject << /Im0 " + (po + 2) + " 0 R >> >> /Contents " + (po + 1) + " 0 R >>");
      obj(po + 1, "<< /Length " + draw.length + " >>\nstream\n" + draw + "\nendstream");
      offs[po + 1] = len;
      add((po + 2) + " 0 obj\n<< /Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpg.length + " >>\nstream\n");
      add(jpg); add("\nendstream\nendobj\n");
    });
    var total = 2 + n * 3, xref = len, x = "xref\n0 " + (total + 1) + "\n0000000000 65535 f \n";
    offs.forEach(function (o) { x += ("000000000" + o).slice(-10) + " 00000 n \n"; });
    add(x + "trailer\n<< /Size " + (total + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF");
    return new Blob(parts, { type: "application/pdf" });
  }
  function fname(info, ext) {
    var who = (info.acc || info.name || "statement").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
    var d = new Date(); return "Receipts_" + who + "_" + d.getFullYear() + ("0" + (d.getMonth() + 1)).slice(-2) + ("0" + d.getDate()).slice(-2) + "." + ext;
  }
  function save(blob, name) {
    var a = document.createElement("a"), u = URL.createObjectURL(blob);
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 30000);
  }
  var MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function canShareFile(f) { try { return !!(navigator.canShare && navigator.canShare({ files: [f] })); } catch (e) { return false; } }
  /* the statement as chosen (each photo / PDF page), to compare with the figures; tap a page to see it full size */
  function previewCard(list) {
    var open = list.length <= 6;
    return el("details", { className: "bkCard bkPrevs", open: open }, [
      el("summary", {}, [el("span", { className: "bkFoldT", text: "👁️ Statement preview" }),
        el("span", { className: "bkNote", text: " " + list.length + " page" + (list.length === 1 ? "" : "s") + " · tap a page to enlarge" })]),
      el("div", { className: "bkThumbs" }, list.map(function (p, i) {
        return el("button", { type: "button", className: "bkThumb", title: p.label, on: ["click", function () { pageView(list, i); }] }, [
          el("img", { src: p.url, alt: p.label, loading: "lazy" }), el("span", { text: p.label })]);
      }))]);
  }
  function pageView(list, i) {
    var ov, img = el("img", { alt: "" }), cap = el("span", {});
    function show(k) { i = (k + list.length) % list.length; img.src = list[i].url; cap.textContent = (i + 1) + " / " + list.length + " · " + list[i].label; }
    function close() { ov.remove(); document.removeEventListener("keydown", key); }
    function key(e) { if (e.key === "Escape") close(); else if (e.key === "ArrowRight") show(i + 1); else if (e.key === "ArrowLeft") show(i - 1); }
    ov = el("div", { className: "bkOv" }, [
      el("div", { className: "bkOvBar" }, [cap, el("button", { type: "button", className: "bkBtn sec", text: "✕ Close", on: ["click", close] })]),
      img,
      list.length > 1 ? el("div", { className: "bkOvBar" }, [
        el("button", { type: "button", className: "bkBtn", text: "◀ Previous", on: ["click", function () { show(i - 1); }] }),
        el("button", { type: "button", className: "bkBtn", text: "Next ▶", on: ["click", function () { show(i + 1); }] })]) : null]);
    show(i); document.body.appendChild(ov); document.addEventListener("keydown", key);
  }
  /* phones: a plain download often gives a file that cannot be opened (installed app / Apps Script link),
     so the JPEG is shown full screen to long-press and save, with a Share button */
  function showImage(c, name, note) {
    var url = c.toDataURL("image/jpeg", 0.92), ov;
    function close() { ov.remove(); }
    ov = el("div", { className: "bkOv" }, [
      el("div", { className: "bkOvBar" }, [
        el("span", { text: "Long-press the image → “Download image” / “Save to Photos”" }),
        el("button", { type: "button", className: "bkBtn sec", text: "✕ Close", on: ["click", close] })]),
      el("img", { src: url, alt: name }),
      el("div", { className: "bkOvBar" }, [
        el("button", { type: "button", className: "bkBtn", text: "📤 Share / Save", on: ["click", function () {
          jpegBlob(c).then(function (b) {
            var f = new File([b], name, { type: "image/jpeg" });
            if (canShareFile(f)) navigator.share({ files: [f], title: name }).catch(function () {});
            else save(b, name);
          });
        }] })])]);
    document.body.appendChild(ov);
    note("");
  }
  function giveFile(blob, name, note, what) {
    var f = new File([blob], name, { type: blob.type });
    if (MOBILE && canShareFile(f)) { navigator.share({ files: [f], title: name }).catch(function () {}); note("Choose where to save or send the " + what + "."); return; }
    save(blob, name); note(what + " saved (" + name + ") — see Downloads.");
  }
  function jpegBlob(c) { return new Promise(function (ok) { c.toBlob(ok, "image/jpeg", 0.92); }); }
  function mailText(info, rows, ex) {
    var total = 0; rows.forEach(function (r) { total += r.total; });
    var n = rows.length, nd = rows.filter(function (r) { return !r.nodata; }).length, t = [];
    [["Name", info.name], ["Bank", info.bank], ["Branch", info.branch], ["Acc type", info.type], ["Acc no", info.acc]].forEach(function (f) { if (f[1]) t.push(f[0] + ": " + String(f[1]).toUpperCase()); });
    t.push("", "Last " + n + " months total: Rs " + money(total),
           (nd < n ? "Average of " + nd + " month" + (nd === 1 ? "" : "s") + " with data" : "Last " + n + " months average") + ": Rs " + money(nd ? total / nd : 0), "");
    rows.forEach(function (r) { t.push(mlabel(r.y, r.m) + "  -  " + (r.nodata ? "-" : "Rs " + money(r.total))); });
    if (ex && ex.length) {
      t.push("", "Not included in the totals:");
      ex.forEach(function (x) { t.push(dstr(x) + "  " + x.text + "  Rs " + money(x.amt) + "  (" + why(x) + ")"); });
    }
    return t.join("\n");
  }
  function email(info, rows, c, note, ex) {
    var subj = "Bank statement receipts" + (info.name ? " - " + String(info.name).toUpperCase() : "");
    var body = mailText(info, rows, ex);
    var file = new File([pdfFrom(c)], fname(info, "pdf"), { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: subj, text: body }).catch(function () {});
      return;
    }
    save(file, file.name);
    note("PDF saved (" + file.name + "). Your email app is opening — attach the saved PDF there.");
    window.location.href = "mailto:?subject=" + encodeURIComponent(subj) + "&body=" + encodeURIComponent(body + "\n\n(Report PDF attached)");
  }

  function oddCard(r) {
    /* reversals, and credits worked out from the balances (counted, but staff may leave one out) */
    var list = r.tx.filter(function (t) { return t.kind === "CR" && (t.ex || t.inferred); });
    var out = list.filter(function (t) { return !t.use; });
    var kids = [el("h2", { text: "🚫 Left out of the totals (" + out.length + ")" })];
    if (!list.length) { kids.push(el("p", { className: "bkNote", style: "color:#1c5e3a;font-weight:700", text: "✅ No reversals were found — every credit is counted." })); return el("div", { className: "bkCard" }, kids); }
    kids.push(el("p", { className: "bkNote", text: "Reversals (ATM / card / cheque returns) are not counted. Tick “Count” to add one to the summary. The ones left out are listed under the report." }));
    kids.push(el("div", { style: "overflow-x:auto" }, [el("table", { className: "bkOdd" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Count" }), el("th", { text: "Date · Description" }), el("th", { className: "n", text: "Amount" })])]),
      el("tbody", {}, list.map(function (t) {
        var cb = el("input", { type: "checkbox", checked: !!t.use, on: ["change", function () { t.use = cb.checked; r.sum = summary(counted(r.tx)); render(); }] });
        return el("tr", { className: t.use ? "" : "off" }, [el("td", { className: "cb" }, [cb]),
          el("td", {}, [el("div", { className: "d", text: dstr(t) }), el("div", { text: t.text }), el("div", { className: "why", text: (t.use ? "Counted — " : "Left out — ") + (t.ex || "not readable, amount worked out from the balances") })]),
          el("td", { className: "n", text: money(t.amt) })]);
      }))])]));
    return el("div", { className: "bkCard" }, kids);
  }
  /* steps 6–7: the statement rebuilt for the last 3 / 6 months (date order, values worked out from the balances marked),
     and the credit summary taken from it */
  function nMonths() { return state.last === "3" ? 3 : 6; }
  /* the months are chosen in the question before the statement (owner); when 6 were chosen, the report can be
     switched to the last 3 months (and back) afterwards, without reading the statement again. 3 chosen: fixed. */
  function canSwitch() { return state.asked === "6"; }
  function stmtData(r) {
    var months = monthRows(r, nMonths()).slice().reverse(), keep = {};
    months.forEach(function (m) { keep[m.y * 12 + m.m] = 1; });
    var tx = r.tx.filter(function (t) { return keep[t.y * 12 + t.m]; });
    var sums = months.map(function (m) {
      var o = { y: m.y, m: m.m, nodata: m.nodata, n: 0, all: 0, out: 0, nOut: 0, total: 0 };
      tx.forEach(function (t) {
        if (t.kind !== "CR" || t.y !== m.y || t.m !== m.m) return;
        o.n++; o.all += t.amt;
        if (t.use) o.total += t.amt; else { o.out += t.amt; o.nOut++; }
      });
      return o;
    });
    return { months: months, tx: tx, sums: sums, part: !state.withPart && partialMonth(r) };
  }
  function stmtMark(t) {
    if (t.inferred) return "Not readable — worked out from the balances";
    if (t.just === "side") return "Credit / debit side worked out from the balances";
    if (t.just) return "Amount worked out from the balances";
    if (t.justBal) return "Balance worked out from the amounts";
    if (t.kind === "CR" && t.ex) return t.use ? "Reversal — counted by staff" : "Reversal — not counted";
    if (t.kind === "CR" && !t.use) return "Left out by staff";
    return "";
  }
  function stmtCls(t) { return t.kind === "CR" && !t.use ? "rev" : t.inferred || t.just || t.justBal ? "inf" : ""; }
  function monthPick() {
    var sel = el("select", { style: "height:38px;padding:0 10px;border:1px solid #c9d1db;border-radius:6px;font-size:14px;font-weight:700;color:#1c5e3a;background:#fff" },
      [["3", "Last 3 months"], ["6", "Last 6 months"]].map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    sel.value = String(nMonths()); sel.disabled = !canSwitch();
    sel.addEventListener("change", function () { state.last = sel.value; render(); });
    return sel;
  }
  function statementCard(r) {
    var d = stmtData(r), open = !!state.stOpen, info = state.info, msg = el("div", { className: "bkMsg" }), N = nMonths();
    /* folded (owner): the heading, and the total / average; tap to open */
    var shut = !state.stCard, a0 = d.months[0], b0 = d.months[d.months.length - 1];
    function head(chip) {
      return el("button", { type: "button", className: "bkFold", on: ["click", function () { state.stCard = shut; render(); }] }, [
        el("span", { className: "bkFoldT", text: (shut ? "▸ " : "▾ ") + "📜 Statement — last " + N + " months (" + mlabel(a0.y, a0.m) + " to " + mlabel(b0.y, b0.m) + ")" }),
        chip ? el("span", { className: "bkVerdict ok", text: chip }) : null]);
    }
    if (!d.tx.length) {
      return el("div", { className: "bkCard" }, shut ? [head("")] : [head(""),
        monthPick(), partBox(r), el("p", { className: "bkNote", text: "The uploaded pages have no lines in these months." })]);
    }
    var tot = 0, nd = 0;
    d.sums.forEach(function (s) { tot += s.total; if (!s.nodata) nd++; });
    var sumT = el("table", { className: "bkSt" }, [
      el("thead", {}, [el("tr", {}, [el("th", { text: "Month" }), el("th", { className: "n", text: "Credits (Rs)" })])]),
      el("tbody", {}, d.sums.map(function (s) {
        return el("tr", {}, s.nodata ? [el("td", { text: mlabel(s.y, s.m), style: "white-space:nowrap" }), el("td", { className: "n", text: "-" })] :
          [el("td", { text: mlabel(s.y, s.m), style: "white-space:nowrap" }), el("td", { className: "n", text: money(s.total) })]);
      })),
      el("tfoot", {}, [
        el("tr", {}, [el("td", { text: "Total" }), el("td", { className: "n", text: money(tot) })]),
        el("tr", {}, [el("td", { text: nd < d.sums.length ? "Average of " + nd + " month" + (nd === 1 ? "" : "s") + " with data" : "Monthly average" }), el("td", { className: "n", text: money(nd ? tot / nd : 0) })])])]);
    var lines = null;
    if (open) {
      var trs = [];
      d.tx.forEach(function (t, i) {
        if (t.segStart && i && t.pg) trs.push(el("tr", { className: "brk" }, [el("td", { colSpan: 4, text: "— The balance does not join the line above: a separate period starts here —" })]));
        var mk = stmtMark(t);
        trs.push(el("tr", { className: stmtCls(t) }, [
          el("td", { className: "dsc" }, [el("div", { className: "dt", text: dstr(t) }), el("div", { text: t.text || (t.kind === "BAL" ? "Balance" : "") }), mk ? el("div", { className: "why", text: (t.inferred || t.just || t.justBal ? "⚙️ " : "🚫 ") + mk }) : null]),
          el("td", { className: "n", text: t.kind === "DR" ? money(t.amt) : "" }),
          el("td", { className: "n", text: t.kind === "CR" ? money(t.amt) : t.kind === "" ? "?" : "" }),
          el("td", { className: "n", text: t.bal != null ? money(t.bal) : "" })]));
      });
      lines = el("div", { style: "overflow-x:auto;margin-top:10px" }, [el("table", { className: "bkSt" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Date · Description" }), el("th", { className: "n", text: "Debit" }), el("th", { className: "n", text: "Credit" }), el("th", { className: "n", text: "Balance" })])]),
        el("tbody", {}, trs)])]);
    }
    var chip = "Total Rs " + money(tot) + " · Average Rs " + money(nd ? tot / nd : 0);
    if (shut) return el("div", { className: "bkCard" }, [head(chip)]);
    return el("div", { className: "bkCard" }, [
      head(chip),
      el("p", { className: "bkNote", text: "Rebuilt from the uploaded pages in date order. ⚙️ Orange = could not be read; the value is worked out from the balances before and after it. 🚫 Red = reversal, not counted." }),
      monthPick(), partBox(r),
      el("div", { style: "overflow-x:auto;margin-top:8px" }, [sumT]),
      el("div", { className: "bkPick", style: "margin-top:10px" }, [
        el("button", { type: "button", className: "bkBtn sec", text: (open ? "▾ Hide" : "▸ Show") + " the statement lines (" + d.tx.length + ")", on: ["click", function () { state.stOpen = !open; render(); }] }),
        el("button", { type: "button", className: "bkBtn", text: "📄 Save summary PDF", on: ["click", function () {
          giveFile(pdfFrom(drawReport(info, monthRows(r, N), [])), fname(info, "pdf").replace(/^Receipts_/, "Credit_summary_"), function (t) { msg.textContent = t; }, "PDF");
        }] })]),
      msg, lines]);
  }
  function reportCard(r) {
    var info = state.info, inputs = {};
    function field(key, label, kind) {
      var e;
      var e = el("input", { type: "text", autocomplete: "off" });
      if (kind === "bank") e.setAttribute("list", "bkBanks");
      if (kind === "type") e.setAttribute("list", "bkTypes");
      e.value = info[key] || "";
      var got = (info.found || {})[key];
      var tag = el("em", { className: got ? "got" : "miss", text: got ? "✓ from statement" : "not found — type it" });
      e.addEventListener("input", function () { info[key] = e.value; tag.className = "got"; tag.textContent = "✎ typed"; paint(); });
      inputs[key] = e;
      return el("label", { className: "bkF" }, [el("span", {}, [document.createTextNode(label + " "), tag]), e]);
    }
    var lastSel = el("select", {}, [["3", "Last 3 months"], ["6", "Last 6 months"]].map(function (o) { return el("option", { value: o[0], text: o[1] }); }));
    lastSel.value = String(nMonths()); lastSel.disabled = !canSwitch();
    lastSel.addEventListener("change", function () { state.last = lastSel.value; render(); });
    var prev = el("div", { className: "bkPrev" }), msg = el("div", { className: "bkMsg" });
    function rows() { return monthRows(r, nMonths()); }
    var cv = null;
    function paint() { cv = drawReport(info, rows(), excluded(r, rows())); prev.textContent = ""; var im = new Image(); im.src = cv.toDataURL("image/png"); im.alt = "Report preview"; prev.appendChild(im); }
    function note(t) { msg.textContent = t; }
    var card = el("div", { className: "bkCard" }, [
      el("h2", { text: "📑 Report (JPEG / PDF / Email)" }),
      el("p", { className: "bkNote", text: "The details are read from the statement. Check each one (✓ = found in the statement) and correct it if needed." }),
      el("datalist", { id: "bkTypes" }, ["SAVINGS ACC", "CURRENT ACC", "FIXED DEPOSIT"].map(function (v) { return el("option", { value: v }); })),
      el("datalist", { id: "bkBanks" }, BANKS.map(function (b) { return el("option", { value: b[1] }); })),
      el("div", { className: "bkForm" }, [field("name", "Name"), field("bank", "Bank", "bank"), field("branch", "Branch"), field("type", "Acc type", "type"), field("acc", "Acc no"),
        el("label", { className: "bkF" }, [el("span", { text: "Months in the report" }), lastSel])]),
      partBox(r),
      prev,
      el("div", { className: "bkPick", style: "margin-top:10px" }, [
        el("button", { type: "button", className: "bkBtn", text: "🖼️ Save JPEG", on: ["click", function () { if (MOBILE) showImage(cv, fname(info, "jpg"), note); else jpegBlob(cv).then(function (b) { save(b, fname(info, "jpg")); note("JPEG saved (" + fname(info, "jpg") + ") — see Downloads."); }); }] }),
        el("button", { type: "button", className: "bkBtn", text: "📄 Save PDF", on: ["click", function () { giveFile(pdfFrom(cv), fname(info, "pdf"), note, "PDF"); }] }),
        el("button", { type: "button", className: "bkBtn sec", text: "📧 Send by email", on: ["click", function () { email(info, rows(), cv, note, excluded(r, rows())); }] })]),
      msg]);
    paint();
    return card;
  }
  render();
})();
