// ==UserScript==
// @name         MasterCAL – riyasewana prices
// @namespace    https://drcjayawardena.github.io/MasterCAL/
// @version      1.0
// @description  Lets the MasterCAL Market tab read riyasewana.com search results (ad prices) through this browser.
// @match        https://drcjayawardena.github.io/MasterCAL/*
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @connect      riyasewana.com
// @run-at       document-start
// @noframes
// @updateURL    https://drcjayawardena.github.io/MasterCAL/riyasewana.user.js
// @downloadURL  https://drcjayawardena.github.io/MasterCAL/riyasewana.user.js
// ==/UserScript==

/* riyasewana.com refuses the MasterCAL server (Cloudflare), but it opens in the officer's own browser.
   This script runs only on the MasterCAL pages. When the Market tab asks for a riyasewana search page, it loads that
   page from this browser and hands the page text back to the Market tab, which finds the prices.
   It loads nothing but https://riyasewana.com/search/... pages and sends nothing anywhere else. */
(function () {
  "use strict";
  var VERSION = "1.0";
  var xhr = typeof GM_xmlhttpRequest === "function" ? GM_xmlhttpRequest
          : (typeof GM !== "undefined" && GM && typeof GM.xmlHttpRequest === "function") ? GM.xmlHttpRequest : null;

  /* the Market tab sees this mark and then uses the script */
  function mark() { try { if (xhr) document.documentElement.setAttribute("data-mc-riya", VERSION); } catch (e) {} }
  mark();
  document.addEventListener("DOMContentLoaded", mark);

  var SEARCH = /^https:\/\/riyasewana\.com\/search\/[a-z0-9\-\/]{1,150}(\?page=\d{1,2})?$/;
  window.addEventListener("message", function (e) {
    var d = e.data;
    if (e.origin !== location.origin || !d || d.mcRiyaUS !== "get" || typeof d.id !== "string") return;
    var id = d.id, url = String(d.url || "");
    function reply(o) { o.mcRiyaUS = "res"; o.id = id; o.v = VERSION; window.postMessage(o, location.origin); }
    if (!SEARCH.test(url)) { reply({ status: 0, error: "not a riyasewana search page" }); return; }
    if (!xhr) { reply({ status: 0, error: "this browser's script manager cannot load other sites" }); return; }
    try {
      xhr({
        method: "GET", url: url, timeout: 25000,
        onload: function (r) { reply({ status: r.status, text: String(r.responseText || "").slice(0, 3000000) }); },
        onerror: function () { reply({ status: 0, error: "riyasewana.com could not be reached" }); },
        ontimeout: function () { reply({ status: 0, error: "riyasewana.com did not answer in time" }); }
      });
    } catch (x) { reply({ status: 0, error: String(x && x.message || x) }); }
  });
})();
