import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/page/page-title";
import { DeleteTemplateButton, TemplateButton } from "@/components/meetings/template-form";
import { Empty, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { getCurrentUser } from "@/lib/auth";
import { MEETING_CATEGORY_LABEL, nextMeetingDays, scheduleLabel } from "@/lib/meeting-options";
import { meetingOptions, usableTemplates } from "@/lib/meetings";

export const metadata: Metadata = { title: "Meeting templates" };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

export default async function MeetingTemplatesPage() {
  const user = await getCurrentUser();
  const [o, templates] = await Promise.all([meetingOptions(user), usableTemplates(user)]);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const opt = { people: o.people.map((p) => ({ id: p.id, name: p.name })), departments: o.departments, accounts: o.accounts, boards: o.boards.map((b) => ({ id: b.id, name: b.name, groups: b.groups })) };
  const name = (id: string) => o.people.find((p) => p.id === id)?.name ?? "—";

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted">
        <Link href="/projects/meetings" className="hover:underline">
          Minutes of Meeting
        </Link>{" "}
        / Templates
      </p>
      <PageTitle title="Meeting templates" description="Reusable set-ups for meetings you hold often. Give one a schedule and a draft MoM opens on every meeting day at 06:00 WIB, with the open action items from last time." actions={<TemplateButton o={opt} />} />
      <Panel flush>
        {!templates.length ? (
          <Empty>No templates yet — create one, or use “Save as template” on a MoM.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {templates.map((t) => {
              const next = t.active ? nextMeetingDays(t, today, 3) : [];
              return (
                <li key={t.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 basis-72">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      {t.name}
                      <Pill>{MEETING_CATEGORY_LABEL[t.category as keyof typeof MEETING_CATEGORY_LABEL] ?? t.category}</Pill>
                      {t.recurrence && (t.active ? <Pill tone="info">↻ {scheduleLabel(t)}</Pill> : <Pill tone="warn">Paused</Pill>)}
                    </p>
                    <p className="text-xs text-muted">
                      “{t.title}” · {t.attendeeIds.length} attendee{t.attendeeIds.length === 1 ? "" : "s"}
                      {user.role === "admin" && ` · owner ${name(t.ownerId)}`}
                      {t.lastCreatedOn && ` · last opened ${day(t.lastCreatedOn)}`}
                    </p>
                    {next.length > 0 && <p className="text-xs text-muted">Next: {next.map(day).join(" · ")}</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Link href={`/projects/meetings/new?template=${t.id}`} className="btn px-2.5 py-1 text-[13px]">
                      Use now
                    </Link>
                    <TemplateButton
                      o={opt}
                      t={{ ...t, customerId: t.customerId, departmentId: t.departmentId, boardId: t.boardId, groupId: t.groupId, location: t.location, agenda: t.agenda, recurrence: t.recurrence, weekday: t.weekday, monthDay: t.monthDay, startsOn: t.startsOn }}
                    />
                    <DeleteTemplateButton id={t.id} name={t.name} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}
