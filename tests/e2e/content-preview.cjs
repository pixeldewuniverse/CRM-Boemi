// Content Calendar: media previews on the calendar, status border colours, legend, uploads, phones.
const { B, chromium, ok, done, page, act, cookie, fd } = require("./helpers.cjs");

// 2×2 PNG (valid magic bytes for the upload sniffer).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
const chip = (p, title) => p.locator(`[role=grid] button[aria-label*="${title}"]`).first();

(async () => {
  const browser = await chromium.launch();
  const p = await page(browser, "marketing");
  await p.goto(`${B}/marketing/content`);
  await p.waitForSelector("[role=grid]");

  // Month view: thumbnails and border colour per status.
  const thumbs = await p.locator("[role=grid] [data-preview] img").count();
  ok("month view shows image previews", thumbs >= 4, `(${thumbs})`);
  const senja = chip(p, "The Senja bath ritual");
  ok("scheduled post has a preview", (await senja.locator("img").count()) === 1);
  ok("scheduled post has the blue border", /border-info/.test(await senja.getAttribute("class")) && (await senja.getAttribute("data-status")) === "scheduled");
  const loaded = await senja.locator("img").evaluate((i) => i.complete && i.naturalWidth > 0);
  ok("preview image actually loads", loaded);
  // Approved / revision / review each have their own border.
  const cls = async (t) => (await chip(p, t).getAttribute("class")) ?? "";
  ok("approved → violet border", /border-violet/.test(await cls("choosing a massage oil")));
  ok("revision → red border", /border-bad/.test(await cls("Hamper pre-orders are open")));
  ok("in review → yellow border", /border-warn/.test(await cls("Rempah Body Butter")));
  const carousel = chip(p, "Eco-friendly amenities");
  ok("carousel shows 1/3 badge", (await carousel.getByText("1/3").count()) === 1);
  const moodboard = chip(p, "Sanur Weekend Market");
  ok("draft with a reference image shows it as Ref", (await moodboard.getByText("Ref").count()) === 1);
  const legend = p.getByRole("list", { name: "Status colours" });
  ok("legend lists the statuses", (await legend.getByRole("listitem").count()) === 7 && (await legend.getByText("Scheduled").count()) === 1);
  const linkOnly = await p.locator("[role=grid] button", { hasText: "🔗" }).count();
  ok("posts with only links show 🔗", linkOnly >= 1, `(${linkOnly})`);

  // Published posts (previous month) show the ✓ badge.
  await p.getByRole("button", { name: "Previous month" }).click();
  const pub = p.locator('[role=grid] button[data-status="published"]').first();
  ok("published post: green border + ✓", /border-ok/.test((await pub.getAttribute("class")) ?? "") && (await pub.locator("[data-preview]").getByText("✓").count()) === 1);
  await p.getByRole("button", { name: "Today" }).click();

  // Week view: tall 9:16 thumbnail for Reels.
  await p.getByRole("tab", { name: "week" }).click();
  await p.getByRole("button", { name: "Next week" }).click();
  await p.getByRole("button", { name: "Previous week" }).click();
  const weekSenja = p.locator('[role=grid] button[aria-label*="The Senja bath ritual"] [data-preview]');
  if (await weekSenja.count()) ok("week view: Reels preview is 9:16", /aspect-\[9\/16\]/.test(await weekSenja.getAttribute("class")));
  else {
    // The post may sit in another week; check any tall preview.
    await p.getByRole("tab", { name: "list" }).click();
    ok("week view: Reels preview is 9:16 (list)", /aspect-\[9\/16\]/.test((await p.locator('button[aria-label], li button').filter({ hasText: "The Senja bath ritual" }).locator("[data-preview]").getAttribute("class")) ?? ""));
  }

  // Designer uploads a real PNG to a post with no preview yet → it appears on the calendar.
  const designer = await page(browser, "designer");
  await designer.goto(`${B}/marketing/content?view=list`);
  const target = designer.locator("li button", { hasText: "Rempah scrub ASMR" }).first();
  ok("target post has no preview yet", (await target.locator("[data-preview]").count()) === 0);
  await target.click();
  const url = new URL(designer.url());
  const id = url.searchParams.get("open");
  const f = fd({ contentId: id, kind: "design" });
  f.append("file", new Blob([PNG], { type: "image/png" }), "asmr-v1.png");
  const r = await act(browser, "designer", "src/app/actions/content.ts", "uploadContentAsset", [f]);
  ok("designer upload accepted", /"ok":true/.test(r.text), r.text.slice(0, 120));
  await designer.goto(`${B}/marketing/content?view=list`);
  const after = designer.locator("li button", { hasText: "Rempah scrub ASMR" }).first().locator("[data-preview] img");
  const src = await after.getAttribute("src");
  ok("uploaded design shows as preview", /^\/api\/files\/content\//.test(src ?? ""), src);
  const res = await fetch(`${B}${src}`, { headers: { cookie: `smt_session=${await cookie(browser, "sales")}` } });
  ok("signed-in user can load the file", res.status === 200 && res.headers.get("content-type") === "image/png");
  const anon = await fetch(`${B}${src}`, { redirect: "manual" });
  ok("signed-out request cannot load the file", anon.status !== 200, `(${anon.status})`);

  // Phones: agenda with thumbnails.
  const m = await page(browser, "marketing", 375);
  await m.goto(`${B}/marketing/content`);
  await m.waitForLoadState("networkidle");
  const agendaThumbs = await m.locator("ol li button [data-preview]").count();
  ok("375px agenda shows thumbnails", agendaThumbs >= 3, `(${agendaThumbs})`);
  const wide = await m.evaluate(() => document.documentElement.scrollWidth <= 380);
  ok("375px no horizontal scroll", wide);
  ok("no page errors", !p.errs.length && !m.errs.length && !designer.errs.length, [...p.errs, ...m.errs].join(" | "));

  await m.screenshot({ path: "/home/claude/shots/content-375.png", fullPage: false });
  await p.goto(`${B}/marketing/content`);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: "/home/claude/shots/content-month.png", fullPage: true });
  await p.goto(`${B}/marketing/content?view=week`);
  await p.waitForLoadState("networkidle");
  await p.screenshot({ path: "/home/claude/shots/content-week.png", fullPage: true });
  await browser.close();
  done();
})();
