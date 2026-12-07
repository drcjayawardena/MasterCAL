/* "📲 Install" button + install banner for the Standalone page that can be installed (the GitHub Pages link,
 * the one "Share app" sends). Only that page has a manifest; the Apps Script link (?app=standalone) cannot be
 * installed, so nothing is shown there. Nothing is shown once the app is installed (opened from the home screen).
 *   Android / desktop Chrome / Edge: the browser's own install dialog (beforeinstallprompt).
 *   iPhone / iPad: steps for Safari Share > Add to Home Screen (iOS has no install dialog).
 *   Inside WhatsApp / Facebook etc. (no install dialog): steps + "Open in Chrome" on Android. */
(function () {
  "use strict";
  if (!document.querySelector('link[rel="manifest"]')) return;
  var standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  if (standalone) return;

  var HIDE_KEY = "mc_install_hide_until", DAY = 864e5, deferred = null;
  var ua = navigator.userAgent || "";
  var ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var android = /Android/.test(ua);
  var inApp = /FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)|GSA\//.test(ua);
  var iosSafari = ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) && !inApp;

  document.documentElement.classList.add("mcCanInstall");
  var hdr = document.getElementById("hdrInstall"), bar = document.getElementById("installBar"),
      msg = document.getElementById("installMsg"), barBtn = document.getElementById("installBtn"), close = document.getElementById("installClose");
  if (hdr) hdr.hidden = false;

  function snoozed() { try { return Number(localStorage.getItem(HIDE_KEY) || 0) > Date.now(); } catch (e) { return false; } }
  function banner(text) {
    if (!bar || snoozed()) return;
    msg.textContent = text; barBtn.hidden = false; barBtn.textContent = "📲 Install"; bar.hidden = false;
  }
  function done() { deferred = null; if (hdr) hdr.hidden = true; if (bar) bar.hidden = true; }

  function help() {
    var old = document.getElementById("mcInstallHelp"); if (old) old.remove();
    var steps, extra = "";
    var here = location.href.split("#")[0];
    if (ios && !iosSafari) {
      steps = ["Tap ⋯ / the menu of this app and choose <b>Open in Safari</b> (installing works only in Safari).",
               "In Safari tap <b>Share</b> (the square with the arrow ⬆️).", "Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>."];
    } else if (ios) {
      steps = ["Tap <b>Share</b> (the square with the arrow ⬆️) at the bottom of Safari.", "Scroll down and tap <b>Add to Home Screen</b>.", "Tap <b>Add</b>. MasterCAL is now on your home screen."];
    } else if (android) {
      steps = ["Open this page in <b>Chrome</b> (tap the button below, or ⋮ → <b>Open in Chrome</b>).", "In Chrome tap ⋮ (top right) → <b>Install app</b> (or <b>Add to Home screen</b>).", "Tap <b>Install</b>. MasterCAL is now on your home screen."];
      extra = '<a class="go" href="intent://' + here.replace(/^https?:\/\//, "") + '#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>';
    } else {
      steps = ["Open this page in <b>Chrome</b> or <b>Edge</b>.", "Click the install icon (⊕ / 🖥️) at the right end of the address bar, or the menu → <b>Install MasterCAL</b>.", "Click <b>Install</b>."];
    }
    var box = document.createElement("div");
    box.id = "mcInstallHelp";
    box.innerHTML = '<div class="box" role="dialog" aria-label="Install MasterCAL"><h3>📲 Install MasterCAL</h3><ol>' +
      steps.map(function (s) { return "<li>" + s + "</li>"; }).join("") + '</ol><div class="btns">' + extra +
      '<button type="button" class="cp">Copy link</button><button type="button" class="ok">OK</button></div></div>';
    document.body.appendChild(box);
    box.addEventListener("click", function (e) { if (e.target === box) box.remove(); });
    box.querySelector(".ok").addEventListener("click", function () { box.remove(); });
    box.querySelector(".cp").addEventListener("click", function () {
      var fb = function () { prompt("Copy this link, then paste it in Chrome / Safari:", here); };
      try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(here).then(function () { alert("Link copied. Paste it in Chrome / Safari."); }, fb); else fb(); } catch (x) { fb(); }
    });
  }
  function install() {
    if (deferred) {
      var d = deferred; d.prompt();
      d.userChoice.then(function (c) { if (c && c.outcome === "accepted") done(); }).catch(function () {});
      return;
    }
    help();
  }
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; banner("Install MasterCAL on this device for quick access."); });
  window.addEventListener("appinstalled", done);
  if (hdr) hdr.addEventListener("click", install);
  if (barBtn) barBtn.addEventListener("click", install);
  if (close) close.addEventListener("click", function () {
    bar.hidden = true;
    try { localStorage.setItem(HIDE_KEY, String(Date.now() + 7 * DAY)); } catch (e) {}
  });
  /* no install dialog from the browser (iPhone, or inside WhatsApp): the banner offers the steps */
  setTimeout(function () {
    if (!deferred && (ios || android || inApp)) banner(ios ? "Add MasterCAL to your home screen." : "Install MasterCAL on this phone.");
  }, 3500);
})();
