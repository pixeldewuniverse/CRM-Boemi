import type { Metadata } from "next";
import { connection } from "next/server";
import { saveWhatsappNotifications, sendWhatsappTest } from "@/app/actions/whatsapp";
import { InlineForm } from "@/components/forms/form-dialog";
import { FormNote, TextField } from "@/components/forms/fields";
import { guard } from "@/components/page/guard";
import { PageHeader } from "@/components/page/page-header";
import { Empty, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { fdatetime } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { NOTIFICATION_TYPES } from "@/lib/notifications";
import { getSetting } from "@/lib/settings";
import { waConfig, waCounts, waMissing, waPhoneInfo, waRecent, waTemplates } from "@/lib/whatsapp";

export const metadata: Metadata = { title: "WhatsApp" };
const HREF = "/settings/whatsapp";
const STATUS_TONE: Record<string, Tone> = { accepted: "info", sent: "info", delivered: "ok", read: "ok", failed: "bad", received: "accent" };

export default async function WhatsappSettingsPage() {
  const { denied } = await guard(HREF);
  if (denied) return denied;
  await connection();
  const c = waConfig();
  const missing = waMissing(c);
  const ready = missing.length === 0;
  const [phone, templates, recent, counts, wa] = await Promise.all([ready ? waPhoneInfo() : null, ready ? waTemplates() : null, waRecent(25), waCounts(), getSetting("whatsapp")]);
  const appUrl = (process.env.APP_URL ?? "").replace(/\/$/, "");
  const rows: [string, React.ReactNode][] = [
    ["Driver", c.driver === "mock" ? <Pill tone="warn">mock — nothing leaves the server</Pill> : <Pill tone="info">Meta Cloud API · {c.apiVersion}</Pill>],
    ["Sending", c.enabled ? <Pill tone="ok">On — messages are sent (paid per message)</Pill> : <Pill>Off — WHATSAPP_ENABLED is not on</Pill>],
    ["Configuration", ready ? <Pill tone="ok">Complete</Pill> : <Pill tone="warn">Missing: {missing.join(", ")}</Pill>],
    ["Connection", !phone ? <span className="text-muted">—</span> : phone.ok ? <Pill tone="ok">Connected</Pill> : <Pill tone="bad">{phone.error}</Pill>],
    ["Phone number", phone?.ok ? `${phone.data.display_phone_number ?? "—"} · ${phone.data.verified_name ?? "—"}` : "—"],
    ["Quality rating", phone?.ok ? (phone.data.quality_rating ?? "—") : "—"],
    ["Webhook URL", <code key="w" className="break-all text-xs">{appUrl || "https://<APP_URL>"}/api/whatsapp/webhook</code>],
    ["Last 30 days", `${counts.inbound} in · ${counts.outbound} out · ${counts.failed} failed`],
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader href={HREF} />
      <Panel title="Status" description="WhatsApp Business Platform through Meta's own Cloud API (no third-party provider). Secrets live in the environment / Secret Manager, never in the database.">
        <dl className="grid gap-x-4 gap-y-2 text-[13px] sm:grid-cols-[11rem_1fr]">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="min-w-0">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Send a test message" description="Sends an approved template to one number (one paid message). Only templates can start a conversation.">
          <InlineForm action={sendWhatsappTest} submitLabel="Send test">
            <TextField name="to" label="To (phone)" required placeholder="+62 812…" inputMode="tel" />
            <TextField name="template" label="Template" required defaultValue="hello_world" />
            <TextField name="language" label="Language" required defaultValue="en_US" />
            <FormNote>{c.enabled ? "Sending is on." : "Sending is off — the test will be refused until WHATSAPP_ENABLED=on."}</FormNote>
          </InlineForm>
        </Panel>
        <Panel title="Templates" description="Approved in WhatsApp Manager. Create or edit them there; they show up here.">
          {!templates ? (
            <Empty>Available once the configuration is complete.</Empty>
          ) : !templates.ok ? (
            <p className="text-[13px] text-bad">{templates.error}</p>
          ) : !templates.data.length ? (
            <Empty>No templates yet.</Empty>
          ) : (
            <ul className="divide-y divide-line text-[13px]">
              {templates.data.map((t) => (
                <li key={`${t.name}-${t.language}`} className="flex flex-wrap items-center gap-2 py-2">
                  <code className="font-semibold">{t.name}</code>
                  <span className="text-muted">{t.language}</span>
                  <Pill tone={t.status === "APPROVED" ? "ok" : t.status === "REJECTED" ? "bad" : "warn"}>{t.status}</Pill>
                  <span className="text-xs text-muted">{t.category}</span>
                  {t.body && <p className="w-full truncate text-xs text-muted">{t.body}</p>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Notifications by WhatsApp" description="Off for every type unless ticked. Each message is a paid utility template, sent to the user's phone in their profile — in-app, email and push keep working as before.">
        <InlineForm action={saveWhatsappNotifications} submitLabel="Save">
          <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
            <legend className="mb-1 text-[13px] font-semibold">Also send by WhatsApp</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {Object.entries(NOTIFICATION_TYPES).map(([k, v]) => (
                <label key={k} className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" name="notifyTypes" value={k} defaultChecked={wa.notifyTypes.includes(k)} className="size-4 accent-[var(--accent)]" />
                  {v.label}
                </label>
              ))}
            </div>
          </fieldset>
          <TextField name="template" label="Template" required defaultValue={wa.template} hint="Approved utility template with two body variables: {{1}} title, {{2}} details." />
          <TextField name="language" label="Language" required defaultValue={wa.language} />
        </InlineForm>
      </Panel>

      <Panel title="Recent messages" description="Last 25, in and out. Incoming messages are matched to a lead or account by phone number — the base for the shared inbox in a later phase." flush>
        {!recent.length ? (
          <Empty>No messages yet.</Empty>
        ) : (
          <ul className="divide-y divide-line text-[13px]">
            {recent.map((m) => (
              <li key={m.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-2.5">
                <span className={`w-8 flex-none text-xs font-bold ${m.direction === "in" ? "text-accent" : "text-muted"}`}>{m.direction === "in" ? "IN" : "OUT"}</span>
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-semibold">{m.name ?? m.phone}</span> {m.name && <span className="text-muted">{m.phone}</span>}
                    {(m.lead || m.account) && <span className="text-muted"> · {m.lead ? `Lead: ${m.lead}` : `Account: ${m.account}`}</span>}
                  </p>
                  <p className="break-words text-muted">{m.template ? `Template ${m.template}${m.body ? ` · ${m.body}` : ""}` : (m.body ?? `(${m.type})`)}</p>
                  {m.error && <p className="text-xs text-bad">{m.error}</p>}
                </div>
                <Pill tone={STATUS_TONE[m.status] ?? "neutral"}>{m.status}</Pill>
                <span className="text-xs text-muted">{fdatetime(m.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
