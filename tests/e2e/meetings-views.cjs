// MoM views: list grouped per project (like Boards & Projects), month calendar with planned
// recurring meetings, and action items as Table / Kanban with in-place status changes.
const { B, chromium, ok, done, page } = require("./helpers.cjs");

(async () => {
  const b = await chromium.launch();

  /* ── grouped list ── */
  let p = await page(b, "pm");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  const projectPanel = p.locator("section.panel", { has: p.getByRole("heading", { name: /PRJ-\d{4}-\d{3} · Alas Harum/ }) });
  ok("list: one panel per project with code + name", (await projectPanel.count()) === 1);
  ok("…containing its MoM, progress and Open board", (await projectPanel.getByText("Weekly sync — Alas Harum amenities rollout").count()) === 1 && (await projectPanel.getByRole("link", { name: "Open board" }).count()) === 1);
  ok("…panel summary counts action items", /action items done/.test(await projectPanel.innerText()));
  await p.context().close();
  p = await page(b, "manager");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  const general = p.locator("section.panel", { has: p.getByRole("heading", { name: "General — no project" }) });
  ok("general meetings grouped first", (await general.getByText("Monthly sales review — October").count()) === 1 && (await p.locator("section.panel h2").first().innerText()).startsWith("General"));

  /* ── calendar ── */
  await p.getByRole("link", { name: "Calendar", exact: true }).click();
  await p.waitForURL(/view=calendar/);
  const grid = p.getByRole("grid");
  ok("calendar: month grid", await grid.isVisible());
  ok("planned recurring meetings shown (Weekly Sales Sync)", (await grid.getByText("↻ planned").count()) >= 1 && (await grid.getByText("Weekly Sales Sync").count()) >= 1);
  ok("existing MoMs on their day", (await grid.locator('a[href^="/projects/meetings/"]').count()) >= 1);
  const month = new URL(p.url()).searchParams.get("month");
  await p.getByRole("link", { name: "Next month" }).click();
  await p.waitForURL((u) => u.searchParams.get("month") !== month);
  ok("month navigation", new URL(p.url()).searchParams.get("view") === "calendar");
  await p.getByRole("link", { name: "Client", exact: true }).click();
  await p.waitForURL(/cat=client/);
  ok("filters keep the calendar view", /view=calendar/.test(p.url()) && (await p.getByText("Weekly Sales Sync").count()) === 0);
  ok("no page errors (manager)", !p.errs.length, p.errs.join(" | "));
  await p.context().close();

  /* ── action items: Table + Kanban on a general MoM (tasks) ── */
  p = await page(b, "dewi");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText("Monthly sales review — October").click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  const myStatus = p.getByLabel("Status of Follow up the stalled Seminyak hotel deal");
  ok("table: own task has a status select", (await myStatus.count()) === 1);
  ok("…someone else's task is read-only", (await p.getByLabel("Status of Send sample kits to the three new villa leads").count()) === 0);
  await myStatus.selectOption("in_progress");
  await p.waitForTimeout(1500);
  ok("status changed in place", (await p.getByText(/Saved: Follow up the stalled/).count()) === 1 && (await myStatus.inputValue()) === "in_progress");
  await p.getByRole("tab", { name: "Kanban" }).click();
  ok("kanban: 3 columns", (await p.locator('section[aria-label="Not started"], section[aria-label="Working on it"], section[aria-label="Done"]').count()) === 3);
  const card = p.locator('[data-id]', { hasText: "Follow up the stalled Seminyak hotel deal" });
  const doneCol = p.locator('section[aria-label="Done"]');
  const cb = await card.boundingBox();
  const db = await doneCol.boundingBox();
  await p.mouse.move(cb.x + cb.width / 2, cb.y + 10);
  await p.mouse.down();
  await p.mouse.move(cb.x + cb.width / 2 + 20, cb.y + 20, { steps: 4 });
  await p.mouse.move(db.x + db.width / 2, db.y + 60, { steps: 12 });
  await p.mouse.up();
  await p.waitForTimeout(2000);
  ok("drag to Done → task needs approval (assigned by Ayu)", (await p.getByText("Sent for approval").count()) >= 1);
  await p.context().close();

  /* ── action items on a project MoM (board items), owner finishes directly ── */
  p = await page(b, "pm");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText("Weekly sync — Alas Harum amenities rollout").click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  const s = p.getByLabel("Status of Book delivery for drop 1 (60 rooms)");
  await s.selectOption({ label: "Done" });
  await p.waitForTimeout(1500);
  ok("owner sets a board item Done from the MoM", (await s.inputValue()) === "done" && /1 of 3 done/.test(await p.locator("main").innerText()));
  await p.context().close();

  /* ── readers without rights see statuses only; phone ── */
  p = await page(b, "staff");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText("Monthly sales review — October").click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  ok("department reader: no status selects", (await p.locator('select[aria-label^="Status of"]').count()) === 0);
  await p.context().close();
  p = await page(b, "manager", 375);
  await p.goto(`${B}/projects/meetings?view=calendar`, { waitUntil: "networkidle" });
  ok("375px: calendar as agenda, no horizontal scroll", (await p.getByRole("grid").isHidden()) && (await p.evaluate(() => document.documentElement.scrollWidth)) <= 375);
  await p.context().close();

  await b.close();
  done();
})();
