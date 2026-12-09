// Minutes of Meeting: list/visibility, create + publish on a board → board items (Kanban),
// general MoM → tasks, @mentions, editing after publish, server-side rules, print, phone.
const { B, chromium, ok, done, page, act, refused, fd } = require("./helpers.cjs");
const A = "src/app/actions/meetings.ts";

(async () => {
  const b = await chromium.launch();
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const due = new Date(Date.now() + 7 * 3600e3 + 5 * 86400e3).toISOString().slice(0, 10);

  /* ── list & visibility ── */
  let p = await page(b, "pm");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  ok("menu: Projects → Minutes of Meeting", (await p.getByRole("link", { name: "Minutes of Meeting" }).count()) > 0);
  ok("PM sees the project MoM", (await p.getByText("Weekly sync — Alas Harum amenities rollout").count()) === 1);
  ok("PM doesn't see the sales review (not attendee, no board)", (await p.getByText("Monthly sales review — October").count()) === 0);
  ok("PM doesn't see someone else's draft", (await p.getByText("Content planning — January campaign").count()) === 0);
  await p.getByText("Weekly sync — Alas Harum amenities rollout").click();
  await p.waitForURL(/\/projects\/meetings\/[0-9a-f-]{36}$/);
  const seededUrl = p.url();
  ok("detail: 3 action items with live status", (await p.getByRole("row").count()) === 4 && (await p.getByText("Working on it").count()) >= 1);
  ok("detail: @mention highlighted", (await p.locator("span.bg-accent-soft", { hasText: "@Sri Wahyuni" }).count()) === 1);
  ok("detail: link to the board item", (await p.getByRole("link", { name: /Open item/ }).count()) === 3);
  await p.getByRole("link", { name: /Open item/ }).first().click();
  await p.waitForURL(/item=/);
  await p.waitForTimeout(800);
  ok("Open item → board with that item's panel open", (await p.locator("dialog[open]").getByText("Revise label artwork with the resort logo (v2)").count()) >= 1);

  /* ── new MoM on the board ── */
  await p.goto(`${B}/projects/meetings/new`, { waitUntil: "networkidle" });
  await p.getByLabel("Title").fill("UAT kickoff — packaging");
  await p.locator("#mom-board").selectOption({ label: (await p.locator("#mom-board option", { hasText: "Alas Harum" }).first().innerText()).trim() });
  await p.getByRole("checkbox", { name: "Sri Wahyuni" }).check();
  await p.getByRole("checkbox", { name: "Komang Sari" }).check();
  await p.getByRole("button", { name: "+ Action item" }).click();
  await p.getByLabel("Action item 1", { exact: true }).fill("UAT packaging mockup");
  await p.getByLabel("PIC for action item 1").selectOption({ label: "Sri Wahyuni" });
  await p.getByLabel("Due date for action item 1").fill(due);
  await p.getByLabel("Priority for action item 1").selectOption("high");
  await p.getByRole("button", { name: "Publish & create tasks" }).click();
  await p.waitForTimeout(1500);
  ok("publish without summary/decisions → refused", (await p.getByText("Write the summary or the decisions before publishing.").count()) === 1);
  await p.locator("#mom-summary").fill("Agreed the mockup first. @Sri Wahyuni owns it; @Komang shares it with the GM.");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.waitForURL(/\/projects\/meetings\/[0-9a-f-]{36}$/, { timeout: 15000 });
  const url = p.url();
  ok("saved as draft (MOM code given)", (await p.getByText("Draft — not sent yet").count()) === 1 && /MOM-\d{4}-\d{3}/.test(await p.locator("main").innerText()));
  ok("draft: nothing created yet", (await p.getByText("Not created yet").count()) === 1);
  await p.getByRole("link", { name: "Edit & publish" }).click();
  await p.waitForURL(/\/edit$/);
  await p.getByRole("button", { name: "Publish & create tasks" }).click();
  await p.waitForTimeout(2000);
  ok("published → 1 action item created", (await p.getByText(/Published — 1 action item created/).count()) === 1);
  await p.goto(url, { waitUntil: "networkidle" });
  ok("detail: item now on the board (Not started)", (await p.getByText("Not started").count()) === 1 && (await p.getByRole("link", { name: /Open item/ }).count()) === 1);
  const boardLink = await p.getByRole("link", { name: /Open item/ }).getAttribute("href");
  const boardId = boardLink.split("/")[2].split("?")[0];
  const itemId = new URL(B + boardLink).searchParams.get("item");
  await p.goto(`${B}/projects/${boardId}?view=kanban`, { waitUntil: "networkidle" });
  ok("item shows on the project Kanban", (await p.getByText("UAT packaging mockup").count()) >= 1);
  ok("no page errors (PM)", !p.errs.length, p.errs.join(" | "));

  // Edit after publish: new row is created on save; existing row stays read-only.
  await p.goto(`${url}/edit`, { waitUntil: "networkidle" });
  ok("edit: created row is read-only", (await p.getByLabel("Action item 1", { exact: true }).count()) === 0 && (await p.getByText("UAT packaging mockup").count()) === 1);
  await p.getByRole("button", { name: "+ Action item" }).click();
  await p.getByLabel("Action item 2", { exact: true }).fill("UAT share mockup with the GM");
  await p.getByLabel("PIC for action item 2").selectOption({ label: "Komang Sari" });
  await p.getByRole("button", { name: "Save changes" }).click();
  await p.waitForTimeout(2000);
  ok("save after publish → new item created", (await p.getByText(/Saved — 1 new action item created/).count()) === 1);
  await p.context().close();

  /* ── PIC gets notified, can complete it, MoM follows ── */
  p = await page(b, "designer");
  await p.goto(`${B}/notifications`, { waitUntil: "networkidle" });
  const notes = await p.locator("main").innerText();
  ok("PIC notified: action item", notes.includes("Action item for you: UAT packaging mockup"));
  ok("mentioned person notified", notes.includes("mentioned you in a MoM"));
  ok("attendee notified: MoM published", notes.includes("MoM: UAT kickoff — packaging"));
  // Alas Harum needs approval to finish items (see approvals.cjs); the board owner finishes directly.
  const r = await act(b, "pm", "src/app/actions/board-items.ts", "updateItemField", [{ itemId, field: "status", value: "done" }]);
  ok("board item set to Done", r.status === 200 && !/"ok":false/.test(r.text));
  await p.goto(url, { waitUntil: "networkidle" });
  ok("MoM shows the item as Done", (await p.getByRole("row", { name: /UAT packaging mockup/ }).getByText("Done").count()) === 1);
  ok("designer can't edit the MoM (no Edit button)", (await p.getByRole("link", { name: /^Edit/ }).count()) === 0);
  await p.context().close();

  /* ── general MoM → tasks ── */
  p = await page(b, "marketing");
  await p.goto(`${B}/projects/meetings/new`, { waitUntil: "networkidle" });
  await p.getByLabel("Title").fill("UAT general sync");
  await p.getByRole("button", { name: "+ Action item" }).click();
  await p.getByLabel("Action item 1", { exact: true }).fill("UAT write January captions");
  ok("general MoM: PIC list = attendees only (just me)", (await p.getByLabel("PIC for action item 1").locator("option").count()) === 2);
  await p.getByRole("checkbox", { name: "Sri Wahyuni" }).check();
  await p.getByLabel("PIC for action item 1").selectOption({ label: "Sri Wahyuni" });
  await p.getByLabel("Due date for action item 1").fill(due);
  await p.locator("#mom-summary").fill("Captions for January.");
  await p.getByRole("button", { name: "Publish & create tasks" }).click();
  await p.waitForURL(/\/projects\/meetings\/[0-9a-f-]{36}$/, { timeout: 15000 });
  ok("general MoM published with a task", (await p.getByText("Published", { exact: true }).count()) === 1 && (await p.getByRole("link", { name: /Open tasks/ }).count()) === 1);
  await p.context().close();
  p = await page(b, "designer");
  await p.goto(`${B}/sales/tasks`, { waitUntil: "networkidle" });
  ok("task in the PIC's Tasks & Follow-up", (await p.getByText("UAT write January captions").count()) >= 1);
  await p.context().close();

  /* ── server rules ── */
  const base = { title: "Hack MoM", date: today, time: "10:00", summary: "x", intent: "publish" };
  ok("general MoM: PIC not an attendee → refused", refused(await act(b, "marketing", A, "saveMeeting", [{}, fd({ ...base, items: JSON.stringify([{ description: "Do it", picId: (await idOf(b, "finance")) }]) })])));
  ok("board MoM by a non-editor → refused", refused(await act(b, "finance", A, "saveMeeting", [{}, fd({ ...base, boardId, items: "[]" })])));
  const seededId = seededUrl.split("/").pop();
  ok("non-author can't edit someone's MoM", refused(await act(b, "designer", A, "saveMeeting", [{}, fd({ ...base, id: seededId, items: "[]" })])));
  ok("published MoM can't be deleted", refused(await act(b, "pm", A, "deleteMeeting", [{}, fd({ id: url.split("/").pop() })])));
  p = await page(b, "finance");
  const res = await p.goto(seededUrl, { waitUntil: "networkidle" });
  const nf = await p.locator("body").innerText();
  ok("finance (no access) → not found", res.status() === 404 || nf.includes("could not be found"));
  await p.context().close();

  /* ── print + phone ── */
  p = await page(b, "pm");
  await p.goto(`${B}/print/meetings/${url.split("/").pop()}`, { waitUntil: "networkidle" });
  ok("print: letterhead + action items", (await p.getByText("MINUTES OF MEETING").count()) === 1 && (await p.getByText("UAT packaging mockup").count()) === 1);
  await p.context().close();
  p = await page(b, "pm", 375);
  await p.goto(`${B}/projects/meetings/new`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "+ Action item" }).click();
  const sw = await p.evaluate(() => document.documentElement.scrollWidth);
  ok("375px: form fits (no horizontal scroll)", sw <= 375, String(sw));
  await p.goto(url, { waitUntil: "networkidle" });
  ok("375px: detail page renders", (await p.getByText("UAT kickoff — packaging").count()) >= 1);
  await p.context().close();

  await b.close();
  done();
})();

/** A user's id from the People page of the admin (only needed for the refusal checks). */
async function idOf(browser, who) {
  const p = await page(browser, "admin");
  await p.goto(`${B}/settings/users`, { waitUntil: "networkidle" });
  const href = await p.locator(`a[href*="/settings/users/"]`, { hasText: /./ }).filter({ has: p.getByText(`${who}@example.test`) }).first().getAttribute("href").catch(() => null);
  await p.context().close();
  return href ? href.split("/").pop() : "00000000-0000-4000-8000-000000000000";
}
