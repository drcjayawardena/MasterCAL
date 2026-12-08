/******************************************************
 * MasterCAL Pro
 * Api.gs  (v3 — per-user API + email approval)
 *
 * PWA sends { action, args, token }.
 *   1. The token comes from logging in with username + password
 *      (Login.gs); only APPROVED users get one and may use the app.
 *   2. Each APPROVED user is routed to their OWN copy
 *      of the spreadsheet (keyed by "wa:<number>").
 *
 * Only ONE doGet may exist — it's here.
 * Deploy: Execute as = Me, Who has access = Anyone.
 ******************************************************/

function doPost(e) {
  try {
    const t0 = Date.now();
    const body = (e && e.postData && e.postData.contents)
      ? JSON.parse(e.postData.contents) : {};
    const action = body.action;
    if (!action) return json_({ ok: false, error: "Missing 'action'." });

    /* 0) PUBLIC actions — registration / login / forgot password run BEFORE the approval gate,
          because a brand-new user is not APPROVED yet. */
    if (action === "register")            return json_(register_(body.args || []));
    if (action === "login")               return json_(login_(body.args || []));
    if (action === "resetRequest")        return json_(resetRequest_(body.args || []));

    /* 1) login + approval gate */
    const access = tokenAccess_(body.token);
    if (access.status !== "APPROVED") {
      return json_({ ok: false, access: access.status, error: "Access " + access.status });
    }
    const t1 = Date.now();

    /* 1b) Standalone app (Standalone.gs): the model and the admin tab need no per-user spreadsheet copy.
           The valuation actions read no sheet either, so they skip the copy as well. */
    if (action === "standaloneModel") return json_({ ok: true, data: standaloneModel_() });
    /* the time of the last "Update app" (the apps show "MasterCAL updated — new version here" when theirs is older) */
    if (action === "appVersion") return json_({ ok: true, data: { published: PropertiesService.getScriptProperties().getProperty("SA_PUBLISHED") || "" } });
    if (action === "adminWho") {
      const isAdm = isAdmin_(access.who.key);
      /* the master Sheet link is given to admins only (Admin tab "Open Google Sheet") */
      return json_({ ok: true, data: { admin: isAdm, sheetUrl: isAdm ? master_().getUrl() : "" } });
    }
    if (action === "adminUsers" || action === "adminSetStatus") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      const a = body.args || [];
      return json_({ ok: true, data: action === "adminUsers" ? standaloneAdminUsers_() : standaloneSetStatus_(access.who.key, a[0], a[1]) });
    }
    /* Admin tab: approve / reject a "Forgot password" request, give / take away the Admin role */
    if (action === "adminReset" || action === "adminSetRole") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      const a = body.args || [];
      return json_({ ok: true, data: action === "adminReset" ? adminResetDecide_(a[0], !!a[1]) : standaloneSetRole_(access.who.key, a[0], !!a[1]) });
    }
    /* Admin tab: create / check the WhatsApp "account approved" template (WhatsApp.gs) */
    if (action === "adminWaTemplate") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      return json_({ ok: true, data: adminWaTemplate_(String((body.args || [])[0] || "check")) });
    }
    /* Admin tab "Rates & Charges" (Rates.gs): read / change the rates in the master sheet */
    if (action === "adminRates" || action === "adminRatesSave") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      const a = body.args || [];
      return json_({ ok: true, data: action === "adminRates" ? adminRates_() : adminRatesSave_(access.who.key, a[0]) });
    }
    /* Market tab valuation grades (any approved user reads them; admins change them in the Admin tab) */
    if (action === "valGrades") return json_({ ok: true, data: vcValGrades_() });
    if (action === "adminValGradesSave") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      return json_({ ok: true, data: adminValGradesSave_(access.who.key, (body.args || [])[0]) });
    }
    /* Admin tab "Update app" button = Sheet menu "Publish Standalone app" (same code, runs as the deploying account). */
    if (action === "adminPublish") {
      if (!isAdmin_(access.who.key)) return json_({ ok: false, error: "Administrators only." });
      return json_({ ok: true, data: standaloneAdminPublish_() });
    }
    /* quotation by WhatsApp API: needs no spreadsheet copy (the Standalone app has none to keep up to date) */
    if (action === "sendQuote") return json_({ ok: true, data: sendQuote_(access.who.key, body.args || []) });
    if (action === "checkVehicle" || action === "vcIkman" || action === "vcGradeYears" || action === "crScan") {
      return json_({ ok: true, data: dispatch_(action, body.args || []) });
    }

    /* 2) the master sheet changed (or this user has no copy yet): build a fresh copy first.
          The app shows "Updating…" and calls syncCopy; every other action just says "stale". */
    const syncGuard = copySyncGuard_(access.who.key, action);
    if (syncGuard) return json_(syncGuard);
    const t2 = Date.now();

    /* 3) route to this user's own copy (keyed by "wa:<number>") */
    setUserContext_(access.who.key);
    const t3 = Date.now();
    const data = dispatch_(action, body.args || []);
    const t4 = Date.now();
    /* ms = where the server time went (the app prints it in the browser console for calculations):
       auth = login check, guard = copy up to date?, open = open the user's sheet, run = the calculation */
    return json_({ ok: true, data: data,
                   ms: { auth: t1 - t0, guard: t2 - t1, open: t3 - t2, run: t4 - t3, total: t4 - t0 } });
  } catch (err) {
    return json_({ ok: false, error: errMsg_(err) });
  }
}

function doGet(e) {
  const action = e && e.parameter && e.parameter.action;

  /* Email APPROVE / REJECT links (token-secured) — handled before the
     app gate, and return an HTML confirmation page (not JSON). */
  if (action === "approveUser" || action === "blockUser") {
    return handleEmailApproval_(action, e.parameter.email, e.parameter.token);
  }

  /* Standalone app opened from a link: ...?app=standalone (the page holds no rates; the model needs a login) */
  if (e && e.parameter && e.parameter.app === "standalone") return standalonePage_();

  if (!action) {
    return ContentService
      .createTextOutput("MasterCAL Pro API is running.")
      .setMimeType(ContentService.MimeType.TEXT);
  }
  try {
    const access = tokenAccess_(e.parameter.token);
    if (access.status !== "APPROVED") {
      return json_({ ok: false, access: access.status, error: "Access " + access.status });
    }
    const syncGuard = copySyncGuard_(access.who.key, action);
    if (syncGuard) return json_(syncGuard);
    setUserContext_(access.who.key);
    const args = e.parameter.args ? JSON.parse(e.parameter.args) : [];
    return json_({ ok: true, data: dispatch_(action, args) });
  } catch (err) {
    return json_({ ok: false, error: errMsg_(err) });
  }
}

/* null = go on; otherwise the JSON answer to send back. */
function copySyncGuard_(userKey, action) {
  const stale = copyIsStale_(userKey);
  if (action === "syncCopy") return { ok: true, data: stale ? syncUserCopy_(userKey) : { updated: false } };
  if (stale) return { ok: false, stale: true, error: "Updating MasterCAL…" };
  return null;
}

function dispatch_(action, args) {
  args = args || [];
  switch (action) {
    case "init":                return initApp();
    case "getRentalSchedule":   return getRentalSchedule();
    case "saveProductType":     return saveProductType(args[0]);
    case "calcInputs":          return calcInputs(args[0]);
    case "saveScheduleType":    return saveScheduleType(args[0]);
    case "addScheduleRow":      return addScheduleRow(args[0], args[1], args[2]);
    case "updateScheduleFrom":  return updateScheduleFrom(args[0], args[1]);
    case "updateScheduleAmount":return updateScheduleAmount(args[0], args[1]);
    case "deleteScheduleRow":   return deleteScheduleRow(args[0]);
    case "setRmvType":          return setRmvType(args[0], args[1]);
    case "setAdditionalCharge": return setAdditionalCharge(args[0]);
    case "clearSchedule":       return clearScheduleInputs();
    case "get3W":               return get3W();
    case "set3W":               return set3W(args[0], args[1]);
    case "reset3W":             return reset3W();
    case "getBike":             return getBike();
    case "setBike":             return setBike(args[0], args[1]);
    case "resetBike":           return resetBike();
    case "checkVehicle":        return checkVehicle_(args[0], args[1], args[2], args[3], args[4], args[5], args[6]);
    case "vcIkman":             return vcIkmanInfo_(args[0], args[1], args[2]);
    case "vcGradeYears":        return vcGradeYears_(args[0], args[1], args[2], args[3], args[4], args[5], args[6], args[7]);
    case "crScan":              return crScan_(args[0], args[1]);
    default: throw new Error("Unknown action: " + action);
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
function errMsg_(err) { return String(err && err.message ? err.message : err); }
