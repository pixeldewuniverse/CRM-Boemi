// Every menu page for every demo role: renders without a crash or console page error.
const fs = require("fs");
const { B, chromium, ok, done, page } = require("./helpers.cjs");
const hrefs = [...new Set([...fs.readFileSync("src/lib/nav.ts", "utf8").matchAll(/href: "(\/[^"]+)"/g)].map((m) => m[1]))];
const ROLES = ["admin", "owner", "manager", "finance", "pm", "sales", "marketing", "designer", "staff"];

(async () => {
  const b = await chromium.launch();
  for (const who of ROLES) {
    const p = await page(b, who);
    let bad = [];
    for (const h of hrefs) {
      const res = await p.goto(B + h, { waitUntil: "domcontentloaded" }).catch((e) => ({ status: () => 0, e }));
      await p.waitForLoadState("networkidle").catch(() => {});
      const text = await p.locator("body").innerText().catch(() => "");
      if (!res || res.status() >= 500 || /Application error|Unhandled Runtime Error|Something went wrong/i.test(text)) bad.push(`${h} (${res?.status?.()})`);
    }
    ok(`${who}: ${hrefs.length} menu pages render`, !bad.length && !p.errs.length, [...bad, ...p.errs].slice(0, 5).join(" | "));
    await p.context().close();
  }
  await b.close();
  done();
})();
