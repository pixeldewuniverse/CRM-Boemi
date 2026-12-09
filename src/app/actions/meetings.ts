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

