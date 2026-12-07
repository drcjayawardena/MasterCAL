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
    if (!m) return null;
    return { v: Number(m[1].replace(/,/g, "") + "." + m[2]), mark: m[3] ? m[3].charAt(0).toUpperCase() : "" };
  }
  /* -> {y, m, d} or null.  dmy: true = day first (Sri Lanka), false = month first */
  function date(str, dmy) {
    var s = String(str).trim().replace(/[,]/g, ""), m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) return ok(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/))) return dmy === false ? ok(yr(m[3]), +m[1], +m[2]) : ok(yr(m[3]), +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})[-\/. ]?([A-Za-z]{3,4})[-\/. ]?(\d{2,4})$/))) return MON[m[2].toLowerCase()] ? ok(yr(m[3]), MON[m[2].toLowerCase()], +m[1]) : null;
    return null;
    function yr(y) { y = +y; return y < 100 ? 2000 + y : y; }
    function ok(y, mo, d) { return y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? { y: y, m: mo, d: d } : null; }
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
        else if (/^(debit|debits|withdrawal|withdrawals|dr|payment|payments)/.test(s) && c.dr == null) c.dr = x;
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
      var dd = null, at = -1;
      for (var i = 0; i < Math.min(3, toks.length) && !dd; i++) { dd = dateAt(toks, i, dmy); if (dd) at = i; }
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
        if (a) amts.push({ v: a.v, mark: a.mark, x: t.x + (t.w || 0) / 2 });
        else if (!date(t.s, dmy) && !(/^(CR|DR)$/i.test(t.s) && amts.length)) words.push(t.s);
        else if (/^(CR|DR)$/i.test(t.s) && amts.length) amts[amts.length - 1].mark = t.s.charAt(0).toUpperCase();
      });
      if (!amts.length) return;
      tx.push(lastTx = { y: dd.d.y, m: dd.d.m, d: dd.d.d, text: words.join(" ").slice(0, 80), amts: amts });
    });
    /* balance = right-most amount when the line has 2 or more (or it sits under the Balance column) */
    tx.forEach(function (t) {
      var last = t.amts[t.amts.length - 1];
      var isBal = t.amts.length >= 2 || (cols && cols.bal != null && near(last.x, cols) === "bal");
      t.bal = isBal ? last.v : null;
      var rest = isBal ? t.amts.slice(0, -1) : t.amts;
      t.cands = rest.filter(function (a) { return a.v > 0; });
    });
    /* 1) balance arithmetic, oldest-first or newest-first */
    function run(order) {
      var hits = 0, res = [];
      for (var i = 0; i < order.length; i++) {
        var t = order[i], p = i ? order[i - 1] : null, kind = "", amt = null;
        if (p && p.bal != null && t.bal != null) {
          var diff = Math.round((t.bal - p.bal) * 100) / 100;
          var c = t.cands.filter(function (a) { return Math.abs(a.v - Math.abs(diff)) < 0.005; })[0];
          if (c && diff > 0) { kind = "CR"; amt = c.v; hits++; }
          else if (c && diff < 0) { kind = "DR"; amt = c.v; hits++; }
        }
        res.push({ kind: kind, amt: amt });
      }
      return { hits: hits, res: res };
    }
    var fw = run(tx), bw = run(tx.slice().reverse());
    var useBw = bw.hits > fw.hits, r = useBw ? bw.res.slice().reverse() : fw.res, how = {};
    tx.forEach(function (t, i) {
      var k = r[i].kind, a = r[i].amt;
      /* 2) the column under the header "Credit" / "Debit"  3) a CR / DR mark */
      if (!k && t.cands.length) {
        var c = t.cands[0];
        if (cols && (cols.cr != null || cols.dr != null)) { var w = near(c.x, cols); if (w === "cr" || w === "dr") { k = w.toUpperCase(); a = c.v; } }
        if (!k && c.mark) { k = c.mark === "C" ? "CR" : "DR"; a = c.v; }
        if (k) how[k === "CR" || k === "DR" ? "column" : ""] = 1;
      } else if (k) how.balance = 1;
      t.kind = k || (t.cands.length ? "" : "BAL"); t.amt = a;   /* BAL = balance only (e.g. "Balance B/F") */
    });
    return { tx: tx, how: Object.keys(how).filter(Boolean), newestFirst: useBw };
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
  window.__mcBank = { parse: parse, summary: summary, date: date, amount: amount };   /* for tests */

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
  function pdfLines(buf, say, ask) {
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
            return pg.getTextContent().then(function (tc) {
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
      return ocr(c, say, "Scanned page " + n + " of " + total + ": reading (OCR)");
    });
  }
  function readFile(f, say, ask) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(r.result); }; r.onerror = function () { no(new Error("Could not open " + f.name)); };
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) r.readAsArrayBuffer(f); else r.readAsDataURL(f);
    }).then(function (data) {
      if (typeof data !== "string") return pdfLines(data, say, ask);
      return ocr(data, say, f.name + ": reading (OCR)");
    });
  }

  /* ---------------- the tab ---------------- */
  var panel = document.getElementById("bankPanel");
  if (!panel) return;
  var state = { busy: false, msg: "", files: [], res: null, show: false };
  var css = document.createElement("style");
  css.textContent =
    "#bankPanel .bkCard{background:#fff;border:1px solid #d5dbe3;border-radius:10px;padding:14px;margin-bottom:12px}" +
    "#bankPanel h2{margin:0 0 4px;font-size:18px;color:#1c5e3a}#bankPanel .bkNote{font-size:13px;color:#556;margin:0 0 10px}" +
    "#bankPanel .bkPick{display:flex;flex-wrap:wrap;gap:10px;align-items:center}" +
    "#bankPanel .bkBtn{display:inline-block;background:#1c5e3a;color:#fff;border:0;border-radius:8px;padding:11px 18px;font-weight:700;font-size:15px;cursor:pointer}" +
    "#bankPanel .bkBtn.sec{background:#fff;color:#1c5e3a;border:1px solid #1c5e3a}#bankPanel .bkBtn[disabled]{opacity:.6;cursor:default}" +
    "#bankPanel .bkMsg{margin-top:10px;font-size:14px;color:#334}#bankPanel .bkMsg.err{color:#c62828}" +
    "#bankPanel table{width:100%;border-collapse:collapse;font-size:14px}#bankPanel th{background:#1c5e3a;color:#fff;text-align:left;padding:9px 10px;font-size:12px;text-transform:uppercase}" +
    "#bankPanel td{padding:8px 10px;border-bottom:1px solid #eef1f5}#bankPanel td.n,#bankPanel th.n{text-align:right}" +
    "#bankPanel tfoot td{font-weight:800;background:#f3f8f5;color:#1c5e3a}#bankPanel .bkTx td{font-size:12px}#bankPanel .bkTx .cr{color:#1c5e3a;font-weight:700}#bankPanel .bkTx .dr{color:#c62828}" +
    "#bankPanel .bkFiles{font-size:13px;color:#445;margin-top:6px}#bankPanel .bkWarn{font-size:12px;color:#8a5a00;background:#fff8e6;border:1px solid #f1dca6;border-radius:8px;padding:8px 10px;margin-top:10px}";
  document.head.appendChild(css);

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) { if (k === "text") e.textContent = props[k]; else if (k === "on") e.addEventListener(props[k][0], props[k][1]); else e[k] = props[k]; });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function money(v) { return Number(v || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function say(t) { state.msg = t; var m = document.getElementById("bkMsg"); if (m) { m.textContent = t; m.className = "bkMsg"; } }

  function go(files) {
    if (!files || !files.length || state.busy) return;
    state.busy = true; state.res = null; state.files = Array.prototype.map.call(files, function (f) { return f.name; }); state.msg = "Opening…"; render();
    var all = [];
    Array.prototype.reduce.call(files, function (pr, f) {
      return pr.then(function () { return readFile(f, say, function (q) { return window.prompt(q); }).then(function (lines) { all.push(lines); }); });
    }, Promise.resolve()).then(function () {
      /* each file separately (each has its own balance chain), then together */
      var tx = [], how = {};
      all.forEach(function (lines) { var p = parse(lines); tx = tx.concat(p.tx); p.how.forEach(function (h) { how[h] = 1; }); });
      /* the same line in two uploaded files is counted once */
      var seen = {};
      tx = tx.filter(function (t) { var k = t.bal != null ? [t.y, t.m, t.d, t.amt, t.bal].join("|") : [t.y, t.m, t.d, t.amt, t.text].join("|"); if (seen[k]) return false; seen[k] = 1; return true; });
      tx.sort(function (a, b) { return (a.y - b.y) || (a.m - b.m) || (a.d - b.d); });
      state.res = { tx: tx, sum: summary(tx), how: Object.keys(how), unknown: tx.filter(function (t) { return !t.kind; }).length };
      state.busy = false;
      state.msg = tx.length ? "" : "No transactions were found. Is this a bank statement? A clearer scan or the PDF from online banking works best.";
      render();
    }).catch(function (e) {
      state.busy = false; state.msg = "❌ " + (e && e.message || e); render();
      var m = document.getElementById("bkMsg"); if (m) m.className = "bkMsg err";
    });
  }

  function render() {
    panel.textContent = "";
    var inp = el("input", { type: "file", accept: ".pdf,application/pdf,image/*", multiple: true, style: "display:none",
                            on: ["change", function () { go(this.files); this.value = ""; }] });
    panel.appendChild(el("div", { className: "bkCard" }, [
      el("h2", { text: "🏦 Bank statement — monthly credits" }),
      el("p", { className: "bkNote", text: "Choose the bank statement (PDF, or a photo / scan). You can choose several files. " +
        "🔒 The statement is read on this device only — it is not uploaded or saved." }),
      el("div", { className: "bkPick" }, [inp,
        el("button", { type: "button", className: "bkBtn", disabled: state.busy, text: state.busy ? "Reading…" : "📄 Choose statement", on: ["click", function () { inp.click(); }] }),
        state.res ? el("button", { type: "button", className: "bkBtn sec", text: "Clear", on: ["click", function () { state = { busy: false, msg: "", files: [], res: null, show: false }; render(); }] }) : null]),
      state.files.length ? el("div", { className: "bkFiles", text: "📎 " + state.files.join(", ") }) : null,
      el("div", { className: "bkMsg", id: "bkMsg", text: state.msg })]));
    var r = state.res; if (!r || !r.tx.length) return;

    var total = 0, count = 0;
    r.sum.forEach(function (s) { total += s.total; count += s.n; });
    var months = r.sum.length, avg = months ? total / months : 0;
    var body = el("tbody", {}, r.sum.map(function (s) {
      return el("tr", {}, [el("td", { text: MNAME[s.m] + " " + s.y }), el("td", { className: "n", text: String(s.n) }), el("td", { className: "n", text: money(s.total) })]);
    }));
    if (!r.sum.length) body.appendChild(el("tr", {}, [el("td", { colSpan: 3, text: "No credits were recognised.", style: "color:#778" })]));
    panel.appendChild(el("div", { className: "bkCard" }, [
      el("h2", { text: "Monthly total credits" }),
      el("div", { style: "overflow-x:auto" }, [el("table", {}, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Month" }), el("th", { className: "n", text: "No. of credits" }), el("th", { className: "n", text: "Total credit (Rs)" })])]),
        body,
        el("tfoot", {}, [
          el("tr", {}, [el("td", { text: "Total (" + months + " month" + (months === 1 ? "" : "s") + ")" }), el("td", { className: "n", text: String(count) }), el("td", { className: "n", text: money(total) })]),
          el("tr", {}, [el("td", { text: "Monthly average" }), el("td"), el("td", { className: "n", text: money(avg) })])])])]),
      r.unknown ? el("div", { className: "bkWarn", text: "⚠️ " + r.unknown + " line(s) could not be marked as credit or debit and are not counted. Check them below." }) : null]));

    var tb = el("tbody", {}, r.tx.map(function (t) {
      return el("tr", {}, [el("td", { text: (t.d < 10 ? "0" : "") + t.d + " " + MNAME[t.m] + " " + t.y }), el("td", { text: t.text }),
        el("td", { className: "n cr", text: t.kind === "CR" ? money(t.amt) : "" }), el("td", { className: "n dr", text: t.kind === "DR" ? money(t.amt) : (t.kind ? "" : "? " + t.cands.map(function (c) { return money(c.v); }).join(" ")) }),
        el("td", { className: "n", text: t.bal != null ? money(t.bal) : "" })]);
    }));
    panel.appendChild(el("div", { className: "bkCard bkTx" }, [
      el("button", { type: "button", className: "bkBtn sec", text: (state.show ? "▾ Hide" : "▸ Show") + " the " + r.tx.length + " lines read from the statement",
                     on: ["click", function () { state.show = !state.show; render(); }] }),
      state.show ? el("div", { style: "overflow-x:auto;margin-top:10px" }, [el("table", {}, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "Date" }), el("th", { text: "Description" }), el("th", { className: "n", text: "Credit" }), el("th", { className: "n", text: "Debit" }), el("th", { className: "n", text: "Balance" })])]), tb])]) : null]));
  }
  render();
})();
