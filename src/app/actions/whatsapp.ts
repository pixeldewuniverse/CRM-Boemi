"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audit } from "@/lib/audit";
import { verifyUser } from "@/lib/auth";
import { fieldErrors, formObject, type FormState } from "@/lib/forms";
import { NOTIFICATION_TYPES } from "@/lib/notifications";
import { getSetting } from "@/lib/settings";
import { waSendTemplate } from "@/lib/whatsapp";

const TestSend = z.object({
  to: z.string("Enter a phone number.").min(8, "Enter a phone number.").max(30),
  template: z.string().regex(/^[a-z0-9_]{1,512}$/, "Template names are lowercase with underscores."),
  language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "e.g. en or en_US"),
});

/** Super Admin: send an approved template to check the setup (costs one message at Meta's rates). */
export async function sendWhatsappTest(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  if (user.role !== "admin") return { ok: false, error: "Only a Super Admin can send test messages." };
  const p = TestSend.safeParse(formObject(fd));
  if (!p.success) return fieldErrors(p.error);
  const r = await waSendTemplate({ ...p.data, sentBy: user.id });
  await audit({ actorId: user.id, action: "create", entity: "whatsapp_test", entityId: p.data.to, changes: { template: p.data.template, result: r.ok ? "accepted" : r.error } });
  refresh();
  return r.ok ? { ok: true, message: "Accepted by WhatsApp — see the delivery status below." } : { ok: false, error: r.error };
}

const Notify = z.object({
  notifyTypes: z.array(z.enum(Object.keys(NOTIFICATION_TYPES) as [string, ...string[]])).max(50),
  template: z.string().regex(/^[a-z0-9_]{1,512}$/, "Template names are lowercase with underscores."),
  language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/, "e.g. en or en_US"),
});

/** Which notifications also go out by WhatsApp (each one is a paid template message). */
export async function saveWhatsappNotifications(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  if (user.role !== "admin") return { ok: false, error: "Only a Super Admin can change this." };
  const p = Notify.safeParse({ ...formObject(fd), notifyTypes: fd.getAll("notifyTypes").map(String) });
  if (!p.success) return fieldErrors(p.error);
  const before = await getSetting("whatsapp");
  await getDb()
    .insert(schema.appSettings)
    .values({ key: "whatsapp", value: p.data, updatedBy: user.id })
    .onConflictDoUpdate({ target: schema.appSettings.key, set: { value: p.data, updatedBy: user.id, updatedAt: new Date() } });
  await audit({ actorId: user.id, action: "update", entity: "settings", entityId: "whatsapp", changes: { notifyTypes: [before.notifyTypes, p.data.notifyTypes], template: [before.template, p.data.template] } });
  refresh();
  return { ok: true, message: p.data.notifyTypes.length ? `Saved — ${p.data.notifyTypes.length} notification type(s) also go by WhatsApp when sending is on.` : "Saved — no notifications go by WhatsApp." };
}
