/* =========================================================
   MasterCAL Pro — app.js (PWA front end)
   Calls the Apps Script JSON API via fetch().
   The Google Sheet still performs all calculations.
========================================================= */


/* =========================================================
   >>> SET THIS <<<
   Paste your Apps Script Web App URL (ends with /exec).
   It must be deployed as: Execute as = Me,
   Who has access = Anyone.
========================================================= */

const API_URL =
  "https://script.google.com/macros/s/AKfycbx8m_v6iMUy8tTSGzxSfxi79ZyTfJgpy89WjVkqRMO3dvnm734znkdTvjpW92DhO-xN/exec";


/* =========================================================
   API HELPER
   Uses text/plain body to stay a "simple" CORS request
   (no preflight) so Apps Script can respond.
========================================================= */

/* localStorage with in-memory fallback (iOS private mode throws). */
var _mem = {};
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return (k in _mem) ? _mem[k] : null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { _mem[k] = v; } }

/* MasterCAL-only session token. The previous key was shared with VehicleHUB;
   remove that legacy token and keep new sessions under this app's own key. */
const TOKEN_KEY = "mastercal_session_token";
try { localStorage.removeItem("mastercal_token"); } catch (e) {}
try { localStorage.removeItem("vehiclehub_username"); } catch (e) {}
function getToken() { return lsGet(TOKEN_KEY) || ""; }
function setToken(t) { if (t) lsSet(TOKEN_KEY, t); else { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} delete _mem[TOKEN_KEY]; } }
function getUsername() { return lsGet("mastercal_username") || ""; }


/* =========================================================
   BUSY INDICATORS
========================================================= */

function showLoading(msg) {
  const el = document.getElementById("loading");
  const t = document.getElementById("loadingText");
  if (t && msg) t.textContent = msg;
  if (el) el.style.display = "flex";
}
function hideLoading() {
  const el = document.getElementById("loading");
  if (el) el.style.display = "none";
}

let calcBusy = 0;
function calcStart() { calcBusy++; updateCalcUI(); }
function calcEnd()   { calcBusy = Math.max(0, calcBusy - 1); updateCalcUI(); }
function updateCalcUI() {
  const box = document.querySelector(".summary .bigValue");
  if (!box) return;
  if (calcBusy > 0) box.classList.add("calculating");
  else box.classList.remove("calculating");
}


/* actions that change the Vehicle Lease sheet besides calcInputs */
const VEHICLE_WRITE_ACTIONS = { init:1, saveProductType:1, saveScheduleType:1, addScheduleRow:1,
  updateScheduleFrom:1, updateScheduleAmount:1, deleteScheduleRow:1, saveSchedule:1, clearSchedule:1, setRmvType:1,
  setAdditionalCharge:1 };

async function api(action, args) {

  const isCalc = (action !== "init" && action !== "checkVehicle" && action !== "vcIkman" && action !== "vcGradeYears" && action !== "crScan" && action !== "resetRequest" && action !== "valGrades" && action !== "sendQuote");   /* show the calculating spinner for calc actions */
  const apiStartedAt = isCalc ? performance.now() : 0;
  if (VEHICLE_WRITE_ACTIONS[action]) {
    calcLastKey = "";                        /* server state changes -> next calcInputs must really run */
    calcSent = null; calcEpoch++;            /* ... and must write the product / schedule type again */
    calcCache = {}; calcCacheN = 0;          /* ... and remembered answers may be out of date */
  }
  if (isCalc) calcStart();

  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({
        action: action, args: args || [], token: getToken()
      }),
      redirect: "follow"
    });

    if (!res.ok) {
      throw new Error("Network error " + res.status);
    }

    /* Google sometimes answers with its plain "API is running" text instead of the result
       (a redirect hiccup): show a clear "try again" instead of a JSON parse error. */
    let json;
    if (typeof res.text !== "function") json = await res.json();   /* Standalone local engine answer */
    else {
      const text = await res.text();
      try { json = JSON.parse(text); }
      catch (e) { throw new Error("The MasterCAL server did not answer properly. Please try again."); }
    }

    /* The master sheet changed: this user's copy is rebuilt first, then the page reloads. */
    if (json && json.stale) {
      runCopyUpdate();
      return new Promise(function () {});
    }

    if (!json || json.ok !== true) {
      const e = new Error((json && json.error) || "API error");
      if (json && json.access) e.access = json.access;   /* LOGIN / PENDING / BLOCKED */
      throw e;
    }

    if (action === "calcInputs") console.info("MasterCAL calcInputs total:", Math.round(performance.now() - apiStartedAt), "ms | server ms:", json.ms || "(old backend)");
    return json.data;

  } finally {
    if (isCalc) calcEnd();
  }
}


/* =========================================================
   COPY UPDATE
   The admin changed the master sheet -> the server answers { stale: true }.
   We show the loading animation ("Updating…"), ask the server to build a
   fresh copy for this user (syncCopy), then reload the page.
========================================================= */

var copyUpdating = null;

function runCopyUpdate() {
  if (copyUpdating) return copyUpdating;

  let tries = 0;
  try {
    tries = Number(sessionStorage.getItem("mc_sync_tries") || 0) + 1;
    sessionStorage.setItem("mc_sync_tries", String(tries));
  } catch (e) {}
  if (tries > 3) {                       /* never loop forever */
    try { sessionStorage.removeItem("mc_sync_tries"); } catch (e) {}
    hideLoading();
    alert("MasterCAL is still being updated. Please try again in a minute.");
    return null;
  }

  showLoading("Updating MasterCAL… this can take a few seconds.");
  copyUpdating = fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "syncCopy", args: [], token: getToken() }),
    redirect: "follow"
  })
    .then(function (res) { return res.json(); })
    .then(function (json) {
      if (!json || json.ok !== true) throw new Error((json && json.error) || "Update failed");
      location.reload();
    })
    .catch(function (e) {
      copyUpdating = null;
      hideLoading();
      alert("Could not update MasterCAL.\n\n" + e.message + "\n\nPlease try again.");
    });
  return copyUpdating;
}


/* =========================================================
   OFFLINE INDICATOR
========================================================= */

function updateOnlineStatus() {
  const bar = document.getElementById("offlineBar");
  if (!bar) return;
  if (navigator.onLine) bar.classList.remove("show");
  else bar.classList.add("show");
}

window.addEventListener("online", updateOnlineStatus);
window.addEventListener("offline", updateOnlineStatus);


/* =========================================================
   STATE
========================================================= */

let saveTimer = null;
let scheduleBusy = false;


/* =========================================================
   INIT
========================================================= */

document.addEventListener("DOMContentLoaded", init);

/* WARM-UP: Google's server goes to sleep when unused, and the first request after that is slow.
   A tiny request when the app opens, and when the person comes back to it after a few minutes,
   wakes it up in advance. It carries no data and no login token. */
var lastWarmAt = 0;
function warmServer() {
  const now = Date.now();
  if (now - lastWarmAt < 4 * 60 * 1000) return;
  lastWarmAt = now;
  try { fetch(API_URL, { method: "GET", mode: "no-cors", cache: "no-store" }).catch(function () {}); } catch (e) {}
}
warmServer();
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "visible") warmServer();
});

function init() {

  updateOnlineStatus();

  bindInputs();
  setupBulletPaymentButton();
  setupRentalScheduleToggle();
  setupTwScheduleToggle();
  setupBkScheduleToggle();
  setupTabs();
  ["facilityAmount", "insurance"].forEach(function (id) { mcMoney(document.getElementById(id)); });
  setupVal4W();
  setupCompare();
  setupProductCompare();
  setupBudget();
  setupSettlement();
  setupWhatsAppQuotes();
  setupFoldCards();
  vcSetupFold();

  /* Gate: log in before doing anything. */
  if (!getToken()) { showLogin(); return; }

  loadApp();
}

/* On a phone the result cards open folded, so the screen is not one long scroll; tapping a card's
   title opens / folds it. On a computer (or a wide screen) nothing changes.
   4W: Payment Detail (the Monthly Rental stays visible), Rental with Residual (Residual Rental visible), Charges Calculation
   (Total Charges visible), Compare & Settlement and Send quotation via WhatsApp.
   3W / BIKE: Valuation & Exposure (the MAKE / VEHICLE NO, or MAKE / MODEL / YEAR fields, CF Valuation and
   Max Facility Value; LTV folded), Payment Detail (Monthly Rental visible), Initial Charges (Total Charges visible) and
   Send quotation via WhatsApp. Market: the ikman.lk / riyasewana.com price boxes (vcSiteHtml, vcSetupFold)
   (their cards are built later, in build3W / buildBike). */
function mcFoldable() {
  return isPhone() || window.innerWidth <= 760;
}
function foldCard(card, kind) {
  const title = card && card.querySelector(".cardTitle, .waQuoteTitle");
  if (!title || card.classList.contains("mcFold")) return;
  card.classList.add("mcFold", "folded");
  if (kind) card.classList.add(kind);
  title.setAttribute("role", "button");
  title.setAttribute("tabindex", "0");
  title.setAttribute("aria-expanded", "false");
  const flip = function () {
    const folded = card.classList.toggle("folded");
    title.setAttribute("aria-expanded", folded ? "false" : "true");
  };
  title.addEventListener("click", flip);
  title.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flip(); }
  });
}
/* a folded card still shows the table row whose value cell id ends with idEnd (e.g. Max Facility Value) */
function foldKeepRow(card, idEnd) {
  const cell = card && card.querySelector('[id$="' + idEnd + '"]');
  const row = cell && cell.closest("tr");
  if (row) row.classList.add("foldKeep");
}
function setupFoldCards() {
  if (!mcFoldable()) return;
  [".paymentCard", ".residualCard", "#chargesSection", "#cmpSection"].forEach(function (sel) { foldCard(document.querySelector(sel)); });
  ["waq_vehicle", "waq_tw", "waq_bk"].forEach(function (id) {
    const box = document.getElementById(id);
    foldCard(box && box.closest(".waQuote"));
  });
}

function loadApp() {

  hideGate();
  showLoading("Loading…");

  /* One round trip: clear + dropdowns + outputs + schedule. */
  api("init")
    .then(function (result) {

      hideLoading();
      try { sessionStorage.removeItem("mc_sync_tries"); } catch (e) {}

      if (!result) return;

      if (result.dropdowns) {
        fillSelect("productType", result.dropdowns.productTypes || []);
        defaultProductType();
        fillSelect("stampDuty",
          (result.stampDuty || result.dropdowns.stampDuty) || []);
        RMV_TYPES = normalizeRmv(result.dropdowns.rmvTypes);
      }

      if (result.outputs) showOutputs(result.outputs);

      drawSchedule(result.schedule || []);
      hideRentalSchedule();
    })
    .catch(function (error) {
      hideLoading();
      if (error.access) { showGate(error.access); return; }
      console.error("OPEN ERROR:", error);
      hideRentalSchedule();
      alert("Could not load the calculator.\n\n" + error.message);
    });
}


/* =========================================================
   ACCESS GATE  (login / register / pending / blocked)
========================================================= */

function gateEl() { return document.getElementById("gate"); }
function gateBody() { return document.getElementById("gateBody"); }

function hideGate() { const g = gateEl(); if (g) g.style.display = "none"; }

function gateShow(html) {
  const g = gateEl(); if (!g) return;
  g.style.display = "flex";
  gateBody().innerHTML = html;
}

/* Enter in any field of the gate presses its main button. */
function gateEnter(fn) {
  gateBody().querySelectorAll("input").forEach(function (el) {
    el.addEventListener("keydown", function (ev) { if (ev.key === "Enter") fn(); });
  });
}

/* "Show password" tick: lets the user see what was typed (or what the phone autofilled). */
function showPassBox() {
  return '<label class="gateShowPass"><input type="checkbox" id="gateShowPass"> Show password</label>';
}
function wireShowPass() {
  const box = document.getElementById("gateShowPass");
  if (!box) return;
  box.addEventListener("change", function () {
    ["gatePass", "gatePass2"].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.type = box.checked ? "text" : "password";
    });
  });
}

/* -------- Login: username + password -------- */
function showLogin(msg) {
  gateShow(
    '<h2>Login</h2>' +
    '<p>Sign in with your WhatsApp number and password. Previously created usernames still work.</p>' +
    '<input id="gateUser" type="text" autocomplete="username" autocapitalize="none" placeholder="WhatsApp number (or previous username)" value="' + escapeHtml(getUsername()) + '">' +
    '<input id="gatePass" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Password">' +
    showPassBox() +
    '<button id="gateSend" class="gateBtn">Login</button>' +
    '<div id="gateErr" class="gateErr">' + escapeHtml(msg || "") + '</div>' +
    '<div class="gateOr"><span>New user?</span></div>' +
    '<button id="gateReg" class="gateBtnReg">📝 Register — create an account</button>' +
    '<button id="gateForgot" class="gateBtnLink">Forgot password?</button>');
  document.getElementById("gateSend").addEventListener("click", submitLogin);
  wireShowPass();
  document.getElementById("gateReg").addEventListener("click", showRegister);
  document.getElementById("gateForgot").addEventListener("click", showForgot);
  gateEnter(submitLogin);
  document.getElementById(getUsername() ? "gatePass" : "gateUser").focus();
}

function submitLogin() {
  const user = (document.getElementById("gateUser").value || "").trim().toLowerCase();
  const pass = document.getElementById("gatePass").value || "";
  const err  = document.getElementById("gateErr");
  const btn  = document.getElementById("gateSend");
  if (!user || !pass) { err.textContent = "Please enter your username and password."; return; }

  err.textContent = "";
  btn.disabled = true;
  btn.textContent = "Logging in…";
  lsSet("mastercal_username", user);

  api("login", [user, pass])
    .then(function (data) {
      if (data && data.token) { setToken(data.token); lsSet("mastercal_name", data.name || ""); lsSet("mastercal_phone", data.phone || ""); loadApp(); return; }
      showGate((data && data.status) || "PENDING");
    })
    .catch(function (e) {
      btn.disabled = false;
      btn.textContent = "Login";
      if (e.access === "BLOCKED") { showGate("BLOCKED"); return; }
      err.textContent = e.message || "Unable to sign in. Please try again.";
    });
}

/* -------- Registration: name + WhatsApp + e-mail + password --------
   The request waits for the admin's approval. Users from before passwords
   register here once with their same WhatsApp number. */
function showRegister() {
  gateShow(
    '<h2>Register</h2>' +
    '<p>Your WhatsApp number will be your username. Choose a password. ' +
    'Once an administrator approves your request, you can start using MasterCAL.</p>' +
    '<input id="gateName" type="text" autocomplete="name" placeholder="Your name">' +
    '<input id="gatePhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="WhatsApp number (e.g. 0771234567)">' +
    '<input id="gateEmail" type="email" inputmode="email" autocomplete="email" placeholder="Your email address">' +
    '<input id="gatePass" type="password" autocomplete="new-password" placeholder="Password (minimum 6 characters)">' +
    '<input id="gatePass2" type="password" autocomplete="new-password" placeholder="Password again">' +
    showPassBox() +
    '<button id="gateSend" class="gateBtn">Register</button>' +
    '<div id="gateErr" class="gateErr"></div>' +
    '<button id="gateBack" class="gateBtnLink">Back to login</button>');
  document.getElementById("gateSend").addEventListener("click", submitRegister);
  wireShowPass();
  document.getElementById("gateBack").addEventListener("click", function () { showLogin(); });
  gateEnter(submitRegister);
}

function submitRegister() {
  const name  = (document.getElementById("gateName").value || "").trim();
  const phone = (document.getElementById("gatePhone").value || "").trim();
  const email = (document.getElementById("gateEmail").value || "").trim();
  const pass  = document.getElementById("gatePass").value || "";
  const pass2 = document.getElementById("gatePass2").value || "";
  const err   = document.getElementById("gateErr");
  const btn   = document.getElementById("gateSend");

  if (!name)  { err.textContent = "Please enter your name."; return; }
  if (phone.replace(/[^\d]/g, "").length < 9) { err.textContent = "Please enter a valid WhatsApp number."; return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err.textContent = "Please enter a valid email address."; return; }
  if (pass.length < 6) { err.textContent = "Password must be at least 6 characters."; return; }
  if (pass !== pass2) { err.textContent = "The passwords do not match."; return; }

  err.textContent = "";
  btn.disabled = true;
  btn.textContent = "Sending…";

  api("register", [phone, name, email, phone, pass])
    .then(function (data) {
      lsSet("mastercal_username", data && data.username || phone);
      showGate("PENDING");
    })
    .catch(function (e) {
      btn.disabled = false;
      btn.textContent = "Register";
      if (e.access === "BLOCKED") { showGate("BLOCKED"); return; }
      err.textContent = e.message || "Unable to send your request. Please try again.";
    });
}

/* -------- Forgot password: WhatsApp number + new password --------
   The new password starts working only after an administrator approves the
   request (Standalone app, Admin tab). Until then the old password still works. */
function showForgot() {
  gateShow(
    '<h2>Forgot password</h2>' +
    '<p>Enter your WhatsApp number and choose a new password. ' +
    'The new password works after an administrator approves the request.</p>' +
    '<input id="gatePhone" type="tel" inputmode="tel" autocomplete="username" placeholder="WhatsApp number (e.g. 0771234567)">' +
    '<input id="gatePass" type="password" autocomplete="new-password" placeholder="New password (minimum 6 characters)">' +
    '<input id="gatePass2" type="password" autocomplete="new-password" placeholder="New password again">' +
    showPassBox() +
    '<button id="gateSend" class="gateBtn">Send request</button>' +
    '<div id="gateErr" class="gateErr"></div>' +
    '<button id="gateBack" class="gateBtnLink">Back to login</button>');
  document.getElementById("gateSend").addEventListener("click", submitForgot);
  wireShowPass();
  document.getElementById("gateBack").addEventListener("click", function () { showLogin(); });
  gateEnter(submitForgot);
  document.getElementById("gatePhone").focus();
}

function submitForgot() {
  const phone = (document.getElementById("gatePhone").value || "").trim();
  const pass  = document.getElementById("gatePass").value || "";
  const pass2 = document.getElementById("gatePass2").value || "";
  const err   = document.getElementById("gateErr");
  const btn   = document.getElementById("gateSend");
  if (phone.replace(/[^\d]/g, "").length < 9) { err.textContent = "Please enter a valid WhatsApp number."; return; }
  if (pass.length < 6) { err.textContent = "Password must be at least 6 characters."; return; }
  if (pass !== pass2) { err.textContent = "The passwords do not match."; return; }

  err.textContent = "";
  btn.disabled = true;
  btn.textContent = "Sending…";
  api("resetRequest", [phone, pass])
    .then(function () {
      gateShow(
        '<h2>Request sent ⏳</h2>' +
        '<p>If this number has a MasterCAL account, the administrator will check the request. ' +
        'Once it is approved, sign in with your new password. Until then your old password still works.</p>' +
        '<div class="gateMuted">' + escapeHtml(phone) + '</div>' +
        '<button id="gateRetry" class="gateBtn">Back to login</button>');
      document.getElementById("gateRetry").addEventListener("click", function () { showLogin(); });
    })
    .catch(function (e) {
      btn.disabled = false;
      btn.textContent = "Send request";
      err.textContent = e.message || "Unable to send your request. Please try again.";
    });
}

function showGate(status) {
  if (status === "LOGIN") { setToken(""); showLogin("Your session has ended. Please sign in again."); return; }

  if (status === "BLOCKED") {
    setToken("");
    gateShow(
      '<h2>Access Denied</h2>' +
      '<p>Your access has been blocked. Please contact the administrator.</p>' +
      '<div class="gateMuted">' + escapeHtml(getUsername()) + '</div>' +
      '<button id="gateBack" class="gateBtnLink">Back to login</button>');
    document.getElementById("gateBack").addEventListener("click", function () { showLogin(); });
    return;
  }

  /* PENDING (default) */
  setToken("");
  gateShow(
    '<h2>Approval Pending ⏳</h2>' +
    '<p>Your request has been sent to the administrator for approval.<br>' +
    'You can sign in once it is approved.</p>' +
    '<div class="gateMuted">' + escapeHtml(getUsername()) + '</div>' +
    '<button id="gateRetry" class="gateBtn">Login</button>');
  document.getElementById("gateRetry").addEventListener("click", function () { showLogin(); });
}


/* =========================================================
   BULLET PAYMENT OPTION BUTTON
========================================================= */

function setupBulletPaymentButton() {

  /* The button lives beneath Facility Details; its schedule expands within that card. */
  const button = document.getElementById("addBulletPaymentButton");
  if (!button) return;

  /* Clone to drop any old listeners, then bind fresh. */
  const nb = button.cloneNode(true);
  button.parentNode.replaceChild(nb, button);

  nb.addEventListener("click", function () {
    const card = document.getElementById("scheduleCard");
    if (!card) return;
    const hidden = window.getComputedStyle(card).display === "none";
    if (hidden) showScheduleCard();
    else hideScheduleCard();
    /* Clear the bullet schedule (FROM & AMOUNT) on every manual toggle. */
    clearScheduleUI();
  });

  hideScheduleCard();
}


function showScheduleCard() {

  const card = document.getElementById("scheduleCard");
  const main = document.querySelector(".main");
  const button = document.getElementById("addBulletPaymentButton");
  if (!card || !main) return;

  card.style.display = "";
  var info = document.getElementById("capitalRecoverInfo");
  if (info) info.style.display = "grid";
  main.classList.remove("schedule-hidden");
  if (button) button.textContent = "HIDE BULLET PAYMENT";

  const body = document.getElementById("scheduleBody");
  if (body && body.children.length === 0) drawSchedule([]);
}


function hideScheduleCard() {

  const card = document.getElementById("scheduleCard");
  const main = document.querySelector(".main");
  const button = document.getElementById("addBulletPaymentButton");
  if (!card || !main) return;

  card.style.display = "none";
  var info = document.getElementById("capitalRecoverInfo");
  if (info) info.style.display = "none";
  main.classList.add("schedule-hidden");
  if (button) button.textContent = "ADD BULLET PAYMENT";
}


/* =========================================================
   INPUTS
========================================================= */

function bindInputs() {

  const ids = ["facilityAmount", "bic", "insurance", "stampDuty", "irr", "period"];

  ids.forEach(function (id) {
    const element = document.getElementById(id);
    if (!element) return;

    element.addEventListener("input", function () {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(saveInputs, 150);
    });

    element.addEventListener("change", function () {
      clearTimeout(saveTimer);
      saveInputs();
    });
  });

  const product = document.getElementById("productType");
  if (product) {
    product.addEventListener("change", function () {
      saveProductType(this.value);
    });
  }

  const scheduleType = document.getElementById("scheduleType");
  if (scheduleType) {
    scheduleType.addEventListener("change", function () {
      saveScheduleType(this.value);
    });
  }
}


function collectInputData() {
  return {
    productType:    value("productType"),
    facilityAmount: value("facilityAmount"),
    bic:            value("bic"),
    insurance:      value("insurance"),
    stampDuty:      value("stampDuty"),
    irr:            value("irr"),
    period:         value("period"),
    scheduleType:   value("scheduleType"),
    /* Valuation & Exposure (Standalone 4W): CALCULATOR_TEMPLATE D3 / D4; undefined elsewhere (not sent) */
    valuation:      document.getElementById("cfValuation") ? value("cfValuation") : undefined
  };
}

/* =========================================================
   4W VALUATION & EXPOSURE (Standalone app, owner): CF VALUATION (D3), MAXIMUM EXPOSURE % (D4) and the
   MAXIMUM FACILITY VALUE (E4) at the top of Facility Details. Their labels come from the sheet: the CF VALUATION
   label is CALCULATOR_TEMPLATE A3 ("CF VALUATION MUST BE …" when the facility is above the maximum) and the
   FACILITY AMOUNT label is A5 ("FACILITY AMOUNT ( EXPOSURE - x% )").
========================================================= */
function setupVal4W() {
  const pt = document.getElementById("productType");
  const after = pt && pt.closest(".field");
  if (!MC_STANDALONE || !after || document.getElementById("cfValuation")) return;
  /* folded as VALUATION (owner); the heading shows the maximum facility value */
  const html = '<details class="v4wFold" id="v4wFold"><summary><span>VALUATION</span><b id="v4wSum"></b></summary>' +
    '<div class="field v4w"><label id="lblCfValuation">CF VALUATION</label><input id="cfValuation" type="text" inputmode="decimal"></div>' +
    '<div class="field v4w"><label id="lblMaxExposure">MAXXIMUM EXPOSURE ( % )</label><input id="maxExposure" type="text" readonly tabindex="-1" class="tw-readonly" title="From the product type"></div>' +
    '<div class="field v4w"><label id="lblMaxFacility">MAXXIMUM FACILITY VALUE</label><input id="maxFacility" type="text" readonly tabindex="-1" class="tw-readonly"></div></details>';
  after.insertAdjacentHTML("afterend", html);
  mcMoney(document.getElementById("cfValuation"));
  mcMoney(document.getElementById("maxFacility"));
  ["cfValuation"].forEach(function (id) {
    const el = document.getElementById(id);
    el.addEventListener("input", function () { clearTimeout(saveTimer); saveTimer = setTimeout(saveInputs, 150); });
    el.addEventListener("change", function () { clearTimeout(saveTimer); saveInputs(); });
  });
  /* folding VALUATION clears it (owner): the three boxes go blank and the calculation runs without a valuation */
  document.getElementById("v4wFold").addEventListener("toggle", function () {
    if (this.open) { showVal4W(v4wLast); return; }   /* the product's maximum exposure shows at once */
    const had = value("cfValuation");
    ["cfValuation", "maxExposure", "maxFacility"].forEach(function (id) { document.getElementById(id).value = ""; });
    document.getElementById("v4wSum").textContent = "";
    this.classList.remove("over");
    if (had) { clearTimeout(saveTimer); saveInputs(); }
  });
}
var v4wLast = null;
function showVal4W(o) {
  if (!o || !document.getElementById("cfValuation")) return;
  v4wLast = o;
  const ok = function (v) { return v != null && String(v).trim() !== "" && !isSheetError(v); };
  const set = function (id, v) { const el = document.getElementById(id); if (el && ok(v)) lblSet(el, v); };
  set("lblCfValuation", o.valLabel);
  set("lblMaxExposure", o.maxExpLabel);
  set("lblMaxFacility", o.maxFacLabel);
  /* MAXIMUM EXPOSURE comes from the product type (owner); blank while VALUATION is folded */
  const fold0 = document.getElementById("v4wFold"), mx = document.getElementById("maxExposure");
  if (mx) mx.value = fold0 && fold0.open && ok(o.prodMaxExp) ? String(o.prodMaxExp).trim() : "";
  const mf = document.getElementById("maxFacility");
  const n = qNum(o.maxFacility);
  if (mf) mf.value = n ? String(n) : "";
  /* above the maximum: the CF VALUATION and FACILITY AMOUNT labels in red (like 3W / BIKE) */
  const fa = qNum(value("facilityAmount")), over = !!(fa && n && fa > n);
  ["lblCfValuation", "lblFacilityAmount"].forEach(function (id) { const l = document.getElementById(id); if (l) l.classList.toggle("ltvOverLbl", over); });
  const sum = document.getElementById("v4wSum"), fold = document.getElementById("v4wFold");
  if (sum) sum.textContent = n ? "Max facility " + mcFmtMoney(n) : "";
  if (fold) fold.classList.toggle("over", over);
}


/* =========================================================
   SAVE NORMAL INPUTS
========================================================= */

/* SPEED: live calculation rules
   - only ONE calcInputs request runs at a time; edits made meanwhile are
     sent afterwards as a single request with the newest values
   - an identical request (same inputs, same schedule state) is never repeated
     (typing pause + blur/Enter used to send the same values twice)
   - when the rental schedule is open, it comes back in the SAME response */
var calcInFlight = false;
var calcDirty    = false;
var calcLastKey  = "";
var calcSent     = null;   /* { productType, scheduleType } the server holds after the last calculation (null = unknown) */
var calcEpoch    = 0;      /* bumped whenever another action may have changed them */
/* Remembered answers: the same inputs + same sheet state give the same answer, so no request is needed.
   Emptied whenever a sheet-changing action runs or an error happens. */
var calcCache    = {};
var calcCacheN   = 0;

function saveInputs() {

  const data = collectInputData();
  const withSchedule = isRentalScheduleVisible();
  const key = JSON.stringify(data) + "|" + withSchedule;

  if (calcInFlight) { calcDirty = true; return; }
  if (key === calcLastKey) return;

  const hit = calcCache[key];
  if (hit) {                                   /* answered instantly, no request */
    calcLastKey = key;
    if (hit.outputs) showOutputs(hit.outputs);
    if (withSchedule && isRentalScheduleVisible()) {
      if (hit.rentalSchedule) renderRentalSchedule(hit.rentalSchedule, Number(value("period")) || 0);
      else loadRentalSchedule();
    }
    return;
  }

  calcInFlight = true;
  calcLastKey = key;
  data.withSchedule = withSchedule;

  /* Product type and schedule type are the same as in the last calculation: tell the server, so it
     does not write them again (less sheet work). They are still sent, so an older server works as before. */
  const same = [];
  if (calcSent && calcSent.productType === data.productType) same.push("productType");
  if (calcSent && calcSent.scheduleType === data.scheduleType) same.push("scheduleType");
  if (same.length) data.same = same;
  const sent = { productType: data.productType, scheduleType: data.scheduleType };
  const epoch = calcEpoch;

  /* calcInputs = lighter/faster (returns only outputs). */
  api("calcInputs", [data])
    .then(function (result) {
      if (!result) return;
      if (epoch === calcEpoch) {                  /* nothing else touched the sheet meanwhile */
        calcSent = sent;
        if (result.outputs && (!withSchedule || result.rentalSchedule)) {
          if (calcCacheN >= 40) { calcCache = {}; calcCacheN = 0; }
          calcCache[key] = result; calcCacheN++;
        }
      }
      if (result.outputs) showOutputs(result.outputs);
      if (withSchedule && isRentalScheduleVisible()) {
        if (result.rentalSchedule) renderRentalSchedule(result.rentalSchedule, Number(value("period")) || 0);
        else loadRentalSchedule();            /* older backend: separate request */
      }
    })
    .catch(function (error) {
      calcLastKey = "";                       /* allow a retry with the same values */
      calcSent = null; calcEpoch++;           /* unknown what the server holds now: write everything next time */
      calcCache = {}; calcCacheN = 0;
      console.error("SAVE INPUTS ERROR:", error);
    })
    .then(function () {
      calcInFlight = false;
      if (calcDirty) { calcDirty = false; saveInputs(); }
    });
}


/* =========================================================
   PRODUCT TYPE
========================================================= */

function saveProductType(productType) {

  const el = document.getElementById("productType");
  if (el) el.disabled = true;

  api("saveProductType", [String(productType)])
    .then(function (result) {
      if (!result) return;
      /* options first, results second: showOutputs() disables + blanks the boxes whose
         switch is NO, which must happen AFTER the stamp-duty list is rebuilt */
      if (result.stampDuty) fillSelect("stampDuty", result.stampDuty);
      if (result.outputs) showOutputs(result.outputs);
      drawSchedule(result.schedule || []);
      if (isRentalScheduleVisible()) loadRentalSchedule();
      if (el) el.disabled = false;
    })
    .catch(function (error) {
      console.error("PRODUCT TYPE ERROR:", error);
      alert("Product Type could not be changed.\n\n" + error.message);
      if (el) el.disabled = false;
    });
}


/* =========================================================
   SCHEDULE TYPE
   (Server saves F1 through saveInputs, same as original.)
========================================================= */

function saveScheduleType(scheduleType) {

  const select = document.getElementById("scheduleType");
  if (select) select.disabled = true;

  applyScheduleMode();       /* instant show/hide of the TO column */
  clearTimeout(saveTimer);   /* cancel any pending input save */

  /* The existing saveScheduleType action sets the type AND clears the
     bullet schedule (FROM & AMOUNT) in one call — no backend redeploy
     needed. Facility inputs are already saved from their own edits. */
  api("saveScheduleType", [scheduleType])
    .then(function (result) {
      if (result) {
        if (result.outputs) showOutputs(result.outputs);
        drawSchedule(result.schedule || []);
      }
      if (isRentalScheduleVisible()) loadRentalSchedule();
      if (select) select.disabled = false;
    })
    .catch(function (error) {
      console.error("SCHEDULE TYPE ERROR:", error);
      alert("Schedule Type could not be changed.\n\n" + error.message);
      if (select) select.disabled = false;
    });
}


/* =========================================================
   DROPDOWNS
========================================================= */

/* 4W opens on HIRE PURCHASE (owner decision 2026-12-06). The load clears the sheet's product cell,
   so the choice is also saved (saveProductType), which rebuilds the stamp-duty list for it. */
function defaultProductType() {
  const sel = document.getElementById("productType");
  if (!sel) return;
  const hp = Array.prototype.slice.call(sel.options).filter(function (o) { return /^\s*hire\s*purchase\s*$/i.test(o.value); })[0];
  if (!hp) return;
  sel.value = hp.value;
  saveProductType(hp.value);
}

function fillSelect(id, list) {

  const select = document.getElementById(id);
  if (!select) return;

  const previous = select.value;

  select.innerHTML = "";

  (list || []).forEach(function (item) {
    const option = document.createElement("option");
    option.value = item;
    option.textContent = item;
    select.appendChild(option);
  });

  /* Preserve current selection if still present. */
  if (previous) {
    const match = Array.prototype.slice.call(select.options)
      .some(function (o) { return o.value === previous; });
    if (match) select.value = previous;
  }
}


/* =========================================================
   OUTPUTS
========================================================= */

function showOutputs(result) {

  if (!result) return;

  text("monthlyRental",      result.monthlyRental);
  text("totalInterest",      result.totalInterest);
  text("totalPaid",          result.totalPaid);
  text("lastMonthRental",    result.lastMonthRental);
  text("bulkAmount",         result.bulkAmount);
  text("lastMonthInterest",  result.lastMonthInterest);
  text("lastMonthTotalPaid", result.lastMonthTotalPaid);
  text("rate100",            result.rate100);
  text("capitalRecoverFirstRental", result.capitalRecoverFirstRental);
  var capitalRecoverValue = document.getElementById("capitalRecoverFirstRental");
  if (capitalRecoverValue) {
    var recoverPercent = parseFloat(String(result.capitalRecoverFirstRental == null ? "" : result.capitalRecoverFirstRental).replace(/,/g, ""));
    capitalRecoverValue.classList.toggle("below-threshold", isFinite(recoverPercent) && recoverPercent < 25);
  }

  if (result.labels) applyLabels(result.labels);
  showVal4W(result);
  if (result.capAmounts) applyCapAmounts(result.capAmounts);
  if (result.charges) renderCharges(result.charges);
  if (result.enabled) applyEnabled(result.enabled);
  /* the residual schedule uses the card's figures: draw it again with the new ones */
  const rsSel = document.getElementById("rsMode");
  if (rsSel && rsSel.value === "residual" && rsLast.rows) rsRender();
  applyExpress(result.express);
  cmpFollow();
  ecFollow(result);
  stFollow();
  pcFollow();
}


/* Facility Details labels:   <sheet label>  +  <capitalized amount>
     BIC          ->  A6  +  E6      e.g. "ONLY CAPITALIZED 1% AS BIC  +  35,000"
     INSURANCE    ->  A7  +  E7      e.g. "INSURANCE CAN NOT CAPITALIZED  +  0"
     STAMP DUTY   ->  A8  +  E8      e.g. "STAMP DUTY CAN NOT CAPITALIZED  +  0"
   amounts = [E6, E7, E8] as the sheet displays them.
   IDEMPOTENT: always rebuilt from the clean label text (never stacks "+ …").
   CAP_SHOW_ZERO = true  -> the "+ value" is shown even when the sheet gives 0
                   false -> it is hidden while the amount is 0 */
var CAP_SHOW_ZERO = true;

var lastCapAmounts = null;   /* [BIC, insurance, stamp duty] capitalized amounts, for the quotation */

function applyCapAmounts(amounts) {
  if (!amounts) return;
  lastCapAmounts = amounts;
  var map = { lblBic: amounts[0], lblInsurance: amounts[1], lblStampDuty: amounts[2] };
  Object.keys(map).forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;

    /* Clean base label: the one stored by applyLabels; otherwise strip any
       "  +  <number>" / "  -  <number>" suffixes that were appended before. */
    var base = el.dataset.baseLabel;
    if (base == null) {
      base = el.textContent.replace(/(\s+[-+]\s+[\d.,]+)+\s*$/, "");
      el.dataset.baseLabel = base;
    }
    base = String(base).trim();

    var v = map[id];
    var show = isAmount(v) && (CAP_SHOW_ZERO || nonZeroAmt(v));
    lblSet(el, show ? (base + "  +  " + String(v).trim()) : base);
  });
}

/* True when a display string is a number (zero included, sheet errors excluded). */
function isAmount(v) {
  if (v == null) return false;
  var s = String(v).trim();
  if (s === "" || isSheetError(s)) return false;
  return !isNaN(parseFloat(s.replace(/,/g, "")));
}

/* True when a display string is a number other than zero (ignores commas). */
function nonZeroAmt(v) {
  if (!isAmount(v)) return false;
  return parseFloat(String(v).trim().replace(/,/g, "")) !== 0;
}


/* Enable/disable BIC, INSURANCE, STAMP DUTY inputs based on the
   sheet flags Q6:Q8 (backend returns { bic, insurance, stampDuty }).
   A "NO" flag disables the field; anything else keeps it editable.
   A disabled field must show BLANK (its value is cleared).
   FACILITY AMOUNT, IRR and PERIOD are never affected here. */
function applyEnabled(flags) {
  if (!flags) return;
  var map = { bic: flags.bic, insurance: flags.insurance, stampDuty: flags.stampDuty };
  Object.keys(map).forEach(function (id) {
    var el = document.getElementById(id);
    if (!el) return;
    var on = (map[id] !== false);   /* default enabled */
    el.disabled = !on;
    el.classList.toggle("is-disabled", !on);
    if (!on) el.value = "";         /* disabled -> value must be blank */
  });
}


/* Express rule: when the sheet's N1 = "Express", PERIOD is locked at 12.
   Otherwise PERIOD is a normal editable field. */
function applyExpress(express) {
  var p = document.getElementById("period");
  if (p) {
    if (express) {
      p.value = "12";
      p.disabled = true;
      p.classList.add("is-disabled");
    } else {
      p.disabled = false;
      p.classList.remove("is-disabled");
    }
  }

  /* Express facilities cannot have bullet payments: the ADD BULLET PAYMENT button is
     disabled and an open bullet-payment card is closed (the server already cleared its rows
     when the product changed, and refuses any bullet edit for Express). */
  var b = document.getElementById("addBulletPaymentButton");
  if (b) {
    b.disabled = !!express;
    b.classList.toggle("is-disabled", !!express);
    if (express) b.title = "Bullet payments are not available for Express facilities";
    else b.removeAttribute("title");
  }
  if (express) hideScheduleCard();
}


/* Charges breakdown from J1:L14 (rows: [J label, K sub, L amount]). */
/* Two RMV option lists: normal (J13 <- B2:B6), other (J14 <- E:E). */
var RMV_TYPES = { normal: [], other: [] };

/* Accept either the NEW backend shape { normal:[], other:[] } or the OLD
   single array (in case the backend hasn't been redeployed yet) — an array
   is used for BOTH dropdowns so they never silently disappear. */
function normalizeRmv(rmv) {
  if (!rmv) return { normal: [], other: [] };
  if (Array.isArray(rmv)) return { normal: rmv, other: rmv };
  return { normal: rmv.normal || [], other: rmv.other || [] };
}
/* grid index -> sheet cell for the editable RMV-type dropdowns */
const RMV_CELLS = { 12: "J13", 13: "J14" };   /* J13 + J14 */
const HIDE_ROW_INDEX = 2;   /* grid index 2  = sheet row 3  = J3 (hidden) */

function renderCharges(grid) {
  if (!Array.isArray(grid) || !grid.length) return;

  /* Total = L1 (row 1, col 3). */
  text("chargesTotal", (grid[0] && grid[0][2]) ? grid[0][2] : "0.00");

  const body = document.getElementById("chargesBody");
  if (!body) return;
  body.innerHTML = "";

  /* Line items: rows 3..14 (index 2..13). */
  for (let i = 2; i < grid.length; i++) {
    if (i === HIDE_ROW_INDEX) continue;   /* J3 — hidden per request */
    const row = grid[i] || [];
    let label = String(row[0] == null ? "" : row[0]).trim();
    const sub = String(row[1] == null ? "" : row[1]).trim();
    const amount = String(row[2] == null ? "" : row[2]).trim();

    if (label === "" && amount === "") continue;      /* skip empty rows */

    /* Hide these subtotal/header rows from the card. */
    const norm = label.replace(/\s+/g, " ").toUpperCase();
    if (!RMV_CELLS[i] &&
        (norm === "DOCUMENTATION CHARGES WITH STAMP DUTY" || norm === "RMV CHARGES")) {
      continue;
    }

    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const td2 = document.createElement("td");
    if (ADDL_RE.test(norm)) td2.appendChild(addlChargeInput(amount));   /* typed by the user */
    else td2.textContent = amount;

    /* J13 uses the "normal" list (B2:B6); J14 uses the "other" list (E:E). */
    var rmvList = RMV_CELLS[i]
      ? (i === 12 ? (RMV_TYPES.normal || []) : (RMV_TYPES.other || []))
      : null;

    if (rmvList && rmvList.length) {
      /* RMV type = editable dropdown (J13 / J14). */
      const cell = RMV_CELLS[i];
      const sel = document.createElement("select");
      sel.className = "chargesSelect";
      rmvList.forEach(function (opt) {
        const o = document.createElement("option");
        o.value = opt; o.textContent = opt;
        sel.appendChild(o);
      });
      /* keep the current sheet value selectable even if it's not in the list */
      const cur = String(row[0] || "");
      if (cur !== "" && rmvList.indexOf(cur) === -1) {
        const o0 = document.createElement("option");
        o0.value = cur; o0.textContent = cur;
        sel.insertBefore(o0, sel.firstChild);
      }
      sel.value = cur;
      sel.addEventListener("change", function () { setRmvTypeUI(this.value, cell); });
      td1.appendChild(sel);
    } else {
      if (sub !== "") label += "  (" + sub + ")";      /* e.g. CRIB SCORE (3.00) */
      td1.textContent = label;
    }

    tr.appendChild(td1);
    tr.appendChild(td2);
    body.appendChild(tr);
  }
}

/* ADDITIONAL SERVICE CHARGES: the user types the amount. One input is reused
   across re-renders so typing / focus is never lost. Empty until a value is typed. */
const ADDL_RE = /ADDITIONAL SERVICE CHARGE/;
var addlInput = null;

function addlChargeInput(amount) {
  if (!addlInput) {
    addlInput = document.createElement("input");
    addlInput.type = "text";
    addlInput.inputMode = "decimal";
    addlInput.className = "chargesInput";
    addlInput.placeholder = "Amount";
    mcMoney(addlInput);
    addlInput.setAttribute("aria-label", "Additional service charges");
    addlInput.addEventListener("change", function () { setAdditionalChargeUI(this.value); });
    addlInput.addEventListener("keydown", function (ev) { if (ev.key === "Enter") this.blur(); });
  }
  if (document.activeElement !== addlInput) {
    const n = Number(String(amount).replace(/,/g, ""));
    addlInput.value = (amount === "" || !n) ? "" : amount;
  }
  return addlInput;
}

function setAdditionalChargeUI(value) {
  const v = String(value).replace(/,/g, "").trim();
  if (v !== "" && !(Number(v) >= 0)) { alert("Please enter a valid amount."); return; }
  api("setAdditionalCharge", [v])
    .then(function (r) { if (r && r.outputs) showOutputs(r.outputs); })
    .catch(function (e) {
      console.error("ADDITIONAL CHARGE ERROR:", e);
      alert("Additional service charges could not be saved.\n\n" + e.message);
    });
}

function setRmvTypeUI(value, cell) {
  api("setRmvType", [value, cell])
    .then(function (r) { if (r && r.outputs) showOutputs(r.outputs); })
    .catch(function (e) {
      console.error("RMV ERROR:", e);
      alert("RMV type could not be saved.\n\n" + e.message);
    });
}


/* Dynamic field labels from the sheet (A5:A10). */
function applyLabels(labels) {
  const ids = [
    "lblFacilityAmount", /* A5 */
    "lblBic",            /* A6 */
    "lblInsurance",      /* A7 */
    "lblStampDuty",      /* A8 */
    "lblIrr",            /* A9 */
    "lblPeriod"          /* A10 */
  ];
  ids.forEach(function (id, i) {
    const el = document.getElementById(id);
    const val = labels[i];
    /* Skip empty or sheet-error values -> keep the default label. */
    if (el && val != null && String(val).trim() !== "" && !isSheetError(val)) {
      lblSet(el, val);
      el.dataset.baseLabel = String(val).trim();   /* clean base for applyCapAmounts */
    }
  });
}

/* 4W labels (owner): the information part of a label — "( EXPOSURE - 93.02% )", "MUST BE 5,715,000.00",
   "( WITHOUT BIC - 15.00% )", "+ 1,234.00" — in small light-red letters after the label itself. */
function lblSet(el, txt) {
  txt = String(txt == null ? "" : txt).trim();
  const m = /^(.*?\S)\s+(\(.*\)|MUST BE .*|\+\s+\S.*)$/i.exec(txt);
  if (!m || /^\(\s*%\s*\)$/.test(m[2])) { el.textContent = txt; return; }   /* "( % )" is a unit, not information */
  el.innerHTML = escapeHtml(m[1]) + ' <small class="lblInfo">' + escapeHtml(m[2]) + '</small>';
}

function isSheetError(s) {
  return /^#(N\/A|REF!|DIV\/0!|VALUE!|NUM!|NAME\?|NULL!|ERROR!|CYCLE!)/i
    .test(String(s).trim());
}


/* =========================================================
   DRAW BULLET SCHEDULE
========================================================= */

function drawSchedule(rows) {

  const body = document.getElementById("scheduleBody");
  if (!body) return;

  body.innerHTML = "";

  const data = rows || [];

  let lastUsed = -1;

  data.forEach(function (row, index) {
    const from = String(row.from || "").trim();
    const amount = String(row.amount || "").trim();
    if (from !== "" || amount !== "") lastUsed = index;
  });

  let displayCount = lastUsed < 0 ? 1 : lastUsed + 2;
  displayCount = Math.min(displayCount, 12);

  for (let i = 0; i < displayCount; i++) {

    const row = data[i] || { from: "", to: "", amount: "" };

    const hasData =
      String(row.from || "").trim() !== "" ||
      String(row.amount || "").trim() !== "";

    body.insertAdjacentHTML("beforeend", createScheduleRow(i, row, hasData));
  }

  body.querySelectorAll("tr[data-index]").forEach(function (row) {
    bindScheduleRowEvents(row);
  });

  applyScheduleMode();
  refreshMonthlyTitle();
}


/* Heading swaps to "MONTHLY RENTAL WITH BULLET" whenever any bullet-payment
   row has a value (FROM or AMOUNT); otherwise it stays "Monthly Rental".
   CSS uppercases it. Call this after any schedule change. */
function refreshMonthlyTitle() {
  var title = document.getElementById("monthlyRentalTitle");
  if (!title) return;
  var filled = false;
  var inputs = document.querySelectorAll(
    '#scheduleBody input[data-type="from"], #scheduleBody input[data-type="amount"]');
  inputs.forEach(function (el) {
    if (String(el.value == null ? "" : el.value).trim() !== "") filled = true;
  });
  title.textContent = filled ? "Monthly Rental with Bullet" : "Monthly Rental";
}


/* =========================================================
   SCHEDULE MODE — show the "TO" column only for
   SLABBED SCHEDULE; hide it for MANUAL SCHEDULE.
========================================================= */

function applyScheduleMode() {
  const table = document.getElementById("scheduleTable");
  if (!table) return;
  const type = String(value("scheduleType") || "").toUpperCase();
  const isSlabbed = type.indexOf("SLAB") !== -1;
  table.classList.toggle("hide-to", !isSlabbed);
}


function createScheduleRow(index, row, hasData) {

  const buttonText = hasData ? "DELETE" : "ADD";
  const buttonClass = hasData ? "scheduleAction delete" : "scheduleAction";
  const action = hasData
    ? "deleteScheduleRowUI(" + index + ")"
    : "addScheduleRowUI(" + index + ")";

  return `
    <tr data-index="${index}">
      <td>
        <input type="number" inputmode="numeric"
          id="scheduleFrom_${index}"
          value="${escapeHtml(row.from)}"
          data-index="${index}" data-type="from">
      </td>
      <td>
        <input type="text" value="${escapeHtml(row.to)}" readonly>
      </td>
      <td>
        <div class="scheduleAmountCell">
          <input type="number" inputmode="decimal"
            id="scheduleAmount_${index}"
            value="${escapeHtml(row.amount)}"
            data-index="${index}" data-type="amount">
          <button type="button" class="${buttonClass}" onclick="${action}">
            ${buttonText}
          </button>
        </div>
      </td>
    </tr>
  `;
}


function bindScheduleRowEvents(row) {

  if (!row) return;
  mcMoney(row.querySelector('input[data-type="amount"]'));

  const fromInput = row.querySelector('input[data-type="from"]');
  if (fromInput) {
    fromInput.addEventListener("blur", function () {
      updateFrom(Number(this.dataset.index), this.value);
    });
    fromInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        updateFrom(Number(this.dataset.index), this.value);
      }
    });
  }

  const amountInput = row.querySelector('input[data-type="amount"]');
  if (amountInput) {
    amountInput.addEventListener("blur", function () {
      updateAmount(Number(this.dataset.index), this.value);
    });
    amountInput.addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        updateAmount(Number(this.dataset.index), this.value);
      }
    });
  }
}


/* =========================================================
   ADD BULLET ROW
========================================================= */

function addScheduleRowUI(index) {

  if (scheduleBusy) return;

  const row = document.querySelector('#scheduleBody tr[data-index="' + index + '"]');
  if (!row) return;

  const fromInput = row.querySelector('input[data-type="from"]');
  const amountInput = row.querySelector('input[data-type="amount"]');
  if (!fromInput || !amountInput) return;

  const fromValue = fromInput.value;
  const amountValue = amountInput.value;

  if (fromValue === "" && amountValue === "") {
    fromInput.focus();
    return;
  }
  if (!bulletFromOk(fromValue, fromInput)) return;

  scheduleBusy = true;

  api("addScheduleRow", [Number(index), fromValue, amountValue])
    .then(function (result) {

      scheduleBusy = false;
      if (!result) return;

      fromInput.value = fromValue;
      amountInput.value = amountValue;

      if (result.to && result.to[index] !== undefined) {
        const toInput = row.querySelector("td:nth-child(2) input");
        if (toInput) toInput.value = result.to[index] || "";
      }

      if (result.monthlyRental !== undefined) {
        text("monthlyRental", result.monthlyRental);
      }
      if (result.outputs) showOutputs(result.outputs);

      const button = row.querySelector(".scheduleAction");
      if (button) {
        button.textContent = "DELETE";
        button.classList.add("delete");
        button.onclick = function () { deleteScheduleRowUI(Number(index)); };
      }

      addNextEmptyScheduleRow(Number(index));
      refreshMonthlyTitle();
    })
    .catch(function (error) {
      scheduleBusy = false;
      console.error("ADD ERROR:", error);
      alert("Bullet Payment could not be saved.\n\n" + error.message);
    });
}


function addNextEmptyScheduleRow(index) {

  const body = document.getElementById("scheduleBody");
  if (!body) return;

  const nextIndex = Number(index) + 1;
  if (nextIndex >= 12) return;

  const existing = body.querySelector('tr[data-index="' + nextIndex + '"]');
  if (existing) return;

  const tr = document.createElement("tr");
  tr.setAttribute("data-index", String(nextIndex));

  tr.innerHTML = `
    <td>
      <input type="number" inputmode="numeric"
        data-index="${nextIndex}" data-type="from" value="">
    </td>
    <td>
      <input type="text" value="" readonly>
    </td>
    <td>
      <div class="scheduleAmountCell">
        <input type="number" inputmode="decimal"
          data-index="${nextIndex}" data-type="amount" value="">
        <button type="button" class="scheduleAction"
          onclick="addScheduleRowUI(${nextIndex})">ADD</button>
      </div>
    </td>
  `;

  body.appendChild(tr);
  bindScheduleRowEvents(tr);
}


/* =========================================================
   DELETE BULLET ROW
========================================================= */

function deleteScheduleRowUI(index) {

  if (scheduleBusy) return;

  const row = document.querySelector('#scheduleBody tr[data-index="' + index + '"]');
  if (!row) return;

  scheduleBusy = true;

  api("deleteScheduleRow", [Number(index)])
    .then(function (result) {

      scheduleBusy = false;
      if (!result) return;

      row.remove();

      if (result.monthlyRental !== undefined) {
        text("monthlyRental", result.monthlyRental);
      }
      if (result.outputs) showOutputs(result.outputs);
      if (result.to) updateAllToValues(result.to);

      ensureAddRow();
      refreshMonthlyTitle();
    })
    .catch(function (error) {
      scheduleBusy = false;
      console.error("DELETE ERROR:", error);
      alert("Bullet Payment could not be deleted.\n\n" + error.message);
    });
}


/* =========================================================
   UPDATE FROM / AMOUNT
========================================================= */

/* A bullet payment's FROM month must be within the period (FROM <= PERIOD). */
function bulletFromOk(from, input) {
  const per = Number(value("period")) || 0, f = Number(from);
  if (from === "" || !per || !(f > per)) return true;
  alert("FROM (" + f + ") must be equal to or less than the PERIOD (" + per + " months).");
  if (input) { input.value = ""; input.focus(); }
  return false;
}

function updateFrom(index, newValue) {
  if (!bulletFromOk(newValue === null || newValue === undefined ? "" : String(newValue),
                    document.querySelector('#scheduleBody tr[data-index="' + index + '"] input[data-type="from"]'))) return;

  api("updateScheduleFrom", [
    Number(index),
    newValue === null || newValue === undefined ? "" : String(newValue)
  ])
    .then(function (result) {
      if (!result) return;
      if (result.monthlyRental !== undefined) text("monthlyRental", result.monthlyRental);
      if (result.outputs) showOutputs(result.outputs);
      if (result.to) updateAllToValues(result.to);
      refreshMonthlyTitle();
    })
    .catch(function (error) {
      console.error("FROM ERROR:", error);
      alert("FROM could not be saved.\n\n" + error.message);
    });
}


function updateAmount(index, newValue) {

  api("updateScheduleAmount", [
    Number(index),
    newValue === null || newValue === undefined ? "" : String(newValue)
  ])
    .then(function (result) {
      if (!result) return;
      if (result.monthlyRental !== undefined) text("monthlyRental", result.monthlyRental);
      if (result.outputs) showOutputs(result.outputs);
      if (result.to) updateAllToValues(result.to);
      refreshMonthlyTitle();
    })
    .catch(function (error) {
      console.error("AMOUNT ERROR:", error);
      alert("Amount could not be saved.\n\n" + error.message);
    });
}


function updateAllToValues(toValues) {

  if (!toValues) return;

  Object.keys(toValues).forEach(function (index) {
    const row = document.querySelector('#scheduleBody tr[data-index="' + index + '"]');
    if (!row) return;
    const toInput = row.querySelector("td:nth-child(2) input");
    if (toInput) toInput.value = toValues[index] || "";
  });
}


function ensureAddRow() {

  const body = document.getElementById("scheduleBody");
  if (!body) return;

  const rows = body.querySelectorAll("tr[data-index]");
  if (!rows.length) { drawSchedule([]); return; }

  let lastIndex = -1;
  rows.forEach(function (row) {
    const index = Number(row.dataset.index);
    if (index > lastIndex) lastIndex = index;
  });

  const lastRow = body.querySelector('tr[data-index="' + lastIndex + '"]');
  if (!lastRow) return;

  const from = lastRow.querySelector('input[data-type="from"]');
  const amount = lastRow.querySelector('input[data-type="amount"]');
  if (!from || !amount) return;

  const hasValue =
    String(from.value || "").trim() !== "" ||
    String(amount.value || "").trim() !== "";

  if (hasValue) addNextEmptyScheduleRow(lastIndex);
}


/* =========================================================
   CLEAR SCHEDULE
========================================================= */

function clearScheduleUI() {

  api("clearSchedule")
    .then(function (result) {
      if (!result) return;
      if (result.outputs) showOutputs(result.outputs);
      drawSchedule(result.schedule || []);
    })
    .catch(function (error) {
      console.error("CLEAR ERROR:", error);
    });
}


/* =========================================================
   RENTAL SCHEDULE — SHOW / HIDE
========================================================= */

function setupRentalScheduleToggle() {
  const rsSel = document.getElementById("rsMode");
  if (rsSel && !rsSel.dataset.ready) { rsSel.dataset.ready = "1"; rsSel.addEventListener("change", rsRender); }

  const button = document.getElementById("rentalScheduleToggle");
  if (!button) return;

  const newButton = button.cloneNode(true);
  button.parentNode.replaceChild(newButton, button);

  newButton.addEventListener("click", function () {
    if (isRentalScheduleVisible()) hideRentalSchedule();
    else showRentalSchedule();
  });

  hideRentalSchedule();
}


function isRentalScheduleVisible() {
  const section = document.getElementById("rentalScheduleSection");
  if (!section) return false;
  return window.getComputedStyle(section).display !== "none";
}


function showRentalSchedule() {
  const section = document.getElementById("rentalScheduleSection");
  const button = document.getElementById("rentalScheduleToggle");
  if (!section) return;
  section.style.display = "block";
  if (button) button.textContent = "HIDE RENTAL SCHEDULE";
  const rsSel = document.getElementById("rsMode"); if (rsSel) rsSel.hidden = false;
  loadRentalSchedule();
}


function hideRentalSchedule() {
  const section = document.getElementById("rentalScheduleSection");
  const button = document.getElementById("rentalScheduleToggle");
  if (!section) return;
  section.style.display = "none";
  if (button) button.textContent = "SHOW RENTAL SCHEDULE";
  const rsSel = document.getElementById("rsMode"); if (rsSel) rsSel.hidden = true;
}


/* =========================================================
   LOAD RENTAL SCHEDULE
========================================================= */

function loadRentalSchedule() {

  const periodElement = document.getElementById("period");
  const period = periodElement ? Number(periodElement.value) : 0;

  api("getRentalSchedule")
    .then(function (result) {
      if (!result) return;
      renderRentalSchedule(result.rows || [], period);
    })
    .catch(function (error) {
      console.error("RENTAL SCHEDULE ERROR:", error);
    });
}


/* SCHEDULE TYPE (4W): "Normal Rental Schedule" = the sheet's schedule (A27:F112) as before.
   "Rental with Residual" = the same loan paid with the Residual Rental every month, leaving the Residual Value
   to be paid at the end (the figures of the "Rental with Residual" card). It is built here from the sheet's numbers:
   the opening balance and the monthly interest rate of the normal schedule's first row, the Residual Rental (E15)
   and the Residual Value (D16). Its totals are checked against the card's Total Paid. */
var rsLast = { rows: null, period: 0 };
function rsNum(v) { const n = Number(String(v == null ? "" : v).replace(/[^\d.\-]/g, "")); return isFinite(n) ? n : 0; }
function rsMoney(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

function rsRender() {
  const sel = document.getElementById("rsMode"), note = document.getElementById("rsNote");
  if (note) { note.textContent = ""; note.className = "rsNote"; }
  if (sel && sel.value === "residual") rsRenderResidual(rsLast.rows, rsLast.period);
  else rsRenderNormal(rsLast.rows, rsLast.period);
}

/* The Rental with Residual schedule as numbers (used by the schedule table and by EARLY SETTLEMENT).
   rows = the sheet's normal schedule (heading row + months); the card figures are read from the screen.
   Returns { error } or { n, months: [{ m, open, pay, capital, interest, close }], P0, paid, R, RV, fits, ... }. */
function rsResidualData(rows, period) {
  const n = Math.min(Number(period) || 0, Array.isArray(rows) ? rows.length - 1 : 0);
  const first = rows && rows[1] || [];
  /* the sheet's columns, found by their headings (4W: RENTAL NO | OPENING | CAPITAL PAYMENT | MONTHLY INTEREST |
     MONTHLY FIXED INSTALLMENT | CAP REC); the residual schedule uses the same columns in the same order */
  const head = (rows && rows[0] || []).map(function (v) { return v == null ? "" : String(v); });
  const H = head.map(function (t) { return t.toUpperCase(); });
  const at = function (re, dflt) { for (let c = 1; c < H.length; c++) if (re.test(H[c])) return c; return dflt; };
  const cOpen = at(/OPENING/, 1), cInt = at(/INTEREST/, 4), cPay = at(/INSTALLMENT|RENTAL(?! NO)/, 2);
  const cCap = at(/CAPITAL PAYMENT|^CAPITAL$/, 3);
  const cLast = [1, 2, 3, 4, 5].filter(function (c) { return [cOpen, cInt, cPay, cCap].indexOf(c) < 0; })[0] || 5;
  const P = rsNum(first[cOpen]), i1 = rsNum(first[cInt]);
  const num = function (id) { const e = document.getElementById(id); return e ? rsNum(e.textContent) : 0; };
  const R = num("lastMonthRental"), RV = num("bulkAmount"), cardTotal = num("lastMonthTotalPaid");
  if (!n || !P || !R || !RV || !i1) return { error: "No residual figures for this facility (the Rental with Residual card is empty)." };
  const r = i1 / P;   /* monthly interest rate of the sheet's schedule */
  /* The card's figures: the Residual Rental for months 1 … n-1 and the Residual Value as the LAST rental (month n),
     so Total Paid = Residual Rental x (n-1) + Residual Value. The sheet lends a little more in this case (its two
     "Total Paid - Total Interest" differ); that difference is added to the opening balance. */
  const resInt = num("lastMonthInterest"), normPaid = num("totalPaid"), normInt = num("totalInterest");
  const extra = cardTotal && resInt && normPaid && normInt ? (cardTotal - resInt) - (normPaid - normInt) : 0;
  const P0 = P + (Math.abs(extra) < P * 0.05 ? extra : 0);
  const months = [];
  let open = P0, paid = 0, lastInt = 0;
  for (let m = 1; m <= n; m++) {
    let interest = open * r, pay = R, capital = R - interest, close = open - capital;
    if (m === n) { lastInt = interest; pay = RV; capital = open; interest = RV - open; close = 0; }   /* the residual value clears the loan */
    months.push({ m: m, open: open, pay: pay, capital: capital, interest: interest, close: close });
    paid += pay; open = close;
  }
  /* the last month's interest should be about one month's interest: if not, these figures do not fit together */
  const fits = Math.abs(months[n - 1].interest - lastInt) <= Math.max(2000, RV * 0.01) && !(cardTotal && Math.abs(paid - cardTotal) > 1);
  return { n: n, months: months, P0: P0, paid: paid, R: R, RV: RV, fits: fits, head: head, first: first,
           cols: { open: cOpen, interest: cInt, pay: cPay, capital: cCap, last: cLast } };
}

function rsRenderResidual(rows, period) {
  const body = document.getElementById("rentalScheduleBody"), note = document.getElementById("rsNote");
  if (!body) return;
  const say = function (t, warn) { if (note) { note.textContent = t; note.className = "rsNote" + (warn ? " warn" : ""); } };
  const d = rsResidualData(rows, period);
  if (d.error) { body.innerHTML = ""; say(d.error, true); return; }
  const C = d.cols, head = d.head;
  /* CAP REC = CAPITAL PAYMENT / MONTHLY FIXED INSTALLMENT, written the way the sheet writes it in its first row
     ("26.24%", "26.24" or "0.26") */
  const capRecSample = String(d.first[C.last] == null ? "" : d.first[C.last]).trim();
  const capRecDec = (capRecSample.split(".")[1] || "").replace(/\D/g, "").length || 2;
  const capRec = function (capital, pay) {
    if (!pay) return "";
    const x = capital / pay;
    if (/%/.test(capRecSample) || rsNum(capRecSample) > 1.5) return (x * 100).toFixed(capRecDec) + (/%/.test(capRecSample) ? "%" : "");
    return x.toFixed(capRecDec);
  };
  const cells = function (arr, cls) {
    return '<tr' + (cls ? ' class="' + cls + '"' : '') + '>' + arr.map(function (v) { return '<td>' + escapeHtml(v) + '</td>'; }).join("") + '</tr>';
  };
  const line = function (no, open, pay, capital, interest, last) {
    const o = [String(no), "", "", "", "", ""];
    o[C.open] = open; o[C.pay] = pay; o[C.capital] = capital; o[C.interest] = interest; o[C.last] = last;
    return o;
  };
  let h = cells(head.length === 6 ? head : ["RENTAL NO", "OPENING - CAPITAL BALANCE", "CAPITAL PAYMENT", "MONTHLY INTEREST", "MONTHLY FIXED INSTALLMENT", "CAP REC"]);
  d.months.forEach(function (x) {
    h += cells(line(x.m, rsMoney(x.open), rsMoney(x.pay), rsMoney(x.capital), rsMoney(x.interest), capRec(x.capital, x.pay)), x.m === d.n ? "rsResidual" : "");
  });
  h += cells(line("Total", "", rsMoney(d.paid), rsMoney(d.P0), rsMoney(d.paid - d.P0), ""), "rsTotal");
  body.innerHTML = h;
  if (!d.fits) say("Check: these figures do not fit the Rental with Residual card exactly (e.g. bullet payments are not in this schedule).", true);
  else say((d.n - 1) + " rentals of " + rsMoney(d.R) + ", then the last rental = Residual Value " + rsMoney(d.RV) + ".");
}

/* the residual schedule in EARLY SETTLEMENT's form: { month: { rental, interest, capital, balance } } */
function rsResidualByMonth(rows, period) {
  const d = rsResidualData(rows, period);
  if (d.error) throw new Error(d.error);
  const out = {};
  d.months.forEach(function (x) { out[x.m] = { rental: x.pay, interest: x.interest, capital: x.capital, balance: x.close }; });
  out.fits = d.fits;
  return out;
}

function renderRentalSchedule(rows, period) {
  rsLast = { rows: rows, period: period };
  rsRender();
}

function rsRenderNormal(rows, period) {

  const body = document.getElementById("rentalScheduleBody");
  if (!body) return;

  body.innerHTML = "";

  if (!Array.isArray(rows) || rows.length === 0) return;

  /* Header row (A27:F27). */
  const header = rows[0] || [];
  const headerTr = document.createElement("tr");
  header.forEach(function (value) {
    const td = document.createElement("td");
    td.textContent = value == null ? "" : value;
    headerTr.appendChild(td);
  });
  body.appendChild(headerTr);

  let numberOfRows = Number(period);
  if (!Number.isFinite(numberOfRows) || numberOfRows <= 0) return;

  numberOfRows = Math.min(numberOfRows, rows.length - 1);

  for (let i = 1; i <= numberOfRows; i++) {
    const row = rows[i];
    if (!row) continue;
    const tr = document.createElement("tr");
    row.forEach(function (value) {
      const td = document.createElement("td");
      td.textContent = value == null ? "" : value;
      tr.appendChild(td);
    });
    body.appendChild(tr);
  }
}


/* =========================================================
   HELPERS
========================================================= */

/* MONEY INPUTS: shown as 1,000,000.00 when not being edited. The element's .value still reads the plain number
   ("1000000"), so every calculation and server call is unchanged; setting .value formats it. While the box has
   focus it shows the plain number, so typing works as before. */
const MC_VALUE = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
function mcFmtMoney(v) {
  const s = String(v == null ? "" : v).replace(/,/g, "").trim();
  if (s === "" || isNaN(Number(s))) return String(v == null ? "" : v);
  return Number(s).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function mcPlainMoney(raw) {
  const s = String(raw || "").replace(/,/g, "").trim();
  return /^-?\d+\.\d+$/.test(s) ? s.replace(/\.?0+$/, "") : s;   /* "1000000.00" -> "1000000", "12.50" -> "12.5" */
}
function mcMoney(el) {
  if (!el || el.dataset.money) return el;
  el.dataset.money = "1";
  if (el.type === "number") el.type = "text";
  el.inputMode = "decimal";
  Object.defineProperty(el, "value", {
    configurable: true,
    get: function () { return mcPlainMoney(MC_VALUE.get.call(this)); },
    set: function (v) { MC_VALUE.set.call(this, document.activeElement === this ? String(v == null ? "" : v) : mcFmtMoney(v)); }
  });
  el.addEventListener("focus", function () { if (!this.readOnly) MC_VALUE.set.call(this, mcPlainMoney(MC_VALUE.get.call(this))); });
  el.addEventListener("blur", function () { MC_VALUE.set.call(this, mcFmtMoney(MC_VALUE.get.call(this))); });
  MC_VALUE.set.call(el, mcFmtMoney(MC_VALUE.get.call(el)));
  return el;
}

function value(id) {
  const element = document.getElementById(id);
  return element ? element.value : "";
}

function text(id, val) {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = (val === null || val === undefined) ? "" : val;
}

function escapeHtml(input) {
  if (input === null || input === undefined) return "";
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


/* =========================================================
   THREE-WHEEL (3W) TAB
   Reads the separate 3W sheet in the user's copy. Inputs are
   column B (dropdown options come from the sheet); outputs are
   column C. Changing an input recomputes on the sheet and
   re-renders (so dependent dropdowns refresh too).
========================================================= */

var tw_built = false;
var tw_loaded = false;

const TW_INPUT_LABELS = {
  B2: "MAKE", B3: "VEHICLE NO", B5: "Maximum Exposure",
  B10: "FACILITY AMOUNT", B11: "BIC ( % )", B12: "INSURANCE", B13: "RMV CHARGES",
  B14: "PERIOD", B15: "IRR", B22: "CRIB CHARGES", B23: "RMV CHARGES"
};

/* Dropdowns (GRADE B4 removed from the UI). B5 = read-only display. */
const TW_DROPDOWN_CELLS = ["B2", "B3", "B12", "B13", "B23"];
const TW_READONLY_CELLS = ["B5"];
const TW_MONEY_CELLS = ["B5", "B10", "B22"];   /* shown as 1,000,000.00 */

function setupTabs() {
  /* tab key (data-tab)  ->  panel element id */
  const PANELS = { vehicle: "vehiclePanel", threewheel: "threewheelPanel", bike: "bikePanel",
                   vcheck: "vcheckPanel" };
  const tabs = document.querySelectorAll(".tab");
  tabs.forEach(function (t) {
    t.addEventListener("click", function () {
      const which = this.dataset.tab;
      const wasActive = this.classList.contains("active");
      document.querySelectorAll(".tab").forEach(function (x) { x.classList.remove("active"); });
      this.classList.add("active");
      const selectedPanel = PANELS[which];
      Array.from(new Set(Object.values(PANELS))).forEach(function (panelId) {
        const p = document.getElementById(panelId);
        if (p) p.hidden = (panelId !== selectedPanel);
      });
      /* Opening the 3W / BIKE tab starts a fresh calculation: the Rental
         Calculation inputs are cleared (re-clicking the open tab does nothing). */
      if (which === "threewheel" && !wasActive) load3W(true);
      if (which === "bike" && !wasActive) loadBike(true);
      if (which === "vcheck") setupVehicleCheck();
    });
  });
}

function load3W(reset) {
  const l = document.getElementById("twLoading");
  if (l) { l.style.display = "block"; l.textContent = "Loading three-wheel calculator…"; }
  api(reset ? "reset3W" : "get3W")
    .then(function (data) {
      if (l) l.style.display = "none";
      tw_loaded = true;
      if (!tw_built) { build3W(data); tw_built = true; }
      render3W(data);
    })
    .catch(function (e) {
      if (l) l.textContent = "Could not load three-wheel calculator: " + e.message;
      console.error("3W load error:", e);
    });
}

function twField(cell, data) {
  const info = data.inputs[cell] || {};
  const wrap = document.createElement("div");
  wrap.className = "field";

  const lab = document.createElement("label");
  lab.id = "twlbl_" + cell;
  lab.textContent = TW_INPUT_LABELS[cell] || cell;
  wrap.appendChild(lab);

  let el;
  const forceSelect = TW_DROPDOWN_CELLS.indexOf(cell) !== -1;
  const readOnly = TW_READONLY_CELLS.indexOf(cell) !== -1;
  if (readOnly) {
    /* Display-only value (e.g. Maximum Exposure) — cannot be edited. */
    el = document.createElement("input");
    el.type = "text";
    el.readOnly = true;
    el.className = "tw-readonly";
  } else if (forceSelect || (info.options && info.options.length)) {
    el = document.createElement("select");
    el.addEventListener("change", function () { set3WValue(cell, this.value); });
  } else {
    el = document.createElement("input");
    el.type = "text";
    el.setAttribute("inputmode", "decimal");
    el.addEventListener("blur", function () { set3WValue(cell, this.value); });
    el.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); this.blur(); }
    });
  }
  el.id = "tw_" + cell;
  if (TW_MONEY_CELLS.indexOf(cell) !== -1) mcMoney(el);
  wrap.appendChild(el);
  return wrap;
}

function twOutRow(label, id) {
  return '<tr><td>' + label + '</td><td id="' + id + '"></td></tr>';
}

/* A big result value with a label tile beside it (MONTHLY RENTAL | 0.00). */
function twBigRow(label, id) {
  return '<div class="tw-bigrow">' +
    '<div class="tw-biglabel">' + label + '</div>' +
    '<div class="bigValue red"><span id="' + id + '">0.00</span></div>' +
    '</div>';
}

function build3W(data) {
  const grid = document.getElementById("twGrid");
  if (!grid) return;
  grid.innerHTML = "";

  /* Four separate cards, matching the Three-Wheel layout reference:
     Valuation & Exposure | Payment Detail
     Rental Calculation   | Initial Charges */
  grid.classList.add("tw-grid2");

  const valuation = document.createElement("div");
  valuation.className = "tw-card";
  valuation.innerHTML = '<div class="cardTitle">Valuation &amp; Exposure</div>';
  ["B2", "B3"].forEach(function (cell) { valuation.appendChild(twField(cell, data)); });
  valuation.insertAdjacentHTML("beforeend",
    '<table class="summaryTable">' +
    twOutRow("LTV (Maximum Exposure)", "tw_maxExposure") +
    twOutRow("CF Valuation", "tw_cfValuation") +
    twOutRow("Max Facility Value", "tw_maxFacility") +
    '</table>');
  grid.appendChild(valuation);

  const payment = document.createElement("div");
  payment.className = "tw-card";
  payment.innerHTML = '<div class="cardTitle">Payment Detail</div>' +
    twBigRow("MONTHLY RENTAL", "tw_monthlyRental") +
    '<table class="summaryTable">' +
    twOutRow("Exposure", "tw_exposurePct") +
    twOutRow("Total Paid", "tw_totPaid") +
    twOutRow("Total Interest", "tw_totInterest") +
    twOutRow("Rate / 100,000", "tw_rate100") +
    '</table>';
  grid.appendChild(payment);

  const rental = document.createElement("div");
  rental.className = "tw-card";
  rental.innerHTML = '<div class="cardTitle">Rental Calculation</div>';
  ["B10", "B11", "B12", "B13", "B15", "B14"].forEach(function (cell) { rental.appendChild(twField(cell, data)); });
  grid.appendChild(rental);

  const charges = document.createElement("div");
  charges.className = "tw-card";
  charges.innerHTML = '<div class="cardTitle">Initial Charges</div>' +
    twBigRow("TOTAL CHARGES", "tw_chargesTotal") +
    '<table class="summaryTable">' +
    twOutRow("Crib Charges", "tw_cribCharge") +
    twOutRow("Insurance", "tw_insCharge") +
    twOutRow("Valuation Charges", "tw_valCharge") +
    twOutRow("Service Charges", "tw_svcCharge") +
    twOutRow("VAT 18.00%", "tw_vat") +
    '</table>';
  /* B23 controls initial RMV charges; the separate B13 field is the
     capitalized RMV choice used in the rental calculation. */
  const chargesInput = document.createElement("div");
  chargesInput.className = "tw-card-inputs";
  chargesInput.appendChild(twField("B23", data));
  charges.appendChild(chargesInput);
  grid.appendChild(charges);
  if (mcFoldable()) { foldCard(valuation, "foldVal"); foldKeepRow(valuation, "_maxFacility"); foldKeepRow(valuation, "_cfValuation"); foldCard(payment, "foldPay"); foldCard(charges, "foldPay"); }
}

var tw_lastData = null;   /* keep the latest 3W payload for the schedule */

function render3W(data) {
  if (!data) return;
  tw_lastData = data;

  const lb10 = document.getElementById("twlbl_B10");
  if (lb10 && data.labelFacility) lb10.textContent = data.labelFacility;

  const inputs = data.inputs || {};
  Object.keys(inputs).forEach(function (cell) {
    const info = inputs[cell];
    const el = document.getElementById("tw_" + cell);
    if (!el) return;
    if (el.tagName === "SELECT") {
      const cur = String(info.value == null ? "" : info.value);
      if (info.options === undefined && el.options.length) {
        let has = false;
        for (let i = 0; i < el.options.length; i++) if (el.options[i].value === cur) { has = true; break; }
        if (cur !== "" && !has) {
          const keep = document.createElement("option");
          keep.value = cur; keep.textContent = cur;
          el.appendChild(keep);
        }
        el.value = cur;
        return;
      }
      const opts = info.options || [];
      el.innerHTML = "";
      /* keep the current value selectable even if it's not in the list */
      if (cur !== "" && opts.indexOf(cur) === -1) {
        const o0 = document.createElement("option");
        o0.value = cur; o0.textContent = cur;
        el.appendChild(o0);
      }
      opts.forEach(function (opt) {
        const o = document.createElement("option");
        o.value = opt; o.textContent = opt;
        el.appendChild(o);
      });
      el.value = cur;
    } else if (document.activeElement !== el) {
      el.value = info.value;
    }
  });

  const o = data.out || {};
  const set = function (id, v) {
    const e = document.getElementById(id);
    if (e) e.textContent = (v == null ? "" : v);
  };
  set("tw_maxExposure", (inputs.B5 && inputs.B5.value) || "");  /* B5 as read-only row */
  set("tw_cfValuation", o.cfValuation);
  set("tw_maxFacility", o.maxFacility);
  set("tw_exposurePct", data.totalCapPct); /* exposure %          */
  ltvOverMax("tw_exposurePct", "tw_B10", o.maxFacility, "twlbl_B10");
  set("tw_monthlyRental", o.monthlyRental);

  /* Labelize BIC & INSURANCE with their computed (capitalized) amounts.
     BIC uses o.bic (C11); INSURANCE uses o.insurance (C12) — the insurance
     AMOUNT, not o.insCharge (the initial-charge row, which is 0 when the
     insurance is CAPITALIZED). */
  const bicLbl = document.getElementById("twlbl_B11");
  if (bicLbl) bicLbl.textContent = "BIC ( % )" + (o.bic ? "  -  " + o.bic : "");
  const insLbl = document.getElementById("twlbl_B12");
  if (insLbl) insLbl.textContent = "INSURANCE" + (o.insurance ? "  -  " + o.insurance : "");
  set("tw_chargesTotal", o.chargesTotal);
  set("tw_cribCharge", o.cribCharge);
  set("tw_rmvCharge", o.rmvCharge);
  set("tw_insCharge", o.insCharge);
  set("tw_valCharge", o.valCharge);
  set("tw_svcCharge", o.svcCharge);
  set("tw_vat", o.vat);
  set("tw_totPaid", o.totPaid);
  set("tw_totInterest", o.totInterest);
  set("tw_rate100", o.rate100);

  /* When the sheet's F13 == "YES", disable the RMV CHARGES input in the
     charges card (B23). */
  const rmvEl = document.getElementById("tw_B23");
  if (rmvEl) {
    const dis = !!data.rmvDisabled;
    rmvEl.disabled = dis;
    rmvEl.classList.toggle("is-disabled", dis);
    if (dis) rmvEl.value = "";               /* F13 = YES -> no RMV charge */
  }

  /* keep the rental schedule in sync when it's open */
  if (isTwScheduleVisible()) renderTwSchedule();
  alignPayTiles();
}


/* =========================================================
   3W RENTAL SCHEDULE  (computed client-side)
   No schedule table exists on the 3W sheet, so we build a
   month-by-month amortization from the results:
     financed principal P = Total Paid − Total Interest
     monthly rental R     = Monthly Rental
     term n               = PERIOD (B14)
   The monthly rate is solved so the annuity amortizes to 0,
   which makes the totals match the sheet exactly.
========================================================= */

function twNum(v) {
  return parseFloat(String(v == null ? "" : v).replace(/,/g, "")) || 0;
}
function twFmt(n) {
  if (!isFinite(n)) n = 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* Solve monthly rate i for R = P·i / (1 − (1+i)^−n) via bisection. */
function twSolveRate(P, R, n) {
  if (P <= 0 || R <= 0 || n <= 0) return 0;
  if (R * n <= P + 0.01) return 0;             /* no interest */
  const f = function (i) { return P * i / (1 - Math.pow(1 + i, -n)) - R; };
  let lo = 1e-9, hi = 1.0;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (f(lo) * fm <= 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

function setupTwScheduleToggle() {
  const btn = document.getElementById("twScheduleToggle");
  if (!btn) return;
  const nb = btn.cloneNode(true);
  btn.parentNode.replaceChild(nb, btn);
  nb.addEventListener("click", function () {
    if (isTwScheduleVisible()) hideTwSchedule();
    else showTwSchedule();
  });
  hideTwSchedule();
}

function isTwScheduleVisible() {
  const s = document.getElementById("twScheduleSection");
  return s && window.getComputedStyle(s).display !== "none";
}

function showTwSchedule() {
  const s = document.getElementById("twScheduleSection");
  const b = document.getElementById("twScheduleToggle");
  if (s) s.style.display = "block";
  if (b) b.textContent = "HIDE RENTAL SCHEDULE";
  renderTwSchedule();
}

function hideTwSchedule() {
  const s = document.getElementById("twScheduleSection");
  const b = document.getElementById("twScheduleToggle");
  if (s) s.style.display = "none";
  if (b) b.textContent = "SHOW RENTAL SCHEDULE";
}

function renderTwSchedule() {
  const body = document.getElementById("twScheduleBody");
  if (!body) return;
  body.innerHTML = "";
  if (!tw_lastData) return;

  const o = tw_lastData.out || {};
  const inp = tw_lastData.inputs || {};
  const n = Math.round(twNum(inp.B14 && inp.B14.value));
  const R = twNum(o.monthlyRental);
  const P = twNum(o.totPaid) - twNum(o.totInterest);   /* financed principal */

  if (n <= 0 || R <= 0 || P <= 0) {
    body.insertAdjacentHTML("beforeend",
      '<tr><td style="text-align:center;padding:14px">No schedule to show yet.</td></tr>');
    return;
  }

  const i = twSolveRate(P, R, n);

  /* header row */
  const head = document.createElement("tr");
  ["No", "Rental", "Interest", "Capital", "Balance"].forEach(function (h) {
    const td = document.createElement("td"); td.textContent = h; head.appendChild(td);
  });
  body.appendChild(head);

  let bal = P;
  for (let m = 1; m <= n; m++) {
    let interest = bal * i;
    let capital = R - interest;
    if (m === n) { capital = bal; interest = R - capital; if (interest < 0) interest = 0; }
    bal -= capital;
    if (bal < 0) bal = 0;
    const tr = document.createElement("tr");
    [String(m), twFmt(R), twFmt(interest), twFmt(capital), twFmt(bal)].forEach(function (v) {
      const td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
    });
    body.appendChild(tr);
  }
}

/* Show / hide the 3W calculating spinner over the grid. */
function tw_setBusy(on) {
  const grid = document.getElementById("twGrid");
  if (grid) grid.classList.toggle("tw-busy", !!on);
}

/* SPEED (Three-Wheel + Bike): the same inputs always give the same answer, so a change that was
   already calculated in this visit is shown from memory, with no request. The key is ALL input values
   plus the one change, so it can never show an answer for different inputs. */
function tabStateKey_(tag, lastData, cell, value) {
  if (!lastData || !lastData.inputs) return "";
  const parts = [];
  Object.keys(lastData.inputs).sort().forEach(function (c) {
    const v = lastData.inputs[c] && lastData.inputs[c].value;
    parts.push(c + "=" + String(v == null ? "" : v).trim());
  });
  return tag + "|" + parts.join(";") + "|" + cell + "->" + String(value == null ? "" : value).trim();
}
var tabAnswers = {};
var tabAnswersN = 0;
function tabAnswerStore_(key, data) {
  if (!key || !data) return;
  if (tabAnswersN >= 60) { tabAnswers = {}; tabAnswersN = 0; }
  tabAnswers[key] = data; tabAnswersN++;
}

function set3WValue(cell, value) {
  const cur = tw_lastData && tw_lastData.inputs && tw_lastData.inputs[cell];
  if (cur) {
    const next = String(value == null ? "" : value).trim();
    const old = String(cur.value == null ? "" : cur.value).trim();
    if (TW_DROPDOWN_CELLS.indexOf(cell) !== -1) {
      if (next === old) return;
    } else if ((next === "" && old === "") ||
        (next !== "" && old !== "" && /^[\d.,\s%]+$/.test(next) && twNum(next) === twNum(old))) {
      return;
    }
  }
  const ckey = tabStateKey_("3W", tw_lastData, cell, value);
  if (ckey && tabAnswers[ckey]) { render3W(tabAnswers[ckey]); return; }   /* already calculated: instant */

  tw_setBusy(true);
  api("set3W", [cell, value])
    .then(function (data) { tabAnswerStore_(ckey, data); render3W(data); })
    .catch(function (e) {
      console.error("3W set error:", e);
      alert("Could not update the three-wheel value.\n\n" + e.message);
    })
    .then(function () { tw_setBusy(false); });   /* always clear the spinner */
}


/* =========================================================
   BIKE LEASING TAB
   Same look as the three-wheel tab (same cards / classes), but a
   SEPARATE calculator: it reads the "BIKE" sheet (MAKE -> MODEL ->
   YEAR, exposure %, manual insurance ...). Dropdown lists come from
   the sheet; every change is validated by the server and the page is
   re-rendered from the sheet's answer.
========================================================= */

var bk_built = false;
var bk_loaded = false;
var bk_lastData = null;   /* latest payload, used by the schedule */

const BK_LABELS = {
  B2: "MAKE", B3: "MODEL", B4: "YEAR", B5: "Maximum Exposure",
  B7: "FACILITY AMOUNT", B8: "BIC ( % )", B9: "INSURANCE",
  B10: "RMV CHARGES ( CAPITALISED )", B11: "PERIOD", B12: "IRR ( % )",
  B20: "CRIB CHARGES", B21: "INITIAL RMV CHARGES"
};
const BK_SELECT_CELLS = ["B2", "B3", "B4", "B8", "B10", "B21"];
const BK_MONEY_CELLS = ["B5", "B7", "B20"];   /* shown as 1,000,000.00 */

function loadBike(reset) {
  const l = document.getElementById("bkLoading");
  if (l) { l.style.display = "block"; l.textContent = "Loading bike calculator…"; }
  api(reset ? "resetBike" : "getBike")
    .then(function (data) {
      if (l) l.style.display = "none";
      bk_loaded = true;
      if (!bk_built) { buildBike(data); bk_built = true; }
      renderBike(data);
    })
    .catch(function (e) {
      if (l) l.textContent = "Could not load bike calculator: " + e.message;
      console.error("Bike load error:", e);
    });
}

const BK_READONLY_CELLS = ["B5"];

function bkField(cell) {
  const wrap = document.createElement("div");
  wrap.className = "field";

  const lab = document.createElement("label");
  lab.id = "bklbl_" + cell;
  lab.textContent = BK_LABELS[cell] || cell;
  wrap.appendChild(lab);

  let el;
  if (BK_READONLY_CELLS.indexOf(cell) !== -1) {
    el = document.createElement("input");           /* display only, like 3W */
    el.type = "text"; el.readOnly = true; el.className = "tw-readonly";
  } else if (BK_SELECT_CELLS.indexOf(cell) !== -1) {
    el = document.createElement("select");
    el.addEventListener("change", function () { setBikeValue(cell, this.value); });
  } else {
    el = document.createElement("input");
    el.type = "text";
    el.setAttribute("inputmode", "decimal");
    el.addEventListener("blur", function () { setBikeValue(cell, this.value); });
    el.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); this.blur(); }
    });
  }
  el.id = "bk_" + cell;
  if (BK_MONEY_CELLS.indexOf(cell) !== -1) mcMoney(el);
  wrap.appendChild(el);
  return wrap;
}

function bkOutRow(label, id) {
  return '<tr><td>' + label + '</td><td id="' + id + '"></td></tr>';
}

function bkBigRow(label, id) {
  return '<div class="tw-bigrow">' +
    '<div class="tw-biglabel">' + label + '</div>' +
    '<div class="bigValue red"><span id="' + id + '">0.00</span></div>' +
    '</div>';
}

function buildBike() {
  const grid = document.getElementById("bkGrid");
  if (!grid) return;
  grid.innerHTML = "";

  /* Four separate cards, matching the 3W calculator layout:
     Valuation & Exposure | Payment Detail
     Rental Calculation   | Initial Charges */
  grid.classList.add("tw-grid2");

  const valuation = document.createElement("div");
  valuation.className = "tw-card";
  valuation.innerHTML = '<div class="cardTitle">Valuation &amp; Exposure</div>';
  ["B2", "B3", "B4"].forEach(function (cell) { valuation.appendChild(bkField(cell)); });
  valuation.insertAdjacentHTML("beforeend",
    '<table class="summaryTable">' +
    bkOutRow("LTV (Maximum Exposure)", "bk_maxExposure") +
    bkOutRow("CF Valuation", "bk_cfValuation") +
    bkOutRow("Max Facility Value", "bk_maxFacility") +
    '</table>');
  grid.appendChild(valuation);

  const payment = document.createElement("div");
  payment.className = "tw-card";
  payment.innerHTML = '<div class="cardTitle">Payment Detail</div>' +
    bkBigRow("MONTHLY RENTAL", "bk_monthlyRental") +
    '<table class="summaryTable">' +
    bkOutRow("Exposure", "bk_exposurePct") +
    bkOutRow("Total Paid", "bk_totPaid") +
    bkOutRow("Total Interest", "bk_totInterest") +
    bkOutRow("Rate / 100,000", "bk_rate100") +
    '</table>';
  grid.appendChild(payment);

  const rental = document.createElement("div");
  rental.className = "tw-card";
  rental.innerHTML = '<div class="cardTitle">Rental Calculation</div>';
  ["B7", "B8", "B9", "B10", "B12", "B11"].forEach(function (cell) { rental.appendChild(bkField(cell)); });
  grid.appendChild(rental);

  const charges = document.createElement("div");
  charges.className = "tw-card";
  charges.innerHTML = '<div class="cardTitle">Initial Charges</div>' +
    bkBigRow("TOTAL CHARGES", "bk_chargesTotal") +
    '<table class="summaryTable">' +
    bkOutRow("Crib Charges", "bk_cribCharge") +
    bkOutRow("Valuation Charges", "bk_valCharge") +
    bkOutRow("Service Charges", "bk_svcCharge") +
    bkOutRow('<span id="bk_vatLabel">VAT</span>', "bk_vat") +
    '</table>';
  /* Initial RMV charges are controlled by B21; CRIB B20 remains hidden. */
  const chargesInput = document.createElement("div");
  chargesInput.className = "tw-card-inputs";
  chargesInput.appendChild(bkField("B21"));
  charges.appendChild(chargesInput);
  grid.appendChild(charges);
  if (mcFoldable()) { foldCard(valuation, "foldVal"); foldKeepRow(valuation, "_maxFacility"); foldKeepRow(valuation, "_cfValuation"); foldCard(payment, "foldPay"); foldCard(charges, "foldPay"); }
}

/* Two-card tabs: push the right card's MONTHLY RENTAL block down so its tile
   lines up with TOTAL CHARGES on the left (side-by-side layout only). */
function alignPayTiles() {
  ["bkGrid"].forEach(function (id) {
    const grid = document.getElementById(id);
    if (!grid || !grid.offsetParent) return;
    const cards = grid.querySelectorAll(".tw-card");
    const wrap = grid.querySelector(".tw-paywrap");
    if (cards.length < 2 || !wrap) return;
    wrap.style.marginTop = "";
    const left = cards[0].querySelector(".tw-bigrow");
    const right = wrap.querySelector(".tw-bigrow");
    if (!left || !right) return;
    const sideBySide = cards[0].getBoundingClientRect().top === cards[1].getBoundingClientRect().top;
    const diff = left.getBoundingClientRect().top - right.getBoundingClientRect().top;
    if (sideBySide && diff > 0) wrap.style.marginTop = diff + "px";
  });
}
window.addEventListener("resize", alignPayTiles);

function renderBike(data) {
  if (!data) return;
  bk_lastData = data;
  const inputs = data.inputs || {};
  const o = data.out || {};

  /* inputs */
  Object.keys(inputs).forEach(function (cell) {
    const info = inputs[cell];
    const el = document.getElementById("bk_" + cell);
    if (!el) return;
    if (el.tagName === "SELECT") {
      const cur = String(info.value == null ? "" : info.value);
      if (info.options === undefined && el.options.length > 1) {
        /* the server did not resend this list (it cannot have changed): keep it, only set the value */
        let has = false;
        for (let i = 0; i < el.options.length; i++) if (el.options[i].value === cur) { has = true; break; }
        if (cur !== "" && !has) {
          const o1 = document.createElement("option");
          o1.value = cur; o1.textContent = cur;
          el.appendChild(o1);
        }
        el.value = cur;
        return;
      }
      const opts = info.options || [];
      el.innerHTML = "";
      const blank = document.createElement("option");
      blank.value = ""; blank.textContent = "— select —";
      el.appendChild(blank);
      if (cur !== "" && opts.indexOf(cur) === -1) {          /* keep a value the list no longer has */
        const o0 = document.createElement("option");
        o0.value = cur; o0.textContent = cur;
        el.appendChild(o0);
      }
      opts.forEach(function (opt) {
        const op = document.createElement("option");
        op.value = opt; op.textContent = opt;
        el.appendChild(op);
      });
      el.value = cur;
    } else if (document.activeElement !== el) {
      el.value = info.value;
    }
  });

  /* MODEL needs a MAKE, YEAR needs a MODEL */
  const dep = function (cell, enabled) {
    const el = document.getElementById("bk_" + cell);
    if (!el) return;
    el.disabled = !enabled;
    el.classList.toggle("is-disabled", !enabled);
  };
  dep("B3", !!(inputs.B2 && inputs.B2.value));
  dep("B4", !!(inputs.B3 && inputs.B3.value));

  /* labels that carry a computed amount */
  const lb7 = document.getElementById("bklbl_B7");
  if (lb7 && data.labelFacility) lb7.textContent = data.labelFacility;
  const bicLbl = document.getElementById("bklbl_B8");
  if (bicLbl) bicLbl.textContent = "BIC ( % )" + (o.bic && bkNum(o.bic) > 0 ? "  -  " + o.bic : "");
  const rmvCapLbl = document.getElementById("bklbl_B10");
  if (rmvCapLbl) rmvCapLbl.textContent = BK_LABELS.B10 + (o.capitalizedRmv && bkNum(o.capitalizedRmv) > 0 ? "  -  " + o.capitalizedRmv : "");
  const vatLbl = document.getElementById("bk_vatLabel");
  if (vatLbl) vatLbl.textContent = data.vatLabel || "VAT";

  /* BIKE!D21 = YES -> initial RMV charges are covered: disable B21 (same as 3W). */
  const rmvEl = document.getElementById("bk_B21");
  if (rmvEl) {
    const off = !!data.rmvDisabled;
    rmvEl.disabled = off;
    rmvEl.classList.toggle("is-disabled", off);
    if (off) rmvEl.value = "";
  }

  /* results */
  const set = function (id, v) {
    const e = document.getElementById(id);
    if (e) e.textContent = (v == null ? "" : v);
  };
  set("bk_maxExposure", (inputs.B5 && inputs.B5.value) || "");
  set("bk_cfValuation", o.cfValuation);
  set("bk_maxFacility", o.maxFacility);
  set("bk_exposurePct", data.exposurePct);
  ltvOverMax("bk_exposurePct", "bk_B7", o.maxFacility, "bklbl_B7");
  set("bk_totPaid", o.totPaid);
  set("bk_totInterest", o.totInterest);
  set("bk_rate100", o.rate100);
  set("bk_monthlyRental", o.monthlyRental);
  set("bk_chargesTotal", o.chargesTotal);
  set("bk_cribCharge", o.cribCharge);
  set("bk_rmvCharge", o.rmvCharge);
  set("bk_valCharge", o.valCharge);
  set("bk_svcCharge", o.svcCharge);
  set("bk_vat", o.vat);

  if (isBkScheduleVisible()) renderBkSchedule();
  alignPayTiles();
}


/* =========================================================
   BIKE RENTAL SCHEDULE  (computed client-side, same method as 3W)
     financed principal P = Total Paid − Total Interest
     monthly rental R     = Monthly Rental
     term n               = PERIOD (B11)
   The monthly rate is solved so the annuity amortizes to 0, so the
   schedule's totals match the sheet exactly.
========================================================= */

function bkNum(v) {
  return parseFloat(String(v == null ? "" : v).replace(/,/g, "")) || 0;
}
function bkFmt(n) {
  if (!isFinite(n)) n = 0;
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* Solve monthly rate i for R = P·i / (1 − (1+i)^−n) via bisection. */
function bkSolveRate(P, R, n) {
  if (P <= 0 || R <= 0 || n <= 0) return 0;
  if (R * n <= P + 0.01) return 0;
  const f = function (i) { return P * i / (1 - Math.pow(1 + i, -n)) - R; };
  let lo = 1e-9, hi = 1.0;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (f(lo) * fm <= 0) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

function setupBkScheduleToggle() {
  const btn = document.getElementById("bkScheduleToggle");
  if (!btn) return;
  const nb = btn.cloneNode(true);
  btn.parentNode.replaceChild(nb, btn);
  nb.addEventListener("click", function () {
    if (isBkScheduleVisible()) hideBkSchedule();
    else showBkSchedule();
  });
  hideBkSchedule();
}

function isBkScheduleVisible() {
  const s = document.getElementById("bkScheduleSection");
  return s && window.getComputedStyle(s).display !== "none";
}

function showBkSchedule() {
  const s = document.getElementById("bkScheduleSection");
  const b = document.getElementById("bkScheduleToggle");
  if (s) s.style.display = "block";
  if (b) b.textContent = "HIDE RENTAL SCHEDULE";
  renderBkSchedule();
}

function hideBkSchedule() {
  const s = document.getElementById("bkScheduleSection");
  const b = document.getElementById("bkScheduleToggle");
  if (s) s.style.display = "none";
  if (b) b.textContent = "SHOW RENTAL SCHEDULE";
}

function renderBkSchedule() {
  const body = document.getElementById("bkScheduleBody");
  if (!body) return;
  body.innerHTML = "";
  if (!bk_lastData) return;

  const o = bk_lastData.out || {};
  const inp = bk_lastData.inputs || {};
  const n = Math.round(bkNum(inp.B11 && inp.B11.value));   /* PERIOD is B11 in the new layout */
  const R = bkNum(o.monthlyRental);
  const P = bkNum(o.totPaid) - bkNum(o.totInterest);

  if (!bk_lastData.ready || n <= 0 || R <= 0 || P <= 0) {
    body.insertAdjacentHTML("beforeend",
      '<tr><td style="text-align:center;padding:14px">No schedule to show yet.</td></tr>');
    return;
  }

  const i = bkSolveRate(P, R, n);

  const head = document.createElement("tr");
  ["No", "Rental", "Interest", "Capital", "Balance"].forEach(function (h) {
    const td = document.createElement("td"); td.textContent = h; head.appendChild(td);
  });
  body.appendChild(head);

  let bal = P;
  for (let m = 1; m <= n; m++) {
    let interest = bal * i;
    let capital = R - interest;
    if (m === n) { capital = bal; interest = R - capital; if (interest < 0) interest = 0; }
    bal -= capital;
    if (bal < 0) bal = 0;
    const tr = document.createElement("tr");
    [String(m), bkFmt(R), bkFmt(interest), bkFmt(capital), bkFmt(bal)].forEach(function (v) {
      const td = document.createElement("td"); td.textContent = v; tr.appendChild(td);
    });
    body.appendChild(tr);
  }
}

/* Show / hide the Bike calculating spinner over the grid. */
function bk_setBusy(on) {
  const grid = document.getElementById("bkGrid");
  if (grid) grid.classList.toggle("tw-busy", !!on);
}

function setBikeValue(cell, value) {
  /* a number field that still holds what the sheet already has: no need to ask the server */
  const cur = bk_lastData && bk_lastData.inputs && bk_lastData.inputs[cell];
  if (cur && BK_SELECT_CELLS.indexOf(cell) === -1) {
    const v = String(value == null ? "" : value).trim(), c = String(cur.value == null ? "" : cur.value).trim();
    if ((v === "" && c === "") ||
        (v !== "" && c !== "" && /^[\d.,\s]+%?$/.test(v) && bkNum(v) === bkNum(c))) return;
  }

  const ckey = tabStateKey_("BK", bk_lastData, cell, value);
  if (ckey && tabAnswers[ckey]) { renderBike(tabAnswers[ckey]); return; }   /* already calculated: instant */

  bk_setBusy(true);
  api("setBike", [cell, value])
    .then(function (data) {
      if (data && data.ms != null) console.log("Bike " + cell + ": server " + data.ms + " ms");
      tabAnswerStore_(ckey, data);
      renderBike(data);
    })
    .catch(function (e) {
      console.error("Bike set error:", e);
      alert("Could not update the bike value.\n\n" + e.message);
      loadBike();                       /* put the fields back to what the sheet really holds */
    })
    .then(function () { bk_setBusy(false); });
}


/* =========================================================
   VEHICLE CHECKING TAB
   Make + model + year -> the server (backend/VehicleCheck.gs) reads the
   matching ads on ikman.lk and riyasewana.com and returns a price
   summary and the ads. riyasewana.com refuses the server; then (on a computer
   only) a link to the same search and a paste box are shown.
========================================================= */

var vc_ready = false;

/* Makes and models most often bought and sold in Sri Lanka (Make -> Model -> Year; see VC_YEARS).
   "Other" opens a text box for anything not listed. */
const VC_MODELS = {
  "Toyota": ["Aqua", "Allion", "Axio", "Belta", "Camry", "C-HR", "Corolla", "Corona", "Dyna", "Fortuner", "Hiace", "Hilux", "KDH",
             "Land Cruiser", "Land Cruiser Prado", "Noah", "Passo", "Premio", "Prius", "Raize", "Roomy", "Rush", "Shell", "Starlet", "TownAce", "Vios", "Vitz", "Yaris"],
  "Suzuki": ["A-Star", "Alto", "Celerio", "Dzire", "Ertiga", "Every", "Estilo", "Hustler", "Jimny", "Spacia",
             "Swift", "Vitara", "Wagon R", "Wagon R FX", "Wagon R Stingray", "GN125"],
  "Honda": ["Accord", "City", "Civic", "CR-V", "Fit", "Fit Shuttle", "Freed", "Grace", "Insight", "N Box", "Odyssey", "PCX", "Shuttle", "Vezel", "WR-V",
            "CB Shine", "CD 125", "Dio", "Hornet", "X-Blade"],
  "Nissan": ["Caravan", "Cefiro", "Clipper", "Dayz", "Leaf", "March", "Navara", "Note", "Roox", "Sunny", "Tiida", "Vanette", "X-Trail"],
  "Mitsubishi": ["Canter", "Fuso", "Lancer", "L300", "Montero", "Outlander", "Pajero", "L200", "Eclipse Cross", "Mirage", "eK Wagon"],
  "Mazda": ["Axela", "Bongo", "BT-50", "CX-3", "CX-5", "Demio", "Familia"],
  "Micro": ["Panda", "Trend", "MX7", "Actyon", "Kyron", "Rexton"],
  "Hyundai": ["Accent", "Creta", "Elantra", "Grand i10", "i20", "Santa Fe", "Tucson", "Venue"],
  "Kia": ["Cerato", "Picanto", "Rio", "Sorento", "Sportage", "Sonet", "Stonic"],
  "Daihatsu": ["Boon", "Hijet", "Mira", "Move", "Rocky", "Tanto", "Terios"],
  "Perodua": ["Axia", "Bezza", "Kelisa", "Myvi", "Viva"],
  "Tata": ["Ace", "Indica", "LPT 709", "Nano", "Super Ace", "Xenon"],
  "Mahindra": ["Bolero", "KUV100", "Maxximo", "Scorpio", "XUV500"],
  "Bajaj": ["RE Three Wheeler", "Catak", "Discover", "Platina", "Pulsar", "CT 100"],
  "TVS": ["King Three Wheeler", "Apache", "Metro", "Ntorq", "Scooty Pep"],
  "Hero": ["Dash", "Destini", "Hunk", "Maestro", "Pleasure", "Splendor"],
  "Yamaha": ["FZ", "Fascino", "Ray ZR", "R15"],
  "Audi": ["A3", "A4", "A5", "A6", "Q3", "Q5", "Q7"],
  "BMW": ["1 Series", "3 Series", "5 Series", "7 Series", "X1", "X3", "X5", "520D"],
  "BYD": ["Atto 3", "Dolphin", "Seal"],
  "Changan": ["Alsvin", "CS35 Plus", "CS55 Plus", "Hunter"],
  "Chevrolet": ["Cruze", "Spark", "Trailblazer"],
  "Chery": ["QQ", "Tiggo 4", "Tiggo 7"],
  "DFSK": ["Glory 330", "Glory 560", "K01", "K07"],
  "Ford": ["Everest", "Ranger", "Territory"],
  "Geely": ["Coolray", "Emgrand", "GX3 Pro"],
  "Haval": ["H6", "Jolion"],
  "Isuzu": ["D-Max", "Elf", "Fargo", "NPR"],
  "Ashok Leyland": ["Dost", "Partner"],
  "Hino": ["Dutro", "Ranger"],
  "JAC": ["J7", "JS4", "T8"],
  "Jeep": ["Cherokee", "Compass", "Wrangler"],
  "Land Rover": ["Defender", "Discovery", "Range Rover", "Range Rover Evoque"],
  "Lexus": ["ES", "LX", "NX", "RX"],
  "Mercedes-Benz": ["C-Class", "E-Class", "S-Class", "GLE", "GLC", "Sprinter"],
  "MG": ["3", "4", "5", "6", "ZS", "HS"],
  "Opel": ["Astra", "Corsa", "Crossland"],
  "Peugeot": ["2008", "3008", "406", "408"],
  "Proton": ["Gen-2", "Saga", "Wira"],
  "Renault": ["Kwid", "Triber", "Kangoo"],
  "Skoda": ["Octavia", "Kodiaq", "Superb"],
  "SsangYong": ["Actyon", "Korando", "Rexton"],
  "Subaru": ["Forester", "Impreza", "Legacy"],
  "Volkswagen": ["Golf", "Polo", "Tiguan", "Transporter"],
  "Volvo": ["S60", "XC40", "XC60", "XC90"]
};
const VC_VEHICLE_TYPES = ["Car", "SUV / Jeep", "Van / MPV", "Cab / Pickup", "Lorry", "Three Wheeler", "Motorcycle"];
/* Models not listed here are treated as Cars. */
const VC_MODEL_TYPES = {
  "Toyota": { "Dyna": "Lorry", "C-HR": "SUV / Jeep", "Fortuner": "SUV / Jeep", "Land Cruiser": "SUV / Jeep", "Land Cruiser Prado": "SUV / Jeep", "Raize": "SUV / Jeep", "Rush": "SUV / Jeep", "Hiace": "Van / MPV", "KDH": "Van / MPV", "Noah": "Van / MPV", "TownAce": "Van / MPV", "Shell": "Van / MPV", "Hilux": "Cab / Pickup" },
  "Suzuki": { "Ertiga": "Van / MPV", "Every": "Van / MPV", "Spacia": "Van / MPV", "Hustler": "SUV / Jeep", "Jimny": "SUV / Jeep", "Vitara": "SUV / Jeep", "GN125": "Motorcycle" },
  "Honda": { "CR-V": "SUV / Jeep", "Vezel": "SUV / Jeep", "WR-V": "SUV / Jeep", "Freed": "Van / MPV", "Fit Shuttle": "Van / MPV", "Odyssey": "Van / MPV", "PCX": "Motorcycle", "CB Shine": "Motorcycle", "CD 125": "Motorcycle", "Dio": "Motorcycle", "Hornet": "Motorcycle", "X-Blade": "Motorcycle" },
  "Nissan": { "Caravan": "Van / MPV", "Clipper": "Van / MPV", "Roox": "Van / MPV", "Vanette": "Van / MPV", "Navara": "Cab / Pickup", "X-Trail": "SUV / Jeep" },
  "Mitsubishi": { "Canter": "Lorry", "Fuso": "Lorry", "Montero": "SUV / Jeep", "Outlander": "SUV / Jeep", "Pajero": "SUV / Jeep", "Eclipse Cross": "SUV / Jeep", "L200": "Cab / Pickup", "L300": "Van / MPV" },
  "Mazda": { "BT-50": "Cab / Pickup", "CX-3": "SUV / Jeep", "CX-5": "SUV / Jeep", "Bongo": "Van / MPV" },
  "Micro": { "Actyon": "SUV / Jeep", "Kyron": "SUV / Jeep", "Rexton": "SUV / Jeep" },
  "Hyundai": { "Creta": "SUV / Jeep", "Santa Fe": "SUV / Jeep", "Tucson": "SUV / Jeep", "Venue": "SUV / Jeep" },
  "Kia": { "Sorento": "SUV / Jeep", "Sportage": "SUV / Jeep", "Sonet": "SUV / Jeep", "Stonic": "SUV / Jeep" },
  "Audi": { "Q3": "SUV / Jeep", "Q5": "SUV / Jeep", "Q7": "SUV / Jeep" },
  "BMW": { "X1": "SUV / Jeep", "X3": "SUV / Jeep", "X5": "SUV / Jeep" },
  "BYD": { "Atto 3": "SUV / Jeep", "Dolphin": "Car", "Seal": "Car" },
  "Ford": { "Everest": "SUV / Jeep", "Ranger": "Cab / Pickup" },
  "Haval": { "H6": "SUV / Jeep", "Jolion": "SUV / Jeep" },
  "Isuzu": { "D-Max": "Cab / Pickup", "Fargo": "Van / MPV", "Elf": "Lorry", "NPR": "Lorry" },
  "Ashok Leyland": { "Dost": "Lorry", "Partner": "Lorry" },
  "Hino": { "Dutro": "Lorry", "Ranger": "Lorry" },
  "JAC": { "T8": "Cab / Pickup" },
  "Jeep": { "Cherokee": "SUV / Jeep", "Compass": "SUV / Jeep", "Wrangler": "SUV / Jeep" },
  "Land Rover": { "Defender": "SUV / Jeep", "Discovery": "SUV / Jeep", "Range Rover": "SUV / Jeep", "Range Rover Evoque": "SUV / Jeep" },
  "Lexus": { "LX": "SUV / Jeep", "NX": "SUV / Jeep", "RX": "SUV / Jeep" },
  "Mercedes-Benz": { "GLE": "SUV / Jeep", "GLC": "SUV / Jeep", "Sprinter": "Van / MPV" },
  "MG": { "ZS": "SUV / Jeep", "HS": "SUV / Jeep" },
  "Renault": { "Kangoo": "Van / MPV" },
  "SsangYong": { "Actyon": "SUV / Jeep", "Korando": "SUV / Jeep", "Rexton": "SUV / Jeep" },
  "Subaru": { "Forester": "SUV / Jeep" },
  "Volkswagen": { "Tiguan": "SUV / Jeep", "Transporter": "Van / MPV" },
  "Volvo": { "XC40": "SUV / Jeep", "XC60": "SUV / Jeep", "XC90": "SUV / Jeep" },
  "Daihatsu": { "Hijet": "Van / MPV", "Rocky": "SUV / Jeep", "Terios": "SUV / Jeep" },
  "Tata": { "LPT 709": "Lorry", "Ace": "Lorry", "Super Ace": "Cab / Pickup", "Xenon": "Cab / Pickup" },
  "Mahindra": { "Bolero": "SUV / Jeep", "KUV100": "SUV / Jeep", "Maxximo": "Cab / Pickup", "Scorpio": "SUV / Jeep", "XUV500": "SUV / Jeep" },
  "Bajaj": { "RE Three Wheeler": "Three Wheeler", "Catak": "Motorcycle", "Discover": "Motorcycle", "Platina": "Motorcycle", "Pulsar": "Motorcycle", "CT 100": "Motorcycle" },
  "TVS": { "King Three Wheeler": "Three Wheeler", "Apache": "Motorcycle", "Metro": "Motorcycle", "Ntorq": "Motorcycle", "Scooty Pep": "Motorcycle" },
  "Hero": { "Dash": "Motorcycle", "Destini": "Motorcycle", "Hunk": "Motorcycle", "Maestro": "Motorcycle", "Pleasure": "Motorcycle", "Splendor": "Motorcycle" },
  "Yamaha": { "FZ": "Motorcycle", "Fascino": "Motorcycle", "Ray ZR": "Motorcycle", "R15": "Motorcycle" }
};
function vcTypeFor(make, model) { return ((VC_MODEL_TYPES[make] || {})[model]) || "Car"; }
/* Years each model was made: [first, last] (0 = still made). Approximate; a
   model not listed here (or "Other") shows every year from VC_FIRST_YEAR. */
const VC_YEARS = {
  "Toyota": { "Aqua": [2011, 0], "Allion": [2001, 2021], "Axio": [2006, 0], "Belta": [2005, 0], "Camry": [1990, 0],
    "C-HR": [2016, 0], "Corolla": [1990, 0], "Fortuner": [2005, 0], "Hiace": [1990, 0], "Hilux": [1990, 0], "KDH": [2004, 0],
    "Land Cruiser": [1990, 0], "Land Cruiser Prado": [1990, 0], "Passo": [2004, 0], "Premio": [2001, 2021], "Prius": [1997, 0],
    "Raize": [2019, 0], "Roomy": [2016, 0], "Rush": [2006, 0], "Vitz": [1999, 2019], "Yaris": [2005, 0] },
  "Suzuki": { "A-Star": [2008, 2015], "Alto": [1990, 0], "Celerio": [2008, 0], "Dzire": [2008, 0], "Ertiga": [2012, 0],
    "Every": [1990, 0], "Estilo": [2006, 2014], "Hustler": [2014, 0], "Jimny": [1990, 0], "Spacia": [2013, 0],
    "Swift": [2000, 0], "Vitara": [1990, 0], "Wagon R": [1993, 0], "Wagon R FX": [2003, 2017], "Wagon R Stingray": [2007, 0] },
  "Honda": { "Civic": [1990, 0], "CR-V": [1995, 0], "Fit": [2001, 0], "Fit Shuttle": [2011, 2015], "Freed": [2008, 0],
    "Grace": [2014, 2020], "Insight": [1999, 2022], "Vezel": [2013, 0], "WR-V": [2017, 0],
    "CB Shine": [2006, 0], "CD 125": [1990, 0], "Dio": [1990, 0], "Hornet": [2015, 0], "X-Blade": [2018, 0] },
  "Nissan": { "Caravan": [1990, 0], "Dayz": [2013, 0], "Leaf": [2010, 0], "March": [1990, 0], "Navara": [1997, 0],
    "Note": [2004, 0], "Sunny": [1990, 0], "Tiida": [2004, 2016], "X-Trail": [2000, 0] },
  "Mitsubishi": { "Lancer": [1990, 2017], "Montero": [1990, 2021], "Outlander": [2001, 0], "Pajero": [1990, 2021],
    "L200": [1990, 0], "Eclipse Cross": [2017, 0], "Mirage": [1990, 0], "eK Wagon": [2001, 0] },
  "Mazda": { "Axela": [2003, 2019], "BT-50": [2006, 0], "CX-3": [2015, 0], "CX-5": [2012, 0], "Demio": [1996, 2019],
    "Familia": [1990, 2004] },
  "Micro": { "Panda": [2008, 2014], "Trend": [2010, 2015], "MX7": [2011, 2015], "Actyon": [2006, 2015],
    "Kyron": [2005, 2014], "Rexton": [2001, 2015] },
  "Hyundai": { "Accent": [1994, 0], "Creta": [2014, 0], "Elantra": [1990, 0], "Grand i10": [2013, 0], "i20": [2008, 0],
    "Santa Fe": [2000, 0], "Tucson": [2004, 0], "Venue": [2019, 0] },
  "Kia": { "Picanto": [2004, 0], "Rio": [1999, 0], "Sorento": [2002, 0], "Sportage": [1993, 0], "Sonet": [2020, 0],
    "Stonic": [2017, 0] },
  "Daihatsu": { "Boon": [2004, 0], "Hijet": [1990, 0], "Mira": [1990, 0], "Move": [1995, 0], "Rocky": [2019, 0],
    "Tanto": [2003, 0], "Terios": [1997, 0] },
  "Perodua": { "Axia": [2014, 0], "Bezza": [2016, 0], "Kelisa": [2001, 2007], "Myvi": [2005, 0], "Viva": [2007, 2014] },
  "Tata": { "Ace": [2005, 0], "Indica": [1998, 2018], "Nano": [2008, 2019], "Super Ace": [2008, 0], "Xenon": [2007, 0] },
  "Mahindra": { "Bolero": [2000, 0], "KUV100": [2016, 0], "Maxximo": [2010, 0], "Scorpio": [2002, 0], "XUV500": [2011, 2021] },
  "Bajaj": { "RE Three Wheeler": [1990, 0], "Discover": [2004, 0], "Platina": [2006, 0], "Pulsar": [2001, 0], "CT 100": [2004, 0] },
  "TVS": { "King Three Wheeler": [2008, 0], "Apache": [2005, 0], "Metro": [2009, 0], "Ntorq": [2018, 0], "Scooty Pep": [2005, 0] },
  "Hero": { "Dash": [2014, 0], "Destini": [2018, 0], "Hunk": [2007, 0], "Maestro": [2012, 0], "Pleasure": [2006, 0],
    "Splendor": [1994, 0] },
  "Yamaha": { "FZ": [2008, 0], "Fascino": [2015, 0], "Ray ZR": [2016, 0], "R15": [2008, 0] },
  "BYD": { "Atto 3": [2022, 0], "Dolphin": [2021, 0], "Seal": [2022, 0] }
};
/* Common grades as sellers write them in ad titles. Models not listed have no
   Grade choice (the Grade dropdown stays on "any grade"). */
const VC_GRADES = {
  "Toyota": { "Aqua": ["S", "G", "L", "X-Urban", "Crossover", "Z"], "Axio": ["X", "G", "Luxel", "Hybrid"],
    "Allion": ["A15", "A18", "G"], "Premio": ["F", "G", "X", "EX"], "Prius": ["S", "G", "L", "A", "Touring"],
    "Vitz": ["F", "U", "RS", "Jewela", "Safety"], "Yaris": ["X", "G", "Z", "Hybrid"], "C-HR": ["S", "G", "GT"],
    "Corolla": ["Hybrid", "G", "X"], "Passo": ["X", "Moda"], "Raize": ["X", "G", "Z"], "Roomy": ["X", "G", "Custom"],
    "Land Cruiser Prado": ["TX", "TZ"], "KDH": ["GL", "DX", "Super GL"] },
  "Suzuki": { "Wagon R": ["FX", "FZ", "Hybrid"], "Alto": ["L", "S", "X", "800", "K10"], "Swift": ["RS", "XG", "XL", "Hybrid"],
    "Spacia": ["Hybrid X", "Custom"], "Hustler": ["G", "X", "Turbo"], "Every": ["PA", "PC", "Join"] },
  "Honda": { "Vezel": ["Hybrid", "Hybrid Z", "RS", "X", "Z", "e:HEV"], "Fit": ["13G", "15X", "Hybrid", "RS", "L", "Home"],
    "Grace": ["Hybrid DX", "Hybrid LX", "Hybrid EX"], "Civic": ["EX", "LX", "Type R"], "Insight": ["G", "L", "EX"],
    "Freed": ["G", "Hybrid", "Spike"], "Fit Shuttle": ["Hybrid", "Hybrid C"] },
  "Nissan": { "Leaf": ["S", "X", "G", "e+"], "Note": ["e-Power", "X", "Medalist"], "Dayz": ["X", "S", "Highway Star"],
    "X-Trail": ["20X", "Hybrid", "Mode Premier"], "March": ["S", "X", "Bolero"] },
  "Mitsubishi": { "Outlander": ["PHEV", "G", "24G"], "Montero": ["Sport", "GLS"], "eK Wagon": ["E", "M", "G"] },
  "Mazda": { "Axela": ["15S", "Hybrid", "20S"], "Demio": ["13C", "XD", "13S"] },
  "Daihatsu": { "Mira": ["e:S", "X", "G"], "Move": ["X", "Custom"], "Tanto": ["X", "Custom"] },
  "Perodua": { "Axia": ["E", "G", "SE", "AV"], "Bezza": ["G", "X", "AV"], "Myvi": ["G", "X", "H", "AV"] }
};
/* Approximate year availability for grades whose production periods differ
   materially. Each entry is [first year, last year]; 0 means still current.
   A grade that is not listed keeps the model's full year range rather than guessing,
   so add its [first, last] here when you know it. Always keep the range inside the
   model's own VC_YEARS range, or the Year list comes out empty. */
const VC_GRADE_YEARS = {
  "Toyota": {
    "Aqua": { "S": [2011, 0], "G": [2011, 0], "L": [2011, 2017], "X-Urban": [2014, 2017], "Crossover": [2017, 2021], "Z": [2021, 0] },
    "Axio": { "X": [2006, 0], "G": [2006, 2023], "Luxel": [2006, 2012], "Hybrid": [2013, 2023] },
    "Vitz": { "F": [1999, 2019], "U": [1999, 2019], "RS": [2001, 2019], "Jewela": [2010, 2019], "Safety": [2017, 2019] },
    "Prius": { "S": [1997, 0], "G": [1997, 0], "L": [2009, 2015], "A": [2015, 0], "Touring": [2009, 0] },
    "Allion": { "A15": [2001, 2021], "A18": [2001, 2021], "G": [2007, 2021] },
    "Premio": { "F": [2001, 2021], "G": [2001, 2021], "X": [2001, 2021], "EX": [2007, 2021] },
    "Yaris": { "Hybrid": [2012, 0], "Z": [2020, 0] },
    "Corolla": { "Hybrid": [2013, 0] },
    "Passo": { "Moda": [2010, 0] }
  },
  "Suzuki": {
    "Wagon R": { "FX": [1996, 0], "FZ": [2012, 0], "Hybrid": [2017, 0] },
    "Alto": { "L": [1990, 0], "S": [1990, 0], "X": [1990, 0], "800": [2012, 2019], "K10": [2000, 0] },
    "Swift": { "RS": [2004, 0], "XG": [2004, 0], "XL": [2004, 0], "Hybrid": [2017, 0] }
  },
  "Honda": {
    "Vezel": { "Hybrid": [2013, 0], "Hybrid Z": [2013, 2021], "RS": [2016, 0], "X": [2013, 0], "Z": [2013, 2021], "e:HEV": [2021, 0] },
    "Fit": { "13G": [2013, 2020], "15X": [2007, 2013], "Hybrid": [2010, 2020], "RS": [2007, 2020], "L": [2013, 0], "Home": [2020, 0] },
    "Grace": { "Hybrid DX": [2014, 2020], "Hybrid LX": [2014, 2020], "Hybrid EX": [2014, 2020] },
    "Insight": { "G": [2009, 2014], "L": [2009, 2014] },
    "Freed": { "Hybrid": [2011, 0], "Spike": [2010, 2016] },
    "Civic": { "Type R": [1997, 0] }
  },
  "Nissan": {
    "Leaf": { "S": [2010, 0], "X": [2010, 0], "G": [2010, 0], "e+": [2019, 0] },
    "Note": { "e-Power": [2016, 0], "X": [2004, 0], "Medalist": [2012, 2020] },
    "Dayz": { "X": [2013, 0], "S": [2013, 0], "Highway Star": [2013, 0] },
    "X-Trail": { "20X": [2000, 2022], "Hybrid": [2015, 2022], "Mode Premier": [2015, 2022] }
  },
  "Mitsubishi": { "Outlander": { "PHEV": [2013, 0] } },
  "Mazda": { "Axela": { "Hybrid": [2013, 2019] }, "Demio": { "XD": [2014, 2019] } },
  "Daihatsu": { "Mira": { "e:S": [2011, 2018] } },
  "Perodua": { "Myvi": { "G": [2015, 0], "X": [2015, 0], "H": [2015, 0], "AV": [2017, 0] } }
};
const VC_OTHER = "__other";
const VC_FIRST_YEAR = 1990;

/* Years of a whole make: from its oldest model's first year to its newest
   model's last year (0 = still made). Unlisted make -> every year. */
function vcMakeRange(make) {
  const models = VC_YEARS[make];
  if (!models) return [VC_FIRST_YEAR, 0];
  const ranges = Object.keys(models).map(function (m) { return models[m]; });
  const first = Math.min.apply(null, ranges.map(function (r) { return r[0]; }));
  const last = ranges.some(function (r) { return !r[1]; }) ? 0 : Math.max.apply(null, ranges.map(function (r) { return r[1]; }));
  return [first, last];
}

/* Year list, newest first. The range comes from the first of these we know:
   the selected grade, then the model, then the make. ik = the years ikman.lk has
   ads for ({ model, make }: { min, max } or null); they replace our own model / make
   ranges, and a grade's range is kept inside the ikman model range. */
function vcYearsFor(make, model, grade, ik) {
  const now = new Date().getFullYear();
  ik = ik || {};
  const toRange = function (r) { return r ? [r.min, r.max >= now ? 0 : r.max] : null; };
  const base = toRange(ik.model) || (VC_YEARS[make] || {})[model] ||
               (model ? null : toRange(ik.make)) || vcMakeRange(make);
  let range = base;
  const g = ((VC_GRADE_YEARS[make] || {})[model] || {})[grade];
  if (g) {
    const first = Math.max(g[0], base[0]), last = Math.min(g[1] || now, base[1] || now);
    if (first <= last) range = [first, g[1] || base[1] ? last : 0];
  }
  const first = Math.max(range[0], VC_FIRST_YEAR);
  const last = range[1] || now;
  const out = [];
  for (let y = last; y >= first; y--) out.push(vcPair(String(y)));
  return out;
}

/* items: [value, text] or [value, text, ikmanKey] */
function vcFill(sel, items, first) {
  /* Make and Model lists: A to Z ("Other…" stays last) */
  if (sel.id === "vcMake" || sel.id === "vcModel")
    items = items.filter(function (it) { return it[0] !== VC_OTHER; })
      .sort(function (a, b) { return String(a[0]).localeCompare(String(b[0]), "en", { numeric: true, sensitivity: "base" }); })
      .concat(items.filter(function (it) { return it[0] === VC_OTHER; }));
  sel.innerHTML = "";
  [first].concat(items).forEach(function (it) {
    const o = document.createElement("option");
    o.value = it[0]; o.textContent = it[1];
    if (it[2]) o.dataset.key = it[2];
    sel.appendChild(o);
  });
}

/* ikman.lk key of the selected option ("" for our own list or "Other…") */
function vcKeyOf(sel) {
  const o = sel.options[sel.selectedIndex];
  return (o && o.dataset.key) || "";
}

/* ikman.lk list of brands / models / years (server-cached); null when ikman can't be read. */
function vcIkman(type, brandKey, modelKey) {
  return api("vcIkman", [type, brandKey || "", modelKey || ""]).catch(function (e) {
    if (e.access) showGate(e.access);
    return null;
  });
}
function vcIkItems(list) {
  return list.map(function (x) { return [x.label, x.label + " (" + x.count + ")", x.key]; });
}

function vcPair(v) { return [v, v]; }

/* show / hide the "Other" text box next to a dropdown */
function vcOtherToggle(sel, box) {
  box.hidden = sel.value !== VC_OTHER;
  box.required = !box.hidden;
  if (!box.hidden) box.focus();
}

/* TYPE TO SEARCH: a text box over a <select>. Typing a few letters lists the matching options
   (names that start with the letters first); tapping one selects it in the real <select>, which then
   fires "change" as before. The <select> stays in the page (hidden), so the rest of the code is unchanged. */
function vcCombo(sel) {
  const wrap = document.createElement("div");
  wrap.className = "vcCombo";
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  sel.required = false;              /* Check itself says "Please select a make and model." */
  sel.tabIndex = -1;
  const inp = document.createElement("input");
  inp.type = "text"; inp.className = "vcComboIn"; inp.autocomplete = "off"; inp.spellcheck = false;
  inp.setAttribute("autocapitalize", "off"); inp.setAttribute("role", "combobox");
  const list = document.createElement("ul");
  list.className = "vcComboList"; list.hidden = true;
  wrap.appendChild(inp); wrap.appendChild(list);
  let shown = [], active = -1;

  const optText = function (o) { return o.textContent; };
  const sync = function () {
    const o = sel.options[sel.selectedIndex];
    inp.value = o && o.value ? optText(o) : "";
    inp.placeholder = sel.options[0] ? optText(sel.options[0]) : "";
    inp.disabled = sel.disabled;
  };
  const close = function () { list.hidden = true; active = -1; };
  const paint = function () {
    list.innerHTML = shown.map(function (o, i) {
      return '<li data-i="' + i + '"' + (i === active ? ' class="on"' : '') + '>' + escapeHtml(optText(o)) + '</li>';
    }).join("") || '<li class="none">No match. Choose "Other…" to type it.</li>';
    list.hidden = false;
    const on = list.querySelector("li.on");
    if (on) on.scrollIntoView({ block: "nearest" });
  };
  const filter = function (q) {
    q = q.trim().toLowerCase();
    const opts = Array.prototype.slice.call(sel.options).filter(function (o) { return o.value; });
    if (!q) { shown = opts; }
    else {
      const starts = [], word = [], has = [];   /* "pr": Premio, Prius, then Land Cruiser Prado */
      opts.forEach(function (o) {
        const t = optText(o).toLowerCase();
        if (o.value === VC_OTHER) return;
        if (t.indexOf(q) === 0) starts.push(o);
        else if (t.split(/[\s\-]+/).some(function (w) { return w.indexOf(q) === 0; })) word.push(o);
        else if (t.indexOf(q) >= 0) has.push(o);
      });
      shown = starts.concat(word, has, opts.filter(function (o) { return o.value === VC_OTHER; }));
    }
    active = q && shown.length ? 0 : -1;
    paint();
  };
  const choose = function (o) {
    close();
    if (!o) { sync(); return; }
    if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event("change", { bubbles: true })); }
    sync();
    inp.blur();
  };

  inp.addEventListener("focus", function () { if (!sel.disabled) { inp.select(); filter(""); } });
  inp.addEventListener("input", function () { filter(inp.value); });
  inp.addEventListener("blur", function () { setTimeout(function () { close(); sync(); }, 150); });
  inp.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (list.hidden) { filter(""); return; }
      active = Math.max(0, Math.min(shown.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      paint();
    } else if (e.key === "Enter") {
      if (!list.hidden) { e.preventDefault(); choose(shown[active >= 0 ? active : 0]); }
    } else if (e.key === "Escape") { close(); sync(); }
  });
  /* mousedown (not click) so the text box keeps focus; the label around it must not re-target the click */
  list.addEventListener("mousedown", function (e) { e.preventDefault(); });
  list.addEventListener("click", function (e) {
    e.preventDefault(); e.stopPropagation();
    const li = e.target.closest("li[data-i]");
    if (li) choose(shown[Number(li.dataset.i)]);
  });
  /* keep the text box in step when the code refills, enables or sets the <select> */
  new MutationObserver(sync).observe(sel, { childList: true, attributes: true, attributeFilter: ["disabled"] });
  sel.addEventListener("change", sync);
  const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  Object.defineProperty(sel, "value", { configurable: true,
    get: function () { return d.get.call(this); },
    set: function (v) { d.set.call(this, v); sync(); } });
  sync();
}

function setupVehicleCheck() {
  if (vc_ready) return;
  vc_ready = true;
  vcCombo(document.getElementById("vcMake"));
  vcCombo(document.getElementById("vcModel"));
  const typeSel = document.getElementById("vcType");
  const makeSel = document.getElementById("vcMake"), modelSel = document.getElementById("vcModel");
  const yearSel = document.getElementById("vcYear");
  const makeOther = document.getElementById("vcMakeOther"), modelOther = document.getElementById("vcModelOther");

  vcFill(typeSel, VC_VEHICLE_TYPES.map(vcPair), ["", "Select vehicle type"]);
  vcFill(document.getElementById("vcCountry"), VC_COUNTRIES.map(vcPair), ["", "Any country"]);
  vcFill(makeSel, [], ["", "Select a vehicle type first"]);
  makeSel.disabled = true;
  vcFill(modelSel, [], ["", "Select a make first"]);
  modelSel.disabled = true;
  /* Grade depends on the model; disabled when we list no grades for it */
  const gradeSel = document.getElementById("vcGrade");
  const fillGrades = function () {
    const g = (VC_GRADES[makeSel.value] || {})[modelSel.value] || [];
    vcFill(gradeSel, g.map(vcPair), ["", g.length ? "Any grade" : "No grades"]);
    gradeSel.disabled = !g.length;
  };
  fillGrades();

  /* Years ikman.lk has ads for: of the chosen make, and of the chosen model. */
  const ik = { make: null, model: null };
  /* Each dropdown change bumps this; an ikman answer for an older choice is ignored. */
  let seq = 0;

  /* Year depends on the selected grade's production years; with no (known) grade
     on the model's, and with no model on the make's. */
  const fillYears = function () {
    if (!makeSel.value) {
      vcFill(yearSel, [], ["", "Select a make first"]);
      yearSel.disabled = true;
      return;
    }
    const keep = yearSel.value;
    vcFill(yearSel, vcYearsFor(makeSel.value, modelSel.value, gradeSel.value, ik), ["", "Any year"]);
    yearSel.disabled = false;
    if (keep && yearSel.querySelector('option[value="' + keep + '"]')) yearSel.value = keep;
  };
  fillYears();

  const loading = function (sel) { vcFill(sel, [], ["", "Loading…"]); sel.disabled = true; };

  typeSel.addEventListener("change", function () {
    const type = typeSel.value, my = ++seq;
    ik.make = ik.model = null;
    vcFill(modelSel, [], ["", "Select a make first"]);
    modelSel.disabled = true;
    vcOtherToggle(makeSel, makeOther);
    vcOtherToggle(modelSel, modelOther);
    fillGrades();
    if (!type) {
      vcFill(makeSel, [], ["", "Select a vehicle type first"]);
      makeSel.disabled = true;
      fillYears();
      return;
    }
    loading(makeSel);
    fillYears();
    vcIkman(type).then(function (r) {
      if (my !== seq) return;
      let items;
      if (r && r.brands.length) items = vcIkItems(r.brands);
      else items = Object.keys(VC_MODELS).filter(function (make) {   /* ikman not readable: our own list */
        return VC_MODELS[make].some(function (model) { return vcTypeFor(make, model) === type; });
      }).map(vcPair);
      vcFill(makeSel, items.concat([[VC_OTHER, "Other…"]]), ["", "Select make"]);
      makeSel.disabled = false;
    });
  });

  makeSel.addEventListener("change", function () {
    const m = makeSel.value, key = vcKeyOf(makeSel), my = ++seq;
    ik.make = ik.model = null;
    vcOtherToggle(makeSel, makeOther);
    const ownModels = function () {
      return (VC_MODELS[m] || []).filter(function (model) { return vcTypeFor(m, model) === typeSel.value; }).map(vcPair);
    };
    const done = function (items) {
      vcFill(modelSel, items.concat([[VC_OTHER, "Other…"]]), ["", "Select model"]);
      modelSel.disabled = false;
      if (m === VC_OTHER) modelSel.value = VC_OTHER;   /* unlisted make -> type the model too */
      vcOtherToggle(modelSel, modelOther);
      fillGrades();
      fillYears();
    };
    if (!m) {
      vcFill(modelSel, [], ["", "Select a make first"]);
      modelSel.disabled = true;
      vcOtherToggle(modelSel, modelOther);
      fillGrades();
      fillYears();
      return;
    }
    if (!key) { done(ownModels()); if (m === VC_OTHER) makeOther.focus(); return; }
    loading(modelSel);
    fillGrades();
    fillYears();
    vcIkman(typeSel.value, key).then(function (r) {
      if (my !== seq) return;
      ik.make = r && r.years;
      done(r && r.models.length ? vcIkItems(r.models) : ownModels());
    });
  });

  modelSel.addEventListener("change", function () {
    const key = vcKeyOf(modelSel), my = ++seq;
    ik.model = null;
    vcOtherToggle(modelSel, modelOther);
    fillGrades();
    fillYears();
    if (!key) return;
    vcIkman(typeSel.value, vcKeyOf(makeSel), key).then(function (r) {
      if (my !== seq) return;
      ik.model = r && r.years;
      fillYears();
    });
  });
  /* With a grade chosen, offer only the years that really have ads for that grade on ikman.lk
     (each year is counted from ikman). While waiting, or if ikman cannot be read, our own
     production-year table (VC_GRADE_YEARS) is used. */
  let gseq = 0;
  const refineYears = function () {
    const g = gradeSel.value, my = ++gseq;
    if (!g || !makeSel.value || !modelSel.value || makeSel.value === VC_OTHER || modelSel.value === VC_OTHER) return;
    const cand = vcYearsFor(makeSel.value, modelSel.value, g, ik).map(function (p) { return Number(p[0]); });
    if (!cand.length) return;
    const keep = yearSel.value;
    vcFill(yearSel, [], ["", "Checking years…"]);
    yearSel.disabled = true;
    api("vcGradeYears", [typeSel.value, vcKeyOf(makeSel), vcKeyOf(modelSel), makeSel.value, modelSel.value, g,
                         Math.min.apply(null, cand), Math.max.apply(null, cand)])
      .then(function (r) {
        if (my !== gseq || gradeSel.value !== g) return;
        const ys = (r && r.years) || [];
        if (ys.length) {
          ys.sort(function (a, b) { return b.y - a.y; });
          vcFill(yearSel, ys.map(function (x) { return [String(x.y), x.y + " (" + x.n + ")"]; }), ["", "Any year"]);
          yearSel.disabled = false;
          if (keep && yearSel.querySelector('option[value="' + keep + '"]')) yearSel.value = keep;
        } else fillYears();
      })
      .catch(function () { if (my === gseq) fillYears(); });
  };
  gradeSel.addEventListener("change", function () { fillYears(); refineYears(); });
  /* common chassis code under the form: any change of make / model / grade / year */
  document.getElementById("vcForm").addEventListener("change", function (e) {
    if (e.target && e.target.id === "vcValGrade") { vcShowGrade(document.getElementById("vcOut")); return; }   /* only the graded value changes */
    setTimeout(vcShowChassis, 0); vcClearResults();
  });
  setupCrScan();
  document.getElementById("vcForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    runVehicleCheck();
  });
}

/* CLIPBOARD: after the officer copies the riyasewana page (Ctrl+A, Ctrl+C) and comes back to this tab, the copied
   text is read here (the browser asks permission once), the prices are found and calculated: no paste, no button.
   It only happens while the riyasewana helper is showing, and only for a new copy that holds several "Rs." prices.
   The text stays in this browser and is not sent anywhere. */
var vcClipBase = null;
function vcClipTry() {
  const box = document.getElementById("vcPasteBox"), btn = document.getElementById("vcPasteBtn");
  if (!box || !btn || !navigator.clipboard || !navigator.clipboard.readText) return;
  navigator.clipboard.readText().then(function (t) {
    t = String(t || "");
    if (t.indexOf("MCRIYA2:") === 0) { if (t !== vcClipBase) { vcClipBase = t; vcRiyaData(t.slice(8)); } return; }   /* one-click button */
    if (box.hidden || btn.hidden) return;
    if (!t || t === vcClipBase || t.length < 300 || vcPastePrices(t).length < 3) return;
    vcClipBase = t;
    box.value = t;
    btn.click();
  }, function () { /* no permission: the paste box still works */ });
}
document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") vcClipTry(); });
window.addEventListener("focus", vcClipTry);

/* ESTIMATED MARKET VALUE = the "pooled median": every ad price from ikman.lk and riyasewana.com in ONE
   list, the middle price of that list, rounded to the nearest Rs 10,000. Each ad counts once, so the site with more
   ads weighs more and a few extreme prices do not move it. On a computer, until the riyasewana prices are calculated,
   it says how to include them; on a phone riyasewana is not offered (copying a whole page is not practical there). */
var vcMedian = { ikman: [], riya: [] };      /* the ad prices of each site */

/* COUNTRY: only models made in more than one country are valued by country (their prices differ).
   The ad title tells the country ("Alto Japan", "Indian Alto"). The value uses the ads of the chosen country when there
   are 3 or more; else the ads that name another country are left out and the rest are used. All other models: every ad. */
const VC_MULTI_COUNTRY = {
  "Suzuki": { "Alto": ["Japan", "India"], "Wagon R": ["Japan", "India"], "Swift": ["Japan", "India"] },
  "Toyota": { "KDH": ["Japan", "Malaysia"], "Hiace": ["Japan", "Malaysia"] }
};
const VC_AD_COUNTRY = { "Japan": /\bjapan|\bjapanese\b|\bjdm\b/i, "India": /\bindia|\bmaruti\b/i, "Malaysia": /\bmalaysia/i };
var vcCty = { ikman: null, riya: null };   /* per site: { same, other, none } when the model is valued by country */
function vcCountryRule() {
  const c = vcLastCheck || {}, list = ((VC_MULTI_COUNTRY[c.make] || {})[c.model]) || null;
  return list && c.country && list.indexOf(c.country) >= 0 ? { country: c.country, list: list } : null;
}
function vcAdCountry(title, list) {
  const hit = list.filter(function (k) { return VC_AD_COUNTRY[k] && VC_AD_COUNTRY[k].test(String(title || "")); });
  return hit.length === 1 ? hit[0] : "";
}
/* ads -> the prices that count for the estimate (and the split, for the note) */
function vcCtyPrices(site, ads) {
  const all = (ads || []).filter(function (a) { return Number(a.priceValue) > 0; }), rule = vcCountryRule();
  vcCty[site] = null;
  if (!rule) return all.map(function (a) { return Number(a.priceValue); });
  const same = [], other = [], none = [];
  all.forEach(function (a) { const k = vcAdCountry(a.title, rule.list); (k === rule.country ? same : k ? other : none).push(a); });
  vcCty[site] = { same: same.length, other: other.length, none: none.length, usedSame: same.length >= 3 };
  return (same.length >= 3 ? same : same.concat(none)).map(function (a) { return Number(a.priceValue); });
}
function vcCtyNote() {
  const rule = vcCountryRule();
  if (!rule) return "";
  const t = { same: 0, other: 0, none: 0, n: 0, usedSame: 0 };
  ["ikman", "riya"].forEach(function (k) { const x = vcCty[k]; if (!x || !(x.same + x.other + x.none)) return; t.n++; t.same += x.same; t.other += x.other; t.none += x.none; if (x.usedSame) t.usedSame++; });
  if (!t.n) return "";
  const C = rule.country, others = rule.list.filter(function (x) { return x !== C; }).join(" / ");
  return '<span class="vcRange">🌏 ' + escapeHtml(rule.list.join(" and ")) + ' both make this model, so the value is for <b>' + escapeHtml(C) + '</b>: ' +
    (t.usedSame === t.n ? 'only the ' + t.same + ' ads that say ' + escapeHtml(C) + ' are used'
                        : t.same + ' ads say ' + escapeHtml(C) + ', ' + t.none + ' do not say the country (used)') +
    (t.other ? '; ' + t.other + ' ' + escapeHtml(others) + ' ads left out' : '') + '.</span>';
}
function vcValuation() {
  const parts = [["ikman.lk", vcMedian.ikman], ["riyasewana.com", vcMedian.riya]]
    .filter(function (p) { return p[1].length; });
  const all = [].concat.apply([], parts.map(function (p) { return p[1]; })).filter(function (v) { return v > 0; })
    .sort(function (x, y) { return x - y; });
  const n = all.length;
  if (!n) return null;
  const med = n % 2 ? all[(n - 1) / 2] : (all[n / 2 - 1] + all[n / 2]) / 2;
  /* PRICE RANGE: the middle half of the ad prices (25th to 75th percentile), rounded to Rs 10,000 */
  const q = function (f) { const x = (n - 1) * f, lo = Math.floor(x), hi = Math.ceil(x); return Math.round((all[lo] + (all[hi] - all[lo]) * (x - lo)) / 10000) * 10000; };
  return { value: Math.round(med / 10000) * 10000, n: n, parts: parts, lo: n >= 4 ? q(0.25) : 0, hi: n >= 4 ? q(0.75) : 0 };
}
function vcShowValuation(out) {
  const old = out.querySelector("#vcValBox"); if (old) old.remove();
  const v = vcValuation();
  if (!v) return;
  const from = v.parts.map(function (p) { return p[0] + " " + p[1].length; }).join(" + ");
  const riyaTip = !vcMedian.riya.length && out.querySelector("#vcPasteBtn") ? " Calculate the riyasewana prices below to include riyasewana.com." : "";
  const co = out.querySelector("#vcCoBox");   /* the company valuation stays on top */
  (co || out).insertAdjacentHTML(co ? "afterend" : "afterbegin",
    '<div class="vcVal" id="vcValBox"><details class="vcValD"><summary><span>Estimated market value</span><b>' + vcRs(v.value) + '</b></summary>' +
    '<small>' + (v.parts.length > 1 ? 'Median of all ' + v.n + ' ad prices (' + from + '), rounded to the nearest Rs 10,000.'
                                    : 'Median of the ' + v.n + ' ' + v.parts[0][0] + ' ad prices only.') + riyaTip +
    (v.lo ? '<span class="vcRange">Most ads: <b>' + vcRs(v.lo) + ' – ' + vcRs(v.hi) + '</b> (the middle half of the ad prices)</span>' : '') +
    vcCtyNote() + '</small></details></div>');
  /* once the estimated market value is shown, the Valuation grade can be changed, also after a CR scan (owner) */
  vcGradeLock(false);
  vcShowGrade(out);
}

function vcRs(n) { return n ? "Rs " + Number(n).toLocaleString("en-US") : "-"; }

/* COMPANY VALUATION BY GRADE: the officer grades the vehicle (A–Z); the company valuation is the estimated market value
   times the grade's rate, rounded to the nearest Rs 10,000. Shown apart from the valuation guide row (vcCoBox). */
/* MAXIMUM EXPOSURE: the most the company lends on the vehicle, a share of the company valuation (rounded down to Rs 10,000).
   The rates are set in the Admin tab ("Valuation grades & exposure"); the server sends them with every Check. */
var VC_VAL_GRADES = { A: 1.30, B: 1.30, C: 1.17, D: 1.00, Z: 1.00 };
var VC_MAX_EXPOSURE = { A: 0.60, B: 0.60, C: 0.60, D: 0.50, Z: 0.50 };
function vcSetValGrades(list, fromCache) {
  if (!Array.isArray(list) || !list.length) return;
  if (!fromCache) try { localStorage.setItem(VC_GRADES_KEY, JSON.stringify(list)); } catch (e) {}
  const v = {}, e = {};
  list.forEach(function (x) { if (x && x.g) { v[x.g] = Number(x.val) / 100; e[x.g] = Number(x.exp) / 100; } });
  VC_VAL_GRADES = v; VC_MAX_EXPOSURE = e;
  const sel = document.getElementById("vcValGrade");
  if (!sel) return;
  const cur = sel.value;
  const same = Array.prototype.slice.call(sel.options, 1).map(function (o) { return o.value; }).join("|") === Object.keys(v).join("|");
  if (!same) sel.innerHTML = '<option value="">Select</option>' + Object.keys(v).map(function (g) {
    return '<option value="' + escapeHtml(g) + '">' + escapeHtml(g) + '</option>';
  }).join("");
  sel.value = v[cur] != null ? cur : "";
  vcShowGrade(document.getElementById("vcOut"));
}
window.vcSetValGrades = vcSetValGrades;
function vcGradeSig() {
  return Object.keys(VC_VAL_GRADES).map(function (g) { return g + ":" + VC_VAL_GRADES[g] + ":" + VC_MAX_EXPOSURE[g]; }).join("|");
}
/* the last grades from the server are kept on this device, so they show at once after the app is opened again */
const VC_GRADES_KEY = "mc_valGrades";
function vcGradesFromCache() {
  try { const c = JSON.parse(localStorage.getItem(VC_GRADES_KEY) || "null"); if (Array.isArray(c) && c.length) vcSetValGrades(c, true); } catch (e) {}
}
let vcGradesAt = 0, vcGradesBusy = null;
function vcLoadGrades(fresh) {   /* fresh: even if fetched in the last minute */
  if (vcGradesBusy) return vcGradesBusy;
  if (!fresh && Date.now() - vcGradesAt < 60000) return Promise.resolve();
  vcGradesBusy = api("valGrades").then(function (r) { vcGradesAt = Date.now(); vcSetValGrades(r); })
    .catch(function () { /* offline: the kept grades stay */ })
    .then(function () { vcGradesBusy = null; });
  return vcGradesBusy;
}
function vcShowGrade(out) {
  if (!out) return;
  ["#vcGradeBox", "#vcExpBox"].forEach(function (id) { const old = out.querySelector(id); if (old) old.remove(); });
  const v = vcValuation(), mv = out.querySelector("#vcValBox");
  if (!v || !mv) return;
  const sel = document.getElementById("vcValGrade"), g = sel ? sel.value : "", r = VC_VAL_GRADES[g];
  const pct = r ? Math.round(r * 100) + "%" : "", ex = VC_MAX_EXPOSURE[g], exPct = ex ? Math.round(ex * 100) + "%" : "";
  const val = r ? Math.round(v.value * r / 10000) * 10000 : 0, down = function (x) { return Math.floor(x / 10000) * 10000; };
  const co = out.querySelector("#vcCoBox"), guide = co ? Number(co.getAttribute("data-v")) || 0 : 0;
  const html = r
    /* folded (owner): the heading and the amount; tap to see the grade and how it is worked out */
    ? '<div class="vcCo vcGr" id="vcGradeBox"><details class="vcGrD"><summary><span>External valuation</span><b>' + vcRs(val) + '</b></summary>' +
      '<small>Grade ' + g + ' (' + pct + ') · Estimated market value ' + vcRs(v.value) + ' × ' + pct + '.' +
      (co ? ' The valuation guide amount is shown separately above.' : '') + '</small></details></div>' +
      /* its own box and colour (owner) */
      (ex ? '<div class="vcCo vcExpBox" id="vcExpBox"><details class="vcGrD vcExp"><summary><span>Maximum exposure</span><b>' + vcRs(down(val * ex)) + '</b></summary>' +
            '<small>Grade ' + g + ' (' + exPct + ') · ' + exPct + ' of the external valuation ' + vcRs(val) + '.' +
            (guide ? ' On the valuation guide amount ' + vcRs(guide) + ': <b>' + vcRs(down(guide * ex)) + '</b>.' : '') + '</small></details></div>' : '')
    : '<div class="vcCo vcGr none" id="vcGradeBox"><div><span>External valuation by grade</span><b>Select the Valuation grade (A–Z) above</b></div></div>';
  /* order (owner): 1. Estimated market value  2. External valuation  3. Maximum exposure */
  mv.insertAdjacentHTML("afterend", html);
}

/* COMPANY VALUATION: our own guide (sheet "ValGuid"), shown apart from the ad prices.
   Only the row of the selected make + model + year; nothing when the guide has no such row. */
function vcCompanyHtml(c) {
  const rows = c && !c.error && c.rows || [];
  if (!rows.length) return "";
  const label = function (x) { return escapeHtml([x.make, x.model, x.year, x.reg ? 'reg. ' + x.reg : ''].filter(Boolean).join(' ')); };
  return '<div class="vcCo" id="vcCoBox" data-v="' + (Number(rows[0].value) || 0) + '"><div><span>Company valuation · valuation guide</span><b>' + vcRs(rows[0].value) + '</b></div>' +
    (rows.length > 1
      ? '<ul class="vcCoList">' + rows.map(function (x) { return '<li><span>' + label(x) + '</span><b>' + vcRs(x.value) + '</b></li>'; }).join("") + '</ul>'
      : '<small>' + label(rows[0]) + '</small>') + '</div>';
}

/* Any change of type / make / model / grade / year clears the last results (market value, company valuation, ads),
   so the values of the previous vehicle are never read as this one's. A check still running is ignored when it answers. */
var vcCheckSeq = 0;
function vcClearResults() {
  vcCheckSeq++;
  vcMedian = { ikman: [], riya: [] }; vcCty = { ikman: null, riya: null };
  const out = document.getElementById("vcOut");
  if (out) out.innerHTML = '<p class="vcHint">Select the make, model and year, then tap <b>Check</b> to see a price summary of current ads on ikman.lk and riyasewana.com.</p>';
}

/* Market tab on a phone: tap a folded site box's heading (not its "View on" link), or the Estimated market value
   line (its explanation in words is folded), to open / fold it. */
function vcSetupFold() {
  const out = document.getElementById("vcOut");
  if (!out || out.dataset.fold) return;
  out.dataset.fold = "1";
  const flip = function (e) {
    const head = e.target.closest && e.target.closest(".vcFold .vcSiteHead, .vcValFold > div");
    if (!head || e.target.closest("a")) return;
    if (e.type === "keydown" && e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    const box = head.closest(".vcFold, .vcValFold");
    const folded = box.classList.toggle("folded");
    const btn = head.querySelector("h3") || head;
    btn.setAttribute("aria-expanded", folded ? "false" : "true");
  };
  out.addEventListener("click", flip);
  out.addEventListener("keydown", flip);
}

function runVehicleCheck() {
  const pick = function (id) {
    const v = document.getElementById(id).value;
    return (v === VC_OTHER ? document.getElementById(id + "Other").value : v).trim();
  };
  const make  = pick("vcMake");
  const model = pick("vcModel");
  const year  = document.getElementById("vcYear").value.trim();
  const grade = document.getElementById("vcGrade").value.trim();
  const out = document.getElementById("vcOut");
  const btn = document.getElementById("vcGo");
  if (!make || !model) { out.innerHTML = '<p class="vcErr">Please select a make and model.</p>'; return; }

  btn.disabled = true;
  btn.textContent = "Checking…";
  /* phone: ikman.lk only (riyasewana needs the whole page copied, which a phone can't do easily),
     unless the riyasewana helper script is installed: then riyasewana is read automatically on any device */
  const phone = isPhone(), helper = vcRiyaHelper(), riyaOn = true;   /* our server reads riyasewana through Google Translate */
  const country = document.getElementById("vcCountry").value;
  vcLastCheck = { make: make, model: model, year: year, grade: grade, country: country };
  vcRiyaPending = ""; vcRiyaLast = "";
  out.innerHTML = '<p class="vcHint">Checking ikman.lk' + (riyaOn ? ' and riyasewana.com' : '') + '…</p>';
  vcMedian = { ikman: [], riya: [] }; vcCty = { ikman: null, riya: null };
  /* remember what is on the clipboard now: only a NEWER copy (from riyasewana) is picked up automatically */
  vcClipBase = null;
  if (!phone && !helper) try { if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (t) { vcClipBase = t; }, function () {}); } catch (e) {}

  const mySeq = ++vcCheckSeq;
  api("checkVehicle", [make, model, year, grade, document.getElementById("vcType").value,
                       vcKeyOf(document.getElementById("vcMake")), vcKeyOf(document.getElementById("vcModel"))])
    .then(function (r) {
      if (mySeq !== vcCheckSeq) return;   /* the form was changed while checking */
      vcPmSetAds(r);
      if (r.valGrades) vcSetValGrades(r.valGrades);
      out.innerHTML = vcCountryHtml(make, model, year, country) + vcCompanyHtml(r.company) + vcPmBoxHtml() + (riyaOn ? '<div id="vcRiyaSec">' + vcSiteHtml(r.riyasewana, "riyasewana.com") + '</div>' : '') +
                      vcSiteHtml(r.ikman, "ikman.lk");
      const ads = function (x) { return x && !x.blocked && x.ads || []; };
      vcMedian.ikman = vcCtyPrices("ikman", ads(r.ikman));
      vcMedian.riya = riyaOn ? vcCtyPrices("riya", ads(r.riyasewana)) : [];
      vcBindPaste(out);
      vcShowValuation(out);
      if (helper && r.riyasewana && r.riyasewana.blocked && r.riyasewana.searchUrl)
        vcRiyaAuto(out, r.riyasewana.searchUrl, model, year, grade);
      else if (vcRiyaPending) vcRiyaData(vcRiyaPending);   /* the button was clicked before our server answered */
    })
    .catch(function (e) {
      if (e.access) { showGate(e.access); return; }
      if (mySeq !== vcCheckSeq) return;
      out.innerHTML = '<p class="vcErr">' + escapeHtml(e.message || "Unable to check prices. Please try again.") + '</p>';
    })
    .then(function () { btn.disabled = false; btn.textContent = "Check"; });
}

/* Prices found in text copied from a riyasewana search page: "Rs. 8,500,000" -> 8500000.
   Values under Rs 100,000 are ignored (they are not vehicle prices). */
function vcPastePrices(text) {
  /* the "Price Trend" table at the bottom of the page lists monthly averages, not ads: ignore everything from there */
  text = String(text || "");
  const cut = text.search(/Price Trend in Sri Lanka/i);
  if (cut > 0) text = text.slice(0, cut);
  const out = [], re = /Rs\.?\s*([\d]{1,3}(?:,\d{3})+|\d{5,})/gi;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const v = Number(m[1].replace(/,/g, ""));
    if (v >= 100000 && v <= 2000000000) out.push(v);
  }
  return out;
}

function vcBindPaste(root) {
  const btn = root.querySelector("#vcPasteBtn");
  if (!btn) return;
  btn.addEventListener("click", function () {
    const box = root.querySelector("#vcPasteBox"), res = root.querySelector("#vcPasteOut");
    const p = vcPastePrices(box.value).sort(function (a, b) { return a - b; });
    if (!p.length) { res.innerHTML = '<p class="vcErr">No prices found. Copy the whole page (Ctrl+A, Ctrl+C) from the riyasewana search results and paste it again.</p>'; return; }
    const n = p.length, sum = p.reduce(function (a, b) { return a + b; }, 0);
    const med = n % 2 ? p[(n - 1) / 2] : Math.round((p[n / 2 - 1] + p[n / 2]) / 2);
    /* the helper (open-search button, paste box, Calculate) is hidden once the summary is shown;
       it comes back the next time Check is pressed */
    root.querySelectorAll(".vcPreCalc").forEach(function (el) { el.hidden = true; });
    vcMedian.riya = p.slice(); vcCty.riya = null;   /* pasted text: prices only, no titles */
    vcShowValuation(root);
    /* same four boxes, in the same order, as ikman.lk */
    res.innerHTML = '<div class="vcStats">' +
      '<div><b>' + n + '</b><span>Ads</span></div>' +
      '<div><b>' + vcRs(p[0]) + '</b><span>Lowest price</span></div>' +
      '<div><b>' + vcRs(med) + '</b><span>Median price</span></div>' +
      '<div><b>' + vcRs(p[n - 1]) + '</b><span>Highest price</span></div></div>';
  });
}

function vcAdCtyTag(a) {
  const rule = vcCountryRule();
  if (!rule) return "";
  const k = vcAdCountry(a.title, rule.list);
  return k ? ' <small class="vcCtyTag' + (k === rule.country ? '' : ' off') + '">' + escapeHtml(k) + (k === rule.country ? '' : ' · left out') + '</small>' : '';
}
function vcSiteHtml(r, name) {
  r = r || { ads: [] };
  /* riyasewana: always the SAME named tab, so a new check re-uses (and reloads) the tab that is already open */
  const tgt = /riyasewana/i.test(name) ? 'target="riyasewanaTab"' : 'target="_blank" rel="noopener"';
  const link = r.searchUrl
    ? ' <a href="' + escapeHtml(r.searchUrl) + '" ' + tgt + '>View on ' + escapeHtml(name) + ' ↗</a>' : "";
  let h = '<section class="vcSite"><div class="vcSiteHead"><h3>' + escapeHtml(name) + '</h3>' + link + '</div>';

  if (r.blocked && isPhone()) {   /* phone: only the button to open riyasewana */
    return h + '<p class="vcHint">' + escapeHtml(name) + ' could not be read just now' + (r.why ? ' <small>(' + escapeHtml(r.why) + ')</small>' : '') + '.</p>' +
      (r.searchUrl ? '<a class="vcOpenBtn" href="' + escapeHtml(r.searchUrl) + '" ' + tgt + '>Open ' + escapeHtml(name) + ' search ↗</a>' : '') + '</section>';
  }
  if (r.blocked) {
    return h + '<p class="vcHint vcPreCalc">' + escapeHtml(name) + ' could not be read by our server just now' + (r.why ? ' <small>(' + escapeHtml(r.why) + ')</small>' : '') + ', so open the same search on the site itself:</p>' +
      (r.searchUrl ? '<a class="vcOpenBtn vcPreCalc" href="' + escapeHtml(r.searchUrl) + '" ' + tgt + '>Open ' + escapeHtml(name) + ' search ↗</a>' : '') +
      (isPhone() ? '' : '<div class="vcBmBox vcPreCalc"><b>One-click prices:</b> on the riyasewana tab click ' +
        '<a class="vcBm" href="' + escapeHtml(vcRiyaBookmarklet()) + '" title="Drag me to the favorites bar">📊 MasterCAL prices</a>' +
        ' in the favorites bar: the prices come here and the riyasewana tab closes by itself.' +
        '<br><small><b>First time only:</b> drag the green button above to the favorites (bookmarks) bar. No bar? Press <b>Ctrl+Shift+B</b>.</small></div>') +
      '<div class="vcPaste"><p class="vcHint vcPreCalc"><b>Or copy the page:</b> On that page press <b>Ctrl+A</b> then <b>Ctrl+C</b> (select all, copy) and come back to this tab: the prices are calculated automatically (if your browser asks to allow clipboard access, choose Allow). Otherwise paste here:</p>' +
      '<textarea id="vcPasteBox" class="vcPreCalc" rows="3" placeholder="Paste the riyasewana page text here"></textarea>' +
      '<button type="button" id="vcPasteBtn" class="vcOpenBtn vcPreCalc">Calculate prices</button>' +
      '<div id="vcPasteOut"></div></div></section>';
  }
  if (r.error) return h + '<p class="vcErr">' + escapeHtml(r.error) + '</p></section>';
  if (!r.ads.length) return h + '<p class="vcHint">No matching ads were found.' + (r.why ? ' <small>(' + escapeHtml(r.why) + ')</small>' : '') + '</p></section>';

  const s = r.summary || {};
  /* on a phone the site box opens folded: its heading line shows the number of ads and the median price;
     tapping the heading opens the four price boxes and the ads list (see vcSetupFold) */
  if (mcFoldable()) {
    h = h.replace('<section class="vcSite">', '<section class="vcSite vcFold folded">')
         .replace('<h3>', '<h3 role="button" tabindex="0" aria-expanded="false">')
         .replace('</h3>', ' <span class="vcSiteSum">' + s.count + ' ads · median ' + vcRs(s.median) + '</span></h3>');
  }
  h += '<div class="vcStats">' +
    '<div><b>' + s.count + '</b><span>Ads</span></div>' +
    '<div><b>' + vcRs(s.min) + '</b><span>Lowest price</span></div>' +
    '<div><b>' + vcRs(s.median) + '</b><span>Median price</span></div>' +
    '<div><b>' + vcRs(s.max) + '</b><span>Highest price</span></div></div>';
  /* the ads list is folded: the four boxes above are the answer, the list is there when someone wants to look */
  h += '<details class="vcAdsBox"><summary>Show the ' + r.ads.length + ' ' + escapeHtml(name) + ' ads</summary><ul class="vcAds">' + r.ads.map(function (a) {
    const th = vcAdThumb(a);
    return '<li' + (th ? ' class="vcHasImg"' : '') + '>' +
      (th ? '<a class="vcThumb" href="' + escapeHtml(a.url) + '" target="_blank" rel="noopener"><img src="' + escapeHtml(th) + '" alt="" loading="lazy" referrerpolicy="no-referrer"></a>' : '') +
      '<a href="' + escapeHtml(a.url) + '" target="_blank" rel="noopener">' + escapeHtml(a.title) + '</a>' +
      '<span class="vcPrice">' + escapeHtml(a.price || "-") + '</span>' +
      '<span class="vcMeta">' + escapeHtml([a.details, a.location, a.when].filter(Boolean).join(" · ")) + vcAdCtyTag(a) + '</span></li>';
  }).join("") + '</ul></details></section>';
  return h;
}


/* =========================================================
   RIYASEWANA HELPER (userscript riyasewana.user.js)
   riyasewana.com refuses our server, but it opens in the officer's own browser. With the free Tampermonkey extension
   (the "Userscripts" app on an iPhone) and our small script installed ONCE, the Market tab asks that script to load
   the same riyasewana search (make / model / year) in this browser and reads the prices here: no copying, no button,
   on phones and computers. The script marks the page (data-mc-riya) so the app knows it is there.
========================================================= */
const VC_RIYA_US_URL = "https://drcjayawardena.github.io/MasterCAL/riyasewana.user.js";
function vcRiyaHelper() { return document.documentElement.getAttribute("data-mc-riya") || ""; }

var vcRiyaSeq = 0;
function vcRiyaGet(url) {
  return new Promise(function (res, rej) {
    const id = "r" + (++vcRiyaSeq) + "_" + Date.now();
    const timer = setTimeout(function () { window.removeEventListener("message", on); rej(new Error("riyasewana.com did not answer in time.")); }, 35000);
    function on(e) {
      if (e.origin !== location.origin || !e.data || e.data.mcRiyaUS !== "res" || e.data.id !== id) return;
      clearTimeout(timer);
      window.removeEventListener("message", on);
      res(e.data);
    }
    window.addEventListener("message", on);
    window.postMessage({ mcRiyaUS: "get", id: id, url: url }, location.origin);
  });
}

/* the same reading rules as the server (VehicleCheck.gs vcRiyasewana_): each /buy/ ad link, its title, and the first
   "Rs." price and year in the card after it. null = not a results page (a robot check). */
function vcRiyaText(h) {
  return String(h || "").replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ").replace(/<style\b[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/\s+/g, " ").trim();
}
function vcRiyaParse(html, model, year, grade) {
  html = String(html || "");
  const cut = html.search(/Price Trend in Sri Lanka/i);   /* monthly averages at the bottom, not ads */
  if (cut > 0) html = html.slice(0, cut);
  const links = [], re = /<a\b([^>]*\bhref\s*=\s*["']([^"']*\/buy\/[^"'#]*)[^"']*["'][^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let m;
  while ((m = re.exec(html)) && links.length < 400) links.push({ start: m.index, end: re.lastIndex, attrs: m[1], href: m[2], body: m[3] });
  if (!links.length) return /Attention Required|cf-browser-verification|challenge-platform|Just a moment|captcha/i.test(html) ? null : [];
  const words = String(model || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const g = String(grade || "").toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  const byUrl = {}, order = [];
  links.forEach(function (a, i) {
    const url = /^https?:\/\//i.test(a.href) ? a.href : "https://riyasewana.com" + (a.href.charAt(0) === "/" ? "" : "/") + a.href;
    const t = a.attrs.match(/\btitle\s*=\s*(["'])(.*?)\1/i);
    const next = links[i + 1];
    const text = vcRiyaText(html.slice(a.start, Math.min(html.length, a.end + 2200, next ? next.start : html.length)));
    const o = byUrl[url] || (byUrl[url] = (order.push(url), { url: url, title: "", price: "", priceValue: 0, year: "", km: "" }));
    if (!o.title) o.title = vcRiyaText(t ? t[2] : a.body);
    if (!o.priceValue) {
      const pm = text.match(/Rs\.?\s*[\d,]{5,}/i);
      if (pm) { o.price = pm[0].replace(/\s+/g, " "); o.priceValue = Number(pm[0].replace(/\D/g, "")); }
    }
    if (!o.year) { const y = text.match(/\b(?:19|20)\d{2}\b/); if (y) o.year = y[0]; }
    if (!o.km) { const k = text.match(/[\d,.]+\s*km\b/i); if (k) o.km = k[0]; }
  });
  return order.map(function (u) { return byUrl[u]; }).filter(function (a) {
    const t = " " + a.title.toLowerCase().replace(/[^a-z0-9+]+/g, " ") + " ";
    if (!a.title || !words.every(function (w) { return t.indexOf(w) >= 0; })) return false;
    if (g && t.indexOf(" " + g + " ") < 0) return false;
    if (year && a.year && a.year !== String(year)) return false;
    return a.priceValue >= 100000 && a.priceValue <= 2e9;
  }).map(function (a) { a.details = a.km || a.year; return a; });
}
function vcRiyaSummary(ads) {
  const p = ads.map(function (a) { return a.priceValue; }).sort(function (a, b) { return a - b; }), n = p.length;
  return { count: ads.length, min: n ? p[0] : 0, max: n ? p[n - 1] : 0,
           median: n ? (n % 2 ? p[(n - 1) / 2] : Math.round((p[n / 2 - 1] + p[n / 2]) / 2)) : 0 };
}

function vcRiyaAuto(out, url, model, year, grade) {
  const box = out.querySelector("#vcRiyaSec");
  if (!box) return;
  const manual = box.innerHTML;     /* the open-search / copy-paste helper, kept for when the automatic read fails */
  box.innerHTML = '<section class="vcSite"><div class="vcSiteHead"><h3>riyasewana.com</h3></div>' +
                  '<p class="vcHint">Reading riyasewana.com in this browser…</p></section>';
  const fail = function (msg) {
    if (!box.isConnected) return;
    box.innerHTML = manual.replace('<section class="vcSite">', '<section class="vcSite"><p class="vcErr">' + escapeHtml(msg) + '</p>');
    vcBindPaste(out);
  };
  vcRiyaGet(url).then(function (d) {
    if (!box.isConnected) return;           /* a newer Check replaced this one */
    if (d.status !== 200) {
      fail(d.status === 403 || d.status === 503
        ? "riyasewana.com asked this browser for a robot check. Open the riyasewana search below once, then press Check again."
        : "Could not read riyasewana.com automatically (" + (d.error || "HTTP " + d.status) + ").");
      return;
    }
    const ads = vcRiyaParse(d.text, model, year, grade);
    if (!ads) { fail("riyasewana.com asked this browser for a robot check. Open the riyasewana search below once, then press Check again."); return; }
    box.innerHTML = vcSiteHtml({ searchUrl: url, ads: ads, summary: vcRiyaSummary(ads), why: ads.length ? "" : "read automatically from riyasewana.com" }, "riyasewana.com");
    vcMedian.riya = vcCtyPrices("riya", ads);
    vcShowValuation(out);
  }, function (e) { fail(e.message); });
}

/* =========================================================
   RIYASEWANA ONE-CLICK BUTTON (bookmarklet, no extension needed)
   On a computer, Check opens the same riyasewana search in the tab "riyasewanaTab". The officer clicks
   "📊 MasterCAL prices" in the favorites bar there (dragged there once): it reads each ad (title, price, year, km),
   sends them to the MasterCAL tab that opened it (and puts them on the clipboard, which this tab reads when it is
   shown again), then closes the riyasewana tab. Here only the ads of the checked model / year are kept.
========================================================= */
const VC_RIYA_CATS = { "Car": "cars", "SUV / Jeep": "suvs", "Cab / Pickup": "pickups", "Van / MPV": "vans",
                       "Lorry": "lorries", "Three Wheeler": "three-wheels", "Motorcycle": "motorcycles" };
function vcRiyaUrl(type, make, model, year) {   /* the same address as the server (VehicleCheck.gs vcRiyasewana_) */
  const slug = function (x) { return String(x).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); };
  const cat = VC_RIYA_CATS[String(type || "")];
  return "https://riyasewana.com/search/" + (cat ? cat + "/" : "") + slug(make) + "/" + slug(model) + (year ? "/" + year + "-" + year : "");
}
var vcRiyaLast = "", vcRiyaPending = "", vcLastCheck = null;
const VC_RIYA_BOOKMARKLET = "(function(){var S={},A=[],L=document.querySelectorAll('a[href*=\"/buy/\"]');" +
  "for(var i=0;i<L.length;i++){var a=L[i],h=a.href.split('#')[0];if(S[h])continue;" +
  "var t=(a.getAttribute('title')||a.textContent||'').replace(/\\s+/g,' ').trim();if(!t)continue;" +
  "var e=a,p=0,x='';for(var k=0;k<7&&e&&!p;k++){e=e.parentElement;if(!e)break;var o={},q=e.querySelectorAll('a[href*=\"/buy/\"]');" +
  "for(var j=0;j<q.length;j++)o[q[j].href.split('#')[0]]=1;if(Object.keys(o).length>1)break;" +
  "x=e.innerText||'';var m=x.match(/Rs\\.?\\s*([\\d,]{5,})/);if(m)p=Number(m[1].replace(/,/g,''));}" +
  "if(p>=100000){S[h]=1;var y=x.match(/\\b(19|20)\\d{2}\\b/),km=x.match(/[\\d,.]+\\s*km\\b/i);" +
  "A.push([t.slice(0,120),p,y?y[0]:'',km?km[0]:'',h]);}}" +
  "var d=document.createElement('div');d.style.cssText='position:fixed;z-index:2147483647;top:12px;right:12px;padding:12px 16px;" +
  "background:#1c5e3a;color:#fff;font:15px Arial;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.3)';" +
  "if(!/riyasewana\\.com$/.test(location.hostname)||!A.length){d.style.background='#9b1c1c';" +
  "d.textContent='MasterCAL: no riyasewana ads with prices on this page. Open a riyasewana search page first.';document.body.appendChild(d);setTimeout(function(){d.remove();},6000);return;}" +
  "var s='MCRIYA2:'+JSON.stringify({u:location.href,ads:A}),op=0;" +
  "try{if(window.opener&&!window.opener.closed){window.opener.postMessage({mcRiya:s.slice(8)},'*');op=1;}}catch(z){}" +
  "var c=function(){var w=document.createElement('textarea');w.value=s;document.body.appendChild(w);w.select();try{document.execCommand('copy');}catch(y){}w.remove();};" +
  "var done=function(){d.textContent='\\u2713 '+A.length+' riyasewana prices sent to MasterCAL.'+(op?'':' Go back to the MasterCAL tab.');" +
  "document.body.appendChild(d);setTimeout(function(){try{if(op)window.opener.focus();}catch(z){}window.close();setTimeout(function(){d.remove();},5000);},900);};" +
  "try{navigator.clipboard.writeText(s).then(done,function(){c();done();});}catch(z){c();done();}})()";
function vcRiyaBookmarklet() { return "javascript:" + encodeURIComponent(VC_RIYA_BOOKMARKLET); }

/* the button also sends the prices straight to the MasterCAL tab that opened riyasewana */
window.addEventListener("message", function (e) {
  if (!/^https:\/\/(www\.)?riyasewana\.com$/.test(e.origin) || !e.data || typeof e.data.mcRiya !== "string") return;
  vcRiyaData(e.data.mcRiya);
});
document.addEventListener("click", function (e) {   /* the button works on the riyasewana page, not here */
  const bm = e.target && e.target.closest && e.target.closest(".vcBm");
  if (!bm) return;
  e.preventDefault();
  alert("Drag this button to the favorites (bookmarks) bar once (Ctrl+Shift+B shows the bar). Then click it on the riyasewana tab.");
});

function vcRiyaData(json) {
  if (json === vcRiyaLast) return;
  const box = document.getElementById("vcRiyaSec"), out = document.getElementById("vcOut");
  if (!box || !out) { vcRiyaPending = json; return; }   /* our server has not answered yet: shown when it does */
  vcRiyaLast = json; vcRiyaPending = "";
  let d;
  try { d = JSON.parse(json); } catch (e) { return; }
  const c = vcLastCheck || {};
  const words = String(c.model || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const g = String(c.grade || "").toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  const all = (d && d.ads || []).filter(function (a) { return a && typeof a[0] === "string" && Number(a[1]) >= 100000 && Number(a[1]) <= 2e9; });
  const ads = all.filter(function (a) {
    const t = " " + a[0].toLowerCase().replace(/[^a-z0-9+]+/g, " ") + " ";
    if (!words.every(function (w) { return t.indexOf(w) >= 0; })) return false;
    if (g && t.indexOf(" " + g + " ") < 0) return false;
    return !(c.year && a[2] && a[2] !== String(c.year));
  }).map(function (a) {
    return { title: a[0], priceValue: Number(a[1]), price: "Rs. " + Number(a[1]).toLocaleString("en-US"),
             details: a[3] || a[2] || "", url: /^https:\/\/(www\.)?riyasewana\.com\//.test(a[4] || "") ? a[4] : (d.u || "") };
  });
  const url = /^https:\/\/(www\.)?riyasewana\.com\//.test(d.u || "") ? d.u : "";
  const left = all.length - ads.length;
  box.innerHTML = vcSiteHtml({ searchUrl: url, ads: ads, summary: vcRiyaSummary(ads),
                               why: all.length ? all.length + " ads received, none is a " + (c.model || "match") + (c.year ? " " + c.year : "") : "no ads with prices received" }, "riyasewana.com") +
    (ads.length && left ? '<p class="vcHint">From the one-click button: ' + left + ' of ' + all.length + ' ads left out (other models / years).</p>' : '');
  vcMedian.riya = vcCtyPrices("riya", ads);
  vcShowValuation(out);
}



/* =========================================================
   CUSTOMER PHOTO MATCH ("Is this vehicle advertised?")
   A customer sends photos and asks how much we would give; the price they then name may be made up. If the same
   vehicle is advertised on ikman.lk or riyasewana.com, the ad shows the seller's own asking price.
   After Check, the officer chooses the customer's photos. Each photo is compared, in this browser, with every photo of
   the ads found (ikman: up to 8 photos an ad, riyasewana: the main photo), and the most similar ads are listed with
   both pictures side by side and a link to the ad. The customer's photos never leave this device.
   How: both pictures are cut to 4:3, shrunk to 32 x 24 cells and compared cell by cell (brightness pattern + colour);
   the most different 30% of the cells are ignored, so an unblurred number plate (customer) against a blurred one
   (the ad), a watermark or a phone number written on the ad photo do not spoil the match. The customer's photo is
   also tried a little zoomed in and shifted, as the sites crop photos. Ad photos are loaded through the free image
   service wsrv.nl, which allows a page to read the picture.
   Tested on 147 real ikman photos: 12 of 12 test photos found their own ad first.
========================================================= */
var vcPmAds = [];   /* [{ site, title, price, url, thumb, imgs: [full photo addresses] }] of the last Check */
function vcPmSetAds(r) {
  vcPmAds = [];
  [["ikman.lk", r && r.ikman], ["riyasewana.com", r && r.riyasewana]].forEach(function (p) {
    ((p[1] && !p[1].blocked && p[1].ads) || []).forEach(function (a) {
      const imgs = (a.imgs || []).map(function (u) { return /ikman-st\.com/.test(u) ? u + "/620/466/fitted.jpg" : u; });
      if (imgs.length) vcPmAds.push({ site: p[0], title: a.title, price: a.price, url: a.url, thumb: vcAdThumb(a), imgs: imgs });
    });
  });
}
function vcAdThumb(a) {
  if (a.thumb) return a.thumb;
  const u = a.imgs && a.imgs[0];
  return u && /ikman-st\.com/.test(u) ? u + "/142/107/cropped.jpg" : "";
}
function vcPmBoxHtml() {
  const n = vcPmAds.reduce(function (t, a) { return t + a.imgs.length; }, 0);
  if (!n) return '<div id="vcPm"></div>';
  return '<div id="vcPm" class="vcPm"><label class="vcOpenBtn vcPmBtn">📷 Customer photos: is this vehicle advertised?' +
    '<input type="file" id="vcPmFile" accept="image/*" multiple hidden></label>' +
    '<span class="vcHint"> Choose the photos the customer sent (1–5). They are compared with the ' + n + ' photos of the ' +
    vcPmAds.length + ' ads below, on this device only.</span><div id="vcPmOut"></div></div>';
}
document.addEventListener("change", function (e) {
  if (!e.target || e.target.id !== "vcPmFile") return;
  const files = Array.prototype.slice.call(e.target.files || [], 0, 5);
  e.target.value = "";
  if (files.length) vcPmRun(files);
});

const VC_PM_W = 32, VC_PM_H = 24, VC_PM_KEEP = 0.7;
const VC_PM_VARIANTS = [];
[1, 0.94, 0.88, 0.82, 0.76].forEach(function (c) { [-0.04, 0, 0.04].forEach(function (dx) { [-0.03, 0, 0.03].forEach(function (dy) {
  if (c < 1 || (!dx && !dy)) VC_PM_VARIANTS.push([c, dx, dy]); }); }); });
function vcPmSig(img, crop, dx, dy) {
  const c = document.createElement("canvas"); c.width = VC_PM_W; c.height = VC_PM_H;
  const x = c.getContext("2d", { willReadFrequently: true });
  const sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;
  let cw = sw, ch = sw * 3 / 4;
  if (ch > sh) { ch = sh; cw = sh * 4 / 3; }
  cw *= crop; ch *= crop;
  const sx = Math.max(0, Math.min(sw - cw, (sw - cw) / 2 + dx * sw)), sy = Math.max(0, Math.min(sh - ch, (sh - ch) / 2 + dy * sh));
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  x.drawImage(img, sx, sy, cw, ch, 0, 0, VC_PM_W, VC_PM_H);
  const d = x.getImageData(0, 0, VC_PM_W, VC_PM_H).data, n = VC_PM_W * VC_PM_H;
  const g = new Float32Array(n), col = new Float32Array(n * 3);
  let m = 0, sd = 0, i;
  for (i = 0; i < n; i++) {
    g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; m += g[i];
    col[i * 3] = d[i * 4]; col[i * 3 + 1] = d[i * 4 + 1]; col[i * 3 + 2] = d[i * 4 + 2];
  }
  m /= n;
  for (i = 0; i < n; i++) sd += (g[i] - m) * (g[i] - m);
  sd = Math.sqrt(sd / n) || 1;
  for (i = 0; i < n; i++) g[i] = (g[i] - m) / sd;   /* brightness / contrast do not matter */
  return { g: g, col: col };
}
/* 0 = the same picture; about 0.8 or more = a different picture */
function vcPmDist(a, b) {
  const n = a.g.length, dg = new Float32Array(n), dc = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    dg[i] = Math.abs(a.g[i] - b.g[i]);
    dc[i] = (Math.abs(a.col[i * 3] - b.col[i * 3]) + Math.abs(a.col[i * 3 + 1] - b.col[i * 3 + 1]) + Math.abs(a.col[i * 3 + 2] - b.col[i * 3 + 2])) / 765;
  }
  dg.sort(); dc.sort();
  const keep = Math.floor(n * VC_PM_KEEP);
  let sg = 0, sc = 0;
  for (let i = 0; i < keep; i++) { sg += dg[i]; sc += dc[i]; }
  return sg / keep + 2 * sc / keep;
}
function vcPmProxy(u, w, h) {
  return "https://wsrv.nl/?url=" + encodeURIComponent(String(u).replace(/^https?:\/\//, "")) + "&w=" + w + "&h=" + h + "&fit=cover&output=jpg";
}
function vcPmLoad(src) {
  return new Promise(function (res, rej) {
    const im = new Image();
    im.crossOrigin = "anonymous";
    const t = setTimeout(function () { rej(new Error("timeout")); }, 20000);
    im.onload = function () { clearTimeout(t); res(im); };
    im.onerror = function () { clearTimeout(t); rej(new Error("image")); };
    im.src = src;
  });
}
var vcPmCache = {};   /* ad photo address -> signature (kept while the page is open) */
function vcPmRun(files) {
  const box = document.getElementById("vcPmOut");
  if (!box) return;
  const ads = vcPmAds.slice(), seq = (vcPmRun.seq = (vcPmRun.seq || 0) + 1);
  const say = function (h) { if (seq === vcPmRun.seq && box.isConnected) box.innerHTML = h; };
  say('<p class="vcHint">Reading the customer photos…</p>');
  const custUrls = files.map(function (f) { return URL.createObjectURL(f); });
  Promise.all(custUrls.map(function (u) { return vcPmLoad(u).catch(function () { return null; }); })).then(function (imgs) {
    const cust = [];
    imgs.forEach(function (im, i) { if (im) cust.push({ url: custUrls[i], sigs: VC_PM_VARIANTS.map(function (v) { return vcPmSig(im, v[0], v[1], v[2]); }) }); });
    if (!cust.length) { say('<p class="vcErr">The photos could not be opened. Please choose JPG or PNG photos.</p>'); return; }
    /* every ad photo, 6 at a time */
    const jobs = [];
    ads.forEach(function (a, ai) { a.imgs.forEach(function (u) { jobs.push({ ai: ai, u: u }); }); });
    let done = 0, next = 0, failed = 0;
    const best = ads.map(function () { return { d: 9, u: "", c: "" }; });
    return new Promise(function (finish) {
      const one = function () {
        if (next >= jobs.length) { if (done === jobs.length) finish(); return; }
        const j = jobs[next++];
        const sig = vcPmCache[j.u] ? Promise.resolve(vcPmCache[j.u])
          : vcPmLoad(vcPmProxy(j.u, 160, 120)).then(function (im) { return (vcPmCache[j.u] = vcPmSig(im, 1, 0, 0)); });
        sig.then(function (s) {
          cust.forEach(function (c) {
            c.sigs.forEach(function (cs) {
              const d = vcPmDist(cs, s);
              if (d < best[j.ai].d) best[j.ai] = { d: d, u: j.u, c: c.url };
            });
          });
        }, function () { failed++; }).then(function () {
          done++;
          if (done % 10 === 0) say('<p class="vcHint">Comparing with the ad photos… ' + done + ' of ' + jobs.length + '</p>');
          one();
        });
      };
      for (let k = 0; k < Math.min(6, jobs.length); k++) one();
      if (!jobs.length) finish();
    }).then(function () {
      const rows = ads.map(function (a, i) { return { a: a, b: best[i] }; }).filter(function (x) { return x.b.d < 9; })
        .sort(function (x, y) { return x.b.d - y.b.d; });
      vcPmShow(say, rows, jobs.length, failed);
    });
  });
}
function vcPmShow(say, rows, total, failed) {
  /* the limits come from the test (147 ikman photos): the same photo scored 0.13 – 0.54, the closest other vehicle 0.54 – 0.71 */
  const label = function (d) { return d < 0.35 ? ["vcPmYes", "Same photo — very likely this ad"] : d < 0.56 ? ["vcPmMaybe", "Looks similar — check the ad"] : ["vcPmNo", "Not similar"]; };
  const strong = rows.filter(function (x) { return x.b.d < 0.56; });
  const show = (strong.length ? strong : rows).slice(0, strong.length ? 5 : 3);
  let h = '<p class="vcHint">' + (strong.length
    ? '<b>' + strong.length + '</b> ad' + (strong.length > 1 ? 's look' : ' looks') + ' like the customer\'s vehicle. Open the ad to see its asking price:'
    : 'No ad photo looks like the customer\'s photos. The most similar ones are below; the vehicle may not be advertised (or not with these photos, or under another year — try Check with Year empty).') +
    (failed ? ' <small>(' + failed + ' of ' + total + ' ad photos could not be loaded)</small>' : '') + '</p>';
  h += '<ul class="vcPmList">' + show.map(function (x) {
    const l = label(x.b.d);
    return '<li class="' + l[0] + '"><div class="vcPmPics"><img src="' + escapeHtml(x.b.c) + '" alt="Customer photo">' +
      '<img src="' + escapeHtml(vcPmProxy(x.b.u, 320, 240)) + '" alt="Ad photo" referrerpolicy="no-referrer"></div>' +
      '<div class="vcPmInfo"><b class="vcPmTag">' + l[1] + '</b>' +
      '<a href="' + escapeHtml(x.a.url) + '" target="_blank" rel="noopener">' + escapeHtml(x.a.title) + ' ↗</a>' +
      '<span>' + escapeHtml(x.a.site) + ' · <b>' + escapeHtml(x.a.price || "no price") + '</b></span></div></li>';
  }).join("") + '</ul>';
  say(h);
}


/* =========================================================
   SEND QUOTATION ON WHATSAPP
   Each calculator (Vehicle Lease, Three-Wheel, Bike) gets a bar with the
   customer's WhatsApp number and a button. The button opens WhatsApp
   (wa.me) with the quotation typed in; the officer just presses Send.
   No number -> WhatsApp asks which chat to send it to.
========================================================= */

const WA_QUOTES = [
  { after: "cmpSection",     kind: "vehicle", title: "Vehicle Lease" },
  { after: "twGrid",         kind: "tw",      title: "Three-Wheel Lease" },
  { after: "bkGrid",         kind: "bk",      title: "Bike Lease" }
];

/* Quotations are sent from a phone only (WhatsApp opens in the phone's app). */
function isPhone() {
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPod|Mobile|Windows Phone/i.test(ua) ||
         (/iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1 && window.matchMedia("(pointer: coarse)").matches);
}

/* +94771234567 -> 077 123 4567 */
function localPhone(p) {
  let d = String(p || "").replace(/[^\d]/g, "");
  if (d.indexOf("94") === 0 && d.length === 11) d = "0" + d.slice(2);
  return d.length === 10 ? d.slice(0, 3) + " " + d.slice(3, 6) + " " + d.slice(6) : String(p || "");
}

function setupWhatsAppQuotes() {
  const phone = isPhone();   /* on a computer only "Send automatically" is shown (wa.me needs the phone app) */
  WA_QUOTES.forEach(function (q) {
    const anchor = document.getElementById(q.after);
    if (!anchor || document.getElementById("waq_" + q.kind)) return;
    const bar = document.createElement("div");
    bar.className = "waQuote";
    bar.innerHTML =
      '<div class="waQuoteTitle">Send quotation via WhatsApp</div>' +
      '<div class="waQuoteRow">' +
      '<input id="waq_' + q.kind + '" type="tel" inputmode="tel" placeholder="Customer WhatsApp (07XXXXXXXX)">' +
      (phone && canPickContact() ? '<button type="button" class="waQuotePick" aria-label="Contacts">📇 Contacts</button>' : '') +
      (phone ? '<button type="button" class="waQuoteBtn waQuoteLink">Send via WhatsApp</button>' : '') +
      '<button type="button" class="waQuoteBtn waQuoteAuto" title="Sent from the company WhatsApp number (English)">Send automatically</button>' +
      '<select id="waqLang_' + q.kind + '" class="waQuoteLang" aria-label="Quotation language"><option value="en">English</option><option value="si">සිංහල</option></select>' +
      '<button type="button" class="waQuotePdf">📄 PDF</button></div>' +
      (!phone || canPickContact() ? '' : '<div class="waQuoteHint">Leave the number blank and tap Send to choose the customer from your WhatsApp contacts.</div>');
    const link = bar.querySelector(".waQuoteLink");
    if (link) link.addEventListener("click", function () { sendQuoteWhatsApp(q); });
    bar.querySelector(".waQuoteAuto").addEventListener("click", function () { sendQuoteApi(q, this); });
    bar.querySelector(".waQuotePdf").addEventListener("click", function () { quotePdf(q, this); });
    const pick = bar.querySelector(".waQuotePick");
    if (pick) pick.addEventListener("click", function () { pickContactInto(document.getElementById("waq_" + q.kind)); });
    anchor.parentNode.insertBefore(bar, anchor.nextSibling);
  });
}

/* Phone contacts picker (Android Chrome). iPhone has none: there WhatsApp's own chat list is used. */
function canPickContact() {
  return !!(navigator.contacts && navigator.contacts.select && window.ContactsManager);
}
function pickContactInto(box) {
  navigator.contacts.select(["name", "tel"], { multiple: false }).then(function (list) {
    const tels = (list && list[0] && list[0].tel) || [];
    if (!tels.length) return;
    /* prefer a Sri Lankan mobile (07…, +947…) when the contact has several numbers */
    const mob = tels.filter(function (t) { return /^(\+?94|0)?7\d{8}$/.test(String(t).replace(/[^\d+]/g, "")); });
    box.value = String(mob[0] || tels[0]).trim();
  }).catch(function () {});
}

/* 0771234567 / +94 77 123 4567 -> 94771234567 ("" when blank or too short) */
function waNumber(raw) {
  let d = String(raw || "").replace(/[^\d]/g, "");
  if (d.indexOf("00") === 0) d = d.slice(2);
  if (d.length === 10 && d.charAt(0) === "0") d = "94" + d.slice(1);
  if (d.length === 9) d = "94" + d;
  return d.length >= 11 ? d : "";
}

/* the shown value of an input / select / text cell */
function qVal(el) {
  if (!el) return "";
  if (el.tagName === "SELECT") return el.selectedIndex >= 0 ? el.options[el.selectedIndex].text.trim() : "";
  if (el.tagName === "INPUT") return String(el.value || "").trim();
  return String(el.textContent || "").trim();
}

function qNum(v) { return Number(String(v).replace(/[^\d.\-]/g, "")) || 0; }
function qMoney(v) { return qNum(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }



/* WhatsApp quotation details:
     Facility Amount, Period, *Monthly Rental*, *Initial Charges* (total only),
     bullet payments when present, then the officer's number.
   Capitalized charge breakdowns and BIC are not shown. */
function quoteLines(kind) {
  const L = [];
  let rental, total, bullets = [];
  if (kind === "vehicle") {
    const fa = qVal(document.getElementById("facilityAmount"));
    if (qNum(fa)) L.push(["Facility Amount", qMoney(fa)]);
    const per = qVal(document.getElementById("period"));
    if (per) L.push(["Period (months)", per]);
    rental = qVal(document.getElementById("monthlyRental"));
    total = qVal(document.getElementById("chargesTotal"));
    bullets = quoteBullets();
  } else {
    const grid = document.getElementById(kind === "tw" ? "twGrid" : "bkGrid");
    if (!grid || !grid.querySelector(".tw-card")) return null;
    grid.querySelectorAll(".field").forEach(function (f) {
      const lab = f.querySelector("label");
      const label = lab ? lab.textContent.replace(/\s+/g, " ").trim() : "";
      const val = qVal(f.querySelector("select, input"));
      if (/FACILITY/i.test(label) && qNum(val)) L.push(["Facility Amount", qMoney(val)]);
      if (/^PERIOD/i.test(label) && val) L.push(["Period (months)", val]);
    });
    rental = qVal(document.getElementById(kind + "_monthlyRental"));
    total = qVal(document.getElementById(kind + "_chargesTotal"));
  }
  return { main: L, rental: rental, total: total, bullets: bullets };
}

/* Bullet payment rows with a FROM month and an AMOUNT: "Month 12" (manual) or "Month 1–12" (slabbed). */
function quoteBullets() {
  const out = [];
  const slab = String(value("scheduleType") || "").toUpperCase() === "SLABBED SCHEDULE";
  document.querySelectorAll("#scheduleBody tr[data-index]").forEach(function (tr) {
    const ins = tr.querySelectorAll("input");
    const from = qVal(ins[0]), to = qVal(ins[1]), amt = qVal(ins[2]);
    if (!from || !qNum(amt)) return;
    out.push(["Month " + from + (slab && to && to !== from ? "–" + to : ""), qMoney(amt)]);
  });
  return out;
}

/* A plain mark: emoji arrive as "?" when the message opens in WhatsApp on a computer. */
const QUOTE_MARK = "•";

function quoteText(q, num) {
  const d = quoteLines(q.kind);
  if (!d) return "";
  const T = QT[quoteLang(q.kind)];
  const t = [T.dear, T.intro(T.titles[q.title] || q.title), ""];
  d.main.forEach(function (r) {
    if (r[0] === "Facility Amount") t.push(T.facility + "  : " + r[1]);
    else if (r[0] === "Period (months)") t.push(T.period + " : " + qMoney(r[1]));   /* 24 -> 24.00 */
    else t.push(r[0] + " : " + r[1]);
  });
  const hasBullet = d.bullets && d.bullets.length;
  t.push("", "*" + T.rental + (hasBullet ? T.withBullet : "") + "  : " + d.rental + "*");
  if (hasBullet) {
    t.push("", "*" + T.bullets + ":*");
    d.bullets.forEach(function (r) { t.push(qtMonth(r[0], T) + ": " + r[1]); });
  }
  if (qNum(d.total)) t.push("", "*" + T.initial + "    : " + d.total + "*");
  const tel = lsGet("mastercal_phone");   /* the officer's WhatsApp number */
  t.push("", T.note(tel ? localPhone(tel) : ""));
  return t.join("\n");
}

function sendQuoteWhatsApp(q) {
  const d = quoteLines(q.kind);
  if (!d || !qNum(d.rental)) { alert("Please complete the calculation first (the monthly rental is zero)."); return; }
  const box = document.getElementById("waq_" + q.kind);
  const raw = box ? box.value : "";
  const num = waNumber(raw);
  if (String(raw).trim() && !num) { alert("Please enter a valid WhatsApp number (e.g. 0771234567)."); return; }
  window.open("https://wa.me/" + num + "?text=" + encodeURIComponent(quoteText(q, num)), "_blank", "noopener");
}


/* Send the quotation through the WhatsApp Business API (the server sends it; the officer does not press Send in WhatsApp). */
function sendQuoteApi(q, btn) {
  const d = quoteLines(q.kind);
  if (!d || !qNum(d.rental)) { alert("Please complete the calculation first (the monthly rental is zero)."); return; }
  const box = document.getElementById("waq_" + q.kind);
  const num = waNumber(box ? box.value : "");
  if (!num) { alert("Enter the customer's WhatsApp number (e.g. 0771234567) first."); return; }
  if (!confirm("Send the " + q.title + " quotation to +" + num + " now?")) return;
  const get = function (label) { const r = d.main.filter(function (x) { return x[0] === label; })[0]; return r ? r[1] : ""; };
  const payload = {
    title: q.title,
    facility: get("Facility Amount"),
    period: get("Period (months)"),
    rental: d.rental,
    bullets: d.bullets || [],
    total: qNum(d.total) ? d.total : "",
    to: num
  };
  btn.disabled = true;
  const old = btn.textContent; btn.textContent = "Sending…";
  api("sendQuote", [payload])
    .then(function () { alert("Quotation sent ✓"); })
    .catch(function (e) { alert("Could not send the quotation.\n\n" + e.message); })
    .then(function () { btn.disabled = false; btn.textContent = old; });
}


/* =========================================================
   COMMON CHASSIS CODES (Market tab)
   The model part of a Japanese chassis number ("NHP10" in NHP10-1234567) for the chosen make /
   model / year, so the officer can compare it with the CR book. [code, first year, last year (0 = still
   made), note]. Common codes only: a model may have other codes (engine, 4WD, special versions).
========================================================= */
const VC_CHASSIS = {
  "Toyota": {
    "Aqua": [["NHP10", 2011, 2021], ["MXPK10 / MXPK11", 2021, 0]],
    "Axio": [["NZE141 / NZE144", 2006, 2012], ["NZE161 / NZE164", 2012, 0], ["NKE165", 2013, 0, "Hybrid"]],
    "Allion": [["NZT240 / ZZT240", 2001, 2007], ["NZT260 / ZRT260 / ZRT261", 2007, 2021]],
    "Premio": [["NZT240 / ZZT240", 2001, 2007], ["NZT260 / ZRT260 / ZRT261", 2007, 2021]],
    "Prius": [["NHW20", 2003, 2009], ["ZVW30", 2009, 2015], ["ZVW50 / ZVW51", 2015, 2022], ["MXWH60", 2023, 0]],
    "Vitz": [["SCP90 / KSP90 / NCP91", 2005, 2010], ["KSP130 / NSP130 / NCP131", 2010, 2019]],
    "Yaris": [["KSP210 / MXPA10", 2020, 0], ["MXPH10", 2020, 0, "Hybrid"]],
    "Passo": [["KGC10 / QNC10", 2004, 2010], ["KGC30 / NGC30", 2010, 2016], ["M700A", 2016, 0]],
    "Belta": [["SCP92 / KSP92", 2005, 2012]],
    "Camry": [["ACV40", 2006, 2011], ["AVV50", 2011, 2017, "Hybrid"], ["AXVH70", 2017, 0, "Hybrid"]],
    "C-HR": [["ZYX10", 2016, 0, "Hybrid"], ["NGX50", 2016, 0]],
    "Raize": [["A200A / A210A", 2019, 0]],
    "Roomy": [["M900A / M910A", 2016, 0]],
    "Land Cruiser Prado": [["KDJ120 / TRJ120", 2002, 2009], ["TRJ150 / GDJ150", 2009, 0]],
    "Land Cruiser": [["UZJ100 / HDJ101", 1998, 2007], ["URJ202 / VDJ200", 2007, 2021], ["VJA300 / FJA300", 2021, 0]],
    "Hilux": [["KUN25 / KUN26", 2004, 2015], ["GUN125 / GUN126", 2015, 0]],
    "Fortuner": [["KUN60 / TGN51", 2005, 2015], ["GUN156", 2015, 0]],
    "Hiace": [["KDH200 / TRH200 series", 2004, 0]],
    "KDH": [["KDH201 / KDH205 / KDH223", 2004, 0]],
    "Noah": [["ZRR70", 2007, 2014], ["ZRR80 / ZWR80", 2014, 2021], ["MZRA90 / ZWR90", 2022, 0]],
    "Corolla": [["NZE121 / ZZE121", 2000, 2006], ["NZE141 / ZRE142", 2006, 2012]],
    "Vios": [["NCP93", 2007, 2013], ["NSP151", 2013, 0]],
    "Pixis": [["LA300A", 2011, 2017]],
    "TownAce": [["CR41 / CR42 / KR42 / CR52", 1996, 2008], ["S402M / S412M", 2008, 0]],
    "Dyna": [["XZU / LY series", 1999, 0]]
  },
  "Suzuki": {
    "Alto": [["HA24S", 2004, 2009], ["HA25S", 2009, 2014], ["HA36S", 2014, 2021], ["HA37S / HA97S", 2021, 0]],
    "Wagon R": [["MH21S / MH22S", 2003, 2008], ["MH23S", 2008, 2012], ["MH34S / MH44S", 2012, 2017], ["MH35S / MH55S", 2017, 0]],
    "Wagon R FX": [["MH21S", 2003, 2008], ["MH23S", 2008, 2012], ["MH34S / MH44S", 2012, 2017]],
    "Wagon R Stingray": [["MH22S", 2007, 2008], ["MH23S", 2008, 2012], ["MH34S / MH44S", 2012, 2017], ["MH55S", 2017, 0]],
    "Every": [["DA64V", 2005, 2015], ["DA17V", 2015, 0]],
    "Spacia": [["MK32S / MK42S", 2013, 2017], ["MK53S", 2017, 0]],
    "Hustler": [["MR31S / MR41S", 2014, 2019], ["MR52S / MR92S", 2020, 0]],
    "Swift": [["ZC71S / ZC72S", 2004, 2016], ["ZC83S / ZC13S / ZD83S", 2017, 0]],
    "Jimny": [["JB23W", 1998, 2018], ["JB64W", 2018, 0]]
  },
  "Honda": {
    "Fit": [["GD1 / GD3", 2001, 2007], ["GE6 / GE8", 2007, 2013], ["GP1", 2010, 2013, "Hybrid"], ["GK3 / GK5", 2013, 2020], ["GP5", 2013, 2020, "Hybrid"], ["GR1 / GR3", 2020, 0]],
    "Fit Shuttle": [["GG7 / GG8", 2011, 2015], ["GP2", 2011, 2015, "Hybrid"]],
    "Grace": [["GM4 / GM5", 2014, 2020, "Hybrid"], ["GM6", 2015, 2020]],
    "Vezel": [["RU1 / RU2", 2013, 2021], ["RU3 / RU4", 2013, 2021, "Hybrid"], ["RV3 / RV5", 2021, 0]],
    "Insight": [["ZE2 / ZE3", 2009, 2014], ["ZE4", 2018, 2022]],
    "Freed": [["GB3 / GB4", 2008, 2016], ["GP3", 2011, 2016, "Hybrid"], ["GB5 / GB7", 2016, 0]],
    "Civic": [["FD1 / FD2", 2005, 2011], ["FK7 / FC1", 2017, 2021]],
    "CR-V": [["RE4", 2006, 2011], ["RM1 / RM4", 2011, 2016], ["RW1 / RT5", 2018, 2022]]
  },
  "Nissan": {
    "Leaf": [["ZE0 / AZE0", 2010, 2017], ["ZE1", 2017, 0]],
    "Note": [["E11", 2005, 2012], ["E12 / HE12", 2012, 2020], ["E13", 2020, 0]],
    "Dayz": [["B21W", 2013, 2019], ["B43W / B44W", 2019, 0]],
    "March": [["K12", 2002, 2010], ["K13", 2010, 2022]],
    "Tiida": [["C11", 2004, 2012]],
    "X-Trail": [["T31", 2007, 2013], ["T32 / HT32", 2013, 2022]],
    "Caravan": [["E25", 2001, 2012], ["E26", 2012, 0]],
    "Navara": [["D40", 2005, 2015], ["D23", 2015, 0]],
    "Sunny": [["FB15", 1998, 2004], ["N17", 2012, 2017]]
  },
  "Mitsubishi": {
    "Outlander": [["CW5W", 2005, 2012], ["GF7W / GF8W", 2012, 2021], ["GG2W", 2013, 2021, "PHEV"]],
    "Montero": [["V93W / V97W / V98W", 2006, 2021]],
    "Pajero": [["V93W / V97W / V98W", 2006, 2021]],
    "Lancer": [["CS2A / CS5A", 2000, 2007], ["CY4A", 2007, 2017]],
    "Mirage": [["A03A / A05A", 2012, 0]],
    "eK Wagon": [["B11W", 2013, 2019], ["B33W / B36W", 2019, 0]],
    "Eclipse Cross": [["GK1W", 2017, 0]],
    "L200": [["KB4T", 2005, 2015], ["KJ / KL series", 2015, 0]],
    "Canter": [["FE / FB series", 1993, 0]]
  },
  "Mazda": {
    "Axela": [["BK5P / BKEP", 2003, 2009], ["BL5FP / BLEFP", 2009, 2013], ["BM5FP / BYEFP", 2013, 2019]],
    "Demio": [["DY3W / DY5W", 2002, 2007], ["DE3FS / DE5FS", 2007, 2014], ["DJ3FS / DJ5FS", 2014, 2019]],
    "CX-5": [["KE2FW / KEEFW", 2012, 2017], ["KF2P / KFEP", 2017, 0]],
    "CX-3": [["DK5FW / DK8FW", 2015, 0]]
  },
  "Daihatsu": {
    "Mira": [["L275S / L285S", 2006, 2018], ["LA300S / LA350S", 2011, 0, "Mira e:S"]],
    "Move": [["L175S", 2006, 2010], ["LA100S", 2010, 2014], ["LA150S", 2014, 2023]],
    "Tanto": [["L375S", 2007, 2013], ["LA600S", 2013, 2019], ["LA650S", 2019, 0]],
    "Hijet": [["S200P / S320V", 1999, 2021], ["S700V / S500P", 2014, 0]],
    "Rocky": [["A200S / A210S", 2019, 0]],
    "Boon": [["M600S", 2010, 2016], ["M700S", 2016, 0]],
    "Terios": [["J100G", 1997, 2006], ["J200G", 2006, 2016]]
  }
};

function vcNormName(s) { return String(s || "").toLowerCase().replace(/\s*\(\d[\d,]*\)\s*$/, "").replace(/[^a-z0-9]/g, ""); }

/* The common chassis codes for the chosen make / model (/ year), shown under the form. */
function vcShowChassis() {
  const box = document.getElementById("vcChassis");
  if (!box) return;
  const makeSel = document.getElementById("vcMake"), modelSel = document.getElementById("vcModel");
  const year = Number(document.getElementById("vcYear").value) || 0;
  const grade = String(document.getElementById("vcGrade").value || "").toLowerCase();
  const pick = function (obj, name) {
    const want = vcNormName(name);
    const k = want && Object.keys(obj).find(function (x) { return vcNormName(x) === want; });
    return k ? obj[k] : null;
  };
  const makeOpt = makeSel.options[makeSel.selectedIndex], modelOpt = modelSel.options[modelSel.selectedIndex];
  const models = pick(VC_CHASSIS, makeSel.value || (makeOpt && makeOpt.text));
  const list = models && pick(models, modelSel.value || (modelOpt && modelOpt.text));
  if (!list) { box.hidden = true; box.textContent = ""; return; }
  let rows = list.filter(function (r) { return !year || (year >= r[1] - 1 && (!r[2] || year <= r[2] + 1)); });
  if (!rows.length) rows = list;
  /* a hybrid grade shows the hybrid codes first */
  if (/hybrid|phev|e-power/.test(grade)) rows = rows.slice().sort(function (a, b) { return (b[3] ? 1 : 0) - (a[3] ? 1 : 0); });
  const yrs = function (r) { return r[1] + "–" + (r[2] || "now"); };
  box.innerHTML = '<span class="vcChLabel">Common chassis code' + (rows.length > 1 ? "s" : "") + ':</span> ' +
    rows.map(function (r) {
      return '<span class="vcChCode"><b>' + escapeHtml(r[0]) + '</b> <small>' + yrs(r) + (r[3] ? " · " + escapeHtml(r[3]) : "") + '</small></span>';
    }).join("") +
    '<span class="vcChNote">Compare with the CR book (e.g. ' + escapeHtml(rows[0][0].split(" ")[0]) + '-1234567). Other codes exist for some engines / 4WD.</span>';
  box.hidden = false;
}


/* =========================================================
   CR BOOK SCAN (Market tab)
   The officer takes a photo of the CR book (vehicle registration certificate). The server reads it with
   Google Drive's free OCR (crScan) and the text is searched here:
     Make  = field 12
     Model = field 13; when it is missing (or only a code), the model of the chassis code (VC_CHASSIS)
     Grade = not in the CR: only when the chassis / engine code tells it (e.g. a Hybrid-only code), else blank
     YOM   = field 19
   The form is then filled in and Check is run (ikman.lk + riyasewana.com). The photo and the text are not kept.
========================================================= */
const VC_CR_LOCAL = /[඀-෿஀-௿]+/g;   /* Sinhala / Tamil letters (the CR labels are trilingual) */
const VC_CR_MAKE_ALIASES = { "MERCEDES": "Mercedes-Benz", "BENZ": "Mercedes-Benz", "LANDROVER": "Land Rover", "LAND ROVER": "Land Rover",
  "SSANG YONG": "SsangYong", "ASHOK": "Ashok Leyland", "MARUTI": "Suzuki", "VOLKS WAGEN": "Volkswagen", "VW": "Volkswagen",
  "MITSUBISHI FUSO": "Mitsubishi", "BAJAJ AUTO": "Bajaj", "TVS MOTOR": "TVS", "HERO HONDA": "Hero" };

function vcCrLines(text) {
  return String(text || "").replace(/\r/g, "").split("\n")
    .map(function (s) { return s.replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim(); })
    .filter(Boolean);
}
function vcCrClean(v) {
  return String(v || "").replace(VC_CR_LOCAL, " ").replace(/\s+/g, " ").replace(/^[\s:;.,\-–|/]+|[\s:;,\-–|/]+$/g, "").trim();
}

/* the value of CR field n: "12. Make : TOYOTA", "(12) Make TOYOTA", or the label on one line and the value on the next */
function vcCrField(lines, n, labelRe) {
  const numRe = new RegExp("^\\(?0?" + n + "(?:\\s*[.)]\\s*|\\s+)(?![\\d,])");
  const pass = function (byNumber) {
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      let rest;
      if (byNumber) { if (!numRe.test(L)) continue; rest = L.replace(numRe, ""); }
      else { if (!labelRe.test(L)) continue; rest = L.slice(L.search(labelRe)); }
      rest = vcCrClean(rest.replace(labelRe, " "));
      if (!byNumber && !rest && !labelRe.test(L)) continue;
      if (rest && !/^\(?\d{1,2}\s*[.)]\s*\D/.test(rest)) return rest;
      for (let j = i + 1; j < Math.min(lines.length, i + 3); j++) {     /* value on the next line */
        const v = vcCrClean(lines[j]);
        if (v && !/^\(?\d{1,2}\s*[.)]\s*\D/.test(v) && !labelRe.test(v)) return v;
      }
    }
    return "";
  };
  return pass(true) || pass(false);
}

/* "NZE141" / "MH55S" etc. -> [{ make, model, from, to, note }] from the common chassis codes table */
var vcCrIndex = null;
function vcCrCodes(code) {
  if (!vcCrIndex) {
    vcCrIndex = {};
    Object.keys(VC_CHASSIS).forEach(function (make) {
      Object.keys(VC_CHASSIS[make]).forEach(function (model) {
        VC_CHASSIS[make][model].forEach(function (r) {
          r[0].split("/").forEach(function (c) {
            c = c.trim().toUpperCase();
            if (!c || /SERIES/.test(c)) return;
            (vcCrIndex[c] = vcCrIndex[c] || []).push({ make: make, model: model, from: r[1], to: r[2], note: r[3] || "" });
          });
        });
      });
    });
  }
  return vcCrIndex[String(code || "").toUpperCase()] || [];
}

/* the known make named in a text ("TOYOTA" -> "Toyota"), or "" */
/* loose = searching the whole CR text: 2-letter makes ("MG") are skipped there, OCR noise makes them too often */
function vcCrMake(s, loose) {
  const up = " " + String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " ";
  const aliases = Object.keys(VC_CR_MAKE_ALIASES).sort(function (a, b) { return b.length - a.length; });
  for (let i = 0; i < aliases.length; i++) if (up.indexOf(" " + aliases[i] + " ") >= 0) return VC_CR_MAKE_ALIASES[aliases[i]];
  const makes = Object.keys(VC_MODELS).sort(function (a, b) { return b.length - a.length; });
  for (let i = 0; i < makes.length; i++) {
    const m = makes[i].toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
    if (loose && m.replace(/ /g, "").length < 3) continue;
    if (up.indexOf(" " + m + " ") >= 0) return makes[i];
  }
  return "";
}
/* the Make box misread by one letter ("MARUTT", "T0YOTA"): a make (or alias) of 5+ letters at most one letter off */
function vcCrMakeNear(s) {
  const words = String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ").filter(function (w) { return w.length >= 5; });
  const names = Object.keys(VC_CR_MAKE_ALIASES).map(function (k) { return [k, VC_CR_MAKE_ALIASES[k]]; })
    .concat(Object.keys(VC_MODELS).map(function (k) { return [k.toUpperCase().replace(/[^A-Z0-9]/g, ""), k]; }))
    .filter(function (x) { return x[0].length >= 5 && !/ /.test(x[0]); });
  for (let i = 0; i < words.length; i++) {
    const hit = names.filter(function (x) { return vcLev(words[i], x[0]) <= 1; });
    if (hit.length && hit.every(function (x) { return x[1] === hit[0][1]; })) return hit[0][1];
  }
  return "";
}
function vcLev(x, y) {
  const d = [];
  for (let i = 0; i <= x.length; i++) { d[i] = [i]; for (let j = 1; j <= y.length; j++) d[i][j] = i ? Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)) : j; }
  return d[x.length][y.length];
}
/* the make when the Model box names a model that only one make has ("ALTO" -> Suzuki) */
function vcCrMakeOfModel(s) {
  const found = Object.keys(VC_MODELS).filter(function (mk) { const m = vcCrModel(mk, s); return m && m.length >= 3; });
  return found.length === 1 ? found[0] : "";
}
/* the known model of the make named in a text ("TOYOTA AXIO" -> "Axio"), or "" */
function vcCrModel(make, s) {
  const up = " " + String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ") + " ";
  const list = (VC_MODELS[make] || []).slice().sort(function (a, b) { return b.length - a.length; });
  for (let i = 0; i < list.length; i++) {
    const m = list[i].toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
    if (m.length > 1 && up.indexOf(" " + m + " ") >= 0) return list[i];
  }
  return "";
}
function vcCrTitle(s) { return String(s || "").toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }

/* chassis / engine numbers: "NZE141-6012345", "MH55S 123456", "1NZ-X123456" -> [{ full, code }] */
function vcCrNumbers(s, loose) {
  const out = [], re = /\b([A-Z0-9]{2,8})\s?[-–]\s?([A-Z]?\d{4,8})\b/g;
  let m;
  s = String(s || "").toUpperCase();
  while ((m = re.exec(s))) if (/[A-Z]/.test(m[1]) && (loose || /\d/.test(m[1]))) out.push({ full: m[1] + "-" + m[2], code: m[1] });
  return out;
}

/* The English labels printed on the CR (it has two columns, so one OCR line often holds two labels, and the
   line under it holds both values: "12 Make  13 Country of Origin" / "TOYOTA  JAPAN"). Used to find a field by
   its label and to know where its value ends. */
const VC_CR_LABELS = [/registration\s*no/i, /chass?is\s*no/i, /current\s*owner/i, /special\s*notes|conditions\s*\//i, /absolute\s*own/i,
  /engine\s*n/i, /cylinder\s*cap/i, /class\s*of\s*veh/i, /taxation\s*cl/i, /status\s*when/i, /fuel\s*type/i, /\bmake\b/i,
  /country\s*of\s*orig/i, /\bmodel\b/i, /manufactur\w*\s*desc/i, /wheel\s*base/i, /over\s*hang/i, /type\s*of\s*body/i,
  /of\s*manufactur(e|er)\b/i, /\bcolou?r\b/i, /previous\s*own/i, /seating\s*cap/i, /\bweight\b/i, /tyre\s*size/i,
  /\blength\b|\bwidth\b|\bheight\b/i, /provincial\s*council/i, /first\s*regist/i, /taxes\s*payable/i];
function vcCrIsLabel(s) { return VC_CR_LABELS.some(function (re) { return re.test(s); }); }

/* the text that belongs to a label: the rest of its line (up to the next label) and the lines under it
   (up to the next label line). side = "left" / "right" when the label shares its line with another one. */
function vcCrWindow(lines, re) {
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i], m = re.exec(L);
    if (!m) continue;
    const before = L.slice(0, m.index);
    let after = L.slice(m.index + m[0].length), cut = after.length;
    VC_CR_LABELS.forEach(function (r) { const k = after.search(r); if (k >= 0 && k < cut) cut = k; });
    const side = cut < after.length ? "left" : (vcCrIsLabel(before) ? "right" : "");
    after = after.slice(0, cut);
    if (side === "left") after = after.replace(/(^|[\s|(\[])\d{1,2}\s*[.):|]?\s*[^A-Za-z0-9]*$/, "");   /* the next column's field number */
    let next = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
      if (vcCrIsLabel(lines[j])) break;
      const v = vcCrClean(lines[j]);
      if (v) next.push(v);
    }
    const same = vcCrClean(after);
    /* label lines one under the other, then their values in the same order ("Make" / "Country of Origin" / TOYOTA / JAPAN) */
    if (!next.length && i + 1 < lines.length && vcCrIsLabel(lines[i + 1])) {
      let g0 = i, g1 = i;
      while (g0 > 0 && vcCrIsLabel(lines[g0 - 1]) && i - g0 < 3) g0--;
      while (g1 + 1 < lines.length && vcCrIsLabel(lines[g1 + 1]) && g1 - i < 3) g1++;
      const vals = [];
      for (let j = g1 + 1; j < lines.length && vals.length < g1 - g0 + 1; j++) {
        if (vcCrIsLabel(lines[j])) break;
        const v = vcCrClean(lines[j]);
        if (v) vals.push(v);
      }
      if (vals.length === g1 - g0 + 1) next = [vals[i - g0]];
    }
    return { same: same, next: next, side: side, all: [same].concat(next).join("\n") };
  }
  return null;
}
/* a plain word value under a label (for a make / model we do not list): the left or right part of the line under it */
const VC_CR_COUNTRIES = /^(japan|india|china|korea|germany|thailand|malaysia|indonesia|uk|england|united|usa|sri|lanka|italy|france|sweden|taiwan|reconditioned|brand|new|used|diesel|petrol|hybrid|electric)$/i;
function vcCrPlain(w) {
  if (!w) return "";
  const v = vcCrPlain1(w);
  return v.split(" ").some(function (x) { return VC_CR_COUNTRIES.test(x); }) ? "" : v;
}
/* the Model box when it says more than the model: "ACE EX" for Ace (the model name and up to two short words after it;
   the next column's words such as DUAL PURPOSE are left out). "" when it says only the model. */
function vcCrModelText(model, text) {
  const words = String(text || "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean), mw = model.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  for (let i = 0; i + mw.length <= words.length; i++) {
    if (words.slice(i, i + mw.length).join("") !== mw.join("")) continue;
    const extra = [];
    for (let k = i + mw.length; k < words.length && extra.length < 2; k++) {
      if (words[k].length > 4 || /^(DUAL|CAB|VAN|CAR|BUS|JEEP|LORRY|SUV|CC|KG)$/.test(words[k]) || /^\d+$/.test(words[k])) break;
      extra.push(words[k]);
    }
    return extra.length ? model + " " + extra.join(" ") : "";
  }
  return "";
}
function vcCrPlain1(w) {
  if (/[A-Za-z]{3,}/.test(w.same) && /^[A-Za-z][A-Za-z0-9 \-]*$/.test(w.same)) return w.same;
  const line = w.next[0] || "", words = line.split(" ").filter(function (x) { return /^[A-Za-z][A-Za-z0-9\-]+$/.test(x); });
  if (!words.length) return "";
  return w.side === "right" ? words[words.length - 1] : w.side === "left" ? words[0] : words.join(" ");
}
const vcCrYear = function (s) { const m = /\b(19[5-9]\d|20[0-4]\d)\b/.exec(String(s || "")); return m ? m[1] : ""; };

/* OCR text of a CR book -> { make, model, grade, yom, chassis, engine, how: {...} } */
/* Country of origin (CR book field "Country of Origin"); the Market tab "Country" list */
const VC_COUNTRIES = ["Japan", "India", "Thailand", "Indonesia", "Malaysia", "South Korea", "China", "Germany", "United Kingdom",
  "USA", "Sri Lanka", "Pakistan", "Taiwan", "Italy", "France", "Sweden", "Other"];
const VC_COUNTRY_WORDS = [[/japan|\bjpn\b/i, "Japan"], [/india|\bind\b/i, "India"], [/thai/i, "Thailand"], [/indonesia/i, "Indonesia"],
  [/malaysia/i, "Malaysia"], [/korea/i, "South Korea"], [/china|\bprc\b/i, "China"], [/german/i, "Germany"],
  [/united\s*kingdom|\bu\.?k\.?\b|england|britain/i, "United Kingdom"], [/\busa\b|united\s*states|america/i, "USA"],
  [/pakistan/i, "Pakistan"], [/taiwan/i, "Taiwan"], [/ital/i, "Italy"], [/france|french/i, "France"], [/sweden/i, "Sweden"],
  [/sri\s*lanka/i, "Sri Lanka"]];
/* country from the chassis number: a 17-character VIN starts with the maker's country code (ISO 3779);
   a Japanese frame number ("HA36S-123456", "KDH201-0012345") means a Japan-made vehicle */
const VC_VIN_COUNTRY = [[/^J/, "Japan"], [/^M[A-E]/, "India"], [/^M[F-K]/, "Indonesia"], [/^M[L-R]/, "Thailand"], [/^P[L-R]/, "Malaysia"],
  [/^K[L-R]/, "South Korea"], [/^L/, "China"], [/^W/, "Germany"], [/^S[A-M]/, "United Kingdom"], [/^[145]/, "USA"], [/^R[F-K]/, "Taiwan"]];
function vcChassisCountry(ch) {
  const raw = String(ch || "").toUpperCase().trim(), s = raw.replace(/[^A-Z0-9]/g, "");
  if (/^[A-Z0-9]{2,8}(\s?[-–]\s?|\s)[A-Z]?\d{4,8}$/.test(raw)) return "Japan";
  if (s.length === 17 && /[A-Z]/.test(s) && /\d{5}$/.test(s)) {
    for (let i = 0; i < VC_VIN_COUNTRY.length; i++) if (VC_VIN_COUNTRY[i][0].test(s)) return VC_VIN_COUNTRY[i][1];
  }
  return "";
}
function vcCrCountry(s) {
  s = String(s || "").replace(VC_CR_LOCAL, " ");
  for (let i = 0; i < VC_COUNTRY_WORDS.length; i++) if (VC_COUNTRY_WORDS[i][0].test(s)) return VC_COUNTRY_WORDS[i][1];
  return "";
}
/* the ads on ikman.lk / riyasewana.com do not say where the vehicle was made: the prices are for every country */
function vcCountryHtml(make, model, year, country) {
  return '<p class="vcSel">🚗 <b>' + escapeHtml([make, model, year].filter(Boolean).join(" ")) + '</b>' +
    (year ? ' · Year of manufacture <b>' + escapeHtml(year) + '</b>' : '') +
    (country ? ' · Country <b>' + escapeHtml(country) + '</b><br><small>' +
      (((VC_MULTI_COUNTRY[make] || {})[model] || []).indexOf(country) >= 0
        ? 'This model is made in more than one country: the market value uses the ads whose title names ' + escapeHtml(country) + ' (see the tags on the ads).'
        : 'The ad sites do not show the country of manufacture, so the ad prices below are for all countries.') + '</small>' : '') + '</p>';
}

function vcCrParse(text) {
  const lines = vcCrLines(text), all = lines.join("\n");
  const how = {};
  const wMake = vcCrWindow(lines, /\bmake\b/i), wModel = vcCrWindow(lines, /\bmodel\b/i);
  const wYom = vcCrWindow(lines, /of\s*manufactur(e|er)\b/i);
  const wCountry = vcCrWindow(lines, /country\s*of\s*(origin|manufactur(e|er))|\bcountry\b/i);
  const wCh = vcCrWindow(lines, /chass?is\s*no\.?|chasis\s*no\.?/i), wEn = vcCrWindow(lines, /engine\s*no\.?/i);
  /* field numbers: only when the label could not be read */
  const f12 = wMake ? "" : vcCrField(lines, 12, /\bmake\b/i);
  const f14 = wModel ? "" : vcCrField(lines, 14, /\bmodel\b/i);
  const f19 = wYom ? "" : vcCrField(lines, 19, /of\s*manufactur(e|er)\b/i);

  /* chassis / engine number: under their labels (right / left column), else any "CODE-123456" in the text */
  const fromWin = function (w) {
    if (!w) return null;
    const a = vcCrNumbers(w.same, true), b = vcCrNumbers(w.next.join(" "));
    if (a.length) return a[0];
    if (!b.length) {   /* no dash (VIN "MAT445224CZR57398", engine "275IDI05GXYSD1246"): a long letters + digits word */
      const words = [w.same].concat(w.next).join(" ").toUpperCase().split(/\s+/)
        .filter(function (x) { return x.length >= 8 && /^[A-Z0-9]+$/.test(x) && /[A-Z]/.test(x) && /\d/.test(x); });
      if (!words.length) return null;
      const x = w.side === "right" && words.length > 1 ? words[words.length - 1] : words[0];
      return { full: x, code: "" };
    }
    return w.side === "right" ? b[b.length - 1] : b[0];
  };
  let chassis = fromWin(wCh), engine = fromWin(wEn);
  const nums = vcCrNumbers(all);
  if (!chassis) chassis = nums.filter(function (x) { return vcCrCodes(x.code).length && (!engine || x.full !== engine.full); })[0] || null;
  if (!engine) engine = nums.filter(function (x) { return (!chassis || x.full !== chassis.full); })[0] || null;

  /* YOM: Year of Manufacture (field 19) */
  const yom = vcCrYear(wYom ? (wYom.side === "right" ? wYom.next.map(function (l) { return l.split(" ").slice(-2).join(" "); }).join(" ") + " " + wYom.all : wYom.all) : f19) || vcCrYear(vcCrField(lines, 19, /of\s*manufactur(e|er)\b/i));

  /* Make: under "Make" (a known make), else the make of the chassis code, else any known make in the text */
  let codeHits = chassis ? vcCrCodes(chassis.code) : [];
  const makeTxt = wMake ? wMake.all : f12;
  const modelTxt0 = wModel ? wModel.all : f14;
  let make = vcCrMake(makeTxt);
  if (make) how.make = "CR: Make";
  else if ((make = vcCrMakeNear(makeTxt))) how.make = "CR: Make (OCR letter fixed)";
  else if (codeHits.length) { make = codeHits[0].make; how.make = "chassis code " + chassis.code; }
  else if ((make = vcCrMakeOfModel(modelTxt0))) how.make = "from the CR model";
  else if ((make = vcCrMake(all, true))) how.make = "CR text";
  else if ((make = vcCrTitle(wMake ? vcCrPlain(wMake) : (f12.split(" ")[0] || "")))) how.make = "CR: Make (not in our list)";
  if (make) codeHits = codeHits.filter(function (h) { return h.make === make; });
  if (yom && codeHits.length > 1) {
    const y = Number(yom), inYear = codeHits.filter(function (h) { return y >= h.from - 1 && (!h.to || y <= h.to + 1); });
    if (inYear.length) codeHits = inYear;
  }

  /* Model: under "Model", else the model of the chassis code (the Model box sometimes holds only a code) */
  const modelTxt = wModel ? wModel.all : f14;
  let model = vcCrModel(make, modelTxt), grade = "";
  if (model) how.model = "CR: Model";
  else {
    const codeInModel = vcCrNumbers(String(modelTxt).replace(/\s+/g, " ") + "-000000")[0];
    const hitsM = codeInModel ? vcCrCodes(codeInModel.code).filter(function (h) { return !make || h.make === make; }) : [];
    if (codeHits.length) {
      const named = codeHits.filter(function (h) { return vcCrModel(make, all) === h.model; });
      const h = named[0] || codeHits[0];
      model = h.model; how.model = "chassis code " + chassis.code + (codeHits.length > 1 && !named.length ? " (also: " + codeHits.slice(1).map(function (x) { return x.model; }).join(", ") + ")" : "");
      if (h.note) grade = h.note;
    } else if (hitsM.length) { model = hitsM[0].model; how.model = "code " + codeInModel.code + " in the Model box"; if (hitsM[0].note) grade = hitsM[0].note; }
    else if ((model = vcCrTitle(wModel ? vcCrPlain(wModel) : (/^[A-Za-z][A-Za-z0-9 \-]+$/.test(f14) ? f14 : "")))) how.model = "CR: Model (not in our list)";
  }
  /* Grade: only what the codes tell; blank when it cannot be known */
  const grades = (VC_GRADES[make] || {})[model] || [];
  if (!grade && engine && /FXE|\bLE[ABC]\b|^LE[ABC]|HR12DE?-?EM|EM57/i.test(engine.code)) grade = "Hybrid";
  if (grade) {
    const g = grades.filter(function (x) { return x.toLowerCase() === grade.toLowerCase(); })[0] ||
              grades.filter(function (x) { return x.toLowerCase().indexOf(grade.toLowerCase()) === 0; })[0];
    grade = g || "";
    if (grade) how.grade = "chassis / engine code";
  }
  const crModel = wModel && model ? vcCrModelText(model, [wModel.same].concat(wModel.next).join(" ")) : "";
  const crCountry = wCountry ? vcCrCountry([wCountry.same].concat(wCountry.next).join(" ")) : "";
  const chCountry = chassis ? vcChassisCountry(chassis.full) : "";
  const country = crCountry || chCountry;
  if (crCountry) how.country = "CR: Country of Origin" + (chCountry && chCountry !== crCountry ? " ⚠️ the chassis number says " + chCountry : "");
  else if (chCountry) how.country = "chassis number";
  return { make: make, model: model, grade: grade, yom: yom, country: country, crModel: crModel, chassis: chassis ? chassis.full : "", engine: engine ? engine.full : "",
           how: how };
}

/* photo -> JPEG (at most 2000 px, enough for OCR and small to send); a PDF is sent as it is */
function vcCrPrepare(file) {
  return new Promise(function (res, rej) {
    if (file.type === "application/pdf") {
      if (file.size > 6e6) { rej(new Error("The PDF is too large (max 6 MB).")); return; }
      const fr = new FileReader();
      fr.onload = function () { res({ b64: String(fr.result).split(",")[1], mime: "application/pdf" }); };
      fr.onerror = function () { rej(new Error("Could not read the file.")); };
      fr.readAsDataURL(file);
      return;
    }
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res({ b64: c.toDataURL("image/jpeg", 0.9).split(",")[1], mime: "image/jpeg" });
    };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("This file is not a photo the app can read. Please use a JPG or PNG photo.")); };
    img.src = url;
  });
}

/* wait until a dropdown has its list (the makes / models come from ikman.lk) */
function vcCrWait(sel, ms) {
  return new Promise(function (res) {
    const t0 = Date.now();
    (function poll() {
      if ((!sel.disabled && sel.options.length > 1) || Date.now() - t0 > (ms || 20000)) { res(); return; }
      setTimeout(poll, 150);
    })();
  });
}
function vcCrPick(sel, name) {
  const want = vcNormName(name);
  if (!want) return false;
  const opts = Array.prototype.slice.call(sel.options).filter(function (o) { return o.value && o.value !== VC_OTHER; });
  const o = opts.filter(function (x) { return vcNormName(x.value) === want || vcNormName(x.text) === want; })[0];
  if (!o) return false;
  sel.value = o.value;
  return true;
}
function vcCrChange(el) { el.dispatchEvent(new Event("change", { bubbles: true })); }

/* fill the Market tab form with what was found, then run Check */
async function vcCrApply(d) {
  const typeSel = document.getElementById("vcType"), makeSel = document.getElementById("vcMake"), modelSel = document.getElementById("vcModel");
  const gradeSel = document.getElementById("vcGrade"), yearSel = document.getElementById("vcYear");
  /* ikman.lk lists some models under another type than ours (Tata Ace: Lorries): our type first, then the others */
  const first = vcTypeFor(d.make, d.model);
  const types = [first].concat(VC_VEHICLE_TYPES.filter(function (t) { return t !== first; }));
  let found = false;
  for (let i = 0; i < types.length && !found; i++) {
    typeSel.value = types[i];
    vcCrChange(typeSel);
    await vcCrWait(makeSel);
    if (!vcCrPick(makeSel, d.make)) continue;
    vcCrChange(makeSel);
    await vcCrWait(modelSel);
    found = !d.model || vcCrPick(modelSel, d.model);
  }
  if (!found) {   /* not on ikman under any type: our type, and the names typed in */
    typeSel.value = first;
    vcCrChange(typeSel);
    await vcCrWait(makeSel);
    if (!vcCrPick(makeSel, d.make)) { makeSel.value = VC_OTHER; vcCrChange(makeSel); document.getElementById("vcMakeOther").value = d.make; }
    else vcCrChange(makeSel);
    await vcCrWait(modelSel);
    if (d.model && !vcCrPick(modelSel, d.model)) { modelSel.value = VC_OTHER; vcCrChange(modelSel); document.getElementById("vcModelOther").value = d.model; }
    else if (d.model) vcCrChange(modelSel);
  } else if (d.model) vcCrChange(modelSel);
  if (d.grade && !gradeSel.disabled && vcCrPick(gradeSel, d.grade)) vcCrChange(gradeSel);
  await new Promise(function (r) { setTimeout(r, 400); });
  await vcCrWait(yearSel, 15000);
  if (d.yom) {
    if (!yearSel.querySelector('option[value="' + d.yom + '"]')) {
      const o = document.createElement("option"); o.value = o.textContent = d.yom; yearSel.appendChild(o);
    }
    yearSel.disabled = false;
    yearSel.value = d.yom;
    vcCrChange(yearSel);
  }
  if (d.country) {
    const cs = document.getElementById("vcCountry");
    if (!cs.querySelector('option[value="' + d.country + '"]')) { const o = document.createElement("option"); o.value = o.textContent = d.country; cs.appendChild(o); }
    cs.value = d.country;
  }
  vcShowChassis();
  if (d.model) runVehicleCheck();
}

/* the first page of a PDF as a JPEG picture (pdf.js, loaded the first time it is needed); "" when it cannot be made */
var vcPdfJs = null;
function vcPdfPageImage(file) {
  const LIB = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js", WK = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  if (!vcPdfJs) vcPdfJs = window.pdfjsLib ? Promise.resolve() : new Promise(function (ok, no) {
    const sc = document.createElement("script"); sc.src = LIB; sc.onload = ok; sc.onerror = function () { vcPdfJs = null; no(); };
    document.head.appendChild(sc);
  });
  return vcPdfJs.then(function () { return file.arrayBuffer(); }).then(function (buf) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = WK;
    return window.pdfjsLib.getDocument({ data: buf }).promise;
  }).then(function (doc) { return doc.getPage(1); }).then(function (pg) {
    const base = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(3, 1600 / Math.max(base.width, base.height)) });
    const c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    return pg.render({ canvasContext: g, viewport: vp }).promise.then(function () { return c.toDataURL("image/jpeg", 0.9); });
  }).catch(function () { return ""; });
}
/* a photo full screen (tap ✕, Esc or outside the photo to close) */
function vcPhotoView(url, title) {
  const ov = document.createElement("div");
  ov.className = "vcPhotoOv";
  ov.innerHTML = '<div class="vcPhotoBar"><span>' + escapeHtml(title || "") + '</span><button type="button">✕ Close</button></div><img alt="">';
  ov.querySelector("img").src = url;
  const close = function () { ov.remove(); document.removeEventListener("keydown", key); };
  const key = function (e) { if (e.key === "Escape") close(); };
  ov.querySelector("button").addEventListener("click", close);
  ov.addEventListener("click", function (e) { if (e.target === ov) close(); });
  document.addEventListener("keydown", key);
  document.body.appendChild(ov);
}

/* the Valuation grade is chosen only in this pop-up (owner): the grade box on the form is disabled and opens it */
function vcAskGrade(note, then) {
  const cur = (document.getElementById("vcValGrade") || {}).value || "";
  const ov = document.createElement("div");
  ov.className = "vcAsk";
  ov.innerHTML = '<div class="vcAskBox"><h3>Valuation grade?</h3><p class="vcAskE">' + escapeHtml(note) + '</p>' +
    '<select class="vcAskSel"></select>' +
    '<div class="vcAskBtns"><button type="button" class="vcAskOk" disabled>Continue</button><button type="button" class="vcAskX">Cancel</button></div></div>';
  const sel = ov.querySelector(".vcAskSel"), ok = ov.querySelector(".vcAskOk");
  /* the grades come from Admin > Rates & Charges > "Valuation grades & maximum exposure" (owner) */
  let shownSig = "";
  const fill = function () {
    const sig = vcGradeSig();
    if (sig === shownSig) return;   /* unchanged: the open list is not redrawn */
    shownSig = sig;
    const keep = sel.value || cur;
    sel.innerHTML = '<option value="">Select</option>' + Object.keys(VC_VAL_GRADES).map(function (g) {
          return '<option value="' + escapeHtml(g) + '">' + escapeHtml(g) + ' · Val ' + Math.round(VC_VAL_GRADES[g] * 100) + '% · Exp ' +
            Math.round((VC_MAX_EXPOSURE[g] || 0) * 100) + '%</option>'; }).join("");
    sel.value = VC_VAL_GRADES[keep] != null ? keep : "";
    ok.disabled = !sel.value;
  };
  /* no waiting (owner): the grades kept on this device are shown at once and checked with the server in the background */
  fill();
  vcLoadGrades(true).then(function () { if (ov.isConnected) fill(); });
  sel.addEventListener("change", function () { ok.disabled = !sel.value; });
  ok.addEventListener("click", function () { if (!sel.value) return; const g = sel.value; ov.remove(); then(g); });
  ov.querySelector(".vcAskX").addEventListener("click", function () { ov.remove(); });
  document.body.appendChild(ov);
  sel.focus();
}
/* the form's Valuation grade box (owner): disabled only while the grade comes from a CR scan (chosen in the pop-up before
   the scan); otherwise it is a normal box. Typing / choosing another vehicle by hand opens it again. Its list is the
   grades set in Admin > Rates & Charges > "Valuation grades & maximum exposure". */
function vcGradeLock(on) {
  const sel = document.getElementById("vcValGrade");
  if (sel) { sel.disabled = !!on; sel.title = on ? "Grade chosen for the CR scan — tap Scan CR book to change it" : ""; }
}
let vcCrClear = function () {};
function setupGradeBox() {
  const sel = document.getElementById("vcValGrade"), form = document.getElementById("vcForm");
  if (!sel || sel.dataset.ready) return;
  sel.dataset.ready = "1"; vcGradeLock(false);
  vcGradesFromCache();
  const load = function () { vcLoadGrades(false); };
  ["focus", "pointerdown"].forEach(function (ev) { sel.addEventListener(ev, load); });
  /* fetched as soon as the Market tab is opened, so they are ready before the grade is asked */
  document.addEventListener("click", function (e) { if (e.target && e.target.closest && e.target.closest('.tab[data-tab="vcheck"]')) load(); });
  /* the form changed by hand (any box but the Valuation grade; not the CR scan filling it in): the CR photo and what was
     read from it are cleared (owner), and the grade box opens again */
  if (form) ["input", "change", "click"].forEach(function (ev) {
    form.addEventListener(ev, function (e) {
      const t = e.target;
      if (!e.isTrusted || !t || !t.closest || t.id === "vcValGrade" || t.id === "vcCrFile") return;
      if (ev === "click" ? t.closest(".vcComboList li[data-i]") : /^(SELECT|INPUT)$/.test(t.tagName)) { vcCrClear(); vcGradeLock(false); }
    });
  });
}
function setupCrScan() {
  setupGradeBox();
  const btn = document.getElementById("vcCrBtn"), file = document.getElementById("vcCrFile"), msg = document.getElementById("vcCrMsg");
  if (!btn || !file || btn.dataset.ready) return;
  btn.dataset.ready = "1";
  /* the CR photo is shown next to what was read from it (on this device only, not kept); tap it to enlarge */
  let prevUrl = "", prevPdf = false;
  const say = function (html, err) {
    msg.innerHTML = prevUrl
      ? '<div class="vcCrWrap"><button type="button" class="vcCrThumb" title="CR preview — tap to enlarge">' +
        (prevPdf ? '<span>📄 PDF<br>tap to open</span>' : '<img src="' + prevUrl + '" alt="CR preview">') + '</button><div class="vcCrTxt">' + html + '</div></div>'
      : html;
    msg.hidden = false; msg.classList.toggle("err", !!err);
    const t = msg.querySelector(".vcCrThumb");
    if (t) t.addEventListener("click", function () { if (prevPdf) window.open(prevUrl, "_blank"); else vcPhotoView(prevUrl, "CR book"); });   /* prevPdf: only while the page picture is being made */
  };
  vcCrClear = function () {
    if (btn.disabled) return;   /* a CR is being read */
    if (prevUrl && /^blob:/.test(prevUrl)) URL.revokeObjectURL(prevUrl);
    prevUrl = ""; prevPdf = false;
    msg.innerHTML = ""; msg.hidden = true; msg.classList.remove("err");
  };
  /* the Valuation grade is asked first (owner); the CR photo is chosen after it and the grade is used for this vehicle */
  let crGrade = "";
  btn.addEventListener("click", function () {
    vcAskGrade("Choose the grade, then the CR photo.", function (g) { crGrade = g; file.value = ""; file.click(); });
  });
  const scanFile = function (f) {
    if (!f) return;
    if (prevUrl && /^blob:/.test(prevUrl)) URL.revokeObjectURL(prevUrl);
    prevUrl = URL.createObjectURL(f); prevPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    if (prevPdf) {   /* a PDF CR: its first page is shown as a picture */
      const pdfUrl = prevUrl;
      vcPdfPageImage(f).then(function (img) {
        if (prevUrl !== pdfUrl || !img) return;
        URL.revokeObjectURL(pdfUrl); prevUrl = img; prevPdf = false;
        const t = msg.querySelector(".vcCrThumb");
        if (t) t.innerHTML = '<img src="' + img + '" alt="CR preview">';
      });
    }
    btn.disabled = true;
    /* the form cannot be changed while the CR is read and filled in (owner) */
    const form = document.getElementById("vcForm");
    const formLock = function (on) { if (form) { form.inert = on; form.classList.toggle("vcBusy", on); } };
    formLock(true);
    /* a new CR: the Country of the previous vehicle is cleared (set again when this CR shows it), and the
       Valuation grade is the one chosen before the scan (owner) */
    ["vcValGrade", "vcCountry"].forEach(function (id) { const e = document.getElementById(id); if (e) e.value = ""; });
    const gs = document.getElementById("vcValGrade"); if (gs && crGrade) { gs.value = crGrade; vcGradeLock(true); }
    vcShowGrade(document.getElementById("vcOut"));
    /* a progress circle while the CR is read: the reading is done on the server in one step, so the circle runs on
       time (about 10 seconds), slows down near the end and goes to 100% when the answer comes */
    const t0 = Date.now();
    say('<div class="vcRingW"><div class="vcRing"><svg viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="19"/>' +
        '<circle class="fg" cx="22" cy="22" r="19"/></svg><b>0%</b></div><span class="vcRingT">Preparing the photo…</span></div>');
    const ring = function (done) {
      const s = (Date.now() - t0) / 1000, v = done ? 100 : Math.min(95, Math.round(95 * (1 - Math.exp(-s / 4.5))));
      const fg = msg.querySelector(".vcRing .fg"), b = msg.querySelector(".vcRing b"), t = msg.querySelector(".vcRingT");
      if (fg) fg.style.strokeDashoffset = String(119.38 * (1 - v / 100));
      if (b) b.textContent = v + "%";
      if (t) t.textContent = done ? "Done" : s < 2 ? "Preparing the photo…" : s < 9 ? "Reading the CR book (OCR)…" : "Finding Make, Model, YOM…";
    };
    const ringT = setInterval(ring, 200);
    const stop = function () { clearInterval(ringT); ring(true); };
    vcCrPrepare(f)
      .then(function (p) { return api("crScan", [p.b64, p.mime]); })
      .then(function (r) {
        stop();
        const text = (r && r.text) || "", d = vcCrParse(text);
        const fld = function (name, v, how, none) {
          return '<span class="vcCrF">' + name + ': <b>' + (v ? escapeHtml(v) : "–") + '</b>' +
                 (v && how ? ' <small>(' + escapeHtml(how) + ')</small>' : (!v && none ? ' <small>(' + none + ')</small>' : "")) + '</span>';
        };
        const head = fld("Make", d.make, d.how.make, "not found") + fld("Model", d.model, d.how.model + (d.crModel ? '; CR says "' + d.crModel + '"' : ""), "not found") +
                     fld("Grade", d.grade, d.how.grade, "not in the CR") + fld("YOM", d.yom, "", "not found") + fld("Country", d.country, d.how.country, "not found") +
                     (d.chassis ? fld("Chassis", d.chassis) : "") + (d.engine ? fld("Engine", d.engine) : "");
        const raw = '<details><summary>Scanned text</summary><pre>' + escapeHtml(text || "(no text was found)") + '</pre></details>';
        /* not clear (owner): the Make, or all of Model / YOM / Chassis, could not be read: say so and stop (the form is not filled) */
        if (!d.make || (!d.model && !d.yom && !d.chassis)) { say("❌ “" + escapeHtml(f.name) + "” is not clear — " + (d.make ? "the Model, YOM and Chassis" : "the Make") + " could not be read. Stopped. Take a clearer photo of the page (flat, good light, the whole page), or fill in the form below.<br>" + head + raw, true); return; }
        say("CR book: " + head + (d.model ? "" : "<br>Select the model below, then tap Check.") + raw);
        return vcCrApply(d);
      })
      .catch(function (e) {
        stop();
        if (e && e.access) { showGate(e.access); return; }
        say(escapeHtml((e && e.message) || "Could not read the CR book. Please try again."), true);
      })
      .then(function () { btn.disabled = false; formLock(false); });
  };
  file.addEventListener("change", function () { scanFile(file.files && file.files[0]); });
  /* a CR photo straight from WhatsApp, without saving it first (owner): copy it there and press Ctrl+V on the Market tab,
     or drag it onto "Scan CR book". The grade is asked first, as with the button. */
  const panel = document.getElementById("vcheckPanel"), box = btn.closest(".vcCr") || btn.parentNode;
  const crOk = function (f) { return f && (/^image\//.test(f.type) || f.type === "application/pdf" || /\.(jpe?g|png|webp|heic|pdf)$/i.test(f.name || "")); };
  const takeFile = function (f) {
    if (!crOk(f)) { prevUrl = ""; say("❌ That is not a photo or PDF of a CR book.", true); return; }
    if (btn.disabled || document.querySelector(".vcAsk")) return;   /* a CR is being read, or the grade is being asked */
    vcAskGrade("Choose the grade for this CR photo.", function (g) { crGrade = g; scanFile(f); });
  };
  const firstFile = function (dt) {
    const fs = dt && dt.files ? Array.prototype.slice.call(dt.files) : [];
    if (fs.length) return fs[0];
    const it = dt && dt.items ? Array.prototype.slice.call(dt.items).filter(function (i) { return i.kind === "file"; })[0] : null;
    return it ? it.getAsFile() : null;
  };
  document.addEventListener("paste", function (e) {
    if (!panel || panel.hidden || !panel.offsetParent) return;   /* only on the Market tab */
    const f = firstFile(e.clipboardData);
    if (!f) return;   /* plain text: pasted as usual */
    e.preventDefault();
    takeFile(f);
  });
  const hasFile = function (e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; };
  if (panel) {
    panel.addEventListener("dragover", function (e) {   /* a file dropped anywhere on the tab is not opened by the browser */
      if (!hasFile(e)) return;
      e.preventDefault();
      const on = box.contains(e.target);
      e.dataTransfer.dropEffect = on ? "copy" : "none";
      box.classList.toggle("vcDrop", on);
    });
    panel.addEventListener("dragleave", function (e) { if (!box.contains(e.relatedTarget)) box.classList.remove("vcDrop"); });
    panel.addEventListener("drop", function (e) {
      if (!hasFile(e)) return;
      e.preventDefault();
      box.classList.remove("vcDrop");
      if (box.contains(e.target)) takeFile(firstFile(e.dataTransfer));
    });
  }
}


/* =========================================================
   COMPARE PERIODS (4W): the same facility for 12 / 24 / 36 / 48 / 60 months (and the current period).
   Each period is calculated by the normal calculator (same rules as the screen), then the
   current inputs are calculated again so the screen is unchanged.
========================================================= */
var cmpLast = null;   /* { key, rows: [[period, rental, totalPaid, initialCharges]] } */
var cmpHidden = true;  /* hidden (HIDE pressed, or not opened yet): the table is off the screen and not added to the PDF */

/* The COMPARE TABLE / PRODUCT COMPARE / MAX FACILITY / EARLY SETTLEMENT tools have their own card, right under the
   Charges Calculation card (left half of the row under the cards on a wide screen; folded on a phone, see setupFoldCards). */
function cmpCard() {
  let card = document.getElementById("cmpSection");
  if (card) return card;
  const charges = document.getElementById("chargesSection");
  if (!charges) return null;
  card = document.createElement("div");
  card.id = "cmpSection";
  card.className = "chargesCard cmpCard";
  card.innerHTML = '<div class="cardTitle">Compare &amp; Settlement</div>';
  /* one row under the three cards: Compare & Settlement | Send quotation via WhatsApp (side by side on a wide
     screen; the quotation bar is placed after this card by setupWhatsAppQuotes, so it lands in the same row) */
  const row = document.createElement("div");
  row.id = "cmpRow";
  row.className = "cmpRow";
  row.appendChild(card);
  charges.parentNode.insertBefore(row, charges.nextSibling);
  return card;
}

/* Compare & Settlement card: choose COMPARE TABLE or MAX FACILITY (Standalone app) and SHOW / HIDE it.
   Only one of them is on the screen at a time. */
function setupCompare() {
  const card = cmpCard();
  if (!card || document.getElementById("cmpMode")) return;
  const box = document.createElement("div");
  box.className = "cmpBox";
  box.innerHTML = '<div class="cmpBar"><select id="cmpMode" class="cmpBtn cmpMode"><option value="cmp">COMPARE TABLE</option>' +
    (MC_STANDALONE ? '<option value="pc">PRODUCT COMPARE</option><option value="bg">MAX FACILITY</option><option value="st">EARLY SETTLEMENT</option>' : '') + '</select>' +
    '<button type="button" id="cmpHide" class="cmpHide">SHOW</button></div><div id="cmpOut" hidden></div>';
  card.appendChild(box);
  /* the bar is not on the page yet: find the controls inside the box */
  box.querySelector(".cmpMode").addEventListener("change", function () { cmpShow(this.value); });
  box.querySelector(".cmpHide").addEventListener("click", function () {
    const mode = value("cmpMode") || "cmp";
    if (cmpOpenMode() === mode) cmpShow("");   /* HIDE */
    else cmpShow(mode);                          /* SHOW */
  });
}

/* what is on the screen now: "cmp", "pc", "bg", "st" or "" */
function cmpOpenMode() {
  if (!cmpHidden) return "cmp";
  const open = ["pc", "bg", "st"].filter(function (m) { const b = document.getElementById(m + "Box"); return b && !b.hidden; });
  return open[0] || "";
}

/* show one of them (the other is hidden), or "" = hide both */
function cmpShow(mode) {
  const hb = document.getElementById("cmpHide");
  cmpSetHidden(mode !== "cmp");
  ["pc", "bg", "st"].forEach(function (m) { const b = document.getElementById(m + "Box"); if (b) b.hidden = mode !== m; });
  if (mode === "st") settleOpen();
  if (mode === "pc") pcFollow(true);
  if (hb) hb.textContent = mode ? "HIDE" : "SHOW";
  if (mode === "cmp" && (!cmpLast || cmpKey(collectInputData()) !== cmpLast.key)) comparePeriods(hb);
  if (mode === "bg") { const a = document.getElementById("bgAmount"); if (a && !isPhone()) a.focus(); }
}

/* HIDE / SHOW the comparison table */
function cmpSetHidden(h) {
  cmpHidden = !!h;
  const out = document.getElementById("cmpOut"), hb = document.getElementById("cmpHide");
  if (out) out.hidden = cmpHidden;
  if (hb) hb.title = cmpHidden ? "Show (the compare table is added to the PDF)" : "Hide (the compare table is not added to the PDF)";
}

/* A comparison on screen follows the inputs: after a bullet payment (or anything else) changes the
   calculation, the table is calculated again with the new inputs. */
var cmpRunning = false, cmpTimer = 0;
function cmpFollow() {
  if (!cmpLast || cmpRunning || cmpHidden) return;
  clearTimeout(cmpTimer);
  cmpTimer = setTimeout(function () {
    const btn = document.getElementById("cmpHide");
    if (!cmpLast || cmpRunning || !btn || calcInFlight) { if (cmpLast && !cmpRunning) cmpFollow(); return; }
    if (cmpKey(collectInputData()) !== cmpLast.key) comparePeriods(btn);
  }, 900);
}

function waitFor(cond, ms) {
  return new Promise(function (resolve) {
    const t0 = Date.now();
    (function tick() { if (cond()) return resolve(true); if (Date.now() - t0 > ms) return resolve(false); setTimeout(tick, 150); })();
  });
}

function cmpKey(d) { return [d.productType, d.facilityAmount, d.bic, d.insurance, d.stampDuty, d.irr, d.scheduleType, JSON.stringify(quoteBullets())].join("|"); }

async function comparePeriods(btn) {
  const out = document.getElementById("cmpOut");
  const base = collectInputData();
  if (!qNum(base.facilityAmount) || !qNum(base.irr)) { out.innerHTML = '<p class="vcErr">Enter the facility amount and IRR first.</p>'; return; }
  const cur = Number(base.period) || 0;
  const periods = [12, 24, 36, 48, 60];
  if (cur && periods.indexOf(cur) < 0) periods.push(cur);
  periods.sort(function (a, b) { return a - b; });
  btn.disabled = true;
  cmpRunning = true;
  out.innerHTML = '<p class="vcHint">Calculating…</p>';
  await waitFor(function () { return !calcInFlight; }, 30000);
  calcInFlight = true;
  const rows = [];
  try {
    for (let i = 0; i < periods.length; i++) {
      const d = Object.assign({}, base, { period: String(periods[i]), withSchedule: false });
      try {
        const r = await api("calcInputs", [d]);
        const o = (r && r.outputs) || {};
        /* initial charges = the Total Charges of the Charges Calculation card (they can change with the period) */
        const ch = Array.isArray(o.charges) && o.charges[0] ? o.charges[0][2] : "";
        rows.push([periods[i], o.monthlyRental || "-", o.totalPaid || "-", ch || "-"]);
      } catch (e) { rows.push([periods[i], "-", "-", "-"]); }
    }
  } finally {
    /* the sheet now holds the last period: calculate the current inputs again */
    calcInFlight = false; calcLastKey = ""; calcSent = null; calcEpoch++; calcCache = {}; calcCacheN = 0;
    saveInputs();
    btn.disabled = false;
    cmpRunning = false;
  }
  cmpLast = { key: cmpKey(base), rows: rows };
  const bl = quoteBullets(), hasBullet = bl.length;
  /* bullets that start after a period ends are not paid in that period: say so on its row
     (a slab that only partly fits says "partly") */
  const beyond = function (period) {
    const notes = [];
    bl.forEach(function (b) {
      const m = /(\d+)(?:–(\d+))?/.exec(b[0]); if (!m) return;
      const from = Number(m[1]), to = Number(m[2] || m[1]);
      if (from > period) notes.push("month " + b[0].replace(/^Month /, "") + " not included");
      else if (to > period) notes.push("month " + b[0].replace(/^Month /, "") + " partly included");
    });
    return notes.length ? '<div class="cmpNote">Bullet ' + escapeHtml(notes.join(", ")) + '</div>' : "";
  };
  out.innerHTML = '<table class="cmpTable"><thead><tr><th>Period</th><th>Monthly Rental</th><th>Initial Charges</th><th>Total Paid</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr' + (r[0] === cur ? ' class="cur"' : '') + '><td>' + r[0] + ' months' + beyond(r[0]) + '</td><td>' + escapeHtml(r[1]) + '</td><td>' + escapeHtml(r[3] || "-") + '</td><td>' + escapeHtml(r[2]) + '</td></tr>';
    }).join("") + '</tbody></table>' +
    (hasBullet ? '<p class="vcHint">Including the bullet payments (' + hasBullet + ').</p>' : '') +
    '<p class="vcHint">This table is added to the PDF quotation.</p>';
}

/* the comparison rows, when they belong to the current inputs */
function cmpRowsNow() {
  return cmpLast && !cmpHidden && cmpLast.key === cmpKey(collectInputData()) ? cmpLast.rows : null;
}

/* Standalone app only (build_standalone.js sets this to true): the features below run many calculations,
   which is instant on the device but would be slow on the server. */
const MC_STANDALONE = false;

/* Run calculations of the 4W calculator one after another, then calculate the current inputs again
   (the calculator holds the last one), as Compare periods does. */
async function mcBatchCalc(fn) {
  await waitFor(function () { return !calcInFlight && !cmpRunning && !ecRunning; }, 30000);
  calcInFlight = true; cmpRunning = true;
  try { return await fn(function (d) { return api("calcInputs", [d]); }); }
  finally {
    calcInFlight = false; calcLastKey = ""; calcSent = null; calcEpoch++; calcCache = {}; calcCacheN = 0;
    cmpRunning = false;
    saveInputs();
  }
}


/* =========================================================
   PRODUCT COMPARE (4W, Standalone app): the same facility amount, IRR, period, charges and bullet payments
   calculated for every PRODUCT TYPE of the list (Express Cash for 12 months, its limit).
   Tap a row to choose that product. Follows the inputs while it is on the screen.
========================================================= */
var pcLastKey = "", pcTimer = 0, pcBusy = false;
function pcKey() { const d = collectInputData(); return [d.facilityAmount, d.bic, d.insurance, d.stampDuty, d.irr, d.period, d.scheduleType, JSON.stringify(quoteBullets()), d.productType].join("|"); }

function setupProductCompare() {
  const card = cmpCard();
  if (!MC_STANDALONE || !card || document.getElementById("pcBox")) return;
  const box = document.createElement("div");
  box.className = "cmpBox pcBox";
  box.id = "pcBox";
  box.hidden = true;   /* shown with PRODUCT COMPARE + SHOW */
  box.innerHTML = '<div id="pcOut"></div>';
  card.appendChild(box);
}

/* after every calculation (and when shown): calculate again if the inputs changed */
function pcFollow(now) {
  const box = document.getElementById("pcBox");
  if (!box || box.hidden) return;
  if (!now && pcKey() === pcLastKey) return;
  clearTimeout(pcTimer);
  pcTimer = setTimeout(function () {
    if (pcBusy || calcInFlight || cmpRunning || ecRunning) { pcFollow(true); return; }
    productCompare();
  }, now ? 0 : 500);
}

async function productCompare() {
  const out = document.getElementById("pcOut");
  const base = collectInputData();
  const products = Array.prototype.map.call(document.querySelectorAll("#productType option"), function (o) { return o.value; })
    .filter(function (v) { return String(v).trim() !== ""; });
  if (!qNum(base.facilityAmount) || !qNum(base.irr) || !(Number(base.period) > 0)) {
    out.innerHTML = '<p class="vcErr">Enter the facility amount, IRR and period first.</p>'; pcLastKey = ""; return;
  }
  if (!products.length) { out.innerHTML = '<p class="vcErr">No product types in the list.</p>'; return; }
  const key = pcKey();
  pcBusy = true;
  out.innerHTML = '<p class="vcHint">Calculating…</p>';
  let rows;
  try {
    rows = await mcBatchCalc(async function (calc) {
      const res = [];
      for (let i = 0; i < products.length; i++) {
        const express = stRuleFor(products[i]) === "express";
        const period = express ? String(EXPRESS_MAX_MONTHS) : base.period;
        try {
          const r = await calc(Object.assign({}, base, { productType: products[i], period: period, withSchedule: false }));
          const o = (r && r.outputs) || {};
          res.push({ p: products[i], period: period, rental: o.monthlyRental || "-", total: o.totalPaid || "-", interest: o.totalInterest || "-" });
        } catch (e) { res.push({ p: products[i], period: period, rental: "-", total: "-", interest: "-" }); }
      }
      return res;
    });
  } catch (e) {
    out.innerHTML = '<p class="vcErr">Could not calculate: ' + escapeHtml(e && e.message ? e.message : e) + '</p>';
    return;
  } finally { pcBusy = false; }
  pcLastKey = key;
  const cur = String(base.productType), bl = quoteBullets().length;
  out.innerHTML = '<table class="cmpTable pcTable"><thead><tr><th>Product</th><th>Months</th><th>Monthly Rental</th><th>Total Paid</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr data-p="' + escapeHtml(r.p) + '"' + (r.p === cur ? ' class="cur"' : '') + '><td>' + escapeHtml(r.p) + '</td><td>' + escapeHtml(r.period) +
        '</td><td>' + escapeHtml(r.rental) + '</td><td>' + escapeHtml(r.total) + '</td></tr>';
    }).join("") + '</tbody></table>' +
    '<p class="vcHint">Rs ' + qMoney(base.facilityAmount) + ' · IRR ' + escapeHtml(base.irr) + '% · same charges' + (bl ? ' · bullet payments (' + bl + ')' : '') +
    '. Express Cash: ' + EXPRESS_MAX_MONTHS + ' months. Tap a row to choose that product.</p>';
  out.querySelectorAll("tr[data-p]").forEach(function (tr) {
    tr.style.cursor = "pointer";
    tr.addEventListener("click", function () {
      const sel = document.getElementById("productType");
      if (!sel || sel.value === tr.dataset.p) return;
      sel.value = tr.dataset.p;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
  });
}


/* =========================================================
   REVERSE CALCULATOR (4W, Standalone app): the customer's monthly budget -> the highest facility amount
   for 12 · 24 · 36 · 48 · 60 months (and the current period), with the current product, IRR, charges and
   bullet payments. The facility is rounded down to Rs 1,000, so the rental is never above the budget.
   Tap a row to put that facility and period into the calculator.
========================================================= */
function setupBudget() {
  const card = cmpCard();
  if (!MC_STANDALONE || !card || document.getElementById("bgBox")) return;
  const box = document.createElement("div");
  box.className = "cmpBox bgBox";
  box.id = "bgBox";
  box.hidden = true;   /* shown with MAX FACILITY + SHOW */
  box.innerHTML = '<div class="bgBar"><input id="bgAmount" type="text" inputmode="decimal" placeholder="Customer\'s monthly budget (Rs)">' +
    '<button type="button" id="bgBtn" class="cmpBtn">💰 Calculate</button></div><div id="bgOut"></div>';
  card.appendChild(box);
  const amt = mcMoney(document.getElementById("bgAmount"));
  const go = function () { budgetRun(document.getElementById("bgBtn")); };
  box.querySelector("#bgBtn").addEventListener("click", go);
  amt.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); amt.blur(); go(); } });
}

async function budgetRun(btn) {
  const out = document.getElementById("bgOut");
  const budget = qNum(value("bgAmount"));
  const base = collectInputData();
  if (!budget) { out.innerHTML = '<p class="vcErr">Enter the customer\'s monthly budget.</p>'; return; }
  if (!qNum(base.irr)) { out.innerHTML = '<p class="vcErr">Enter the IRR first (product, IRR and charges are taken from the calculator).</p>'; return; }
  const cur = Number(base.period) || 0;
  const express = stRuleFor(base.productType) === "express";        /* Express Cash: at most 12 months */
  const periods = express ? [12] : [12, 24, 36, 48, 60];
  if (cur && periods.indexOf(cur) < 0 && (!express || cur <= EXPRESS_MAX_MONTHS)) periods.push(cur);
  periods.sort(function (a, b) { return a - b; });
  btn.disabled = true;
  out.innerHTML = '<p class="vcHint">Calculating…</p>';
  let rows;
  try {
    rows = await mcBatchCalc(async function (calc) {
      const res = [];
      for (let i = 0; i < periods.length; i++) res.push(await budgetMaxFacility(calc, base, periods[i], budget));
      return res;
    });
  } catch (e) {
    out.innerHTML = '<p class="vcErr">Could not calculate: ' + escapeHtml(e && e.message ? e.message : e) + '</p>';
    return;
  } finally { btn.disabled = false; }
  const bl = quoteBullets().length;
  out.innerHTML = '<table class="cmpTable bgTable"><thead><tr><th>Period</th><th>Max Facility</th><th>Monthly Rental</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr data-f="' + r.f + '" data-p="' + r.p + '"' + (r.p === cur ? ' class="cur"' : '') + '><td>' + r.p + ' months</td><td>' +
        (r.f ? 'Rs ' + qMoney(r.f) : '-') + '</td><td>' + (r.f ? escapeHtml(r.rental) : '-') + '</td></tr>';
    }).join("") + '</tbody></table>' +
    '<p class="vcHint">Budget Rs ' + qMoney(budget) + ' · ' + escapeHtml(base.productType || "") + ' · IRR ' + escapeHtml(base.irr) + '%' +
    (bl ? ' · including the bullet payments (' + bl + ')' : '') + '. Tap a row to use it in the calculator.</p>';
  out.querySelectorAll("tr[data-f]").forEach(function (tr) {
    if (!Number(tr.dataset.f)) return;
    tr.style.cursor = "pointer";
    tr.addEventListener("click", function () {
      document.getElementById("facilityAmount").value = tr.dataset.f;
      document.getElementById("period").value = tr.dataset.p;
      saveInputs();
      const fa = document.getElementById("facilityAmount");
      if (fa && fa.scrollIntoView) fa.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });
}

/* The highest facility (multiple of Rs 1,000) whose monthly rental is not above the budget.
   The rental grows (almost) in a straight line with the facility, so a few steps are enough. */
async function budgetMaxFacility(calc, base, period, budget) {
  const STEP = 1000;
  const memo = {};
  const rentalAt = async function (f) {
    if (memo[f]) return memo[f];
    const r = await calc(Object.assign({}, base, { facilityAmount: String(f), period: String(period), withSchedule: false }));
    const o = (r && r.outputs) || {};
    return (memo[f] = { v: qNum(o.monthlyRental), s: o.monthlyRental || "" });
  };
  let lo = 0, loV = 0, hi = Math.ceil(budget * period / STEP) * STEP, hiR = await rentalAt(hi);
  if (!hiR.v) return { p: period, f: 0 };
  /* the facility can be no more than budget × months (the rental also pays interest), so hi is above the answer */
  while (hiR.v <= budget && hi < 1e10) { lo = hi; loV = hiR.v; hi *= 2; hiR = await rentalAt(hi); }
  for (let i = 0; i < 40 && hi - lo > STEP; i++) {
    if (!(hiR.v > loV)) break;
    let g = lo + (budget - loV) * (hi - lo) / (hiR.v - loV);           /* straight line between lo and hi */
    g = Math.floor(g / STEP) * STEP;
    if (g <= lo) g = lo + STEP;
    if (g >= hi) g = hi - STEP;
    const r = await rentalAt(g);
    if (r.v <= budget) {
      lo = g; loV = r.v;
      const up = await rentalAt(g + STEP);                               /* one step up: is g already the answer? */
      if (up.v > budget) { hi = g + STEP; hiR = up; break; }
      lo = g + STEP; loV = up.v;
    } else { hi = g; hiR = r; }
  }
  if (!lo) return { p: period, f: 0 };
  return { p: period, f: lo, rental: (await rentalAt(lo)).s };
}


/* =========================================================
   EARLY SETTLEMENT (4W, Compare & Settlement card, Standalone app): what the customer pays to close the CURRENT 4W
   calculation (product, facility, IRR, period, bullet payments) after month N, from its rental schedule.
   Rules (owner, 2026-11-29):
     Auto Loan     capital outstanding + 10% of the capital outstanding
     Express Cash  the full balance as at the settlement date (Balance of the schedule after month N), no other charge
     Other         capital outstanding + 80% of the future interest (the % can be changed; empty = 80%)
   The rule always follows PRODUCT TYPE (Facility Details); an open EARLY SETTLEMENT is calculated again when the inputs change.
   Rentals and bullet payments up to month N are taken as paid.
========================================================= */
const EXPRESS_MAX_MONTHS = 12;   /* Express Cash facilities are limited to 12 months */
const ST_RULES = {
  auto:    { name: "Auto Loan",    text: "Capital outstanding + 10% of the capital outstanding" },
  express: { name: "Express Cash", text: "Full balance as at the settlement date" },
  other:   { name: "Other", text: "Capital outstanding + the % below of the future interest" }
};
const ST_OTHER_PCT = 80;   /* Other facility: default % of the future interest */
function stRuleFor(product) {
  const p = String(product || "").toUpperCase().replace(/\s+/g, " ");
  if (/EXPRESS/.test(p)) return "express";
  if (/AUTO ?LOAN/.test(p)) return "auto";
  return "other";
}
var stLast = null;   /* { key, sched } the schedule of the last calculation shown */

/* EARLY SETTLEMENT sits with COMPARE TABLE / MAX FACILITY in the Compare & Settlement card */
function setupSettlement() {
  const card = cmpCard();
  if (!MC_STANDALONE || !card || document.getElementById("stBox")) return;
  const box = document.createElement("div");
  box.className = "cmpBox stBox";
  box.id = "stBox";
  box.hidden = true;   /* shown with EARLY SETTLEMENT + SHOW */
  box.innerHTML =
    '<div class="stForm">' +
      '<select id="stSched" class="stSched" title="Which schedule the customer is paying">' +
        '<option value="normal">Normal Rental</option><option value="residual">Rental with Residual</option></select>' +
      '<input id="stMonth" type="number" inputmode="numeric" min="1" placeholder="Settle after month" title="Settle after month">' +
      '<label id="stPctBox" class="stPct" title="Other facility: % of the future interest charged (empty = ' + ST_OTHER_PCT + '%)">' +
        '<input id="stPct" type="number" inputmode="decimal" min="0" max="100" step="any" placeholder="' + ST_OTHER_PCT + '"><span>%</span></label>' +
      '<button type="button" id="stGo" class="cmpBtn">🏁 Calculate</button>' +
    '</div>' +
    '<div id="stOut" class="stOut"></div>';
  card.appendChild(box);
  const go = function () { settleRun(); };
  document.getElementById("stGo").addEventListener("click", go);
  document.getElementById("stMonth").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); this.blur(); go(); } });
  /* a new % is applied at once (no new calculation is needed) */
  document.getElementById("stPct").addEventListener("input", function () { if (stLast && stLast.key === stKey()) settleRun(); });
  /* Normal / Rental with Residual: the same calculation, another schedule */
  document.getElementById("stSched").addEventListener("change", function () { if (Math.round(Number(value("stMonth")) || 0)) settleRun(); });
}

/* the settlement rule always comes from PRODUCT TYPE (Facility Details); the % box is only for "Other" */
function stRuleNow() { return stRuleFor(value("productType")); }
function stPctNow() {
  const v = String(value("stPct")).trim();
  const n = Number(v);
  return v !== "" && isFinite(n) && n >= 0 ? n : ST_OTHER_PCT;
}
function stShowRule() {
  const box = document.getElementById("stPctBox");
  if (box) box.hidden = stRuleNow() !== "other";
}

/* after every calculation: an open EARLY SETTLEMENT follows the inputs (product type, facility, IRR, period ...) */
var stTimer = 0;
function stFollow() {
  const st = document.getElementById("stBox");
  if (!st || st.hidden) return;
  stShowRule();
  if (!Math.round(Number(value("stMonth")) || 0)) return;
  if (stLast && stLast.key === stKey() && stLast.rule === stRuleNow()) return;
  clearTimeout(stTimer);
  stTimer = setTimeout(function () {
    if (calcInFlight || cmpRunning || ecRunning) { stFollow(); return; }
    settleRun();
  }, 500);
}

/* EARLY SETTLEMENT shown: the rule follows the product (unless changed by hand for this product);
   a result for other inputs is cleared */
function settleOpen() {
  stShowRule();
  const m = document.getElementById("stMonth");
  if (m && Math.round(Number(m.value) || 0)) settleRun();   /* the inputs may have changed while it was hidden */
  else if (m && !isPhone()) m.focus();
}
function stKey() { return cmpKey(collectInputData()) + "|" + value("period"); }

/* the rental schedule rows -> { month: {rental, interest, capital, balance} }.
   The columns are found from the numbers themselves (headings can differ):
     Capital  = the column that adds up to the facility amount
     Balance  = the column that falls to 0 by the last month
     Interest = the column that, with Capital, makes up another column (the Rental)
   The headings are used only when the numbers do not decide. */
function stNumCell(v) {
  if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v == null ? "" : v).trim().replace(/^rs\.?\s*/i, "").replace(/,/g, "");
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}
function stParseSchedule(rows, facility, period) {
  rows = Array.isArray(rows) ? rows : [];
  const F = qNum(facility);
  /* heading row: the first row with two or more text cells */
  let h = -1;
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const r = rows[i] || [];
    if (r.filter(function (v) { return String(v == null ? "" : v).trim() !== "" && stNumCell(v) === null; }).length >= 2) { h = i; break; }
  }
  const head = h >= 0 ? rows[h].map(function (x) { return String(x == null ? "" : x).toLowerCase(); }) : [];
  let data = rows.slice(h + 1).filter(function (r) { return (r || []).filter(function (v) { return stNumCell(v) !== null && stNumCell(v) !== 0; }).length >= 2; });
  const nc = data.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
  const colv = function (c) { return data.map(function (r) { const v = stNumCell(r[c]); return v === null ? 0 : v; }); };
  /* month column: 1, 2, 3 ... (an opening row "0" is dropped) */
  let cMonth = -1;
  for (let c = 0; c < nc && cMonth < 0; c++) {
    let v = colv(c); const off = v[0] === 0 ? 1 : 0;
    if (v.length > off + 2 && v[off] === 1 && v[off + 1] === 2 && v[off + 2] === 3) { cMonth = c; if (off) data = data.slice(1); }
  }
  const N = Math.min(period || data.length, data.length);
  const cols = []; for (let c = 0; c < nc; c++) if (c !== cMonth) cols.push(c);
  const series = {}; cols.forEach(function (c) { series[c] = colv(c).slice(0, N); });
  const sum = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
  const near = function (a, b, tol) { return Math.abs(a - b) <= tol; };
  const hd = function (re) { for (let i = 0; i < head.length; i++) if (i !== cMonth && re.test(head[i])) return i; return -1; };

  /* Balance: never goes up and falls to 0 by the last month (BIC / insurance can make it start above the facility) */
  let cBal = -1;
  cols.forEach(function (c) {
    const v = series[c]; if (cBal >= 0 || v.length < 3) return;
    const down = v.every(function (x, i) { return i === 0 || x <= v[i - 1] + 1; });
    if (down && v[0] > 0 && v[0] > v[v.length - 1] && Math.abs(v[v.length - 1]) <= Math.max(10, v[0] * 0.01) && (!F || v[0] <= F * 1.6)) cBal = c;
  });
  /* Capital: the fall of the Balance each month, or else the column that adds up to about the facility */
  let cCap = -1;
  if (cBal >= 0) {
    const b = series[cBal];
    cols.forEach(function (c) {
      if (cCap >= 0 || c === cBal) return;
      const ok = series[c].filter(function (x, k) { return k > 0 && near(b[k - 1] - b[k], x, 1.5); }).length;
      if (ok >= (N - 1) * 0.8) cCap = c;
    });
  }
  cols.forEach(function (c) {
    if (cCap >= 0 || c === cBal || !F) return;
    const t = sum(series[c]);
    if (t >= F * 0.98 && t <= F * 1.6 && series[c].every(function (v) { return v >= 0; })) cCap = c;
  });
  /* Interest + Capital = Rental */
  let cInt = -1, cRent = -1;
  if (cCap >= 0) {
    cols.forEach(function (i) {
      if (cInt >= 0 || i === cCap || i === cBal) return;
      cols.forEach(function (r) {
        if (cInt >= 0 || r === i || r === cCap || r === cBal) return;
        const ok = series[r].filter(function (x, k) { return near(series[i][k] + series[cCap][k], x, 1.5); }).length;
        if (ok >= N * 0.8 && sum(series[i]) > 0) { cInt = i; cRent = r; }
      });
    });
  }
  /* the headings, where the numbers did not decide */
  if (cBal < 0) cBal = hd(/bal|outstanding/);
  if (cCap < 0) cCap = hd(/capital|principal/);
  if (cInt < 0) cInt = hd(/interest/);
  if (cRent < 0) cRent = hd(/rental|instal/);

  const diag = "Headings: " + (h >= 0 ? rows[h].join(" | ") : "(none)") + " — first row: " + (data[0] || []).join(" | ") + " — rows: " + data.length;
  if ((cBal < 0 && cCap < 0) || (cInt < 0 && (cRent < 0 || cCap < 0))) throw new Error("Could not read the rental schedule. " + diag);

  const byMonth = {};
  let bal = F;
  for (let k = 0; k < N; k++) {
    const r = data[k], m = k + 1, g = function (c) { if (c < 0) return null; const v = stNumCell(r[c]); return v === null ? 0 : v; };
    let cap = g(cCap), int = g(cInt), rent = g(cRent), b = g(cBal);
    if (cap === null) cap = (b !== null ? bal - b : 0);
    if (int === null) int = (rent !== null ? rent - cap : 0);
    if (rent === null) rent = cap + int;
    bal = b !== null ? b : bal - cap;
    byMonth[m] = { rental: rent, interest: int, capital: cap, balance: bal };
  }
  byMonth.diag = diag;
  return byMonth;
}

function stFigures(sched, period, n, rule, pct) {
  let paid = 0, futureInt = 0, remaining = 0;
  for (let m = 1; m <= period; m++) {
    const r = sched[m]; if (!r) continue;
    if (m <= n) paid += r.rental; else { futureInt += r.interest; remaining += r.rental; }
  }
  const cap = sched[n] ? Math.max(0, sched[n].balance) : 0;
  let charge, total;
  if (rule === "auto") { charge = cap * 0.10; total = cap + charge; }
  else if (rule === "express") { charge = 0; total = cap; }
  else { charge = futureInt * (pct == null ? ST_OTHER_PCT : pct) / 100; total = cap + charge; }
  return { n: n, paid: paid, cap: cap, futureInt: futureInt, remaining: remaining, charge: charge, total: total, saving: remaining - total };
}

async function settleRun() {
  const out = document.getElementById("stOut"), btn = document.getElementById("stGo");
  const d = collectInputData(), period = Number(d.period) || 0, n = Math.round(Number(value("stMonth")) || 0);
  const rule = stRuleFor(d.productType), pct = stPctNow();
  stShowRule();
  if (!qNum(d.facilityAmount) || !qNum(d.irr) || !period) { out.innerHTML = '<p class="vcErr">Enter the facility amount, IRR and period first.</p>'; return; }
  if (rule === "express" && period > EXPRESS_MAX_MONTHS) { out.innerHTML = '<p class="vcErr">Express Cash is limited to ' + EXPRESS_MAX_MONTHS + ' months. Change the period (now ' + period + ' months).</p>'; return; }
  if (!n || n < 1 || n >= period) { out.innerHTML = '<p class="vcErr">Enter a month from 1 to ' + (period - 1) + '.</p>'; return; }
  btn.disabled = true;
  out.innerHTML = '<p class="vcHint">Calculating…</p>';
  try {
    const key = stKey();
    if (!stLast || stLast.key !== key) {
      const r = await mcBatchCalc(function (calc) { return calc(Object.assign({}, d, { withSchedule: true })); });
      if (!r || !r.rentalSchedule) throw new Error("No rental schedule came back.");
      stLast = { key: key, rows: r.rentalSchedule, sched: stParseSchedule(r.rentalSchedule, d.facilityAmount, period) };
    }
    stLast.rule = rule;
    /* Rental with Residual: the residual schedule built from the same normal schedule and the card's figures */
    const residual = value("stSched") === "residual";
    const sched = residual ? rsResidualByMonth(stLast.rows, period) : stLast.sched;
    const f = stFigures(sched, period, n, rule, pct);
    if (!(f.cap > 0)) { const bad = stLast.sched.diag; stLast = null; throw new Error("The capital outstanding after month " + n + " came out as 0. " + bad); }
    const money = function (v) { return "Rs " + qMoney(Math.round(v * 100) / 100); };
    const row = function (k, v, cls) { return '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + escapeHtml(k) + '</td><td>' + v + '</td></tr>'; };
    const chargeLabel = rule === "auto" ? "Settlement charge (10% of capital outstanding)"
                      : "Settlement charge (" + pct + "% of future interest " + money(f.futureInt) + ")";
    const h = '<table class="stTable">' +
      (rule === "express"
        ? row("Full balance as at month " + n, money(f.total), "big")
        : row("Capital outstanding after month " + n, money(f.cap)) + row(chargeLabel, money(f.charge)) + row("Amount to settle", money(f.total), "big")) +
      /* rentals (and bullets) the customer has paid by the settlement date: months 1–N (the settlement not included) */
      row("Total rentals paid", money(f.paid), "paid") +
      /* everything the customer pays: those rentals + the settlement */
      row("Total paid", money(f.paid + f.total), "paid total") +
      '</table><p class="vcHint"><b>' + (residual ? 'Rental with Residual' : 'Normal Rental') + '</b> schedule. Product type <b>' + escapeHtml(d.productType || "-") + '</b> → rule <b>' + escapeHtml(ST_RULES[rule].name) + '</b>: ' +
      escapeHtml(rule === "other" ? "Capital outstanding + " + pct + "% of the future interest" : ST_RULES[rule].text) + '. Estimate only.</p>' +
      (residual && !sched.fits ? '<p class="vcErr">Check: the residual schedule does not fit the Rental with Residual card exactly (e.g. bullet payments are not in it).</p>' : '');
    out.innerHTML = h;
  } catch (e) {
    out.innerHTML = '<p class="vcErr">Could not calculate: ' + escapeHtml(e && e.message ? e.message : e) + '</p>';
  } finally { btn.disabled = false; }
}


/* =========================================================
   QUOTATION LANGUAGE (English / සිංහල) + PDF QUOTATION
   The WhatsApp text (Send via WhatsApp) and the PDF follow the language chosen in the quotation bar.
   "Send automatically" uses the company's approved WhatsApp template, which is in English.
   The PDF is drawn from an HTML page in the browser (so Sinhala letters join correctly), then saved
   as an A4 PDF: shared to WhatsApp on a phone, downloaded on a computer.
========================================================= */
const QT = {
  en: { dear: "Dear Customer,", intro: function (t) { return "Please find below your requested *" + t + "* quotation:"; },
        heading: "Quotation", facility: "Facility Amount", period: "Period (months)", rental: "Monthly Rental",
        withBullet: " (with Bullet)", bullets: "Bullet Payments", month: "Month", initial: "Initial Charges",
        compare: "Other periods", cPeriod: "Period", cRental: "Monthly Rental", cTotal: "Total Paid", months: "months",
        note: function (tel) { return "This quotation is an estimate only. For further details, please contact us" + (tel ? " on " + tel : "") + "."; },
        officer: "Prepared by", date: "Date",
        titles: { "Vehicle Lease": "Vehicle Lease", "Three-Wheel Lease": "Three-Wheel Lease", "Bike Lease": "Bike Lease" } },
  si: { dear: "හිතවත් පාරිභෝගිකයාණෙනි,", intro: function (t) { return "ඔබ ඉල්ලූ *" + t + "* මිල ගණන් පහත දැක්වේ:"; },
        heading: "මිල ගණන් පත්‍රය", facility: "ණය මුදල", period: "කාලය (මාස)", rental: "මාසික වාරිකය",
        withBullet: " (Bullet ගෙවීම් සමග)", bullets: "Bullet ගෙවීම්", month: "මාසය", initial: "මූලික ගාස්තු",
        compare: "වෙනත් කාල සීමා", cPeriod: "කාලය", cRental: "මාසික වාරිකය", cTotal: "මුළු ගෙවීම", months: "මාස",
        note: function (tel) { return "මෙය ඇස්තමේන්තුවක් පමණි. වැඩි විස්තර සඳහා" + (tel ? " " + tel + " අංකයෙන්" : "") + " අප අමතන්න."; },
        officer: "සකස් කළේ", date: "දිනය",
        titles: { "Vehicle Lease": "වාහන ලීසිං", "Three-Wheel Lease": "ත්‍රීරෝද රථ ලීසිං", "Bike Lease": "යතුරුපැදි ලීසිං" } }
};
function quoteLang(kind) { const s = document.getElementById("waqLang_" + kind); return s && s.value === "si" ? "si" : "en"; }

/* the bullet label "Month 12" / "Month 1–12" in the chosen language */
function qtMonth(label, T) { return String(label).replace(/^Month/, T.month); }

let qtLibs = null;
function loadQuoteLibs() {
  if (qtLibs) return qtLibs;
  const load = function (src) {
    return new Promise(function (res, rej) {
      const s = document.createElement("script"); s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error("Could not load the PDF tools. Check the internet connection.")); };
      document.head.appendChild(s);
    });
  };
  qtLibs = Promise.all([
    load("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js"),
    load("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js")
  ]).catch(function (e) { qtLibs = null; throw e; });
  return qtLibs;
}

function quotePageHtml(q, lang) {
  const T = QT[lang], d = quoteLines(q.kind);
  const tel = lsGet("mastercal_phone"), name = lsGet("mastercal_name");
  const get = function (label) { const r = d.main.filter(function (x) { return x[0] === label; })[0]; return r ? r[1] : ""; };
  const row = function (k, v, big) { return '<tr' + (big ? ' class="big"' : '') + '><td>' + escapeHtml(k) + '</td><td>' + escapeHtml(v) + '</td></tr>'; };
  const hasBullet = d.bullets && d.bullets.length;
  const today = new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  /* no logo header: the MasterCAL logo is a faint watermark in the middle of the page */
  let h = '<img class="qtMark" src="https://drcjayawardena.github.io/MasterCAL/icons/icon-512.png" crossorigin="anonymous" alt="">' +
    '<div class="qtTop"><h1>' + escapeHtml(T.titles[q.title] || q.title) + ' · ' + escapeHtml(T.heading) + '</h1>' +
    '<div class="qtDate">' + escapeHtml(T.date) + ': ' + today + '</div></div>' +
    '<p>' + escapeHtml(T.dear) + '</p><p>' + escapeHtml(T.intro(T.titles[q.title] || q.title)).replace(/\*/g, "") + '</p>' +
    '<table class="qtMain">' +
      (get("Facility Amount") ? row(T.facility, "Rs " + get("Facility Amount")) : "") +
      (get("Period (months)") ? row(T.period, get("Period (months)")) : "") +
      row(T.rental + (hasBullet ? T.withBullet : ""), "Rs " + d.rental, true) +
      (qNum(d.total) ? row(T.initial, "Rs " + d.total) : "") +
    '</table>';
  if (hasBullet) {
    h += '<h2>' + escapeHtml(T.bullets) + '</h2><table class="qtMain">' +
      d.bullets.map(function (r) { return row(qtMonth(r[0], T), "Rs " + r[1]); }).join("") + '</table>';
  }
  const cmp = q.kind === "vehicle" ? cmpRowsNow() : null;
  if (cmp) {
    h += '<h2>' + escapeHtml(T.compare) + '</h2><table class="qtCmp"><tr><th>' + escapeHtml(T.cPeriod) + '</th><th>' + escapeHtml(T.cRental) +
      '</th><th>' + escapeHtml(T.initial) + '</th><th>' + escapeHtml(T.cTotal) + '</th></tr>' + cmp.map(function (r) {
        return '<tr><td>' + r[0] + ' ' + escapeHtml(T.months) + '</td><td>Rs ' + escapeHtml(r[1]) + '</td><td>' + (r[3] && r[3] !== "-" ? 'Rs ' + escapeHtml(r[3]) : '-') +
          '</td><td>Rs ' + escapeHtml(r[2]) + '</td></tr>';
      }).join("") + '</table>';
  }
  h += '<p class="qtNote">' + escapeHtml(T.note(tel ? localPhone(tel) : "")) + '</p>' +
    (name || tel ? '<p class="qtOfficer">' + escapeHtml(T.officer) + ': ' + escapeHtml([name, tel ? localPhone(tel) : ""].filter(Boolean).join(" · ")) + '</p>' : "");
  return h;
}

async function quotePdf(q, btn) {
  const d = quoteLines(q.kind);
  if (!d || !qNum(d.rental)) { alert("Please complete the calculation first (the monthly rental is zero)."); return; }
  const lang = quoteLang(q.kind);
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "Making PDF…";
  const page = document.createElement("div");
  page.className = "qtPage";
  page.innerHTML = quotePageHtml(q, lang);
  document.body.appendChild(page);
  try {
    await loadQuoteLibs();
    await Promise.all(Array.prototype.map.call(page.querySelectorAll("img"), function (im) {
      return im.complete ? null : new Promise(function (r) { im.onload = im.onerror = r; });
    }));
    const canvas = await window.html2canvas(page, { scale: 2, useCORS: true, backgroundColor: "#ffffff" });
    const pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
    const w = 210, h = Math.min(297, canvas.height * w / canvas.width);
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, w, h);
    const fname = "MasterCAL_" + q.title.replace(/\W+/g, "_") + "_Quotation_" + new Date().toISOString().slice(0, 10) + ".pdf";
    const blob = pdf.output("blob");
    const file = typeof File === "function" ? new File([blob], fname, { type: "application/pdf" }) : null;
    if (isPhone() && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: fname });   /* pick WhatsApp and the customer */
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  } catch (e) {
    if (!e || e.name !== "AbortError") alert("Could not make the PDF.\n\n" + (e && e.message ? e.message : e));
  } finally {
    page.remove();
    btn.disabled = false; btn.textContent = old;
  }
}


/* =========================================================
   EXPRESS CASH MONTHLY RENTAL (4W, Standalone app): after every calculation the same facility is also
   calculated as EXPRESS CASH for 12 months (by the normal calculator), shown in light green (information only) at the bottom of Payment Detail.
   Then the current inputs are calculated again, so the screen is unchanged. Only in the Standalone app,
   where a calculation is instant (on the server it would make every calculation three times slower).
========================================================= */
const EC_PRODUCT = "EXPRESS CASH";
var ecLastKey = "", ecTimer = 0, ecRunning = false;

function ecBox() {
  let b = document.getElementById("ecRental");
  if (!b) {
    const card = document.querySelector(".paymentCard .summary");
    if (!card) return null;
    b = document.createElement("div");
    b.id = "ecRental";
    b.className = "ecRental";
    b.hidden = true;
    b.innerHTML = '<span>EXPRESS CASH MONTHLY RENTAL (12 MONTHS)</span><b id="ecRentalValue"></b>';
    card.appendChild(b);
  }
  return b;
}
function ecShow(v) {
  const b = ecBox(); if (!b) return;
  b.hidden = !qNum(v);
  document.getElementById("ecRentalValue").textContent = v || "";
}
function ecKey(d) { return [d.facilityAmount, d.bic, d.insurance, d.stampDuty, d.irr].join("|"); }
const EC_MONTHS = "12";   /* Express Cash is limited to 12 months: always shown for 12 months */
/* PRODUCT TYPE is already Express Cash: the row is not shown (the Monthly Rental above is the Express Cash rental) */
function ecIsExpress(d) { return /EXPRESS/i.test(String(d.productType || "")); }

function ecFollow(result) {
  if (!window.__mc || ecRunning) return;               /* Standalone app (local calculator) only */
  const d = collectInputData();
  if (!qNum(d.facilityAmount) || !qNum(d.irr)) { ecShow(""); ecLastKey = ""; return; }
  if (ecIsExpress(d)) { ecShow(""); ecLastKey = ""; return; }
  if (ecKey(d) === ecLastKey) return;
  clearTimeout(ecTimer);
  ecTimer = setTimeout(ecRun, 400);
}

async function ecRun() {
  if (ecRunning || cmpRunning) return;
  if (calcInFlight) { ecTimer = setTimeout(ecRun, 300); return; }
  const base = collectInputData(), key = ecKey(base);
  if (key === ecLastKey || ecIsExpress(base)) return;
  ecRunning = true; calcInFlight = true;
  let v = "";
  try {
    const r = await api("calcInputs", [Object.assign({}, base, { productType: EC_PRODUCT, period: EC_MONTHS, withSchedule: false })]);
    v = (r && r.outputs && r.outputs.monthlyRental) || "";
  } catch (e) { v = ""; }
  finally {
    /* the calculator now holds EXPRESS CASH: calculate the current inputs again */
    ecLastKey = key;
    calcInFlight = false; calcLastKey = ""; calcSent = null; calcEpoch++; calcCache = {}; calcCacheN = 0;
    saveInputs();
    ecRunning = false;
  }
  ecShow(v);
}

/* 3W / BIKE: the Exposure row (and the FACILITY AMOUNT label with its exposure) turn red when the
   FACILITY AMOUNT is more than the Max Facility Value, i.e. the exposure is above the LTV (Maximum Exposure). */
function ltvOverMax(cellId, facilityId, maxFacility, labelId) {
  const cell = document.getElementById(cellId), fa = document.getElementById(facilityId);
  if (!cell) return;
  const f = qNum(fa ? fa.value : ""), m = qNum(maxFacility);
  const over = !!(f && m && f > m);
  const row = cell.closest("tr") || cell;
  row.classList.toggle("ltvOver", over);
  row.title = over ? "Facility amount is more than the Max Facility Value (" + maxFacility + ")" : "";
  const lab = labelId && document.getElementById(labelId);
  if (lab) lab.classList.toggle("ltvOverLbl", over);
}

/* SHARE APP: the header button shares the MasterCAL Standalone link (the GitHub one, which can be installed as an app).
   WhatsApp opens WhatsApp with the link; Copy link puts it on the clipboard; More… is the phone's own share sheet. */
(function () {
  const SHARE_URL = "https://drcjayawardena.github.io/MasterCAL/standalone/";
  const SHARE_TEXT = "MasterCAL – vehicle leasing rental calculator. Open this link, tap 📲 Install to add it to your phone, then log in with your WhatsApp number:";
  const init = function () {
    const btn = document.getElementById("shareBtn"), menu = document.getElementById("shareMenu");
    if (!btn || !menu) return;
    const more = menu.querySelector('[data-share="more"]');
    if (more) more.hidden = !navigator.share;
    btn.addEventListener("click", function (e) { e.stopPropagation(); menu.hidden = !menu.hidden; });
    document.addEventListener("click", function (e) { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; });
    menu.addEventListener("click", function (e) {
      const b = e.target.closest("button[data-share]");
      if (!b) return;
      menu.hidden = true;
      const how = b.dataset.share;
      if (how === "wa") {
        window.open("https://wa.me/?text=" + encodeURIComponent(SHARE_TEXT + "\n" + SHARE_URL), "_blank", "noopener");
      } else if (how === "more") {
        navigator.share({ title: "MasterCAL", text: SHARE_TEXT, url: SHARE_URL }).catch(function () {});
      } else {
        const done = function () { alert("Link copied:\n" + SHARE_URL + "\n\nPaste it in WhatsApp, e-mail or SMS."); };
        const fallback = function () { prompt("Copy this link:", SHARE_URL); };
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(SHARE_URL).then(done, fallback);
          else fallback();
        } catch (x) { fallback(); }
      }
    });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
