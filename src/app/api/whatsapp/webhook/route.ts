import { timingSafeEqual } from "node:crypto";
import { waConfig, waHandleWebhook, waSignatureOk } from "@/lib/whatsapp";

const MAX_BODY = 512 * 1024;

/**
 * Meta webhook (WhatsApp Manager → Configuration → Webhook).
 * GET  verification: hub.mode=subscribe & hub.verify_token=WHATSAPP_VERIFY_TOKEN → echo hub.challenge.
 * POST messages + statuses, signed with X-Hub-Signature-256 (WHATSAPP_APP_SECRET). Unsigned or
 *      wrongly signed calls are refused; Meta retries anything that doesn't get a 200.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN ?? "";
  const given = url.searchParams.get("hub.verify_token") ?? "";
  const same = token.length > 0 && token.length === given.length && timingSafeEqual(Buffer.from(token), Buffer.from(given));
  if (url.searchParams.get("hub.mode") === "subscribe" && same) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return Response.json({ error: "Forbidden" }, { status: 403 });
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return Response.json({ error: "Payload too large" }, { status: 413 });
  // Mock driver on staging/tests may skip the signature only when no app secret is set at all.
  const mockUnsigned = waConfig().driver === "mock" && !process.env.WHATSAPP_APP_SECRET;
  if (!mockUnsigned && !waSignatureOk(raw, request.headers.get("x-hub-signature-256"))) {
    return Response.json({ error: "Invalid signature" }, { status: 401 });
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  try {
    const r = await waHandleWebhook(json);
    return Response.json({ ok: true, ...r });
  } catch (err) {
    console.error("whatsapp webhook failed", err);
    return Response.json({ error: "Could not store" }, { status: 500 });
  }
}
