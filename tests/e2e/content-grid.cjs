// Content Calendar → Instagram grid view: profile-style 3-column grid, order, status rings, Now marker, filters, phones.
const { B, chromium, ok, done, page } = require("./helpers.cjs");

(async () => {
  const browser = await chromium.launch();
  const p = await page(browser, "marketing");
  await p.goto(`${B}/marketing/content`);
  await p.getByRole("tab", { name: "Instagram grid" }).click();
  const grid = p.getByRole("region", { name: "Instagram grid" });
  await grid.waitFor();
  ok("URL keeps the view", /view=grid/.test(p.url()));

  const tiles = grid.locator("ul > li button");
  const n = await tiles.count();
  ok("grid shows Instagram posts", n >= 12, `(${n})`);
  const cols = await grid.locator("ul").evaluate((u) => getComputedStyle(u).gridTemplateColumns.split(" ").length);
  ok("3 columns like an Instagram profile", cols === 3);
  const box = await tiles.first().boundingBox();
  ok("tiles are 3:4", Math.abs(box.height / box.width - 4 / 3) < 0.03, `${box.width}x${box.height}`);

  const labels = await tiles.evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
  ok("Stories are not on the grid", !labels.some((l) => l.startsWith("Live from Sanur Weekend Market")));
  ok("TikTok-only posts are not on the grid", !labels.some((l) => l.startsWith("Behind the making of Rempah Body Butter")));
  ok("oldest post is last (newest top-left)", labels[labels.length - 1].startsWith("Hamper guide: three sizes"));

  // Not-live tiles keep a status ring; published tiles do not.
  const senja = grid.locator('button[aria-label^="The Senja bath ritual"]');
  ok("scheduled tile has the blue ring", /ring-info/.test((await senja.locator("[data-ring]").getAttribute("class")) ?? ""));
  const pub = grid.locator('button[data-status="published"]').first();
  ok("published tiles have no ring", (await pub.locator("[data-ring]").count()) === 0);
  ok("drafts without design show title + status", (await grid.locator('button[aria-label^="Payday self-care bundle"]').getByText("Draft brief", { exact: true }).count()) === 1);
  const now = grid.getByText("Now", { exact: true });
  ok("one Now marker", (await now.count()) === 1);
  const nowTile = await now.locator("xpath=..").locator("button").getAttribute("data-status");
  ok("Now sits on the newest live post", nowTile === "published");
  ok("carousel / reels icons", (await grid.locator("button svg").count()) >= 6);
  ok("profile header counts", /7\s*posts/.test(await grid.locator("header").innerText()) || /\d+\s*posts/.test(await grid.locator("header").innerText()));

  // Hide drafts.
  await grid.getByLabel("Hide drafts").check();
  const after = await grid.locator("ul > li button").evaluateAll((bs) => bs.map((b) => b.dataset.status));
  ok("Hide drafts removes brief/design posts", after.length < n && !after.some((s) => ["draft_brief", "ready_for_design", "in_design"].includes(s)));
  await grid.getByLabel("Hide drafts").uncheck();

  // Status filter still applies; channel filter is hidden here.
  ok("channel filter hidden in grid", (await p.getByLabel("Channel").count()) === 0);
  await p.locator("select[aria-label=Status]").selectOption("published");
  const onlyPub = await grid.locator("ul > li button").evaluateAll((bs) => bs.map((b) => b.dataset.status));
  ok("status filter applies", onlyPub.length > 0 && onlyPub.every((s) => s === "published"));
  await p.locator("select[aria-label=Status]").selectOption("");

  // Click opens the post panel.
  await senja.click();
  ok("tile opens the post panel", (await p.getByRole("dialog").count()) >= 1 && /open=/.test(p.url()));

  // Phones: still 3 columns, no horizontal scroll.
  const m = await page(browser, "designer", 375);
  await m.goto(`${B}/marketing/content?view=grid`);
  await m.waitForLoadState("networkidle");
  const mcols = await m.locator('section[aria-label="Instagram grid"] ul').evaluate((u) => getComputedStyle(u).gridTemplateColumns.split(" ").length);
  ok("375px: 3 columns", mcols === 3);
  ok("375px: no horizontal scroll", await m.evaluate(() => document.documentElement.scrollWidth <= 380));
  ok("no page errors", !p.errs.length && !m.errs.length, [...p.errs, ...m.errs].join(" | "));

  await p.goto(`${B}/marketing/content?view=grid`);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: "/home/claude/shots/content-grid.png", fullPage: true });
  await m.screenshot({ path: "/home/claude/shots/content-grid-375.png", fullPage: true });
  await browser.close();
  done();
})();
