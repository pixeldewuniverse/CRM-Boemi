import "server-only";
import { and, desc, eq, isNotNull, lt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { audit } from "@/lib/audit";
import { meetsOn } from "@/lib/meeting-options";
import { actionItemsWithStatus, nextMeetingCode } from "@/lib/meetings";
import { notify } from "@/lib/notifications";

const wibToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

/**
 * Daily (06:00 WIB): for every active template with a schedule that meets
 * today, open a draft MoM with the template's set-up, add the action items
 * still open from the previous meeting of the series to the agenda, and tell
 * the owner and attendees. Safe to run twice (one MoM per template per day).
 */
export async function meetingSeriesJob(today = wibToday()) {
  const db = getDb();
  const templates = await db.select().from(schema.meetingTemplates).where(and(eq(schema.meetingTemplates.active, true), isNotNull(schema.meetingTemplates.recurrence)));
  let created = 0;
  for (const t of templates) {
    if (!meetsOn(t, today) || t.lastCreatedOn === today) continue;
    // Open items from the last meeting of this series.
    const [prev] = await db
      .select({ id: schema.meetings.id, code: schema.meetings.code })
      .from(schema.meetings)
      .where(and(eq(schema.meetings.templateId, t.id), lt(schema.meetings.meetingAt, new Date(`${today}T00:00:00+07:00`))))
      .orderBy(desc(schema.meetings.meetingAt))
      .limit(1);
    const open = prev ? (await actionItemsWithStatus(prev.id)).filter((a) => !a.status.done) : [];
    const agenda = [
      t.agenda?.trim(),
      open.length ? `Open action items from ${prev!.code}:\n${open.map((a) => `- ${a.description} (${a.pic ?? "—"}${a.dueOn ? `, due ${a.dueOn}` : ""} · ${a.status.label})`).join("\n")}` : null,
    ]
      .filter(Boolean)
      .join("\n\n");

    const made = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.meetings)
        .values({
          code: await nextMeetingCode(tx),
          title: `${t.title} — ${dayLabel(today)}`,
          meetingAt: new Date(`${today}T${t.time}:00+07:00`),
          location: t.location,
          boardId: t.boardId,
          groupId: t.groupId,
          agenda: agenda || null,
          category: t.category,
          customerId: t.customerId,
          visibility: t.visibility,
          departmentId: t.departmentId,
          templateId: t.id,
          occurrenceOn: today,
          createdBy: t.ownerId,
          status: "draft",
        })
        .onConflictDoNothing()
        .returning({ id: schema.meetings.id, code: schema.meetings.code });
      if (!row) return null;
      const people = [...new Set([t.ownerId, ...t.attendeeIds])];
      await tx.insert(schema.meetingAttendees).values(people.map((userId) => ({ meetingId: row.id, userId }))).onConflictDoNothing();
      await tx.update(schema.meetingTemplates).set({ lastCreatedOn: today }).where(eq(schema.meetingTemplates.id, t.id));
      return row;
    });
    if (!made) continue;
    created++;
    await audit({ actorId: t.ownerId, action: "create", entity: "meeting", entityId: `${made.code} · ${t.title}`, changes: { from: `template ${t.name}`, occurrence: today } });
    await notify({
      userIds: [...new Set([t.ownerId, ...t.attendeeIds])],
      type: "meeting.scheduled",
      title: `Meeting today ${t.time}: ${t.title}`,
      body: open.length ? `${open.length} open action item${open.length === 1 ? "" : "s"} from last time on the agenda.` : (t.location ?? "Agenda in the draft MoM."),
      link: `/projects/meetings/${made.id}`,
    });
  }
  return { templates: templates.length, created };
}
