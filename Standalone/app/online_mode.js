/* Online mode only (page opened from the staff link): Logout pill + the Admin tab (approve / block users).
 * The Admin tab is shown only when the server says this login is an administrator. Every action is checked on the server again. */
(function () {
  "use strict";
  if (!window.__mcRemote) return;
  /* Admin tab link: the owner's Claude Code chat where MasterCAL changes are made */
  var CLAUDE_CHAT_URL = "https://claude.ai/code/session_013PCstW786DeSwRJtLmLofv";

  var css = "#mcOut{position:fixed;right:10px;bottom:8px;z-index:9999;font-size:12px;color:#556;background:#fff;border:1px solid #d5dbe3;border-radius:16px;padding:4px 10px;cursor:pointer}" +
    "#mcVer{position:fixed;left:10px;bottom:8px;z-index:9999;font-size:11px;color:#778}" +
    "#adminPanel .adHead{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}" +
    "#adminPanel .adHead h2{margin:0 auto 0 0;font-size:16px;letter-spacing:.04em;text-transform:uppercase}" +
    /* the website styles give every input/select width:100% and a small fixed height: undo that here */
    "#adminPanel select,#adminPanel input{width:auto;height:38px;line-height:normal;padding:0 10px;border:1px solid #c9d1db;border-radius:8px;font-size:14px;background:#fff;box-sizing:border-box}" +
    "#adminPanel .adHead select{flex:0 0 200px}#adminPanel .adHead input{flex:1 1 200px;min-width:0;max-width:340px}" +
    "#adminPanel button.ref{height:38px}#adminPanel .adHead h2{flex:1 1 auto}" +
    "#adminPanel a.sheet{display:inline-flex;align-items:center;height:38px;padding:0 14px;border:1px solid #1c5e3a;border-radius:6px;color:#1c5e3a;font-weight:700;font-size:14px;text-decoration:none;white-space:nowrap}" +
    "#adminPanel a.sheet:hover{background:#f3f8f5}#adminPanel .adPubBtns{display:flex;flex-wrap:wrap;gap:8px}" +
    "#adminPanel table{width:100%;border-collapse:collapse;font-size:14px;background:#fff;border-radius:10px;overflow:hidden}" +
    "#adminPanel th{background:#1c5e3a;color:#fff;text-align:left;padding:8px 10px;font-size:12px;text-transform:uppercase}" +
    "#adminPanel td{padding:8px 10px;border-bottom:1px solid #eef1f5;vertical-align:middle;white-space:nowrap}" +
    "#adminPanel table{min-width:760px}" +   /* phones: the table scrolls sideways instead of squeezing the columns */
    "#adminPanel .st.RESET{color:#6a3fb5}#adminPanel .rl{font-size:12px;color:#556}#adminPanel .rl.adm{color:#8a6100;font-weight:700}" +
    "#adminPanel button.ab.role{background:#fff;color:#8a6100;border:1px solid #d9b24c}" +
    "#adminPanel .st{font-weight:700;font-size:12px}#adminPanel .st.PENDING{color:#b26a00}#adminPanel .st.APPROVED{color:#1c5e3a}#adminPanel .st.BLOCKED{color:#c62828}" +
    "#adminPanel button.ab{padding:6px 12px;border:0;border-radius:6px;font-weight:700;cursor:pointer;margin-right:6px;color:#fff}" +
    "#adminPanel button.ab.ok{background:#1c5e3a}#adminPanel button.ab.no{background:#d8261c}#adminPanel button.ref{background:#fff;border:1px solid #c9d1db;border-radius:8px;padding:8px 12px;cursor:pointer}" +
    "#adminPanel .adMsg{margin:8px 0;font-size:13px;color:#c62828}" +
    "#adminPanel table.adGrT{min-width:0}#adminPanel .adGrT td,#adminPanel .adGrT th{padding:6px 6px}#adminPanel .adGrT input,#adminPanel .rcCard .adGrT td input{width:100%;min-width:56px;box-sizing:border-box}#adminPanel .rcCard .adGrT td input.adGrG{width:70px;min-width:0}#adminPanel .adGrT td>span{display:none}#adminPanel .adGrT td:last-child{width:1%}#adminPanel .adGrT input.adGrG{width:70px;text-transform:uppercase;font-weight:700}" +
    "#adminPanel .adTpl{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0 10px;padding:8px 10px;border:1px solid #d8dee8;border-radius:8px;background:#f7f9fc;font-size:13px}" +
    "#adminPanel .adTpl.ok{background:#eaf7ef;border-color:#b9e0c7}" +
    "#adminPanel .adTpl .adTplTxt{flex:1 1 220px;color:#334}" +
    "#adminPanel .adQuick{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;padding:10px;background:#f3f8f5;border:1px solid #d3e6da;border-radius:10px}" +
    "#adminPanel .adQuick b{font-size:13px;color:#1c5e3a;margin-right:4px}#adminPanel .adQuick input{flex:1 1 180px;min-width:0}" +
    "#adminPanel .adPub{margin-bottom:14px;padding:12px;background:#fff;border:1px solid #d5dbe3;border-radius:10px}" +
    "#adminPanel .adPub{display:flex;flex-wrap:wrap;gap:10px;align-items:center}#adminPanel .adPubTxt{flex:1 1 260px;font-size:13px;color:#556}" +
    "#adminPanel .adPubTxt b{display:block;font-size:14px;color:#1c5e3a;margin-bottom:2px}#adminPanel .adPub button.ab{padding:9px 16px;margin:0}" +
    "#adminPanel .adPubMsg{flex-basis:100%;font-size:13px;color:#c62828}#adminPanel .adPubMsg:empty{display:none}" +
    "#adminPanel .adPubMsg.ok{color:#1c5e3a}#adminPanel .adPubMsg button,#adminPanel .adPubMsg a{margin:6px 10px 0 0;font-size:13px}" +
    "#adminPanel .adNotify{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 12px;padding:12px;background:#e8f5ec;border:2px solid #1c5e3a;border-radius:10px}" +
    "#adminPanel .adNotify span{flex:1 1 240px;font-weight:700;color:#1c5e3a}#adminPanel .adNotify a.ab{display:inline-flex;align-items:center;height:38px;padding:0 16px;margin:0;text-decoration:none;background:#25d366;color:#fff;font-weight:700}" +
    "#adminPanel a.ab.wa{display:inline-block;text-decoration:none;background:#25d366;color:#fff}" +
    "#adminPanel .adQuick button.ab{padding:8px 14px;margin:0}#adminPanel button.ab:disabled{opacity:.6;cursor:default}" +
    /* Users | Rates & Charges switch */
    "#adminPanel .adView{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}#adminPanel .adView button{flex:1 1 170px;height:42px;border:1px solid #1c5e3a;border-radius:8px;background:#fff;color:#1c5e3a;font-weight:700;font-size:14px;cursor:pointer}" +
    "#adminPanel .adView button.on{background:#1c5e3a;color:#fff}" +
    "#adminPanel .adPubBar{display:block;width:100%;height:42px;margin-bottom:10px;border:1px solid #1c5e3a;border-radius:8px;background:#fff;color:#1c5e3a;font-weight:700;font-size:14px;cursor:pointer;text-align:left;padding:0 14px}" +
    "#adminPanel .adFold{cursor:pointer}" +
    /* Rates & Charges */
    "#adminPanel .rcCard{background:#fff;border:1px solid #d5dbe3;border-radius:10px;padding:14px;margin-bottom:12px}" +
    "#adminPanel .rcCard h3{margin:0 0 10px;font-size:14px;letter-spacing:.04em;text-transform:uppercase;color:#1c5e3a;border-bottom:2px solid #eef1f5;padding-bottom:8px}" +
    "#adminPanel .rcPick{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}#adminPanel .rcPick b{font-size:13px;color:#1c5e3a}#adminPanel .rcPick select{flex:1 1 200px;max-width:340px}" +
    "#adminPanel .rcGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px 16px}" +
    "#adminPanel .rcF{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #f1f3f6}" +
    "#adminPanel .rcF label{flex:1 1 auto;font-size:12px;font-weight:700;color:#445;text-transform:uppercase}" +
    "#adminPanel .rcF .rcIn{flex:0 0 150px;display:flex;align-items:center;gap:4px}#adminPanel .rcF input,#adminPanel .rcF select{width:100%;text-align:right}" +
    "#adminPanel .rcF .u{font-size:12px;color:#778;width:14px}#adminPanel .rcF .rcIn.wide{flex-basis:230px}" +
    "#adminPanel td .rcIn{width:160px}#adminPanel td .rcWas{text-align:left}#adminPanel td .rcIn input{width:100%}" +
    "#adminPanel .rcF.chg input,#adminPanel .rcF.chg select,#adminPanel td.chg input{background:#fff6d6;border-color:#d9b24c}" +
    "#adminPanel .rcWas{display:block;font-size:11px;color:#8a6100;text-align:right}" +
    "#adminPanel .rcF.lock input{background:#f3f4f6;color:#778}#adminPanel .rcLock{font-size:11px;color:#778}" +
    "#adminPanel .rcCard table{min-width:0}#adminPanel .rcCard td input{width:140px;text-align:right}" +
    "#adminPanel .rcBar{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 12px;margin:0 -4px 12px;background:#1c5e3a;color:#fff;border-radius:10px;z-index:5}" +
    "#adminPanel .rcBar span{flex:1 1 160px;font-weight:700}#adminPanel .rcBar button{height:38px;padding:0 14px;border-radius:8px;font-weight:700;cursor:pointer;border:1px solid #fff}" +
    "#adminPanel .rcBar .go{background:#f0b429;color:#1b1b1b;border-color:#f0b429}#adminPanel .rcBar .no{background:transparent;color:#fff}" +
    "#rcModal{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:10000;display:flex;align-items:center;justify-content:center;padding:16px}" +
    "#rcModal .box{background:#fff;border-radius:12px;max-width:560px;width:100%;max-height:85vh;overflow:auto;padding:18px}" +
    "#rcModal h3{margin:0 0 4px;color:#1c5e3a}#rcModal p{margin:0 0 12px;font-size:13px;color:#556}" +
    "#rcModal table{width:100%;border-collapse:collapse;font-size:13px}#rcModal th{background:#1c5e3a;color:#fff;text-align:left;padding:7px 8px;font-size:11px;text-transform:uppercase}" +
    "#rcModal td{padding:7px 8px;border-bottom:1px solid #eef1f5}#rcModal td.o{color:#c62828;text-decoration:line-through}#rcModal td.n{color:#1c5e3a;font-weight:700}" +
    "#rcModal .btns{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}#rcModal .btns button{height:40px;padding:0 16px;border-radius:8px;font-weight:700;cursor:pointer}" +
    "#rcModal .btns .go{background:#1c5e3a;color:#fff;border:0}#rcModal .btns .no{background:#fff;border:1px solid #c9d1db}" +
    "#adminPanel .rcRow{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-bottom:10px}" +
    "#adminPanel .rcL{display:flex;flex-direction:column;gap:4px;flex:1 1 170px;min-width:0;max-width:340px}#adminPanel .rcL>span{font-size:11px;font-weight:700;color:#445;text-transform:uppercase}" +
    "#adminPanel .rcL select,#adminPanel .rcL input{width:100%}#adminPanel .rcL>div{display:flex;flex-direction:column;gap:6px}" +
    "#adminPanel .rcNow{flex:0 0 auto;align-self:center;font-size:14px;font-weight:700;color:#1c5e3a;background:#f3f8f5;border:1px solid #d3e6da;border-radius:8px;padding:8px 12px}" +
    "#adminPanel .rcAdd{height:38px;padding:0 22px!important;margin:0!important;letter-spacing:.06em}" +
    "#adminPanel .rcSub{font-size:12px;font-weight:700;color:#1c5e3a;text-transform:uppercase;margin:4px 0 6px;border-top:1px dashed #d5dbe3;padding-top:8px}" +
    "#adminPanel .rcHint{font-size:12px;color:#778}#adminPanel .rcBtns{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}#adminPanel .rcBtns .ab{padding:9px 16px;margin:0}" +
    "#adminPanel .rcPend td.o{color:#c62828}#adminPanel .rcPend td.n{color:#1c5e3a;font-weight:700}#adminPanel .rcPend button.ab{padding:4px 10px;margin:0}" +
    "#adminPanel .rcTap{cursor:pointer}#adminPanel .rcTap:hover{background:#f3f8f5}#adminPanel .rcV{font-weight:700;color:#1b1b1b;font-size:14px;white-space:nowrap}" +
    "#adminPanel .rcForm{border:2px solid #1c5e3a}" +
    "#adminPanel .rcRow>label{flex:1 1 170px;min-width:0}#adminPanel .rcRow select,#adminPanel .rcRow input{width:100%;box-sizing:border-box}" +
    "#adminPanel .rcRow:has(.rcSlabs){align-items:flex-start}#adminPanel .rcRow:has(.rcSlabs)>label{margin-top:0}" +
    "#adminPanel .rcSlabs{flex:3 1 520px;display:flex;flex-direction:column;gap:8px;min-width:0}#adminPanel .rcSlab{display:grid;grid-template-columns:minmax(120px,210px) minmax(110px,200px) minmax(110px,1fr) auto;gap:10px;align-items:end}" +
    "#adminPanel .rcAddLine{grid-template-columns:auto;justify-content:end}#adminPanel .rcSlab>label{max-width:none;min-width:0}#adminPanel .rcSlab .rcNow{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#adminPanel .rcSlab .rcVal{min-width:0}" +
    "@media(max-width:600px){#adminPanel .rcSlab{grid-template-columns:1fr 1fr}}#adminPanel .rcFixed{background:#f4f6f9;color:#334;font-weight:700}#adminPanel .rcFixed.num{text-align:right}" +
    "#adminPanel .rcVal{flex:1 1 140px;min-width:110px}#adminPanel .rcRow .rcNow{align-self:flex-end}" +
    "#adminPanel .rcPendWrap{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}#adminPanel .rcPendTbl{flex:1 1 520px;min-width:0;overflow-x:auto}" +
    "#adminPanel .rcPendWrap .rcBtns{margin:0 0 6px}" +
    "#adminPanel .rcLog td{font-size:12px}#adminPanel .rcLog td.o{color:#c62828}#adminPanel .rcLog td.n{color:#1c5e3a;font-weight:700}";
  var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  var tab = document.querySelector('.tab[data-tab=admin]'), panel = document.getElementById("adminPanel");
  var users = [], filter = "WAITING", q = "", pub = { busy: false, ok: false, text: "" }, sheetUrl = "";
  /* the user just approved: a "Send on WhatsApp" box tells them (WhatsApp opens with the message ready; the admin taps Send) */
  var notifyUser = null, notifyWhy = "", APP_LINK = "https://drcjayawardena.github.io/MasterCAL/standalone/";
  function waNotifyUrl(u) {
    var d = String(u.key || "").replace(/^wa:/i, "").replace(/\D/g, "");
    var txt = "Hello" + (u.name ? " " + u.name : "") + ", your MasterCAL account has been approved ✅\n\n" +
      "Open the app: " + APP_LINK + "\n" +
      "Log in with your WhatsApp number and the password you registered with.\n" +
      "Tip: tap 📲 Install to add MasterCAL to your phone.";
    return "https://wa.me/" + d + "?text=" + encodeURIComponent(txt);
  }
  function notifyBox() {
    var u = notifyUser;
    return el("div", { className: "adNotify" }, [
      el("span", { text: "✅ " + (u.name || u.phone) + " (" + u.phone + ") is approved. Let them know:" + (notifyWhy ? " (automatic message not sent: " + notifyWhy + ")" : "") }),
      el("a", { className: "ab ok", href: waNotifyUrl(u), target: "_blank", rel: "noopener", text: "📩 Send on WhatsApp",
                on: ["click", function () { setTimeout(function () { notifyUser = null; render(); }, 400); }] }),
      el("button", { type: "button", className: "ref", text: "Not now", on: ["click", function () { notifyUser = null; render(); }] })]);
  }
  /* WhatsApp "account approved" template (sent automatically on approve once Meta approves it) */
  var waTpl = { status: "", reason: "", busy: false, msg: "", loaded: false };
  var TPL_TXT = { APPROVED: "✅ Approved by Meta — new users get the message automatically when you approve them.",
                  PENDING: "⏳ Waiting for Meta to approve it (usually minutes, sometimes up to 24 hours). Tap Check later.",
                  IN_APPEAL: "⏳ In appeal at Meta.", REJECTED: "❌ Rejected by Meta", PAUSED: "⏸ Paused by Meta", DISABLED: "❌ Disabled by Meta",
                  NONE: "Not created yet. Tap 'Create template' to send it to Meta for approval.",
                  MANUAL: "Meta does not let the app create or check templates for this account. Create 'mastercal_account_approved' in WhatsApp Manager → Message templates. Once Meta approves it, approving a user sends it automatically." };
  function waTplCall(what) {
    waTpl.busy = true; waTpl.msg = what === "create" ? "Sending the template to Meta…" : "Checking…"; render();
    api("adminWaTemplate", [what]).then(function (r) { waTpl = { status: r.status, reason: r.reason || "", busy: false, msg: "", loaded: true }; render(); })
      .catch(function (e) { waTpl.busy = false; waTpl.loaded = true; waTpl.msg = e.message || "Failed."; render(); });
  }
  function waTplBox() {
    var st = waTpl.status, txt = waTpl.msg || (st ? (TPL_TXT[st] || st) + (waTpl.reason && st !== "MANUAL" ? " (" + waTpl.reason + ")" : "") : "Not checked yet.");
    var kids = [el("b", { text: "📩 WhatsApp 'account approved' message:" }), el("span", { className: "adTplTxt", text: " " + txt })];
    if (!waTpl.busy && st !== "APPROVED") {
      if (!st || st === "NONE") kids.push(el("button", { className: "ab ok", type: "button", text: "Create template", on: ["click", function () { waTplCall("create"); }] }));
      kids.push(el("button", { className: "ref", type: "button", text: "Check", on: ["click", function () { waTplCall("check"); }] }));
    }
    return el("div", { className: "adTpl" + (st === "APPROVED" ? " ok" : "") }, kids);
  }
  /* Rates & Charges: rates = data from the server (adminRates); the ADDed changes are kept in pend (below) until saved */
  /* owner: App update, Users and Rates & Charges are folded when the Admin tab opens */
  var view = "", pubOpen = false, rates = null, ratesMsg = "", saving = false;

  var FILTERS = { WAITING: "Waiting (new + resets)", PENDING: "New (pending)", RESET: "Reset requests", APPROVED: "Approved",
                  ADMIN: "Admins", BLOCKED: "Blocked", ALL: "All users" };
  var FILTER_OK = {
    WAITING: function (u) { return u.status === "PENDING" || !!u.resetAt; },
    PENDING: function (u) { return u.status === "PENDING"; },
    RESET: function (u) { return !!u.resetAt; },
    APPROVED: function (u) { return u.status === "APPROVED"; },
    ADMIN: function (u) { return !!u.admin; },
    BLOCKED: function (u) { return u.status === "BLOCKED"; },
    ALL: function () { return true; }
  };

  function el(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) { if (k === "text") e.textContent = props[k]; else if (k === "on") e.addEventListener(props[k][0], props[k][1]); else e[k] = props[k]; });
    (kids || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }
  function fmt(d) { return d ? String(d).slice(0, 10) : ""; }

  function render(msg) {
    panel.textContent = "";
    /* "Update app" = Sheet menu "Publish Standalone app" */
    var pubKids = [
      el("div", { className: "adPubTxt" }, [el("b", { className: "adFold", text: "App update ▾", title: "Fold", on: ["click", function () { pubOpen = false; render(); }] }),
        el("span", { text: "Takes the current rates from the Google Sheet and the latest app code, then updates both staff links." })]),
      el("div", { className: "adPubBtns" }, [
        /* link from the server, admins only */
        sheetUrl ? el("a", { className: "sheet", href: sheetUrl, target: "_blank", rel: "noopener", text: "📊 Open Google Sheet" }) : el("span"),
        /* the owner's Claude Code chat for MasterCAL (opens only for the owner's claude.ai login) */
        el("a", { className: "sheet", href: CLAUDE_CHAT_URL, target: "_blank", rel: "noopener", text: "🤖 Claude chat" }),
        el("button", { className: "ab ok", type: "button", id: "adPubGo", disabled: pub.busy, text: pub.busy ? "Updating…" : "🔄 Update app", on: ["click", publish] })])];
    var pubMsg = el("div", { className: "adPubMsg" + (pub.ok ? " ok" : ""), id: "adPubMsg", text: pub.text || "" });
    if (pub.ok) {
      pubMsg.appendChild(el("button", { className: "ref", type: "button", text: "Reload this page", on: ["click", function () { location.reload(); }] }));
    }
    if (pub.busy || pub.ok) pubOpen = true;
    panel.appendChild(pubOpen ? el("div", { className: "adPub" }, pubKids.concat([pubMsg]))
      : el("button", { type: "button", className: "adPubBar", text: "🔄 App update ▸", on: ["click", function () { pubOpen = true; render(); }] }));
    /* a tap opens the section; a tap on the open one folds it again */
    panel.appendChild(el("div", { className: "adView" }, [
      el("button", { type: "button", className: view === "users" ? "on" : "", text: "👥 Users " + (view === "users" ? "▾" : "▸"),
                     on: ["click", function () { view = view === "users" ? "" : "users"; render(); }] }),
      el("button", { type: "button", className: view === "rates" ? "on" : "", text: "💰 Rates & Charges " + (view === "rates" ? "▾" : "▸"),
                     on: ["click", function () { view = view === "rates" ? "" : "rates"; if (view && !rates) loadRates(); if (view && !vg.list && !vg.busy) loadGrades(); render(); }] })]));
    if (view === "rates") { renderRates(); return; }
    if (view !== "users") return;
    var sel = el("select", { on: ["change", function () { filter = this.value; render(); }] },
      ["WAITING", "PENDING", "RESET", "APPROVED", "ADMIN", "BLOCKED", "ALL"].map(function (v) { var o = el("option", { value: v, text: FILTERS[v] }); if (v === filter) o.selected = true; return o; }));
    var search = el("input", { type: "search", placeholder: "Search name / number", value: q, on: ["input", function () { q = this.value; renderRows(); }] });
    var pending = users.filter(function (u) { return u.status === "PENDING"; }).length,
        resets = users.filter(function (u) { return u.resetAt; }).length;
    /* approve by typing the WhatsApp number (= the username) */
    var num = el("input", { type: "tel", id: "adNum", placeholder: "WhatsApp number, e.g. 0771234567", autocomplete: "off", maxLength: 20,
                            on: ["keydown", function (e) { if (e.key === "Enter") quickApprove(go); }] });
    var go = el("button", { className: "ab ok", type: "button", text: "Approve", on: ["click", function () { quickApprove(this); }] });
    panel.appendChild(el("div", { className: "adQuick" }, [el("b", { text: "Approve by number:" }), num, go]));
    panel.appendChild(el("div", { className: "adMsg", id: "adMsg", text: msg || "", style: /^✅/.test(msg || "") ? "color:#1c5e3a" : "" }));
    if (notifyUser) panel.appendChild(notifyBox());
    panel.appendChild(waTplBox());
    if (!waTpl.loaded && !waTpl.busy) { waTpl.loaded = true; setTimeout(function () { waTplCall("check"); }, 0); }
    panel.appendChild(el("div", { className: "adHead" }, [
      el("h2", { text: "Users" + (pending ? " · " + pending + " waiting" : "") + (resets ? " · " + resets + " password reset" + (resets > 1 ? "s" : "") : "") }), sel, search,
      el("button", { className: "ref", text: "Refresh", on: ["click", load] })]));
    var tbl = el("table", {}, [el("thead", {}, [el("tr", {}, ["Name", "WhatsApp", "Status", "Role", "Requested", ""].map(function (h) { return el("th", { text: h }); }))]), el("tbody", { id: "adRows" })]);
    panel.appendChild(el("div", { style: "overflow-x:auto" }, [tbl]));
    renderRows();
  }
  function renderRows() {
    var body = document.getElementById("adRows"); if (!body) return; body.textContent = "";
    var needle = q.trim().toLowerCase(), n = 0;
    users.forEach(function (u) {
      if (!FILTER_OK[filter](u)) return;
      if (needle && (u.name + " " + u.phone).toLowerCase().indexOf(needle) < 0) return;
      n++;
      var acts = el("td");
      if (u.status !== "APPROVED") acts.appendChild(el("button", { className: "ab ok", text: u.status === "BLOCKED" ? "Unblock" : "Approve", on: ["click", function () { setStatus(u, "APPROVED", this); }] }));
      if (u.status !== "BLOCKED" && !u.admin) acts.appendChild(el("button", { className: "ab no", text: "Block", on: ["click", function () { setStatus(u, "BLOCKED", this); }] }));
      if (u.resetAt) {
        acts.appendChild(el("button", { className: "ab ok", text: "Approve reset", on: ["click", function () { decideReset(u, true, this); }] }));
        acts.appendChild(el("button", { className: "ab no", text: "Reject reset", on: ["click", function () { decideReset(u, false, this); }] }));
      }
      if (u.status === "APPROVED") acts.appendChild(el("a", { className: "ab wa", href: waNotifyUrl(u), target: "_blank", rel: "noopener", title: "Send the 'approved' message on WhatsApp", text: "📩 Notify" }));
      if (u.status === "APPROVED") acts.appendChild(el("button", { className: "ab role", text: u.admin ? "Remove admin" : "Make admin", on: ["click", function () { setRole(u, !u.admin, this); }] }));
      var stCell = el("td", {}, [el("span", { className: "st " + u.status, text: u.status })]);
      if (u.resetAt) stCell.appendChild(el("span", { className: "st RESET", text: " · 🔑 reset " + fmt(u.resetAt) }));
      body.appendChild(el("tr", {}, [el("td", { text: u.name }), el("td", { text: u.phone }), stCell,
        el("td", {}, [el("span", { className: u.admin ? "rl adm" : "rl", text: u.admin ? "👑 Admin" : "User" })]), el("td", { text: fmt(u.requested) }), acts]));
    });
    if (!n) body.appendChild(el("tr", {}, [el("td", { colSpan: 6, text: "No users to show.", style: "color:#778" })]));
  }
  function setStatus(u, status, btn) {
    btn.disabled = true;
    api("adminSetStatus", [u.key, status]).then(function (r) {
      r = r || {}; u.status = status;
      /* the server sent the WhatsApp message itself (template approved by Meta): nothing more to do */
      if (r.notified) { notifyUser = null; render("✅ " + (u.name || u.phone) + " → APPROVED · WhatsApp message sent automatically."); return; }
      notifyUser = status === "APPROVED" ? u : null; notifyWhy = r.notifyWhy || ""; render(u.name + " → " + status); })
      .catch(function (e) { btn.disabled = false; var m = document.getElementById("adMsg"); if (m) m.textContent = e.message || "Failed."; });
  }
  function say(t) { var m = document.getElementById("adMsg"); if (m) m.textContent = t; }
  /* "Forgot password" request: the user's new password starts working only when approved here. */
  function decideReset(u, approve, btn) {
    if (approve && !window.confirm("Approve the password reset for " + u.name + " (" + u.phone + ")?\n\n" +
        "The number is not verified: phone the user first and make sure they asked for it.\n" +
        "Their new password starts working now and their old password stops working.")) return;
    if (!approve && !window.confirm("Reject the password reset for " + u.name + " (" + u.phone + ")?\nTheir old password keeps working.")) return;
    btn.disabled = true;
    api("adminReset", [u.key, approve]).then(function () { u.resetAt = ""; render(u.name + ": password reset " + (approve ? "approved ✅" : "rejected")); })
      .catch(function (e) { btn.disabled = false; say(e.message || "Failed."); });
  }
  /* Admin role = the Admin tab (USERS "Role" column). The server refuses to remove your own role. */
  function setRole(u, admin, btn) {
    if (!window.confirm(admin ? "Make " + u.name + " (" + u.phone + ") an Admin?\n\nThey will see this Admin tab: approve / block users, reset passwords, update the app and open the Google Sheet."
                              : "Remove the Admin role from " + u.name + " (" + u.phone + ")?")) return;
    btn.disabled = true;
    api("adminSetRole", [u.key, admin]).then(function () { u.admin = admin; render(u.name + (admin ? " is now an Admin 👑" : " is no longer an Admin")); })
      .catch(function (e) { btn.disabled = false; say(e.message || "Failed."); });
  }
  /* Same rules as normPhone_ / phoneKey_ in BackEND (Register.gs, Access.gs): 077... -> 9477..., "" when not valid. */
  function normPhone(raw) {
    var d = String(raw || "").replace(/^\s*wa:/i, "").replace(/[^\d]/g, "");
    if (!d) return "";
    if (d.indexOf("00") === 0) d = d.slice(2);
    if (!(d.indexOf("94") === 0 && d.length >= 10)) {
      if (d.charAt(0) === "0") d = "94" + d.slice(1);
      else if (d.length <= 10) d = "94" + d;
    }
    return (d.length >= 10 && d.length <= 15) ? d : "";
  }
  function quickApprove(btn) {
    var inp = document.getElementById("adNum"), m = document.getElementById("adMsg");
    function say(t) { if (m) m.textContent = t; }
    var d = normPhone(inp && inp.value);
    if (!d) { say("Enter a valid WhatsApp number."); return; }
    btn.disabled = true; say("Checking +" + d + " …");
    /* fresh list: the user may have registered after this tab was opened */
    api("adminUsers").then(function (r) {
      users = r || [];
      var u = null;
      for (var i = 0; i < users.length; i++) if (users[i].key === "wa:" + d) { u = users[i]; break; }
      if (!u) { render("+" + d + " has not registered yet. Ask them to Register first, then try again."); return; }
      if (u.status === "APPROVED") { render(u.name + " (+" + d + ") is already approved."); return; }
      setStatus(u, "APPROVED", btn);
    }).catch(function (e) { btn.disabled = false; say(e.message || "Could not load users."); });
  }
  function publish() {
    if (pub.busy) return;
    if (!window.confirm("Update the app now?\n\nThis takes the CURRENT rates from the Google Sheet and the latest app code, " +
                        "and updates both staff links. It takes about 20-40 seconds.")) return;
    pub = { busy: true, ok: false, text: "Updating… keep this tab open (about 20-40 seconds)." };
    render();
    var started = Date.now();
    api("adminPublish").then(function (r) {
      r = r || {};
      pub = { busy: false, ok: true,
              text: "Done ✅ " + r.sheets + " sheets, " + r.formulas + " formulas in " + r.seconds + " s. Rates updated: " + String(r.when || "").slice(0, 10) + ". " +
                    "Staff get the new version the next time they open the link. " };
      render();
    }).catch(function (e) {
      /* "already running": the same request often reaches Google twice; the first one is doing the update.
         Watch the time of the last update for up to 90 s instead of reporting a failure. */
      if (/already running/i.test(e.message || "")) { waitPublished(started); return; }
      pub = { busy: false, ok: false, text: "Update failed: " + (e.message || "unknown error") };
      render();
    });
  }
  function waitPublished(started, tries) {
    tries = tries || 0;
    pub = { busy: true, ok: false, text: "An update is running… keep this tab open." };
    render();
    setTimeout(function () {
      api("appVersion").then(function (r) {
        var p = r && r.published ? Date.parse(r.published) : 0;
        if (p && p >= started - 5000) {
          pub = { busy: false, ok: true, text: "Done ✅ Rates updated: " + String(r.published).slice(0, 10) + ". Staff see \"MasterCAL updated\" in their app. " };
          render();
        } else if (tries < 9) waitPublished(started, tries + 1);
        else { pub = { busy: false, ok: false, text: "The update is taking longer than usual. Wait a minute, then reload this page to check \"Rates updated\" (bottom left)." }; render(); }
      }).catch(function () { if (tries < 9) waitPublished(started, tries + 1); });
    }, 10000);
  }
  /* ---------- Valuation grades & exposure (Market tab) ----------
     Company valuation = estimated market value × Valuation %; maximum exposure = that valuation × Max exposure %.
     Server: valGrades (read), adminValGradesSave (save). Every Check sends the saved values to the Market tab. */
  var vg = { list: null, busy: false, msg: "", ok: false };
  function loadGrades() {
    vg.busy = true; vg.msg = "";
    api("valGrades").then(function (r) { vg = { list: r.map(function (x) { return { g: x.g, val: x.val, exp: x.exp }; }), busy: false, msg: "", ok: false }; renderRates(); })
      .catch(function (e) { vg.busy = false; vg.msg = e.message || "Could not load the grades."; renderRates(); });
  }
  function gradesBox() {
    var box = el("div", { className: "adPub adGr", style: "margin-top:14px" });
    box.appendChild(el("div", { className: "adPubTxt" }, [el("b", { text: "Valuation grades & maximum exposure" }),
      el("span", { text: "Market tab: Company valuation = estimated market value × Valuation %. Maximum exposure = that company valuation × Max exposure %." })]));
    if (!vg.list) { box.appendChild(el("div", { className: "adPubMsg" + (vg.busy ? " ok" : ""), text: vg.busy ? "Loading…" : vg.msg })); return box; }
    var num = function (x, k, max) {
      return el("input", { type: "number", min: 0, max: max, step: "0.01", value: x[k], inputMode: "decimal",
                           on: ["input", function () { x[k] = this.value; vg.ok = false; vg.msg = ""; }] });
    };
    var body = el("tbody", {}, vg.list.map(function (x, i) {
      return el("tr", {}, [
        el("td", {}, [el("input", { type: "text", value: x.g, maxLength: 3, className: "adGrG", on: ["input", function () { x.g = this.value.toUpperCase(); }] })]),
        el("td", {}, [num(x, "val", 300), el("span", { text: " %" })]),
        el("td", {}, [num(x, "exp", 100), el("span", { text: " %" })]),
        el("td", {}, [el("button", { className: "ab no", type: "button", text: "✕", title: "Remove this grade", on: ["click", function () { vg.list.splice(i, 1); vg.ok = false; renderRates(); }] })])]);
    }));
    box.appendChild(el("div", { style: "flex-basis:100%;overflow-x:auto" }, [el("table", { className: "adGrT" }, [
      el("thead", {}, [el("tr", {}, ["Grade", "Valuation %", "Max exposure %", ""].map(function (h) { return el("th", { text: h }); }))]), body])]));
    box.appendChild(el("div", { className: "adPubBtns" }, [
      el("button", { className: "ref", type: "button", text: "+ Add grade", on: ["click", function () { vg.list.push({ g: "", val: 100, exp: 50 }); renderRates(); }] }),
      el("button", { className: "ab ok", type: "button", disabled: vg.busy, text: vg.busy ? "Saving…" : "💾 Save", on: ["click", saveGrades] })]));
    box.appendChild(el("div", { className: "adPubMsg" + (vg.ok ? " ok" : ""), text: vg.msg }));
    return box;
  }
  function saveGrades() {
    var list = vg.list.map(function (x) { return { g: String(x.g || "").trim().toUpperCase(), val: Number(x.val), exp: Number(x.exp) }; });
    if (!window.confirm("Save these valuation grades?\n\n" + list.map(function (x) { return x.g + ": valuation " + x.val + "%, max exposure " + x.exp + "%"; }).join("\n") +
                        "\n\nAll staff get them at their next Check in the Market tab.")) return;
    vg.busy = true; vg.msg = ""; renderRates();
    api("adminValGradesSave", [list]).then(function (r) {
      vg = { list: r.map(function (x) { return { g: x.g, val: x.val, exp: x.exp }; }), busy: false, ok: true, msg: "Saved ✅ All staff get the new grades at their next Check in the Market tab." };
      if (window.vcSetValGrades) window.vcSetValGrades(r);
      renderRates();
    }).catch(function (e) { vg.busy = false; vg.ok = false; vg.msg = e.message || "Could not save."; renderRates(); });
  }

  /* ---------- Rates & Charges ----------
     Server (adminRates):
       fields:   [{col:"BA", label, t, group:"max"|"cap"|"cat", opts?}]       product table CALCULATOR_TEMPLATE AY:BL
       products: [{name, row, cells:{BA:{v, lock}, ...}}]
       service:  [{row, cat, AS:{v,lock}, AT:{v,lock}}]                     minimum service charge slabs AR:AT
       charges:  [{row, cat, name, C:{v,lock}}]                              Charges tab (first block)
       log:      [{when, who, item, from, to}]   limits: {maxProducts, freeProducts}
     t: "money" | "pct" (v is a fraction, 0.7 = 70%) | "int" | "yesno" | "list". lock = the cell holds a formula.
     Like ADD BULLET PAYMENT: each change / new row is ADDed to the "Changes to save" list one by one, then saved together.
     pend = [{ kind:"set"|"addProduct"|"addSlab"|"addCharge", id?, item, from, to, ...payload }] */
  var TPL = "CALCULATOR_TEMPLATE", pend = [], form = { mode: "set", area: "product", prod: "", col: "BA", slab: "", sfield: "AT", charge: "", copy: "" };
  function fmtVal(t, v) {
    if (v === "" || v == null) return "";
    if (t === "yesno" || t === "list" || t === "text") return String(v);
    var n = Number(v); if (isNaN(n)) return String(v);
    if (t === "pct") return (Math.round(n * 1e6) / 1e4) + "%";
    if (t === "int") return String(Math.round(n));
    return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function toBox(t, v) { if (v === "" || v == null) return ""; if (t === "pct") return String(Math.round(Number(v) * 1e6) / 1e4); return String(v); }
  function fromBox(t, x) {
    if (t === "yesno" || t === "list") return String(x);
    x = String(x == null ? "" : x).replace(/,/g, "").replace(/%/g, "").trim();
    if (x === "") return null;
    var n = Number(x); if (isNaN(n) || n < 0) return null;
    if (t === "pct" && n > 100) return null;
    return t === "pct" ? Math.round(n * 1e4) / 1e6 : (t === "int" ? Math.round(n) : n);
  }
  function badMsg(t) { return t === "pct" ? "Please enter a percentage between 0 and 100." : "Please enter a valid number (0 or more)."; }
  function same(a, b) { return String(a) === String(b) || (a !== "" && b !== "" && Number(a) === Number(b)); }
  function fieldBy(col) { return rates.fields.filter(function (f) { return f.col === col; })[0]; }
  function prodBy(name) { return rates.products.filter(function (p) { return p.name === name; })[0]; }
  var GROUPS = { max: "Maximum", cap: "Capitalised", cat: "Category" };
  function svcCats() { var o = []; rates.service.forEach(function (r) { if (o.indexOf(r.cat) < 0) o.push(r.cat); }); pend.forEach(function (c) { if (c.kind === "addSlab" && o.indexOf(c.cat) < 0) o.push(c.cat); }); return o; }
  /* owner: the INSURANCE line of the Charges sheet (worked out by the sheet) is not shown or changed here */
  function noIns(r) { if (r && r.charges) r.charges = r.charges.filter(function (c) { return String(c.cat).trim().toUpperCase() !== "INSURANCE"; }); return r; }
  function chgCats() { var o = []; rates.charges.forEach(function (r) { if (r.cat && o.indexOf(r.cat) < 0) o.push(r.cat); }); return o; }

  function lbl(text, kid) { return el("label", { className: "rcL" }, [el("span", { text: text }), kid]); }
  function sel(list, cur, onch, labels) {
    return el("select", { on: ["change", function () { onch(this.value); }] }, list.map(function (v, i) {
      var o = el("option", { value: v, text: labels ? labels[i] : v }); if (String(v) === String(cur)) o.selected = true; return o; }));
  }
  function valueInput(t, v, opts, id) {
    if (t === "yesno" || t === "list") {
      var list = t === "yesno" ? ["YES", "NO"] : (opts || []).slice();
      if (v !== "" && v != null && list.indexOf(String(v)) < 0) list.unshift(String(v));
      var s1 = sel(list, v, function () {}); s1.id = id; return s1;
    }
    return el("input", { type: "text", inputMode: "decimal", id: id, value: toBox(t, v), placeholder: t === "pct" ? "%" : "" });
  }
  function addPend(c) {
    if (c.kind === "set") pend = pend.filter(function (x) { return !(x.kind === "set" && x.id === c.id); });
    pend.push(c); ratesMsg = ""; renderRates();
  }

  /* the ADD form (like ADD BULLET PAYMENT) */
  /* one line per value: [head] fixed name/amount · Now · new value · ADD (owner's layout) */
  function multiRows(list, num) {
    return el("div", { className: "rcSlabs" }, list.map(function (x) {
      var line = [lbl(x.head, el("input", { type: "text", value: x.fixed, readOnly: true, className: "rcFixed" + (num ? " num" : ""), tabIndex: -1, title: x.fixed })),
                  el("div", { className: "rcNow", text: "Now: " + (fmtVal(x.t, x.cell.v) || "(empty)"), title: "Now: " + (fmtVal(x.t, x.cell.v) || "(empty)") })];
      if (x.cell.lock) line.push(el("span", { className: "rcLock", text: "🔒 Formula" }));
      else {
        var p0 = pend.filter(function (c) { return c.kind === "set" && c.id === x.id; })[0];
        var box = valueInput(x.t, p0 ? p0.value : x.cell.v, x.opts, "");
        if (box.tagName === "INPUT") box.placeholder = "New value" + (x.t === "pct" ? " (%)" : "");
        box.title = "New value" + (x.t === "pct" ? " (%)" : "");
        line.push(el("div", { className: "rcVal" }, [box]));
        line.push(el("button", { type: "button", className: "ab ok rcAdd", text: "ADD", on: ["click", function () {
          var v = fromBox(x.t, box.value);
          if (v === null) { alert(badMsg(x.t)); return; }
          if (same(x.cell.v, v)) { alert("This is the same as the current value."); return; }
          addPend({ kind: "set", id: x.id, item: x.item, from: fmtVal(x.t, x.cell.v), to: fmtVal(x.t, v), value: v, old: x.cell.v });
        }] }));
      }
      return el("div", { className: "rcSlab" }, line);
    }));
  }
  function addForm() {
    /* the service charge slabs ("facility value from") never change (owner): only their minimum charge can be changed */
    var kids = [], MODES = ["set", "addProduct", "addCharge"],
        ML = ["✏️ Change a value", "➕ New product", "➕ New charge"];
    if (MODES.indexOf(form.mode) < 0) form.mode = "set";
    kids.push(el("div", { className: "rcRow" }, [lbl("What to add", sel(MODES, form.mode, function (v) { form.mode = v; renderRates(); }, ML))]));
    if (form.mode === "set") {
      var AREAS = ["product", "service", "charge", "grades"], gb = null;
      var row = [lbl("Area", sel(AREAS, form.area, function (v) { form.area = v; renderRates(); }, ["Product rates", "Service charge", "Charges", "Valuation grades & maximum exposure"]))];
      if (form.area === "grades") {
        /* Market tab grades: saved on their own (server), not with the sheet changes */
        if (!vg.list && !vg.busy) loadGrades();
        gb = gradesBox(); gb.style.maxWidth = "640px"; gb.style.marginTop = "0";
      } else if (form.area === "product") {
        if (!prodBy(form.prod)) form.prod = rates.products[0] ? rates.products[0].name : "";
        row.push(lbl("Product", sel(rates.products.map(function (p) { return p.name; }), form.prod, function (v) { form.prod = v; renderRates(); })));
        /* ALL the product's values one under the other (same as Service charge) */
        var pr = prodBy(form.prod);
        if (pr) row.push(multiRows(rates.fields.map(function (f) {
          return { head: GROUPS[f.group], fixed: f.label, id: TPL + "!" + f.col + pr.row, t: f.t, cell: pr.cells[f.col], opts: f.opts,
                   item: pr.name + " · " + GROUPS[f.group] + " " + f.label.toLowerCase() };
        }), false));
      } else if (form.area === "service") {
        /* the charges category, then ALL its slabs one under the other: facility value from (fixed) · Now · new minimum · ADD */
        var cur = rates.service.filter(function (x) { return String(x.row) === String(form.slab); })[0] || rates.service[0];
        var scats = []; rates.service.forEach(function (x) { if (scats.indexOf(x.cat) < 0) scats.push(x.cat); });
        var catL = lbl("Charges category", sel(scats, cur ? cur.cat : "", function (v) {
          var first = rates.service.filter(function (x) { return x.cat === v; })[0]; form.slab = first ? first.row : ""; renderRates(); }));
        catL.style.flex = "2 1 300px"; catL.style.maxWidth = "none"; row.push(catL);
        var inCat = rates.service.filter(function (x) { return cur && x.cat === cur.cat; });
        form.sfield = "AT";
        row.push(multiRows(inCat.map(function (r) {
          return { head: "Facility value from", fixed: fmtVal("money", r.AS.v), id: TPL + "!AT" + r.row, t: "money", cell: r.AT,
                   item: "Service charge · " + r.cat + " · from " + fmtVal("money", r.AS.v) + " · minimum" };
        }), true));
      } else {
        /* two steps (owner's layout): the charge category, then the charge */
        var curC = rates.charges.filter(function (x) { return String(x.row) === String(form.charge); })[0] || rates.charges[0];
        var ccats = []; rates.charges.forEach(function (x) { if (ccats.indexOf(x.cat) < 0) ccats.push(x.cat); });
        row.push(lbl("Category", sel(ccats, curC ? curC.cat : "", function (v) {
          var first = rates.charges.filter(function (x) { return x.cat === v; })[0]; form.charge = first ? first.row : ""; renderRates(); })));
        var inCC = rates.charges.filter(function (x) { return curC && x.cat === curC.cat; });
        row.push(multiRows(inCC.map(function (c) {
          return { head: "Charge", fixed: c.name, id: "Charges!C" + c.row, t: "money", cell: c.C, item: c.cat + " · " + c.name };
        }), false));
      }
      /* one line: What to add · Area · item · Now · new value · ADD (owner's layout) */
      kids.push(el("div", { className: "rcRow" }, row));
      if (gb) kids.push(gb);   /* under the Area line */
    } else if (form.mode === "addProduct") {
      var lim = rates.limits || {}, used = pend.filter(function (c) { return c.kind === "addProduct"; }).length;
      if (lim.freeProducts != null && lim.freeProducts - used <= 0) {
        kids.push(el("div", { className: "rcLock", text: "The product table is full (" + lim.maxProducts + " products): a new product cannot be added here." }));
      } else {
        if (!prodBy(form.copy)) form.copy = rates.products[0] ? rates.products[0].name : "";
        var src = prodBy(form.copy), ins = {};
        /* same layout as Product rates (owner): name + "start from" on the left, one line per value on the right, one ADD */
        var pname = el("input", { type: "text", id: "rcPName", maxLength: 60, placeholder: "e.g. ELECTRIC CAR", value: form.pname || "", on: ["input", function () { form.pname = this.value; }] });
        var lines = rates.fields.map(function (f) {
          ins[f.col] = valueInput(f.t, src ? src.cells[f.col].v : "", f.opts, "rcP_" + f.col);
          return el("div", { className: "rcSlab" }, [lbl(GROUPS[f.group], el("input", { type: "text", value: f.label + (f.t === "pct" ? " (%)" : ""), readOnly: true, className: "rcFixed", tabIndex: -1 })),
            el("div", { className: "rcNow", text: src ? (fmtVal(f.t, src.cells[f.col].v) || "—") : "—", title: src ? src.name + ": " + (fmtVal(f.t, src.cells[f.col].v) || "—") : "" }),
            el("div", { className: "rcVal" }, [ins[f.col]])]);
        });
        var addLine = el("div", { className: "rcSlab rcAddLine" });
        lines.push(addLine);
        kids.push(el("div", { className: "rcRow" }, [lbl("Product name", pname),
          lbl("Start from the values of", sel(rates.products.map(function (p) { return p.name; }), form.copy, function (v) { form.copy = v; renderRates(); })),
          el("div", { className: "rcSlabs" }, lines)]));
        addLine.appendChild(el("button", { type: "button", className: "ab ok rcAdd", text: "ADD", on: ["click", function () {
          var name = String(document.getElementById("rcPName").value || "").trim().toUpperCase();
          if (!name) { alert("Enter the product name."); return; }
          if (/^[=+\-@]/.test(name)) { alert("The name cannot start with = + - @"); return; }
          var taken = rates.products.some(function (p) { return p.name.toUpperCase() === name; }) || pend.some(function (c) { return c.kind === "addProduct" && c.name === name; });
          if (taken) { alert(name + " already exists."); return; }
          var values = {}, parts = [];
          for (var i = 0; i < rates.fields.length; i++) {
            var f = rates.fields[i], v = fromBox(f.t, ins[f.col].value);
            if (v === null) { alert(f.label + ": " + badMsg(f.t)); return; }
            values[f.col] = v; parts.push((f.group === "cap" ? "Capitalised " + f.label.toLowerCase() : f.label) + " " + fmtVal(f.t, v));
          }
          form.pname = "";
          addPend({ kind: "addProduct", item: "New product · " + name, from: "", to: parts.join(", "), name: name, values: values });
        }] }));
      }
    } else if (form.mode === "addSlab") {
      var cats = svcCats().concat(["__new"]), catSel = sel(cats, cats[0], function (v) { document.getElementById("rcSCatNew").style.display = v === "__new" ? "" : "none"; },
        svcCats().concat(["➕ New category…"]));
      var catNew = el("input", { type: "text", id: "rcSCatNew", maxLength: 80, placeholder: "New category name", style: "display:none" });
      var fromIn = el("input", { type: "text", inputMode: "decimal", placeholder: "e.g. 3000000" }), minIn = el("input", { type: "text", inputMode: "decimal", placeholder: "e.g. 20000" });
      kids.push(el("div", { className: "rcRow" }, [lbl("Charges category", el("div", {}, [catSel, catNew])), lbl("Facility value from (Rs)", fromIn), lbl("Minimum service charge (Rs)", minIn),
        el("button", { type: "button", className: "ab ok rcAdd", text: "ADD", on: ["click", function () {
          var cat = catSel.value === "__new" ? String(catNew.value || "").trim() : catSel.value;
          if (!cat) { alert("Enter the category name."); return; }
          if (/^[=+\-@]/.test(cat)) { alert("The name cannot start with = + - @"); return; }
          var fr = fromBox("money", fromIn.value), mn = fromBox("money", minIn.value);
          if (fr === null || mn === null) { alert(badMsg("money")); return; }
          /* a slab that already exists: its minimum charge is changed instead (same as ✏️ Change a value) */
          var ex = rates.service.filter(function (r) { return r.cat === cat && Number(r.AS.v) === fr; })[0];
          if (ex) {
            if (ex.AT.lock) { alert("The minimum service charge of this slab is a formula: it cannot be changed here."); return; }
            if (same(ex.AT.v, mn)) { alert(cat + " already has a slab from " + fmtVal("money", fr) + " with minimum " + fmtVal("money", mn) + ". Nothing to change."); return; }
            addPend({ kind: "set", id: TPL + "!AT" + ex.row, item: "Service charge · " + cat + " · from " + fmtVal("money", fr) + " · minimum",
                      from: fmtVal("money", ex.AT.v), to: fmtVal("money", mn), value: mn, old: ex.AT.v });
            return;
          }
          if (pend.some(function (c) { return c.kind === "addSlab" && c.cat === cat && c.from_ === fr; })) { alert("This slab is already in the list below."); return; }
          addPend({ kind: "addSlab", item: "New service charge · " + cat, from: "", to: "from " + fmtVal("money", fr) + " → minimum " + fmtVal("money", mn), cat: cat, from_: fr, min: mn });
        }] })]));
      kids.push(el("div", { className: "rcHint", text: "The slabs of each category are kept in order of \"facility value from\" automatically. If the category already has a slab from that value, its minimum charge is changed instead." }));
    } else {
      var cc = chgCats(), cSel = sel(cc, cc[0], function () {});
      var nIn = el("input", { type: "text", maxLength: 60, placeholder: "e.g. TRANSFER FEE" }), aIn = el("input", { type: "text", inputMode: "decimal", placeholder: "e.g. 5000" });
      kids.push(el("div", { className: "rcRow" }, [lbl("Category", cSel), lbl("Charge name", nIn), lbl("Amount (Rs)", aIn),
        el("button", { type: "button", className: "ab ok rcAdd", text: "ADD", on: ["click", function () {
          var nm = String(nIn.value || "").trim().toUpperCase();
          if (!nm) { alert("Enter the charge name."); return; }
          if (/^[=+\-@]/.test(nm)) { alert("The name cannot start with = + - @"); return; }
          if (rates.charges.some(function (c) { return String(c.name).toUpperCase() === nm; }) || pend.some(function (c) { return c.kind === "addCharge" && c.name === nm; })) { alert(nm + " already exists."); return; }
          var am = fromBox("money", aIn.value);
          if (am === null) { alert(badMsg("money")); return; }
          addPend({ kind: "addCharge", item: "New charge · " + cSel.value + " · " + nm, from: "", to: fmtVal("money", am), cat: cSel.value, name: nm, amount: am });
        }] })]));
    }
    /* "What to add" goes on the same line as the first fields */
    if (kids[1] && kids[1].className === "rcRow") { kids[1].insertBefore(kids[0].firstChild, kids[1].firstChild); kids.shift(); }
    return el("div", { className: "rcCard rcForm" }, [el("h3", { text: "Add a change" })].concat(kids));
  }
  /* the list of ADDed changes (like the Bullet Payment Schedule) */
  function pendCard() {
    var body = el("tbody");
    pend.forEach(function (c, i) {
      body.appendChild(el("tr", {}, [el("td", { text: String(i + 1) }), el("td", { text: c.item, style: "white-space:normal" }),
        el("td", { className: "o", text: c.from || "—" }), el("td", { className: "n", text: c.to, style: "white-space:normal" }),
        el("td", {}, [el("button", { type: "button", className: "ab no", text: "✕", title: "Remove", on: ["click", function () { pend.splice(i, 1); renderRates(); }] })])]));
    });
    if (!pend.length) body.appendChild(el("tr", {}, [el("td", { colSpan: 5, text: "Nothing added yet. Use ADD above, one change at a time.", style: "color:#778;white-space:normal" })]));
    var wrap = [el("div", { className: "rcPendTbl" }, [el("table", { className: "rcPend" }, [
      el("thead", {}, [el("tr", {}, ["#", "What", "Old", "New", ""].map(function (h) { return el("th", { text: h }); }))]), body])])];
    var kids = [el("h3", { text: "Changes to save (" + pend.length + ")" }), el("div", { className: "rcPendWrap" }, wrap)];
    if (pend.length) wrap.push(el("div", { className: "rcBtns" }, [
      el("button", { type: "button", className: "ref", text: "Clear all", on: ["click", function () { if (window.confirm("Remove all " + pend.length + " changes from the list?")) { pend = []; renderRates(); } }] }),
      el("button", { type: "button", className: "ab ok", text: "Review & Save", disabled: saving, on: ["click", review] })]));
    kids[1] = el("div", { className: "rcPendWrap" }, wrap);
    return el("div", { className: "rcCard" }, kids);
  }
  /* "Current rates" tables were removed (owner: the Google Sheet already shows them); only the change log stays */
  function viewCards() {
    var out = [];
    var lb = el("tbody");
    (rates.log || []).slice(0, 15).forEach(function (l) {
      lb.appendChild(el("tr", {}, [el("td", { text: String(l.when).slice(0, 16).replace("T", " ") }), el("td", { text: l.who }), el("td", { text: l.item, style: "white-space:normal" }),
        el("td", { className: "o", text: l.from }), el("td", { className: "n", text: l.to, style: "white-space:normal" })]));
    });
    if (!(rates.log || []).length) lb.appendChild(el("tr", {}, [el("td", { colSpan: 5, text: "No changes yet.", style: "color:#778" })]));
    out.push(el("div", { className: "rcCard rcLog" }, [el("h3", { text: "Change log (last 15)" }), el("div", { style: "overflow-x:auto" }, [
      el("table", {}, [el("thead", {}, [el("tr", {}, ["When", "By", "Item", "Old", "New"].map(function (h) { return el("th", { text: h }); }))]), lb])])]));
    return out;
  }
  function renderRates() {
    if (view !== "rates") return;
    var keep = window.scrollY;
    while (panel.lastChild && panel.lastChild.className !== "adView") panel.removeChild(panel.lastChild);
    if (!rates) { panel.appendChild(el("div", { className: "adMsg", text: ratesMsg || "Loading rates…", style: "color:#556" })); return; }
    if (ratesMsg) panel.appendChild(el("div", { className: "adMsg", text: ratesMsg, style: /✅/.test(ratesMsg) ? "color:#1c5e3a" : (/Saving/.test(ratesMsg) ? "color:#556" : "") }));
    panel.appendChild(addForm());
    panel.appendChild(pendCard());
    viewCards().forEach(function (n) { panel.appendChild(n); });
    window.scrollTo(0, keep);
  }
  function review() {
    var list = pend.slice(), m;
    function close() { if (m) m.remove(); }
    m = el("div", { id: "rcModal" }, [el("div", { className: "box" }, [
      el("h3", { text: "Review changes" }),
      el("p", { text: list.length + " change(s) will be written to the Google Sheet, then the app is updated for all staff with the new rates. The old values are kept in the change log." }),
      el("table", {}, [el("thead", {}, [el("tr", {}, ["Item", "Old", "New"].map(function (h) { return el("th", { text: h }); }))]),
        el("tbody", {}, list.map(function (c) { return el("tr", {}, [el("td", { text: c.item }), el("td", { className: "o", text: c.from || "—" }), el("td", { className: "n", text: c.to })]); }))]),
      el("div", { className: "btns" }, [el("button", { type: "button", className: "no", text: "Back", on: ["click", close] }),
        el("button", { type: "button", className: "go", id: "rcGo", text: "Confirm & Save", on: ["click", function () { close(); save(list); }] })])])]);
    document.body.appendChild(m);
  }
  function save(list) {
    if (saving) return;
    saving = true; ratesMsg = "Saving… then updating the app (about 20-40 seconds). Keep this tab open.";
    renderRates(); window.scrollTo(0, 0);
    /* old = the value this screen showed: the server refuses a cell someone else changed meanwhile */
    api("adminRatesSave", [list.map(function (c) {
      if (c.kind === "set") return { kind: "set", id: c.id, value: c.value, old: c.old };
      if (c.kind === "addProduct") return { kind: "addProduct", name: c.name, values: c.values };
      if (c.kind === "addSlab") return { kind: "addSlab", cat: c.cat, from: c.from_, min: c.min };
      return { kind: "addCharge", cat: c.cat, name: c.name, amount: c.amount };
    })]).then(function (r) {
      saving = false; pend = [];
      if (r && r.rates) rates = noIns(r.rates);
      ratesMsg = "Saved ✅ " + list.length + " change(s). " + (r && r.published ? "App updated — staff get the new rates the next time they open it." :
        "The app was NOT updated yet" + (r && r.publishError ? " (" + r.publishError + ")" : "") + ": press 🔄 Update app to send the new rates to staff.");
      renderRates(); window.scrollTo(0, 0);
    }).catch(function (e) { saving = false; ratesMsg = "Save failed: " + (e.message || "unknown error") + " — nothing was changed. Your list is kept."; renderRates(); window.scrollTo(0, 0); });
  }
  function loadRates() {
    ratesMsg = "";
    api("adminRates").then(function (r) { rates = noIns(r); renderRates(); }).catch(function (e) { ratesMsg = e.message || "Could not load the rates."; renderRates(); });
  }

  function load() {
    api("adminUsers").then(function (r) { users = r || []; render(); }).catch(function (e) { render(e.message || "Could not load users."); });
  }

  function probe() {
    if (!getToken()) return;
    api("adminWho").then(function (r) {
      var admin = !!(r && r.admin);
      sheetUrl = admin && r.sheetUrl && /^https:\/\/docs\.google\.com\//.test(r.sheetUrl) ? r.sheetUrl : "";
      if (tab) tab.hidden = !admin;
      if (admin) load();
    }).catch(function () { if (tab) tab.hidden = true; });
  }
  function pill() {
    if (document.getElementById("mcOut")) return;
    var b = el("div", { id: "mcOut", text: "Logout", on: ["click", function () {
      setToken("");   /* the rates saved for offline use are deleted too */
      Promise.resolve(window.__mcForget ? window.__mcForget() : null).then(function () { location.reload(); });
    }] });
    document.body.appendChild(b);
  }
  window.__mcAfterLogin = function () { pill(); probe(); };
  if (getToken()) { pill(); setTimeout(probe, 600); }
})();
