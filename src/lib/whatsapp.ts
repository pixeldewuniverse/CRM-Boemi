import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { normalizePhone } from "@/lib/phone";

/**
 * WhatsApp Business Platform — Meta Cloud API (official, no third-party BSP).
 *
 *   WHATSAPP_ENABLED          on = sending allowed (anything else: nothing is sent)
 *   WHATSAPP_DRIVER           cloud (Meta Cloud API) | mock (staging / tests: nothing leaves the server)
 *   WHATSAPP_API_VERSION      Graph API version, e.g. v27.0
 *   WHATSAPP_PHONE_NUMBER_ID  the business phone number's id (WhatsApp Manager → API setup)
 *   WHATSAPP_WABA_ID          WhatsApp Business Account id (templates)
 *   WHATSAPP_ACCESS_TOKEN     permanent System User token (Secret Manager)
 *   WHATSAPP_APP_SECRET       Meta app secret: checks the webhook signature (X-Hub-Signature-256)
 *   WHATSAPP_VERIFY_TOKEN     any random string; the same value goes in the Meta webhook setup
 *
 * Every send costs money at Meta's per-message rates, so sending stays off
 * until BOEMI switches it on. Receiving (webhook) works as soon as it is set up.
 */

export type WaConfig = ReturnType<typeof waConfig>;

export function waConfig() {
  const driver = process.env.WHATSAPP_DRIVER === "mock" ? "mock" : "cloud";
  return {
    enabled: process.env.WHATSAPP_ENABLED === "on",
    driver: driver as "cloud" | "mock",
    apiVersion: process.env.WHATSAPP_API_VERSION || "v27.0",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    wabaId: process.env.WHATSAPP_WABA_ID || "",
    hasToken: Boolean(process.env.WHATSAPP_ACCESS_TOKEN),
    hasAppSecret: Boolean(process.env.WHATSAPP_APP_SECRET),
    hasVerifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
  };
}

/** What is still missing before messages can be sent / received. */
export function waMissing(c = waConfig()) {
  if (c.driver === "mock") return [];
  const out: string[] = [];
  if (!c.phoneNumberId) out.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!c.wabaId) out.push("WHATSAPP_WABA_ID");
  if (!c.hasToken) out.push("WHATSAPP_ACCESS_TOKEN");
  if (!c.hasAppSecret) out.push("WHATSAPP_APP_SECRET");
  if (!c.hasVerifyToken) out.push("WHATSAPP_VERIFY_TOKEN");
  return out;
}

const graph = (path: string) => `https://graph.facebook.com/${waConfig().apiVersion}/${path}`;

async function call<T>(path: string, init: RequestInit = {}): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(graph(path), {
      ...init,
      headers: { Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN ?? ""}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
    if (!res.ok) return { ok: false, error: data.error?.message ? `${data.error.message}${data.error.code ? ` (code ${data.error.code})` : ""}` : `HTTP ${res.status}` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Network error" };
  }
}

export type PhoneInfo = { display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string; name_status?: string };

/** "Test connection": the phone number as Meta sees it. */
export async function waPhoneInfo() {
  const c = waConfig();
  if (c.driver === "mock") return { ok: true as const, data: { display_phone_number: "+62 811-0000-0000 (mock)", verified_name: "BOEMI Botanicals (mock)", quality_rating: "GREEN" } as PhoneInfo };
  if (waMissing(c).length) return { ok: false as const, error: `Not configured: ${waMissing(c).join(", ")}` };
  return call<PhoneInfo>(`${c.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`);
}

export type Template = { name: string; language: string; status: string; category: string; body: string };

/** Message templates approved in WhatsApp Manager (only templates can start a conversation). */
export async function waTemplates() {
  const c = waConfig();
  if (c.driver === "mock") {
    return {
      ok: true as const,
      data: [
        { name: "hello_world", language: "en_US", status: "APPROVED", category: "UTILITY", body: "Hello World" },
        { name: "task_update", language: "en", status: "APPROVED", category: "UTILITY", body: "{{1}} — {{2}}" },
      ] as Template[],
    };
  }
  if (waMissing(c).length) return { ok: false as const, error: `Not configured: ${waMissing(c).join(", ")}` };
  const r = await call<{ data: { name: string; language: string; status: string; category: string; components?: { type: string; text?: string }[] }[] }>(
    `${c.wabaId}/message_templates?fields=name,language,status,category,components&limit=100`,
  );
  if (!r.ok) return r;
  return { ok: true as const, data: r.data.data.map((t) => ({ name: t.name, language: t.language, status: t.status, category: t.category, body: t.components?.find((x) => x.type === "BODY")?.text ?? "" })) };
}

/** Who is this number in the tools? (lead first, then account). */
async function matchPhone(e164: string) {
  const db = getDb();
  const [lead] = await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.phoneE164, e164)).orderBy(desc(schema.leads.createdAt)).limit(1);
  const [cust] = await db.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.phoneE164, e164)).limit(1);
  return { leadId: lead?.id ?? null, customerId: cust?.id ?? null };
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

/**
 * Send an approved template (the only message type allowed outside the
 * 24-hour customer service window). Logged in whatsapp_messages either way.
 */
export async function waSendTemplate(input: { to: string; template: string; language: string; params?: string[]; sentBy?: string | null }): Promise<SendResult> {
  const c = waConfig();
  if (!c.enabled) return { ok: false, error: "WhatsApp sending is off (WHATSAPP_ENABLED is not on)." };
  const to = normalizePhone(input.to);
  if (!to) return { ok: false, error: "Enter a valid phone number." };
  if (c.driver === "cloud" && waMissing(c).length) return { ok: false, error: `Not configured: ${waMissing(c).join(", ")}` };
  const body = {
    messaging_product: "whatsapp",
    to: to.replace(/^\+/, ""),
    type: "template",
    template: {
      name: input.template,
      language: { code: input.language },
      ...(input.params?.length ? { components: [{ type: "body", parameters: input.params.map((t) => ({ type: "text", text: t.slice(0, 1000) })) }] } : {}),
    },
  };
  const r =
    c.driver === "mock"
      ? ({ ok: true, data: { messages: [{ id: `wamid.mock.${Date.now()}.${Math.random().toString(36).slice(2, 8)}` }] } } as const)
      : await call<{ messages?: { id: string }[] }>(`${c.phoneNumberId}/messages`, { method: "POST", body: JSON.stringify(body) });
  const match = await matchPhone(to);
  const [row] = await getDb()
    .insert(schema.whatsappMessages)
    .values({
      direction: "out",
      waMessageId: r.ok ? (r.data.messages?.[0]?.id ?? null) : null,
      customerPhone: to,
      type: "template",
      templateName: input.template,
      body: input.params?.join(" · ") || null,
      status: r.ok ? "accepted" : "failed",
      error: r.ok ? null : r.error,
      sentBy: input.sentBy ?? null,
      payload: body,
      ...match,
    })
    .returning({ id: schema.whatsappMessages.id });
  return r.ok ? { ok: true, id: row.id } : { ok: false, error: r.error };
}

/** X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(app secret, raw body). */
export function waSignatureOk(raw: string, header: string | null) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(raw, "utf8").digest("hex"));
  const got = Buffer.from(header.slice(7));
  return expected.length === got.length && timingSafeEqual(expected, got);
}

type WebhookValue = {
  contacts?: { profile?: { name?: string }; wa_id?: string }[];
  messages?: { id: string; from: string; type: string; text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; image?: { caption?: string }; document?: { filename?: string; caption?: string } }[];
  statuses?: { id: string; status: string; recipient_id?: string; errors?: { title?: string; message?: string; code?: number }[] }[];
};

const RANK: Record<string, number> = { accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

/** Store incoming messages and delivery statuses from one webhook call. Returns counts. */
export async function waHandleWebhook(payload: unknown) {
  const db = getDb();
  let received = 0;
  let statuses = 0;
  const p = payload as { object?: string; entry?: { changes?: { field?: string; value?: WebhookValue }[] }[] };
  if (p?.object !== "whatsapp_business_account") return { received, statuses };
  for (const e of p.entry ?? []) {
    for (const ch of e.changes ?? []) {
      const v = ch.value;
      if (!v) continue;
      for (const m of v.messages ?? []) {
        const phone = normalizePhone(`+${m.from}`) ?? `+${m.from}`;
        const name = v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name ?? null;
        const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m.image?.caption ?? m.document?.caption ?? m.document?.filename ?? null;
        const match = await matchPhone(phone);
        const ins = await db
          .insert(schema.whatsappMessages)
          .values({ direction: "in", waMessageId: m.id, customerPhone: phone, contactName: name, type: m.type, body: text, status: "received", payload: m, ...match })
          .onConflictDoNothing({ target: schema.whatsappMessages.waMessageId })
          .returning({ id: schema.whatsappMessages.id });
        received += ins.length;
      }
      for (const s of v.statuses ?? []) {
        const [row] = await db.select({ id: schema.whatsappMessages.id, status: schema.whatsappMessages.status }).from(schema.whatsappMessages).where(eq(schema.whatsappMessages.waMessageId, s.id));
        // Statuses can arrive out of order: never step back (read → delivered), failed always wins.
        if (!row || (RANK[s.status] ?? -1) <= (RANK[row.status] ?? -1)) continue;
        const err = s.errors?.[0];
        await db
          .update(schema.whatsappMessages)
          .set({ status: s.status, error: err ? `${err.title ?? err.message ?? "Error"}${err.code ? ` (code ${err.code})` : ""}` : null })
          .where(eq(schema.whatsappMessages.id, row.id));
        statuses++;
      }
    }
  }
  return { received, statuses };
}

export async function waRecent(limit = 25) {
  const db = getDb();
  return db
    .select({
      id: schema.whatsappMessages.id,
      direction: schema.whatsappMessages.direction,
      phone: schema.whatsappMessages.customerPhone,
      name: schema.whatsappMessages.contactName,
      type: schema.whatsappMessages.type,
      body: schema.whatsappMessages.body,
      template: schema.whatsappMessages.templateName,
      status: schema.whatsappMessages.status,
      error: schema.whatsappMessages.error,
      at: schema.whatsappMessages.createdAt,
      lead: schema.leads.company,
      account: schema.customers.name,
    })
    .from(schema.whatsappMessages)
    .leftJoin(schema.leads, eq(schema.leads.id, schema.whatsappMessages.leadId))
    .leftJoin(schema.customers, eq(schema.customers.id, schema.whatsappMessages.customerId))
    .orderBy(desc(schema.whatsappMessages.createdAt))
    .limit(limit);
}

export async function waCounts() {
  const [row] = await getDb()
    .select({
      inbound: sql<number>`count(*) filter (where ${schema.whatsappMessages.direction} = 'in')::int`,
      outbound: sql<number>`count(*) filter (where ${schema.whatsappMessages.direction} = 'out')::int`,
      failed: sql<number>`count(*) filter (where ${schema.whatsappMessages.status} = 'failed')::int`,
    })
    .from(schema.whatsappMessages)
    .where(and(sql`${schema.whatsappMessages.createdAt} > now() - interval '30 days'`));
  return row ?? { inbound: 0, outbound: 0, failed: 0 };
}
