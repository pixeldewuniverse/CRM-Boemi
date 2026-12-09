// Shared helpers for the end-to-end checks (plain Node + Playwright).
// Run against a server with the demo seed:  BASE_URL=http://127.0.0.1:3123 node tests/e2e/<file>.cjs
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { encodeReply } = require("next/dist/compiled/react-server-dom-webpack/client.node");

const B = process.env.BASE_URL ?? "http://127.0.0.1:3123";
const PASSWORD = process.env.SEED_PASSWORD ?? "demo-password-123";
let pass = 0;
let fail = 0;
const ok = (name, cond, extra = "") => {
  cond ? pass++ : fail++;
  console.log(cond ? "PASS" : "FAIL", name, extra);
};
const done = () => {
  console.log(`${pass}/${pass + fail} passed`);
  process.exitCode = fail ? 1 : 0;
};

const cookies = new Map();
/** Session cookie for a demo user (logs in once through the real form). */
async function cookie(browser, who) {
  if (cookies.has(who)) return cookies.get(who);
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.goto(`${B}/login`);
  await p.getByLabel("Email").fill(`${who}@example.test`);
  await p.getByLabel("Password").fill(PASSWORD);
  await p.getByRole("button", { name: /sign in/i }).click();
  await p.waitForURL(/\/(dashboard|change-password)/, { timeout: 20000 });
  const c = (await ctx.cookies()).find((x) => x.name === "smt_session");
  await ctx.close();
  cookies.set(who, c.value);
  return c.value;
}

async function page(browser, who, width = 1400) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  if (who) await ctx.addCookies([{ name: "smt_session", value: await cookie(browser, who), url: B }]);
  const p = await ctx.newPage();
  p.errs = [];
  p.on("pageerror", (e) => p.errs.push(e.message));
  return p;
}

const manifest = () => JSON.parse(fs.readFileSync(path.join(process.cwd(), ".next/server/server-reference-manifest.json"), "utf8")).node;
/** Call a Server Action directly, the way a hand-made request would (to prove the server refuses). */
async function act(browser, who, file, name, args) {
  const entry = Object.entries(manifest()).find(([, v]) => v.filename === file && v.exportedName === name);
  if (!entry) throw new Error(`action ${file}#${name} not found`);
  const body = await encodeReply(args);
  const res = await fetch(`${B}/dashboard`, {
    method: "POST",
    headers: { cookie: `smt_session=${await cookie(browser, who)}`, "Next-Action": entry[0], Origin: B, Accept: "text/x-component", ...(typeof body === "string" ? { "Content-Type": "text/plain;charset=UTF-8" } : {}) },
    body,
    redirect: "manual",
  });
  return { status: res.status, text: await res.text() };
}
const refused = (r) => r.status === 200 && /"ok":false/.test(r.text);
const fd = (o) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) (Array.isArray(v) ? v : [v]).forEach((x) => f.append(k, x));
  return f;
};

module.exports = { B, chromium, ok, done, page, act, refused, fd, cookie };
