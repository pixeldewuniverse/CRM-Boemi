import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import type { ReactNode } from "react";
import { deleteMeeting, templateFromMeeting } from "@/app/actions/meetings";
import { TextField } from "@/components/forms/fields";
import { MEETING_CATEGORY_LABEL } from "@/lib/meeting-options";
import { PageTitle } from "@/components/page/page-title";
import { FormDialog } from "@/components/forms/form-dialog";
import { Empty, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { actionItemsWithStatus, loadMeeting } from "@/lib/meetings";

export const metadata: Metadata = { title: "Minutes of Meeting" };

const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "—");
const PRIORITY: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };

/** Text with @mentions of known people highlighted. */
function Mentioned({ text, names }: { text: string; names: string[] }) {
  if (!names.length) return <>{text}</>;
  const esc = names.sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(@(?:${esc.join("|")}))`, "gi");
  const parts: ReactNode[] = text.split(re).map((p, i) => (i % 2 ? <span key={i} className="rounded bg-accent-soft px-1 font-semibold text-accent">{p}</span> : p));
  return <>{parts}</>;
}

export default async function MeetingPage({ params }: PageProps<"/projects/meetings/[id]">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const found = await loadMeeting(user, id);
  if (!found) notFound();
  const { meeting, board, canEdit } = found;
  const db = getDb();
  const [extra] = await db
    .select({ account: schema.customers.name, department: schema.departments.name, template: schema.meetingTemplates.name })
    .from(schema.meetings)
    .leftJoin(schema.customers, eq(schema.customers.id, schema.meetings.customerId))
    .leftJoin(schema.departments, eq(schema.departments.id, schema.meetings.departmentId))
    .leftJoin(schema.meetingTemplates, eq(schema.meetingTemplates.id, schema.meetings.templateId))
    .where(eq(schema.meetings.id, id));
  const [attendees, author, items, people] = await Promise.all([
    db.select({ id: schema.users.id, name: schema.users.name }).from(schema.meetingAttendees).innerJoin(schema.users, eq(schema.users.id, schema.meetingAttendees.userId)).where(eq(schema.meetingAttendees.meetingId, id)).orderBy(asc(schema.users.name)),
    meeting.createdBy ? db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, meeting.createdBy)) : Promise.resolve([]),
    actionItemsWithStatus(id),
    db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true)),
  ]);
  const names = [...people.map((p) => p.name), ...people.map((p) => p.name.split(/\s+/)[0])];
  const done = items.filter((i) => i.status.done).length;
  const canDelete = meeting.status === "draft" && (user.role === "admin" || meeting.createdBy === user.id);

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted">
        <Link href="/projects/meetings" className="hover:underline">
          Minutes of Meeting
        </Link>{" "}
        / {meeting.code}
      </p>
      <PageTitle
        title={meeting.title}
        description={`${meeting.code} · ${when(meeting.meetingAt)} WIB${meeting.location ? ` · ${meeting.location}` : ""}`}
        actions={
          <>
            {canEdit && (
              <Link href={`/projects/meetings/${id}/edit`} className={meeting.status === "draft" ? "btn btn-primary" : "btn"}>
                {meeting.status === "draft" ? "Edit & publish" : "Edit"}
              </Link>
            )}
            <Link href={`/print/meetings/${id}`} target="_blank" className="btn">
              Print / PDF
            </Link>
            <FormDialog trigger="Save as template" triggerClassName="btn" title="Save as template" description="Keeps the title, category, readers, board, attendees and agenda. Add a schedule on the Templates page if it repeats." action={templateFromMeeting} submitLabel="Save template">
              <input type="hidden" name="meetingId" value={id} />
              <TextField name="name" label="Template name" required defaultValue={meeting.title.replace(/ — .*$/, "")} />
            </FormDialog>
            {canDelete && (
              <FormDialog trigger="Delete" triggerClassName="btn text-bad" title={`Delete draft ${meeting.code}?`} description="The draft and its action items are removed. Nothing was sent yet." action={deleteMeeting} submitLabel="Delete" danger>
                <input type="hidden" name="id" value={id} />
              </FormDialog>
            )}
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {meeting.status === "draft" ? <Pill tone="warn">Draft — not sent yet</Pill> : <Pill tone="ok">Published</Pill>}
        <Pill tone={meeting.category === "client" ? "accent" : meeting.category === "vendor" ? "info" : "neutral"}>{MEETING_CATEGORY_LABEL[meeting.category as keyof typeof MEETING_CATEGORY_LABEL] ?? meeting.category}</Pill>
        {extra?.account && meeting.customerId && (
          <Link href={`/database/accounts/${meeting.customerId}`} className="font-semibold text-accent hover:underline">
            {extra.account} ↗
          </Link>
        )}
        <span className="text-muted">
          · Readable by {meeting.visibility === "everyone" ? "everyone at BOEMI" : meeting.visibility === "department" ? `the ${extra?.department ?? "selected"} department` : "attendees only"}
        </span>
        {extra?.template && <span className="text-muted">· ↻ from template “{extra.template}”</span>}
        {board ? (
          <Link href={`/projects/${board.id}`} className="font-semibold text-accent hover:underline">
            {board.code ? `${board.code} · ` : ""}
            {board.name} ↗
          </Link>
        ) : (
          <span className="text-muted">General meeting — action items go to Tasks &amp; Follow-up</span>
        )}
        {author[0] && <span className="text-muted">· recorded by {author[0].name}</span>}
      </div>

      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Summary">
            {meeting.summary ? (
              <p className="whitespace-pre-line break-words text-[14px] leading-relaxed">
                <Mentioned text={meeting.summary} names={names} />
              </p>
            ) : (
              <Empty>No summary yet.</Empty>
            )}
          </Panel>
          <Panel title="Decisions">
            {meeting.decisions ? (
              <ul className="list-disc space-y-1 pl-5 text-[14px]">
                {meeting.decisions
                  .split("\n")
                  .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
                  .filter(Boolean)
                  .map((l, i) => (
                    <li key={i} className="break-words">
                      <Mentioned text={l} names={names} />
                    </li>
                  ))}
              </ul>
            ) : (
              <Empty>No decisions recorded.</Empty>
            )}
          </Panel>
          <Panel title="Action items" description={items.length ? `${done} of ${items.length} done` : undefined} flush>
            {!items.length ? (
              <Empty>No action items.</Empty>
            ) : (
              <table className="w-full min-w-[640px] text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <th className="px-4 py-2 font-semibold">Task</th>
                    <th className="px-2 py-2 font-semibold">PIC</th>
                    <th className="px-2 py-2 font-semibold">Due</th>
                    <th className="px-2 py-2 font-semibold">Priority</th>
                    <th className="px-4 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {items.map((r) => (
                    <tr key={r.id} className={r.picId === user.id ? "bg-accent-soft/40" : ""}>
                      <td className="px-4 py-2 font-semibold">{r.description}</td>
                      <td className="px-2 py-2">{r.pic}</td>
                      <td className="px-2 py-2 tabular-nums">{day(r.dueOn)}</td>
                      <td className="px-2 py-2">{r.priority ? PRIORITY[r.priority] : "—"}</td>
                      <td className="px-4 py-2">
                        <span className="flex items-center gap-2">
                          <Pill tone={r.status.tone}>{r.status.label}</Pill>
                          {r.link && (
                            <Link href={r.link} className="text-xs font-semibold text-accent hover:underline">
                              {r.boardItemId ? "Open item" : "Open tasks"} ↗
                            </Link>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Attendees" description={`${attendees.length} from BOEMI`}>
            <ul className="flex flex-wrap gap-1.5">
              {attendees.map((a) => (
                <li key={a.id} className="rounded-full bg-surface-2 px-2.5 py-1 text-[13px]">
                  {a.name}
                </li>
              ))}
              {!attendees.length && <li className="text-[13px] text-muted">—</li>}
            </ul>
            {meeting.externalAttendees && (
              <>
                <h3 className="mt-3 text-xs font-semibold text-muted">Guests</h3>
                <p className="whitespace-pre-line text-[13px]">{meeting.externalAttendees}</p>
              </>
            )}
          </Panel>
          <Panel title="Agenda">{meeting.agenda ? <p className="whitespace-pre-line break-words text-[13px]">{meeting.agenda}</p> : <Empty>No agenda.</Empty>}</Panel>
        </div>
      </div>
    </div>
  );
}
