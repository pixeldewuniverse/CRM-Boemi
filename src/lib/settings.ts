import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";

/**
 * Typed settings kept in app_settings (key → JSON). Every key has defaults,
 * so the app works before anyone saves anything.
 */
const Numbering = {
  prefix: z.string().min(1).max(12).regex(/^[A-Za-z0-9-]+$/),
  /** Tokens: {PREFIX} {YYYY} {YY} {MM} {SEQ} */
  format: z.string().min(5).max(40).includes("{SEQ}"),
  seqDigits: z.coerce.number().int().min(2).max(6),
  reset: z.enum(["month", "year", "never"]),
};

export const SETTINGS = {
  company: z.object({
    name: z.string().min(1).max(120),
    address: z.string().max(300),
    phone: z.string().max(40),
    email: z.string().max(120),
    taxId: z.string().max(40),
    bank: z.string().max(200),
  }),
  quotation: z.object({
    ...Numbering,
    validDays: z.coerce.number().int().min(1).max(180),
    /** Max discount % a sales rep can give without a manager's approval. */
    salesDiscountLimit: z.coerce.number().min(0).max(100),
    terms: z.string().max(3000),
  }),
  order: z.object({
    ...Numbering,
    defaultDepositPct: z.coerce.number().int().min(0).max(100),
    terms: z.string().max(3000),
  }),
  /** Default win probability (%) per open deal stage — weighted pipeline & forecast. */
  pipeline: z.object({
    new: z.coerce.number().int().min(0).max(100),
    contacted: z.coerce.number().int().min(0).max(100),
    sampling: z.coerce.number().int().min(0).max(100),
    quotation: z.coerce.number().int().min(0).max(100),
    negotiation: z.coerce.number().int().min(0).max(100),
  }),
  /** Lead qualification: tier thresholds (score 0–100) and contact SLA in days per tier. */
  qualification: z.object({
    hotAt: z.coerce.number().int().min(1).max(100),
    warmAt: z.coerce.number().int().min(0).max(99),
    slaHot: z.coerce.number().int().min(1).max(30),
    slaWarm: z.coerce.number().int().min(1).max(30),
    slaCold: z.coerce.number().int().min(1).max(60),
  }),
  /** Tasks & Follow-up: which tasks need an approval before they count as done. */
  tasks: z.object({
    completionApproval: z.enum(["assigned", "all", "off"]),
  }),
  /** WhatsApp notifications (paid per message): which types, sent with which approved template. */
  whatsapp: z.object({
    notifyTypes: z.array(z.string().max(60)).max(50),
    template: z.string().regex(/^[a-z0-9_]{1,512}$/),
    language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/),
  }),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type Settings<K extends SettingKey> = z.infer<(typeof SETTINGS)[K]>;

export const DEFAULTS: { [K in SettingKey]: Settings<K> } = {
  company: {
    name: "BOEMI Botanicals",
    address: "Bali, Indonesia",
    phone: "",
    email: "",
    taxId: "",
    bank: "",
  },
  quotation: {
    prefix: "Q",
    format: "{PREFIX}-{YY}{MM}-{SEQ}",
    seqDigits: 3,
    reset: "month",
    validDays: 30,
    salesDiscountLimit: 10,
    terms:
      "Prices in Indonesian Rupiah. Delivery within Bali 3–5 working days after the deposit is received. This quotation is valid until the date shown.",
  },
  order: {
    prefix: "SO",
    format: "{PREFIX}-{YY}{MM}-{SEQ}",
    seqDigits: 3,
    reset: "month",
    defaultDepositPct: 50,
    terms: "Goods remain our property until paid in full. Please report any issue within 7 days of delivery.",
  },
  pipeline: { new: 10, contacted: 20, sampling: 35, quotation: 55, negotiation: 75 },
  qualification: { hotAt: 70, warmAt: 40, slaHot: 1, slaWarm: 3, slaCold: 7 },
  tasks: { completionApproval: "assigned" },
  whatsapp: { notifyTypes: [], template: "task_update", language: "en" },
};

/** `db` may be a transaction, so callers inside one don't need a second connection. */
export async function getSetting<K extends SettingKey>(key: K, db: Pick<ReturnType<typeof getDb>, "select"> = getDb()): Promise<Settings<K>> {
  const [row] = await db.select({ value: schema.appSettings.value }).from(schema.appSettings).where(eq(schema.appSettings.key, key));
  const merged = { ...DEFAULTS[key], ...(row?.value ?? {}) };
  const parsed = SETTINGS[key].safeParse(merged);
  return (parsed.success ? parsed.data : DEFAULTS[key]) as Settings<K>;
}
