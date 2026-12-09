// WhatsApp preparation (mock driver): webhook verification + signature, incoming messages matched
// to a lead, settings page, test send, notification opt-in, access rules.
// Server env: WHATSAPP_DRIVER=mock WHATSAPP_ENABLED=on WHATSAPP_APP_SECRET=test-app-secret WHATSAPP_VERIFY_TOKEN=verify-me-123
const crypto = require("crypto");
const { B, chromium, ok, done, page, act, refused, fd } = require("./helpers.cjs");
const SECRET = process.env.WA_APP_SECRET ?? "test-app-secret";
const VERIFY = process.env.WA_VERIFY_TOKEN ?? "verify-me-123";
const sign = (raw) => `sha256=${crypto.createHmac("sha256", SECRET).update(raw).digest("hex")}`;
const hook = (body, sig) => fetch(`${B}/api/whatsapp/webhook`, { method: "POST", headers: { "Content-Type": "application/json", ...(sig ? { "X-Hub-Signature-256": sig } : {}) }, body });

(async () => {
  const b = await chromium.launch();

  /* ── webhook verification ── */
  let r = await fetch(`${B}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${VERIFY}&hub.challenge=12345`);
  ok("GET verify with the right token → echoes challenge", r.status === 200 && (await r.text()) === "12345");
  r = await fetch(`${B}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345`);
  ok("GET verify with a wrong token → 403", r.status === 403);

  /* ── incoming message ── */
  const msg = (id, from, text) =>
    JSON.stringify({
      object: "whatsapp_business_account",
      entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1" }, contacts: [{ profile: { name: "Agus Wirawan" }, wa_id: from }], messages: [{ id, from, timestamp: "1", type: "text", text: { body: text } }] } }] }],
    });
  const body = msg("wamid.TEST1", "6281236557710", "Halo, boleh minta katalog refill 5 L?");
  r = await hook(body);
  ok("POST without signature → 401", r.status === 401);
  r = await hook(body, sign(body + "x"));
  ok("POST with a wrong signature → 401", r.status === 401);
  r = await hook(body, sign(body));
  const j = await r.json();
  ok("signed message stored", r.status === 200 && j.received === 1, JSON.stringify(j));
  r = await hook(body, sign(body));
  ok("same message again (Meta retry) → not duplicated", (await r.json()).received === 0);
  const st = JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.unknown", status: "delivered" }] } }] }] });
  r = await hook(st, sign(st));
  ok("status for an unknown message → ignored", r.status === 200 && (await r.json()).statuses === 0);

  /* ── settings page ── */
  let p = await page(b, "admin");
  await p.goto(`${B}/settings/whatsapp`, { waitUntil: "networkidle" });
  const t = await p.locator("main").innerText();
  ok("menu: Setting → WhatsApp", (await p.getByRole("link", { name: "WhatsApp", exact: true }).count()) >= 1);
  ok("status: mock driver, sending on, connected", t.includes("mock") && t.includes("Connected") && t.includes("On — messages are sent"));
  ok("webhook URL shown", t.includes("/api/whatsapp/webhook"));
  ok("templates listed", t.includes("hello_world"));
  ok("incoming message matched to the lead", t.includes("Agus Wirawan") && t.includes("Lead: Kayu Manis Boutique Hotel") && t.includes("katalog refill"));

  // Test send.
  await p.getByLabel("To (phone)").fill("+62 812 0000 1111");
  await p.getByRole("button", { name: "Send test" }).click();
  await p.waitForTimeout(1500);
  ok("test send accepted", (await p.getByText(/Accepted by WhatsApp/).count()) === 1);
  await p.reload({ waitUntil: "networkidle" });
  ok("sent message listed (OUT, accepted)", (await p.locator("main").innerText()).includes("Template hello_world"));
  await p.getByLabel("To (phone)").fill("abc");
  await p.getByRole("button", { name: "Send test" }).click();
  await p.waitForTimeout(1200);
  ok("invalid number refused", (await p.getByText(/valid phone number|Enter a phone number/).count()) >= 1);

  // Notification opt-in: off by default, then one type on.
  ok("no notification type on by default", (await p.locator('input[name="notifyTypes"]:checked').count()) === 0);
  await p.getByLabel("Action item from a meeting assigned to you").check();
  await p.getByRole("button", { name: "Save" }).click();
  await p.waitForTimeout(1200);
  ok("opt-in saved", (await p.getByText(/1 notification type/).count()) === 1);
  await p.reload({ waitUntil: "networkidle" });
  ok("opt-in persisted", (await p.locator('input[name="notifyTypes"]:checked').count()) === 1);
  ok("no page errors", !p.errs.length, p.errs.join(" | "));
  await p.context().close();

  /* ── access ── */
  p = await page(b, "manager");
  await p.goto(`${B}/settings/whatsapp`, { waitUntil: "networkidle" });
  ok("manager → page refused on the server", (await p.getByText("Your role doesn't have access to this page").count()) >= 1);
  await p.context().close();
  ok("manager can't send a test (action)", refused(await act(b, "manager", "src/app/actions/whatsapp.ts", "sendWhatsappTest", [{}, fd({ to: "+6281200001111", template: "hello_world", language: "en_US" })])));
  ok("manager can't change the opt-in (action)", refused(await act(b, "manager", "src/app/actions/whatsapp.ts", "saveWhatsappNotifications", [{}, fd({ template: "task_update", language: "en" })])));

  await b.close();
  done();
})();
