/*====================================================
  WhatsApp.gs — send a customer quotation through the WhatsApp Business Cloud API

  The app's "Send automatically" button calls the action sendQuote. The server sends an APPROVED
  TEMPLATE message (WhatsApp only allows free text inside 24 hours after the customer wrote to you).

  Settings (Project Settings → Script properties — never put these in the code or in GitHub):
    WA_TOKEN           System User access token
    WA_PHONE_ID        phone number ID of the WhatsApp Business number
    WA_QUOTE_TEMPLATE  template name (default: mastercal_quotation)
    WA_LANG            template language code (default: en)

  The template (category Utility) must have exactly 7 body variables, in this order:
    Dear Customer, please find below your requested {{1}} quotation.
    Facility Amount: {{2}}
    Period (months): {{3}}
    Monthly Rental: {{4}}
    Bullet Payments: {{5}}
    Initial Charges: {{6}}
    This quotation is an estimate only. For further details, please contact us on {{7}}.

  Safety: only signed-in APPROVED users reach this; every value is checked against a strict pattern
  (nobody can send free text from your number); Sri Lankan numbers only; a daily limit per user.
====================================================*/

const WA_QUOTE_DAILY_LIMIT = 40;                      /* messages per user per day */
const WA_QUOTE_TITLES = ["Vehicle Lease", "Three-Wheel Lease", "Bike Lease"];
const WA_MONEY_RE = /^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d{1,12}(\.\d{1,2})?$/;

function waProp_(k, def) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  return v === null || v === "" ? def : v;
}

function waLocal_(key) {                              /* "wa:94771234567" -> "0771234567" */
  const d = String(key || "").replace(/\D/g, "");
  return d.indexOf("94") === 0 && d.length === 11 ? "0" + d.slice(2) : "+" + d;
}

/* one counter per user, stored as "YYYYMMDD:count" */
function waQuoteCount_(userKey, add) {
  const p = PropertiesService.getScriptProperties();
  const k = "wqc_" + userKey;
  const today = Utilities.formatDate(new Date(), "Asia/Colombo", "yyyyMMdd");
  const parts = String(p.getProperty(k) || "").split(":");
  let n = parts[0] === today ? Number(parts[1]) || 0 : 0;
  if (add) { n += add; p.setProperty(k, today + ":" + n); }
  return n;
}

function waMoney_(v, what) {
  const s = String(v == null ? "" : v).trim();
  if (!WA_MONEY_RE.test(s)) throw new Error("Invalid " + what + ".");
  return s;
}

/* args[0] = { title, facility, period, rental, bullets:[[label, amount]], total, to } */
function sendQuote_(userKey, args) {
  const q = (args && args[0]) || {};
  const token = waProp_("WA_TOKEN", ""), phoneId = waProp_("WA_PHONE_ID", "");
  if (!token || !phoneId) throw new Error("Automatic sending is not set up yet. Use 'Send via WhatsApp'.");

  if (WA_QUOTE_TITLES.indexOf(q.title) === -1) throw new Error("Invalid quotation type.");
  const to = String(q.to || "").replace(/\D/g, "");
  if (!/^94\d{9}$/.test(to)) throw new Error("Enter a valid Sri Lankan WhatsApp number (e.g. 0771234567).");

  const facility = q.facility ? waMoney_(q.facility, "facility amount") : "-";
  const period = String(q.period || "").trim();
  if (period && !/^\d{1,3}(\.\d{1,2})?$/.test(period)) throw new Error("Invalid period.");
  const rental = waMoney_(q.rental, "monthly rental");
  if (!Number(rental.replace(/,/g, ""))) throw new Error("The monthly rental is zero. Complete the calculation first.");
  const total = q.total ? waMoney_(q.total, "initial charges") : "-";

  const bl = Array.isArray(q.bullets) ? q.bullets : [];
  if (bl.length > 12) throw new Error("Too many bullet payments.");
  const bullets = bl.map(function (b) {
    const label = String(b && b[0] || "").trim();
    if (!/^Month \d{1,3}(–\d{1,3})?$/.test(label)) throw new Error("Invalid bullet payment.");
    return label + ": " + waMoney_(b[1], "bullet amount");
  }).join(", ") || "None";

  if (waQuoteCount_(userKey, 0) >= WA_QUOTE_DAILY_LIMIT) throw new Error("Daily quotation limit reached. Try again tomorrow.");

  const vars = [q.title, facility, period || "-", rental, bullets, total, waLocal_(userKey)];
  const res = UrlFetchApp.fetch("https://graph.facebook.com/v21.0/" + phoneId + "/messages", {
    method: "post", contentType: "application/json",
    headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify({
      messaging_product: "whatsapp", to: to, type: "template",
      template: {
        name: waProp_("WA_QUOTE_TEMPLATE", "mastercal_quotation"),
        language: { code: waProp_("WA_LANG", "en") },
        components: [{ type: "body", parameters: vars.map(function (t) { return { type: "text", text: String(t) }; }) }]
      }
    }),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode(), text = res.getContentText();
  if (code < 200 || code >= 300) {
    let msg = "";
    try { msg = JSON.parse(text).error.message || ""; } catch (e) {}
    Logger.log("sendQuote_ " + code + " " + text.slice(0, 300));
    if (/template/i.test(msg)) throw new Error("The WhatsApp template is missing or not approved yet.");
    throw new Error("WhatsApp could not send the message (" + code + "). " + msg.slice(0, 120));
  }
  waQuoteCount_(userKey, 1);
  return { sent: true };
}

/*====================================================
  "Account approved" message — sent automatically when an admin approves a user (Standalone Admin tab).

  Template mastercal_account_approved (category Utility, language en, 1 body variable = the user's name).
  The Admin tab button "Create template" sends it to Meta for approval (action adminWaTemplate), using the
  same WA_TOKEN. It needs the WhatsApp Business Account ID: Script property WA_WABA_ID, or it is found
  from the token itself (debug_token). Until Meta approves the template, approving a user still works and
  the Admin tab shows the "📩 Send on WhatsApp" button instead.
====================================================*/

const WA_APPROVED_TEMPLATE = "mastercal_account_approved";
const WA_APPROVED_BODY =
  "Hello {{1}}, your MasterCAL account has been approved ✅\n\n" +
  "Open the app: https://drcjayawardena.github.io/MasterCAL/standalone/\n" +
  "Log in with your WhatsApp number and the password you registered with.\n\n" +
  "Tip: tap 📲 Install in the app to add MasterCAL to your phone.";

function waGraph_(method, path, payload) {
  const token = waProp_("WA_TOKEN", "");
  if (!token) throw new Error("WhatsApp is not set up yet (Script property WA_TOKEN is missing).");
  const opt = { method: method, headers: { Authorization: "Bearer " + token }, muteHttpExceptions: true };
  if (payload) { opt.contentType = "application/json"; opt.payload = JSON.stringify(payload); }
  const res = UrlFetchApp.fetch("https://graph.facebook.com/v21.0/" + path, opt);
  let data = {};
  try { data = JSON.parse(res.getContentText()); } catch (e) {}
  return { code: res.getResponseCode(), data: data, error: (data.error && (data.error.error_user_msg || data.error.message)) || "" };
}

/* WhatsApp Business Account ID: Script property, else the WABA the token was given access to */
function waWabaId_() {
  const id = waProp_("WA_WABA_ID", "");
  if (id) return id;
  const token = waProp_("WA_TOKEN", "");
  const r = waGraph_("get", "debug_token?input_token=" + encodeURIComponent(token));
  const scopes = (r.data && r.data.data && r.data.data.granular_scopes) || [];
  for (let i = 0; i < scopes.length; i++) {
    if (scopes[i].scope === "whatsapp_business_management" && scopes[i].target_ids && scopes[i].target_ids.length) {
      PropertiesService.getScriptProperties().setProperty("WA_WABA_ID", String(scopes[i].target_ids[0]));
      return String(scopes[i].target_ids[0]);
    }
  }
  throw new Error("Could not find the WhatsApp Business Account ID. Add Script property WA_WABA_ID " +
                  "(Meta Business Suite → WhatsApp Manager → Account tools → the 'WhatsApp Business Account ID').");
}

/* {name, status: NONE | PENDING | APPROVED | REJECTED | ..., reason} */
function waApprovedTemplateStatus_() {
  const r = waGraph_("get", waWabaId_() + "/message_templates?name=" + WA_APPROVED_TEMPLATE + "&fields=name,status,rejected_reason,language");
  if (r.code < 200 || r.code >= 300) throw new Error("WhatsApp: " + (r.error || "error " + r.code));
  const t = (r.data.data || []).filter(function (x) { return x.name === WA_APPROVED_TEMPLATE; })[0];
  const st = t ? String(t.status || "").toUpperCase() : "NONE";
  PropertiesService.getScriptProperties().setProperty("WA_APPROVED_TPL_STATUS", st);
  return { name: WA_APPROVED_TEMPLATE, status: st, reason: t && t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : "" };
}

function waApprovedTemplateCreate_() {
  const cur = waApprovedTemplateStatus_();
  if (cur.status !== "NONE") return cur;                /* already sent to Meta: just report its status */
  const r = waGraph_("post", waWabaId_() + "/message_templates", {
    name: WA_APPROVED_TEMPLATE, category: "UTILITY", language: waProp_("WA_APPROVED_LANG", "en"),
    components: [{ type: "BODY", text: WA_APPROVED_BODY, example: { body_text: [["Nimal"]] } }]
  });
  if (r.code < 200 || r.code >= 300) throw new Error("Meta did not accept the template: " + (r.error || "error " + r.code));
  const st = String(r.data.status || "PENDING").toUpperCase();
  PropertiesService.getScriptProperties().setProperty("WA_APPROVED_TPL_STATUS", st);
  return { name: WA_APPROVED_TEMPLATE, status: st, reason: "" };
}

/* Admin tab action adminWaTemplate: args[0] = "create" | "check".
   Some WhatsApp accounts / tokens do not allow template management through the API ("This API is not
   supported…"): then the template is made by hand in WhatsApp Manager, and status MANUAL is returned
   (APPROVED once a message has been sent with it successfully). */
function adminWaTemplate_(what) {
  try {
    return what === "create" ? waApprovedTemplateCreate_() : waApprovedTemplateStatus_();
  } catch (e) {
    const msg = String(e.message || e);
    if (/not set up/i.test(msg)) throw e;
    if (waProp_("WA_APPROVED_TPL_STATUS", "") === "APPROVED") return { name: WA_APPROVED_TEMPLATE, status: "APPROVED", reason: "" };
    return { name: WA_APPROVED_TEMPLATE, status: "MANUAL", reason: msg.slice(0, 200) };
  }
}

/* Called after a user is approved. Never throws: returns {notified, why}. */
function waNotifyApproved_(key, name) {
  try {
    if (!waProp_("WA_TOKEN", "") || !waProp_("WA_PHONE_ID", "")) return { notified: false, why: "WhatsApp is not set up." };
    if (waProp_("WA_APPROVED_TPL_STATUS", "") !== "APPROVED") {
      /* the stored status may be old: ask Meta again (cheap, only until it is approved).
         If Meta does not let us read templates (made by hand in WhatsApp Manager), just try to send. */
      let st = "";
      try { st = waApprovedTemplateStatus_().status; } catch (e) { st = "UNKNOWN"; }
      if (st !== "APPROVED" && st !== "UNKNOWN") return { notified: false, why: "The 'account approved' template is not approved by Meta yet." };
    }
    const to = String(key || "").replace(/^wa:/i, "").replace(/\D/g, "");
    if (!/^\d{10,15}$/.test(to)) return { notified: false, why: "Not a WhatsApp number." };
    const first = String(name || "").trim().replace(/\s+/g, " ").slice(0, 40) || "there";
    const r = waGraph_("post", waProp_("WA_PHONE_ID", "") + "/messages", {
      messaging_product: "whatsapp", to: to, type: "template",
      template: { name: WA_APPROVED_TEMPLATE, language: { code: waProp_("WA_APPROVED_LANG", "en") },
                  components: [{ type: "body", parameters: [{ type: "text", text: first }] }] }
    });
    if (r.code < 200 || r.code >= 300) {
      Logger.log("waNotifyApproved_ " + r.code + " " + r.error);
      if (/template/i.test(r.error)) PropertiesService.getScriptProperties().deleteProperty("WA_APPROVED_TPL_STATUS");
      return { notified: false, why: "WhatsApp: " + (r.error || "error " + r.code).slice(0, 150) };
    }
    PropertiesService.getScriptProperties().setProperty("WA_APPROVED_TPL_STATUS", "APPROVED");
    return { notified: true };
  } catch (e) {
    return { notified: false, why: String(e.message || e).slice(0, 200) };
  }
}
