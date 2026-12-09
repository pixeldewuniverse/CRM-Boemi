"use server";

import { and, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { audit } from "@/lib/audit";
import { verifyUser } from "@/lib/auth";
import { boardsForMeetings, findMentions, loadMeeting, materializeActionItems, MEETING_PRIORITIES, nextMeetingCode } from "@/lib/meetings";
import { fieldErrors, formObject, type FormState } from "@/lib/forms";
import { customerScope } from "@/lib/customers";
import { MEETING_CATEGORIES, MEETING_VISIBILITY, RECURRENCES } from "@/lib/meeting-options";
import { notify } from "@/lib/notifications";

const Item = z.object({
  id: z.uuid().optional(),
  description: z.string().trim().min(2, "Describe the task.").max(500),
  picId: z.uuid("Pick a PIC."),
  dueOn: z.iso.date().optional(),
  priority: z.enum(MEETING_PRIORITIES).optional(),
});

const Meeting = z.object({
  id: z.uuid().optional(),
  title: z.string("Enter a title.").min(3, "At least 3 characters.").max(200),
  date: z.iso.date("Pick a date."),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM."),
  location: z.string().max(300).optional(),
  boardId: z.uuid().optional(),
  groupId: z.uuid().optional(),
  attendees: z.array(z.uuid()).max(100),
  externalAttendees: z.string().max(1000).optional(),
  agenda: z.string().max(5000).optional(),
  summary: z.string().max(20000).optional(),
  decisions: z.string().max(10000).optional(),
  items: z.array(Item).max(100),
  intent: z.enum(["draft", "publish", "save"]).default("save"),
  category: z.enum(MEETING_CATEGORIES).default("internal"),
  customerId: z.uuid().optional(),
  visibility: z.enum(MEETING_VISIBILITY).default("attendees"),
  departmentId: z.uuid().optional(),
  templateId: z.uuid().optional(),
});

const link = (id: string) => `/projects/meetings/${id}`;

/**
 * Create or edit a MoM. "Publish" (or saving a published MoM) turns every
 * action item that has no board item / task yet into one, and tells the PICs.
 */
export async function saveMeeting(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  let items: unknown = [];
  try {
    items = JSON.parse(String(fd.get("items") ?? "[]"));
  } catch {
    return { ok: false, error: "Invalid action items." };
  }
  const raw = formObject(fd);
  const parsed = Meeting.safeParse({ ...raw, attendees: fd.getAll("attendees").map(String), items });
  if (!parsed.success) {
    const fe = fieldErrors(parsed.error);
    // Action-item errors come back as items.N.field → one readable message.
    const itemIssue = parsed.error.issues.find((i) => i.path[0] === "items");
    if (itemIssue) return { ok: false, error: `Action item ${Number(itemIssue.path[1]) + 1}: ${itemIssue.message}`, fieldErrors: fe.fieldErrors };
    return fe;
  }
  const v = parsed.data;
  const db = getDb();

  // Existing MoM: rights + what was there.
  const before = v.id ? await loadMeeting(user, v.id) : null;
  if (v.id && !before) return { ok: false, error: "Meeting not found." };
  if (before && !before.canEdit) return { ok: false, error: "Only the author and the board's editors can change this MoM." };
  const published = before?.meeting.status === "published" || v.intent === "publish";
  // Rows already on a board / in a task list are checked when they were made, not again.
  const lockedIds = new Set(
    v.id
      ? (await db.select({ id: schema.meetingActionItems.id, b: schema.meetingActionItems.boardItemId, t: schema.meetingActionItems.taskId }).from(schema.meetingActionItems).where(eq(schema.meetingActionItems.meetingId, v.id)))
          .filter((r) => r.b || r.t)
          .map((r) => r.id)
      : [],
  );
  const freshItems = v.items.filter((i) => !i.id || !lockedIds.has(i.id));

  // Board: the user must be a full editor of it; the PICs must be people who can be on its items.
  let groupId: string | null = null;
  if (v.boardId) {
    const boards = await boardsForMeetings(user);
    const b = boards.find((x) => x.id === v.boardId);
    const keep = before?.meeting.boardId === v.boardId; // a board already linked stays linkable for its author
    if (!b && !keep) return { ok: false, error: "Please check the highlighted fields.", fieldErrors: { boardId: "You can only file a MoM on boards you can edit." } };
    if (b) {
      groupId = v.groupId && b.groups.some((g) => g.id === v.groupId) ? v.groupId : null;
      const outsider = freshItems.find((i) => !b.people.includes(i.picId));
      if (outsider) {
        const [u] = await db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, outsider.picId));
        return { ok: false, error: `${u?.name ?? "That PIC"} isn't on this board — add them as a member first, or pick another PIC.` };
      }
    }
  } else {
    // General MoM: tasks may only go to people who were in the meeting (or the author).
    const allowed = new Set([...v.attendees, user.id]);
    const outsider = freshItems.find((i) => !allowed.has(i.picId));
    if (outsider) return { ok: false, error: "A PIC must be one of the attendees. Add them to Attendees first." };
  }
  if (before?.meeting.boardId && before.meeting.status === "published" && before.meeting.boardId !== (v.boardId ?? null)) {
    return { ok: false, error: "The board of a published MoM can't be changed." };
  }
  if (v.intent === "publish" && !v.summary && !v.decisions) return { ok: false, error: "Please check the highlighted fields.", fieldErrors: { summary: "Write the summary or the decisions before publishing." } };

  // Who can read / client account / template.
  if (v.visibility === "department" && !v.departmentId) return { ok: false, error: "Please check the highlighted fields.", fieldErrors: { departmentId: "Pick the department that can read it." } };
  if (v.departmentId && !(await db.select({ id: schema.departments.id }).from(schema.departments).where(eq(schema.departments.id, v.departmentId))).length) return { ok: false, error: "Unknown department." };
  if (v.customerId && before?.meeting.customerId !== v.customerId) {
    const [c] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.id, v.customerId), customerScope(user)));
    if (!c) return { ok: false, error: "Please check the highlighted fields.", fieldErrors: { customerId: "Choose one of your accounts." } };
  }
  if (v.templateId && before?.meeting.templateId !== v.templateId) {
    const [t] = await db.select({ owner: schema.meetingTemplates.ownerId }).from(schema.meetingTemplates).where(eq(schema.meetingTemplates.id, v.templateId));
    if (!t || (t.owner !== user.id && user.role !== "admin")) return { ok: false, error: "Template not found." };
  }

  const people = await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(eq(schema.users.active, true));
  const okIds = new Set(people.map((p) => p.id));
  if (v.attendees.some((a) => !okIds.has(a)) || freshItems.some((i) => !okIds.has(i.picId))) return { ok: false, error: "Pick active users only." };

  const values = {
    title: v.title,
    meetingAt: new Date(`${v.date}T${v.time}:00+07:00`),
    location: v.location ?? null,
    boardId: v.boardId ?? null,
    groupId,
    externalAttendees: v.externalAttendees ?? null,
    agenda: v.agenda ?? null,
    summary: v.summary ?? null,
    decisions: v.decisions ?? null,
    category: v.category,
    customerId: v.customerId ?? null,
    visibility: v.visibility,
    departmentId: v.visibility === "department" ? (v.departmentId ?? null) : null,
    templateId: v.templateId ?? before?.meeting.templateId ?? null,
  };

  const result = await db.transaction(async (tx) => {
    let id = v.id;
    let code = before?.meeting.code ?? null;
    if (!id) {
      code = await nextMeetingCode(tx);
      const [row] = await tx.insert(schema.meetings).values({ ...values, code, createdBy: user.id }).returning({ id: schema.meetings.id });
      id = row.id;
    } else {
      await tx.update(schema.meetings).set(values).where(eq(schema.meetings.id, id));
    }
    // Attendees: replace.
    await tx.delete(schema.meetingAttendees).where(eq(schema.meetingAttendees.meetingId, id));
    if (v.attendees.length) await tx.insert(schema.meetingAttendees).values([...new Set(v.attendees)].map((userId) => ({ meetingId: id!, userId })));

    // Action items: items already turned into a board item / task are kept as they are
    // (they live on the board now); the rest are replaced by what the form sent.
    const existing = await tx.select().from(schema.meetingActionItems).where(eq(schema.meetingActionItems.meetingId, id));
    const locked = existing.filter((e) => e.boardItemId || e.taskId);
    const keepIds = v.items.map((i) => i.id).filter((x): x is string => Boolean(x));
    const removable = existing.filter((e) => !e.boardItemId && !e.taskId).map((e) => e.id);
    if (removable.length) await tx.delete(schema.meetingActionItems).where(and(eq(schema.meetingActionItems.meetingId, id), inArray(schema.meetingActionItems.id, removable)));
    // Removing an item that is already on a board only unlinks it from the MoM; the board item stays.
    const dropLocked = locked.filter((l) => !keepIds.includes(l.id)).map((l) => l.id);
    if (dropLocked.length) await tx.delete(schema.meetingActionItems).where(and(eq(schema.meetingActionItems.meetingId, id), inArray(schema.meetingActionItems.id, dropLocked)));
    const fresh = v.items.filter((i) => !i.id || !locked.some((l) => l.id === i.id));
    if (fresh.length) {
      await tx.insert(schema.meetingActionItems).values(
        fresh.map((i) => ({ meetingId: id!, position: v.items.indexOf(i), description: i.description, picId: i.picId, dueOn: i.dueOn ?? null, priority: i.priority ?? null })),
      );
    }
    for (const l of locked.filter((l) => keepIds.includes(l.id))) {
      const idx = v.items.findIndex((i) => i.id === l.id);
      await tx.update(schema.meetingActionItems).set({ position: idx }).where(eq(schema.meetingActionItems.id, l.id));
    }

    let created: Awaited<ReturnType<typeof materializeActionItems>> = [];
    if (published) {
      if (before?.meeting.status !== "published") await tx.update(schema.meetings).set({ status: "published", publishedAt: new Date() }).where(eq(schema.meetings.id, id));
      const [m] = await tx.select().from(schema.meetings).where(eq(schema.meetings.id, id));
      created = await materializeActionItems(tx, m, user.id);
    }
    return { id, code, created, unlinked: dropLocked.length };
  });

  await audit({
    actorId: user.id,
    action: v.id ? "update" : "create",
    entity: "meeting",
    entityId: `${result.code} · ${v.title}`,
    changes: { status: published ? "published" : "draft", actionItems: v.items.length, ...(result.created.length ? { created: result.created.length } : {}), ...(result.unlinked ? { unlinked: result.unlinked } : {}) },
  });

  // Notifications.
  const justPublished = v.intent === "publish" && before?.meeting.status !== "published";
  if (justPublished) {
    const others = [...new Set(v.attendees)].filter((a) => a !== user.id);
    if (others.length) await notify({ userIds: others, type: "meeting.published", title: `MoM: ${v.title}`, body: `${result.code} · by ${user.name}`, link: link(result.id) });
  }
  for (const c of result.created) {
    if (c.picId === user.id) continue;
    await notify({ userIds: [c.picId], type: "meeting.action", title: `Action item for you: ${c.description.slice(0, 80)}`, body: `${result.code} · ${v.title}${c.dueOn ? ` · due ${c.dueOn}` : ""}`, link: c.link });
  }
  if (published) {
    const text = `${v.summary ?? ""}\n${v.decisions ?? ""}`;
    const was = before ? `${before.meeting.summary ?? ""}\n${before.meeting.decisions ?? ""}` : "";
    const wasMentioned = before?.meeting.status === "published" ? new Set(findMentions(was, people)) : new Set<string>();
    const tagged = findMentions(text, people).filter((p) => p !== user.id && !wasMentioned.has(p));
    if (tagged.length) await notify({ userIds: tagged, type: "meeting.mention", title: `${user.name} mentioned you in a MoM`, body: `${result.code} · ${v.title}`, link: link(result.id) });
  }

  refresh();
  if (!v.id) redirect(link(result.id));
  return { ok: true, message: justPublished ? `Published — ${result.created.length} action item${result.created.length === 1 ? "" : "s"} created.` : result.created.length ? `Saved — ${result.created.length} new action item${result.created.length === 1 ? "" : "s"} created.` : "Saved." };
}

/** Delete a draft MoM (author or Super Admin). Published minutes are kept for the record. */
export async function deleteMeeting(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return { ok: false, error: "Invalid request." };
  const found = await loadMeeting(user, id.data);
  if (!found) return { ok: false, error: "Meeting not found." };
  if (found.meeting.status !== "draft") return { ok: false, error: "Published minutes are kept for the record." };
  if (!(user.role === "admin" || found.meeting.createdBy === user.id)) return { ok: false, error: "Only the author can delete this draft." };
  await getDb().delete(schema.meetings).where(eq(schema.meetings.id, id.data));
  await audit({ actorId: user.id, action: "delete", entity: "meeting", entityId: `${found.meeting.code} · ${found.meeting.title}` });
  redirect("/projects/meetings");
}


/* ───────────── Templates & recurring meetings ───────────── */

const Template = z.object({
  id: z.uuid().optional(),
  name: z.string("Name the template.").min(3, "At least 3 characters.").max(120),
  title: z.string("Enter the meeting title.").min(3, "At least 3 characters.").max(200),
  category: z.enum(MEETING_CATEGORIES).default("internal"),
  customerId: z.uuid().optional(),
  visibility: z.enum(MEETING_VISIBILITY).default("attendees"),
  departmentId: z.uuid().optional(),
  boardId: z.uuid().optional(),
  groupId: z.uuid().optional(),
  location: z.string().max(300).optional(),
  agenda: z.string().max(5000).optional(),
  attendees: z.array(z.uuid()).max(100),
  recurrence: z.enum(RECURRENCES).optional(),
  weekday: z.coerce.number().int().min(1).max(7).optional(),
  monthDay: z.coerce.number().int().min(1, "Day 1–28.").max(28, "Day 1–28 (so every month has it).").optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM."),
  startsOn: z.iso.date().optional(),
  active: z.literal("on").optional(),
});

async function ownTemplate(userId: string, role: string, id: string) {
  const [t] = await getDb().select().from(schema.meetingTemplates).where(eq(schema.meetingTemplates.id, id));
  return t && (t.ownerId === userId || role === "admin") ? t : null;
}

/** Create / edit a template (owner or Super Admin). A schedule makes the daily job open draft MoMs. */
export async function saveTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  const p = Template.safeParse({ ...formObject(fd), attendees: fd.getAll("attendees").map(String) });
  if (!p.success) return fieldErrors(p.error);
  const v = p.data;
  const db = getDb();
  const before = v.id ? await ownTemplate(user.id, user.role, v.id) : null;
  if (v.id && !before) return { ok: false, error: "Only the template's owner can change it." };
  const fe: Record<string, string> = {};
  if (v.visibility === "department" && !v.departmentId) fe.departmentId = "Pick the department that can read it.";
  if ((v.recurrence === "weekly" || v.recurrence === "biweekly") && !v.weekday) fe.weekday = "Pick the day.";
  if (v.recurrence === "monthly" && !v.monthDay) fe.monthDay = "Day 1–28.";
  if (v.boardId) {
    const b = (await boardsForMeetings(user)).find((x) => x.id === v.boardId);
    if (!b && before?.boardId !== v.boardId) fe.boardId = "You can only use boards you can edit.";
  }
  if (v.customerId && before?.customerId !== v.customerId) {
    const [c] = await db.select({ id: schema.customers.id }).from(schema.customers).where(and(eq(schema.customers.id, v.customerId), customerScope(user)));
    if (!c) fe.customerId = "Choose one of your accounts.";
  }
  if (Object.keys(fe).length) return { ok: false, error: "Please check the highlighted fields.", fieldErrors: fe };
  const values = {
    name: v.name,
    title: v.title,
    category: v.category,
    customerId: v.customerId ?? null,
    visibility: v.visibility,
    departmentId: v.visibility === "department" ? (v.departmentId ?? null) : null,
    boardId: v.boardId ?? null,
    groupId: v.boardId ? (v.groupId ?? null) : null,
    location: v.location ?? null,
    agenda: v.agenda ?? null,
    attendeeIds: [...new Set(v.attendees)],
    recurrence: v.recurrence ?? null,
    weekday: v.recurrence === "weekly" || v.recurrence === "biweekly" ? (v.weekday ?? null) : null,
    monthDay: v.recurrence === "monthly" ? (v.monthDay ?? null) : null,
    time: v.time,
    startsOn: v.recurrence ? (v.startsOn ?? new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })) : null,
    active: v.id ? v.active === "on" : true,
  };
  if (before) await db.update(schema.meetingTemplates).set(values).where(eq(schema.meetingTemplates.id, before.id));
  else await db.insert(schema.meetingTemplates).values({ ...values, ownerId: user.id });
  await audit({ actorId: user.id, action: before ? "update" : "create", entity: "meeting_template", entityId: v.name, changes: { recurrence: values.recurrence, active: values.active } });
  refresh();
  return { ok: true, message: before ? "Template saved." : "Template created." };
}

export async function deleteTemplate(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  const id = z.uuid().safeParse(fd.get("id"));
  if (!id.success) return { ok: false, error: "Invalid request." };
  const t = await ownTemplate(user.id, user.role, id.data);
  if (!t) return { ok: false, error: "Only the template's owner can delete it." };
  await getDb().delete(schema.meetingTemplates).where(eq(schema.meetingTemplates.id, t.id));
  await audit({ actorId: user.id, action: "delete", entity: "meeting_template", entityId: t.name });
  refresh();
  return { ok: true, message: "Template deleted. MoMs made from it stay." };
}

/** "Save as template" from a MoM: its title, category, readers, board, attendees and agenda. */
export async function templateFromMeeting(_prev: FormState, fd: FormData): Promise<FormState> {
  const user = await verifyUser();
  const p = z.object({ meetingId: z.uuid(), name: z.string("Name the template.").min(3, "At least 3 characters.").max(120) }).safeParse(formObject(fd));
  if (!p.success) return fieldErrors(p.error);
  const found = await loadMeeting(user, p.data.meetingId);
  if (!found) return { ok: false, error: "Meeting not found." };
  const m = found.meeting;
  const att = await getDb().select({ id: schema.meetingAttendees.userId }).from(schema.meetingAttendees).where(eq(schema.meetingAttendees.meetingId, m.id));
  await getDb().insert(schema.meetingTemplates).values({
    name: p.data.name,
    ownerId: user.id,
    title: m.title,
    category: m.category,
    customerId: m.customerId,
    visibility: m.visibility,
    departmentId: m.departmentId,
    boardId: found.canEdit ? m.boardId : null,
    groupId: found.canEdit ? m.groupId : null,
    location: m.location,
    agenda: m.agenda,
    attendeeIds: att.map((a) => a.id),
    time: m.meetingAt.toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false }),
  });
  await audit({ actorId: user.id, action: "create", entity: "meeting_template", entityId: p.data.name, changes: { from: m.code } });
  refresh();
  return { ok: true, message: "Template saved — find it under Templates, add a schedule there if it repeats." };
}
