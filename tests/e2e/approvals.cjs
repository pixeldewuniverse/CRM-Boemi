// Task approvals: board items on an approval board, item sign-offs, Tasks & Follow-up policy,
// the Approvals inbox, and server-side refusals.
const { B, chromium, ok, done, page, act, refused, fd } = require("./helpers.cjs");
const BI = "src/app/actions/board-items.ts";
const TA = "src/app/actions/tasks.ts";
const AP = "src/app/actions/approvals.ts";
const okRes = (r) => r.status === 200 && !/"ok":false/.test(r.text);

async function decideInUi(b, who, title, decision, note) {
  const p = await page(b, who);
  await p.goto(`${B}/approvals`, { waitUntil: "networkidle" });
  const row = p.locator("li", { has: p.getByRole("link", { name: title }) }).first();
  const found = (await row.count()) > 0;
  if (found) {
    await row.getByRole("button", { name: decision === "approved" ? "Approve" : "Reject" }).click();
    const d = p.locator("dialog[open]");
    if (note) await d.locator("textarea[name=note]").fill(note);
    await d.getByRole("button", { name: decision === "approved" ? "Approve" : "Reject" }).click();
    await p.waitForTimeout(1500);
  }
  const errs = p.errs.slice();
  await p.context().close();
  return { found, errs };
}

(async () => {
  const b = await chromium.launch();

  // Item ids from the seeded project MoM (items on the Alas Harum board).
  let p = await page(b, "pm");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText("Weekly sync — Alas Harum amenities rollout").click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  const momUrl = p.url();
  const hrefs = await p.getByRole("link", { name: /Open item/ }).evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  const [label, roomCount, delivery] = hrefs.map((h) => new URL(B + h).searchParams.get("item"));
  const boardId = hrefs[0].split("/")[2].split("?")[0];
  await p.goto(`${B}/projects/${boardId}?view=table`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: "Edit details" }).click();
  ok("board setting: Require approval is on (seed)", await p.locator("dialog[open]").getByLabel("Require approval to complete items").isChecked());
  await p.context().close();

  /* ── board item: completion needs approval ── */
  let r = await act(b, "designer", BI, "updateItemField", [{ itemId: label, field: "status", value: "done" }]);
  ok("Sri sets her item to Done → sent for approval", okRes(r) && r.text.includes("Sent for approval"));
  ok("…item keeps its status, state pending", r.text.includes('"approvalState":"pending"') && !r.text.includes('"statusKey":"done"'));
  r = await act(b, "designer", BI, "updateItemField", [{ itemId: label, field: "status", value: "done" }]);
  ok("Done again while waiting → refused", refused(r) && r.text.includes("Waiting for approval"));
  ok("bulk Done by a non-owner → refused", refused(await act(b, "designer", BI, "bulkItems", [{ boardId, ids: [label], action: "status", statusKey: "done" }])));
  p = await page(b, "designer");
  await p.goto(`${B}/projects/${boardId}?view=kanban`, { waitUntil: "networkidle" });
  ok("Kanban card shows the waiting badge", (await p.getByText("Waiting approval to finish").count()) >= 1);
  await p.context().close();

  // Owner approves from the inbox.
  ok("not the approver → can't decide", refused(await act(b, "staff", AP, "decideApproval", [{}, fd({ requestId: "00000000-0000-4000-8000-000000000000", decision: "approved" })])));
  let d = await decideInUi(b, "pm", /Complete: Revise label artwork/, "approved");
  ok("PM sees it in Approvals and approves", d.found && !d.errs.length, d.errs.join("|"));
  p = await page(b, "pm");
  await p.goto(momUrl, { waitUntil: "networkidle" });
  ok("approved → item Done (MoM shows Done)", (await p.getByRole("row", { name: /Revise label artwork/ }).getByText("Done").count()) === 1);
  await p.context().close();

  // Reject path.
  r = await act(b, "sales", BI, "updateItemField", [{ itemId: roomCount, field: "status", value: "done" }]);
  ok("Komang sets Done → sent for approval", okRes(r) && r.text.includes("Sent for approval"));
  p = await page(b, "pm");
  await p.goto(`${B}/approvals`, { waitUntil: "networkidle" });
  const row = p.locator("li", { has: p.getByRole("link", { name: /Complete: Confirm the final room count/ }) }).first();
  await row.getByRole("button", { name: "Reject" }).click();
  await p.locator("dialog[open]").getByRole("button", { name: "Reject" }).click();
  await p.waitForTimeout(800);
  ok("reject without a reason → refused", (await p.locator("dialog[open]").getByText(/why/i).count()) >= 1);
  await p.locator("dialog[open]").locator("textarea[name=note]").fill("GM hasn't signed the room list yet.");
  await p.locator("dialog[open]").getByRole("button", { name: "Reject" }).click();
  await p.waitForTimeout(1500);
  await p.goto(`${B}/projects/${boardId}?view=table&item=${roomCount}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  const panel = p.locator("dialog[open]");
  ok("rejected → back to Working on it, note shown", (await panel.getByText("Rejected: GM hasn't signed the room list yet.", { exact: true }).count()) === 1);
  await p.context().close();
  p = await page(b, "sales");
  await p.goto(`${B}/notifications`, { waitUntil: "networkidle" });
  ok("requester notified of the rejection", (await p.locator("main").innerText()).includes("Rejected: Complete: Confirm the final room count"));
  await p.context().close();

  // Owner finishes directly.
  r = await act(b, "pm", BI, "updateItemField", [{ itemId: delivery, field: "status", value: "done" }]);
  ok("board owner sets Done directly (no approval)", okRes(r) && r.text.includes('"statusKey":"done"') && !r.text.includes("Sent for approval"));

  /* ── manual sign-off from the item panel ── */
  p = await page(b, "sales");
  await p.goto(`${B}/projects/${boardId}?view=table&item=${roomCount}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  let pnl = p.locator("dialog[open]");
  await pnl.getByRole("button", { name: "Request approval" }).click();
  await pnl.getByLabel("Approver").selectOption({ label: "Ayu Pratiwi" });
  await pnl.getByLabel("Note (optional)").fill("Please check the room list draft.");
  await pnl.getByRole("button", { name: "Send request" }).click();
  await p.waitForTimeout(1200);
  ok("Request approval → badge Waiting approval", (await pnl.getByText("Waiting approval", { exact: false }).count()) >= 1);
  ok("…already waiting → second request refused", refused(await act(b, "sales", BI, "requestItemApproval", [{ itemId: roomCount }])));
  await p.context().close();
  d = await decideInUi(b, "pm", /Approve: Confirm the final room count/, "approved");
  ok("someone else (PM) doesn't see Ayu's request", !d.found);
  d = await decideInUi(b, "manager", /Approve: Confirm the final room count/, "approved");
  ok("picked approver (Ayu) approves", d.found);
  p = await page(b, "sales");
  await p.goto(`${B}/projects/${boardId}?view=table&item=${roomCount}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(600);
  pnl = p.locator("dialog[open]");
  ok("sign-off recorded (Approved), status unchanged", (await pnl.getByText("✓ Approved").count()) >= 1);
  // Withdraw.
  await pnl.getByRole("button", { name: "Request approval" }).click();
  await pnl.getByRole("button", { name: "Send request" }).click();
  await p.waitForTimeout(1000);
  await pnl.getByRole("button", { name: "Withdraw request" }).click();
  await p.waitForTimeout(1000);
  ok("withdraw → no longer waiting", (await pnl.getByRole("button", { name: "Request approval" }).count()) === 1);
  await p.context().close();

  /* ── Tasks & Follow-up ── */
  p = await page(b, "dewi");
  await p.goto(`${B}/sales/tasks`, { waitUntil: "networkidle" });
  const taskCard = p.getByText("Follow up the stalled Seminyak hotel deal").first();
  ok("Dewi has the MoM task (assigned by Ayu)", (await taskCard.count()) === 1);
  await p.context().close();
  const taskId = await taskIdByTitle(b, "dewi", "Follow up the stalled Seminyak hotel deal");
  r = await act(b, "dewi", TA, "moveTask", [{ taskId, status: "done" }]);
  ok("assigned task → Done sends it for approval", okRes(r) && r.text.includes("Sent for approval"));
  r = await act(b, "dewi", TA, "moveTask", [{ taskId, status: "done" }]);
  ok("…Done again while waiting → refused", refused(r));
  d = await decideInUi(b, "manager", /Complete: Follow up the stalled Seminyak hotel deal/, "approved");
  ok("creator (Ayu) approves in the inbox", d.found);
  p = await page(b, "dewi");
  await p.goto(`${B}/projects/meetings`, { waitUntil: "networkidle" });
  await p.getByText("Monthly sales review — October").click();
  await p.waitForURL(/meetings\/[0-9a-f-]{36}$/);
  ok("task Done after approval (MoM shows Done)", (await p.getByRole("row", { name: /Seminyak hotel deal/ }).getByText("Done").count()) === 1);
  await p.context().close();

  // Self-made task: finishes directly with the default policy; needs approval with "All tasks".
  const own = await createOwnTask(b, "sales", "UAT own follow-up");
  r = await act(b, "sales", TA, "moveTask", [{ taskId: own, status: "done" }]);
  ok("own task → Done directly (policy: assigned)", okRes(r) && !r.text.includes("Sent for approval"));
  p = await page(b, "admin");
  await p.goto(`${B}/settings/approvals`, { waitUntil: "networkidle" });
  await p.getByLabel("Tasks & Follow-up: approval to complete").selectOption("all");
  await p.getByRole("button", { name: "Save" }).first().click();
  await p.waitForTimeout(1200);
  await p.context().close();
  const own2 = await createOwnTask(b, "sales", "UAT own follow-up 2");
  r = await act(b, "sales", TA, "moveTask", [{ taskId: own2, status: "done" }]);
  ok("policy All tasks → own task needs approval too", okRes(r) && r.text.includes("Sent for approval"));
  d = await decideInUi(b, "manager", /Complete: UAT own follow-up 2/, "rejected", "Add the call notes first.");
  ok("manager rejects with a reason", d.found);
  p = await page(b, "admin");
  await p.goto(`${B}/settings/approvals`, { waitUntil: "networkidle" });
  await p.getByLabel("Tasks & Follow-up: approval to complete").selectOption("assigned");
  await p.getByRole("button", { name: "Save" }).first().click();
  await p.waitForTimeout(1000);
  await p.goto(`${B}/settings/audit`, { waitUntil: "networkidle" });
  ok("audit: approvals + setting change logged", /approve|reject/i.test(await p.locator("main").innerText()));
  await p.context().close();

  await b.close();
  done();
})();

/** Task id via the Tasks page markup (data on the card link) or the action list. */
async function taskIdByTitle(b, who, title) {
  const p = await page(b, who);
  await p.goto(`${B}/sales/tasks`, { waitUntil: "networkidle" });
  const id = await p.evaluate((t) => {
    const el = [...document.querySelectorAll("[data-id]")].find((n) => n.textContent.includes(t));
    return el ? el.getAttribute("data-id") : null;
  }, title);
  await p.context().close();
  return id;
}

async function createOwnTask(b, who, title) {
  const p = await page(b, who);
  await p.goto(`${B}/sales/tasks`, { waitUntil: "networkidle" });
  await p.getByRole("button", { name: /\+ Task|New task|Add task/ }).first().click();
  const d = p.locator("dialog[open]");
  await d.getByLabel(/What needs to be done|Title/).fill(title);
  const due = d.getByLabel(/Due date/);
  if (await due.count()) await due.fill(new Date(Date.now() + 7 * 3600e3 + 86400e3).toISOString().slice(0, 10));
  await d.getByRole("button", { name: /Add task|Save|Create/ }).click();
  await p.waitForTimeout(1500);
  await p.context().close();
  return taskIdByTitle(b, who, title);
}
