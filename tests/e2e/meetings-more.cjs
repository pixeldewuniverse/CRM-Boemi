// MoM: categories, readers (attendees / department / everyone), client MoMs on accounts,
// templates, Save as template, recurring meetings (daily job) with open items carried over.
const { B, chromium, ok, done, page, act, refused, fd } = require("./helpers.cjs");
const A = "src/app/actions/meetings.ts";
const wib = (d = 0) => new Date(Date.now() + 7 * 3600e3 + d * 86400e3).toISOString().slice(0, 10);
const isoWeekday = (ymd) => ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

(async () => {
  const b = await chromium.launch();

  /* ── categories & list ── */
  let p = await page(b, "manager");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  ok("list: Templates button", (await p.getByRole("link", { name: "Templates" }).count()) === 1);
  await p.getByRole("link", { name: "Client", exact: true }).click();
  await p.waitForURL(/cat=client/);
  const clientList = await p.locator("main").innerText();
  ok("filter Client: client MoMs only", clientList.includes("Quarterly review with") && !clientList.includes("Monthly sales review — October"));
  await p.context().close();

  /* ── readers ── */
  p = await page(b, "staff"); // Sales department, not an attendee
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  ok("department MoM readable by the department (staff, not attendee)", (await p.getByText("Monthly sales review — October").count()) === 1);
  await p.context().close();
  p = await page(b, "marketing");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  ok("…not by another department (marketing)", (await p.getByText("Monthly sales review — October").count()) === 0);
  // Everyone MoM
  await p.goto(`${B}/projects/meetings/new`, { waitUntil: "networkidle" });
  await p.locator("form input[name=title]").first().fill("UAT town hall notes");
  await p.locator("#mom-visibility").selectOption("department");
  ok("department preselected = my department", (await p.locator("#mom-dept").inputValue()) !== "");
  await p.locator("#mom-dept").selectOption("");
  await p.locator("#mom-summary").fill("Q1 plans shared with the whole company.");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.waitForTimeout(1200);
  ok("department without a department → refused", (await p.getByText("Pick the department that can read it.").count()) === 1);
  await p.locator("#mom-visibility").selectOption("everyone");
  await p.getByRole("button", { name: "Publish & create tasks" }).click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/, { timeout: 15000 });
  ok("detail shows the readers", (await p.getByText("Readable by everyone at BOEMI").count()) === 1);
  await p.context().close();
  p = await page(b, "finance");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  ok("everyone MoM readable by finance", (await p.getByText("UAT town hall notes").count()) === 1);
  ok("…while attendee-only MoMs stay hidden", (await p.getByText("Content planning — January campaign").count()) === 0);
  await p.context().close();

  /* ── client MoM on the account page ── */
  p = await page(b, "sales");
  await p.goto(`${B}/projects/meetings?cat=client`, { waitUntil: "networkidle" });
  await p.getByText(/Quarterly review with/).first().click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  const acctLink = await p.locator('a[href^="/database/accounts/"]').first().getAttribute("href");
  ok("client MoM links its account", Boolean(acctLink));
  await p.goto(B + acctLink, { waitUntil: "networkidle" });
  ok("account page: Meetings panel lists it", (await p.getByRole("link", { name: /MOM-\d{4}-\d{3}/ }).count()) >= 1);
  await p.getByRole("link", { name: "+ MoM" }).click();
  await p.waitForURL(/meetings\/new\?account=/);
  ok("+ MoM from the account → Client + account prefilled", (await p.locator("#mom-category").inputValue()) === "client" && (await p.locator("#mom-account").inputValue()) === acctLink.split("/").pop());
  await p.context().close();

  /* ── templates ── */
  p = await page(b, "manager");
  await p.goto(`${B}/projects/meetings/templates`, { waitUntil: "networkidle" });
  const tl = await p.locator("main").innerText();
  ok("templates: Weekly Sales Sync with schedule + next dates", tl.includes("Weekly Sales Sync") && tl.includes("Every Monday · 09:00 WIB") && /Next: /.test(tl));
  ok("templates: only own (Ayu doesn't see Marketing's)", !tl.includes("Content planning"));
  await p.getByRole("link", { name: "Use now" }).first().click();
  await p.waitForURL(/new\?template=/);
  ok("Use now → title, attendees, readers prefilled", (await p.locator("form input[name=title]").first().inputValue()) === "Weekly Sales Sync" && (await p.getByRole("checkbox", { name: "Putu Ratna" }).isChecked()) && (await p.locator("#mom-visibility").inputValue()) === "department");

  // New recurring template that meets today; a published meeting of it yesterday with an open item.
  await p.goto(`${B}/projects/meetings/templates`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "+ Template" }).click();
  let d = p.locator("dialog[open]");
  await d.getByLabel("Template name").fill("UAT daily stand-up");
  await d.getByLabel("Meeting title").fill("UAT stand-up");
  await d.getByRole("checkbox", { name: "Komang Sari" }).check();
  await d.getByLabel("Repeats").selectOption("weekly");
  await d.getByLabel("Day").selectOption(String(isoWeekday(wib())));
  await d.getByLabel("First meeting").fill(wib(-7));
  await d.getByRole("button", { name: "Create template" }).click();
  await p.waitForTimeout(1500);
  ok("template created", (await p.locator("main li", { hasText: "UAT daily stand-up" }).count()) === 1);
  await p.locator("li", { hasText: "UAT daily stand-up" }).getByRole("link", { name: "Use now" }).click();
  await p.waitForURL(/new\?template=/);
  await p.getByLabel("Date").fill(wib(-1));
  await p.locator("#mom-summary").fill("Yesterday's stand-up.");
  await p.getByRole("button", { name: "+ Action item" }).click();
  await p.getByLabel("Action item 1", { exact: true }).fill("UAT carry-over follow-up");
  await p.getByLabel("PIC for action item 1").selectOption({ label: "Komang Sari" });
  await p.getByRole("button", { name: "Publish & create tasks" }).click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/, { timeout: 15000 });
  ok("meeting from the template published", (await p.getByText("from template “UAT daily stand-up”").count()) === 1);
  await p.context().close();

  // Daily job.
  const cron = (h) => fetch(`${B}/api/cron/meeting-series`, { headers: h });
  let r = await cron({});
  ok("job without the secret → 401", r.status === 401);
  r = await cron({ Authorization: "Bearer croncron" });
  const j = await r.json();
  ok("job opens today's draft", r.status === 200 && j.created >= 1, JSON.stringify(j));
  r = await cron({ Authorization: "Bearer croncron" });
  ok("running again → no duplicate", (await r.json()).created === 0);
  p = await page(b, "sales");
  await p.goto(`${B}/notifications`, { waitUntil: "networkidle" });
  ok("attendee notified: meeting today", (await p.locator("main").innerText()).includes("Meeting today"));
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText(/UAT stand-up — /).first().click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  const draft = await p.locator("main").innerText();
  ok("draft carries the open action items into the agenda", draft.includes("Open action items from MOM-") && draft.includes("UAT carry-over follow-up"));
  ok("draft is marked recurring / from template", draft.includes("from template") && draft.includes("Draft"));
  await p.context().close();

  /* ── Save as template + owner rules ── */
  p = await page(b, "sales");
  await p.goto(`${B}/projects/meetings?cat=client`, { waitUntil: "networkidle" });
  await p.getByText(/Quarterly review with/).first().click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  await p.getByRole("button", { name: "Save as template" }).click();
  d = p.locator("dialog[open]");
  await d.getByLabel("Template name").fill("UAT client QBR");
  await d.getByRole("button", { name: "Save template" }).click();
  await p.waitForTimeout(1200);
  await p.goto(`${B}/projects/meetings/templates`, { waitUntil: "networkidle" });
  ok("Save as template → in my templates", (await p.locator("main li", { hasText: "UAT client QBR" }).count()) === 1);
  const editId = await p.locator("li", { hasText: "UAT client QBR" }).getByRole("link", { name: "Use now" }).getAttribute("href");
  const tid = new URL(B + editId).searchParams.get("template");
  await p.context().close();
  ok("someone else can't edit my template", refused(await act(b, "manager", A, "saveTemplate", [{}, fd({ id: tid, name: "Hijack", title: "Hijack", time: "09:00" })])));
  ok("someone else can't delete it", refused(await act(b, "manager", A, "deleteTemplate", [{}, fd({ id: tid })])));
  ok("someone else can't start a MoM from it", refused(await act(b, "manager", A, "saveMeeting", [{}, fd({ title: "From hijacked", date: wib(), time: "10:00", templateId: tid, items: "[]" })])));

  /* ── phone ── */
  p = await page(b, "manager", 375);
  await p.goto(`${B}/projects/meetings/templates`, { waitUntil: "networkidle" });
  ok("375px: templates page fits", (await p.evaluate(() => document.documentElement.scrollWidth)) <= 375);
  await p.context().close();

  await b.close();
  done();
})();
