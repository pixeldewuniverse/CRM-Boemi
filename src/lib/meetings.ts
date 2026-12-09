import "server-only";
import { and, asc, desc, eq, exists, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";
import { boardAccess, headedDepartments, visibleBoardsWhere } from "@/lib/boards/access";
import { labelsOf } from "@/lib/boards/columns";
import { between } from "@/lib/boards/positions";
import { logActivity } from "@/lib/boards/write";
import { customerScope } from "@/lib/customers";

/**
 * Minutes of Meeting.
 *
 *   who sees a MoM   its author, attendees, PICs, anyone who can see its board,
 *                    Super Admin and Executive
 *   who edits it     its author, Super Admin, and full editors of its board
 *   publishing       each action item becomes a board item (People = PIC,
 *                    Timeline = due date, first status) on the linked board —
 *                    so it shows in Kanban / Timeline / Calendar — or, for a
 *                    general MoM, a task in the PIC's Tasks & Follow-up
 */

type Db = ReturnType<typeof getDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const m = schema.meetings;

export const MEETING_PRIORITIES = ["critical", "high", "medium", "low"] as const;

/** Departments whose "department" MoMs this user reads: own, its parent, and any they head (+ sub-departments). */
export async function readableDepartments(user: CurrentUser) {
  const ids = new Set<string>(await headedDepartments(user));
  if (user.departmentId) {
    ids.add(user.departmentId);
    const [d] = await getDb().select({ parent: schema.departments.parentId }).from(schema.departments).where(eq(schema.departments.id, user.departmentId));
    if (d?.parent) ids.add(d.parent);
  }
  return [...ids];
}

/** WHERE for the MoM list (undefined = everything). */
export async function visibleMeetingsWhere(user: CurrentUser): Promise<SQL | undefined> {
  if (user.role === "admin" || user.role === "executive") return undefined;
  const db = getDb();
  const boards = await visibleBoardsWhere(user);
  const visibleBoardIds = db.select({ id: schema.boards.id }).from(schema.boards).where(boards);
  const depts = await readableDepartments(user);
  return or(
    eq(m.createdBy, user.id),
    eq(m.visibility, "everyone"),
    depts.length ? and(eq(m.visibility, "department"), inArray(m.departmentId, depts)) : undefined,
    exists(db.select({ one: sql`1` }).from(schema.meetingAttendees).where(and(sql`${schema.meetingAttendees.meetingId} = ${sql.identifier("meetings")}.${sql.identifier("id")}`, eq(schema.meetingAttendees.userId, user.id)))),
    exists(db.select({ one: sql`1` }).from(schema.meetingActionItems).where(and(sql`${schema.meetingActionItems.meetingId} = ${sql.identifier("meetings")}.${sql.identifier("id")}`, eq(schema.meetingActionItems.picId, user.id)))),
    inArray(m.boardId, visibleBoardIds),
  );
}

export async function loadMeeting(user: CurrentUser, id: string) {
  const db = getDb();
  const where = await visibleMeetingsWhere(user);
  const [meeting] = await db.select().from(m).where(where ? and(eq(m.id, id), where) : eq(m.id, id));
  if (!meeting) return null;
  const board = meeting.boardId ? (await db.select().from(schema.boards).where(eq(schema.boards.id, meeting.boardId)))[0] : undefined;
  const access = board ? await boardAccess(user, board) : null;
  const canEdit = user.role === "admin" || meeting.createdBy === user.id || Boolean(access?.edit && !access.editAssignedOnly);
  return { meeting, board: board ?? null, access, canEdit };
}

/** Boards a user may file a MoM against: full editors only (they create items for others). */
export async function boardsForMeetings(user: CurrentUser) {
  const db = getDb();
  const where = await visibleBoardsWhere(user);
  const rows = await db
    .select({ id: schema.boards.id, name: schema.boards.name, code: schema.boards.code, departmentId: schema.boards.departmentId, ownerId: schema.boards.ownerId, visibility: schema.boards.visibility })
    .from(schema.boards)
    .where(where ? and(isNull(schema.boards.archivedAt), where) : isNull(schema.boards.archivedAt))
    .orderBy(asc(schema.boards.name));
  const out = [];
  for (const b of rows) {
    const a = await boardAccess(user, b);
    if (a.edit && !a.editAssignedOnly) out.push(b);
  }
  const ids = out.map((b) => b.id);
  const [groups, members] = ids.length
    ? await Promise.all([
        db.select({ id: schema.boardGroups.id, boardId: schema.boardGroups.boardId, name: schema.boardGroups.name }).from(schema.boardGroups).where(inArray(schema.boardGroups.boardId, ids)).orderBy(asc(schema.boardGroups.position)),
        db.select({ boardId: schema.boardMembers.boardId, userId: schema.boardMembers.userId }).from(schema.boardMembers).where(inArray(schema.boardMembers.boardId, ids)),
      ])
    : [[], []];
  const users = await db.select({ id: schema.users.id, departmentId: schema.users.departmentId }).from(schema.users).where(eq(schema.users.active, true));
  return out.map((b) => ({
    id: b.id,
    name: b.code ? `${b.code} · ${b.name}` : b.name,
    groups: groups.filter((g) => g.boardId === b.id).map((g) => ({ id: g.id, name: g.name })),
    // People who can be put on its items: members + the board's department.
    people: users.filter((u) => members.some((x) => x.boardId === b.id && x.userId === u.id) || (b.departmentId && u.departmentId === b.departmentId)).map((u) => u.id),
  }));
}

export type MeetingBoardOption = Awaited<ReturnType<typeof boardsForMeetings>>[number];

/** MOM-2026-001: yearly counter (atomic). */
export async function nextMeetingCode(tx: Tx) {
  const year = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }).slice(0, 4);
  const rows = await tx.execute<{ last_seq: number }>(sql`
    insert into document_counters (doc_type, period, last_seq) values ('meeting', ${year}, 1)
    on conflict (doc_type, period) do update set last_seq = document_counters.last_seq + 1 returning last_seq`);
  return `MOM-${year}-${String(Number((rows as unknown as { last_seq: number }[])[0].last_seq)).padStart(3, "0")}`;
}

/** People tagged as @Full Name (or @FirstName when only one active user has it). */
export function findMentions(text: string, people: { id: string; name: string }[]): string[] {
  const lower = ` ${text.toLowerCase()}`;
  const hit = (needle: string) => {
    let i = lower.indexOf(needle);
    while (i >= 0) {
      const after = lower[i + needle.length];
      if (!after || !/[\p{L}\p{N}]/u.test(after)) return true;
      i = lower.indexOf(needle, i + 1);
    }
    return false;
  };
  const firsts = new Map<string, number>();
  for (const p of people) {
    const f = p.name.split(/\s+/)[0].toLowerCase();
    firsts.set(f, (firsts.get(f) ?? 0) + 1);
  }
  return people
    .filter((p) => {
      const full = `@${p.name.toLowerCase()}`;
      const first = p.name.split(/\s+/)[0].toLowerCase();
      return hit(full) || (firsts.get(first) === 1 && hit(`@${first}`));
    })
    .map((p) => p.id);
}

const todayWib = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

/**
 * Create the board item / task for every action item that doesn't have one yet.
 * Returns what was created so the caller can notify the PICs.
 */
export async function materializeActionItems(tx: Tx, meeting: typeof m.$inferSelect, actorId: string) {
  const items = await tx
    .select()
    .from(schema.meetingActionItems)
    .where(and(eq(schema.meetingActionItems.meetingId, meeting.id), isNull(schema.meetingActionItems.boardItemId), isNull(schema.meetingActionItems.taskId)))
    .orderBy(asc(schema.meetingActionItems.position));
  if (!items.length) return [];
  const created: { picId: string; description: string; link: string; dueOn: string | null }[] = [];
  const source = `From ${meeting.code} — ${meeting.title}`;

  if (meeting.boardId) {
    const boardId = meeting.boardId;
    const groups = await tx.select({ id: schema.boardGroups.id }).from(schema.boardGroups).where(eq(schema.boardGroups.boardId, boardId)).orderBy(asc(schema.boardGroups.position));
    const groupId = groups.find((g) => g.id === meeting.groupId)?.id ?? groups[0]?.id;
    if (!groupId) throw new Error("The linked board has no groups.");
    const cols = await tx.select({ key: schema.boardColumns.key, settings: schema.boardColumns.settings }).from(schema.boardColumns).where(eq(schema.boardColumns.boardId, boardId));
    const status = labelsOf(cols.find((c) => c.key === "status")?.settings).find((l) => l.category === "not_started")?.key ?? null;
    const priorities = new Set(labelsOf(cols.find((c) => c.key === "priority")?.settings).map((l) => l.key));
    const [last] = await tx
      .select({ position: schema.boardItems.position })
      .from(schema.boardItems)
      .where(and(eq(schema.boardItems.groupId, groupId), isNull(schema.boardItems.parentItemId)))
      .orderBy(desc(schema.boardItems.position))
      .limit(1);
    let pos = last?.position ?? null;
    const today = todayWib();
    for (const a of items) {
      pos = between(pos, null);
      const [row] = await tx
        .insert(schema.boardItems)
        .values({
          boardId,
          groupId,
          name: a.description.slice(0, 255),
          position: pos,
          statusKey: status,
          priority: a.priority && priorities.has(a.priority) ? a.priority : null,
          startOn: a.dueOn ? (today <= a.dueOn ? today : a.dueOn) : null,
          dueOn: a.dueOn,
          createdBy: actorId,
          values: { meeting: { id: meeting.id, code: meeting.code } },
        })
        .returning({ id: schema.boardItems.id });
      await tx.insert(schema.boardItemAssignees).values({ itemId: row.id, userId: a.picId });
      await logActivity(tx, row.id, actorId, "created", null, `${a.description.slice(0, 255)} (${source})`);
      await tx.update(schema.meetingActionItems).set({ boardItemId: row.id }).where(eq(schema.meetingActionItems.id, a.id));
      created.push({ picId: a.picId, description: a.description, dueOn: a.dueOn, link: `/projects/${boardId}?view=table&item=${row.id}` });
    }
  } else {
    for (const a of items) {
      const [row] = await tx
        .insert(schema.tasks)
        .values({
          title: a.description.slice(0, 255),
          description: source,
          assigneeId: a.picId,
          createdBy: actorId,
          type: "meeting",
          dueAt: a.dueOn ? new Date(`${a.dueOn}T17:00:00+07:00`) : null,
        })
        .returning({ id: schema.tasks.id });
      await tx.update(schema.meetingActionItems).set({ taskId: row.id }).where(eq(schema.meetingActionItems.id, a.id));
      created.push({ picId: a.picId, description: a.description, dueOn: a.dueOn, link: "/sales/tasks" });
    }
  }
  return created;
}

/** Live status of every action item (from its board item or task). */
export async function actionItemsWithStatus(meetingId: string) {
  const db = getDb();
  const rows = await db
    .select({
      id: schema.meetingActionItems.id,
      position: schema.meetingActionItems.position,
      description: schema.meetingActionItems.description,
      picId: schema.meetingActionItems.picId,
      pic: schema.users.name,
      dueOn: schema.meetingActionItems.dueOn,
      priority: schema.meetingActionItems.priority,
      boardItemId: schema.meetingActionItems.boardItemId,
      taskId: schema.meetingActionItems.taskId,
      itemStatus: schema.boardItems.statusKey,
      itemBoard: schema.boardItems.boardId,
      itemDone: schema.boardItems.completedAt,
      taskStatus: schema.tasks.status,
      taskAssignee: schema.tasks.assigneeId,
      itemApproval: schema.boardItems.approvalState,
    })
    .from(schema.meetingActionItems)
    .leftJoin(schema.users, eq(schema.users.id, schema.meetingActionItems.picId))
    .leftJoin(schema.boardItems, eq(schema.boardItems.id, schema.meetingActionItems.boardItemId))
    .leftJoin(schema.tasks, eq(schema.tasks.id, schema.meetingActionItems.taskId))
    .where(eq(schema.meetingActionItems.meetingId, meetingId))
    .orderBy(asc(schema.meetingActionItems.position));
  const boardIds = [...new Set(rows.map((r) => r.itemBoard).filter((x): x is string => Boolean(x)))];
  const statusCols = boardIds.length
    ? await db.select({ boardId: schema.boardColumns.boardId, settings: schema.boardColumns.settings }).from(schema.boardColumns).where(and(inArray(schema.boardColumns.boardId, boardIds), eq(schema.boardColumns.key, "status")))
    : [];
  return rows.map((r) => {
    let status: { label: string; done: boolean; tone: "neutral" | "info" | "warn" | "bad" | "ok" } = { label: "Not created yet", done: false, tone: "neutral" };
    /** Kanban column on the MoM page. */
    let bucket: "todo" | "doing" | "done" = "todo";
    let labels: { key: string; label: string; category?: string }[] = [];
    if (r.boardItemId && r.itemBoard) {
      labels = labelsOf(statusCols.find((c) => c.boardId === r.itemBoard)?.settings).map((l) => ({ key: l.key, label: l.label, category: l.category }));
      const l = labels.find((x) => x.key === r.itemStatus);
      const cat = l?.category ?? "not_started";
      status = { label: l?.label ?? "No status", done: cat === "done", tone: cat === "done" ? "ok" : cat === "stuck" ? "bad" : cat === "working" ? "info" : "neutral" };
      bucket = cat === "done" ? "done" : cat === "not_started" ? "todo" : "doing";
    } else if (r.taskId && r.taskStatus) {
      const map = { open: ["Open", "neutral"], in_progress: ["In progress", "info"], waiting_approval: ["Waiting approval", "warn"], done: ["Done", "ok"], cancelled: ["Cancelled", "neutral"] } as const;
      const [label, tone] = map[r.taskStatus];
      status = { label, done: r.taskStatus === "done", tone };
      bucket = r.taskStatus === "done" ? "done" : r.taskStatus === "open" ? "todo" : "doing";
    } else if (r.boardItemId === null && r.taskId === null) {
      status = { label: "Not created yet", done: false, tone: "neutral" };
    }
    const link = r.boardItemId && r.itemBoard ? `/projects/${r.itemBoard}?view=table&item=${r.boardItemId}` : r.taskId ? "/sales/tasks" : null;
    return { ...r, status, link, bucket, labels };
  });
}

const wibDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const wibTime = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false });

/** Options shared by the MoM editor and the template editor. */
export async function meetingOptions(user: CurrentUser) {
  const db = getDb();
  const [people, boards, departments, accounts] = await Promise.all([
    db.select({ id: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users).where(eq(schema.users.active, true)).orderBy(asc(schema.users.name)),
    boardsForMeetings(user),
    db.select({ id: schema.departments.id, name: schema.departments.name }).from(schema.departments).orderBy(asc(schema.departments.name)),
    db.select({ id: schema.customers.id, name: schema.customers.name }).from(schema.customers).where(customerScope(user)).orderBy(asc(schema.customers.name)).limit(500),
  ]);
  return { people, boards, departments, accounts };
}

/** Templates this user may use: their own (Super Admin: all). */
export async function usableTemplates(user: CurrentUser) {
  const t = schema.meetingTemplates;
  return getDb()
    .select()
    .from(t)
    .where(user.role === "admin" ? undefined : eq(t.ownerId, user.id))
    .orderBy(asc(t.name));
}

/** Everything the MoM editor needs (new MoM when `found` is null). */
export async function meetingFormData(user: CurrentUser, found: Awaited<ReturnType<typeof loadMeeting>> | null, preset: { boardId?: string; templateId?: string; customerId?: string } = {}) {
  const db = getDb();
  const [opts, templates] = await Promise.all([meetingOptions(user), usableTemplates(user)]);
  const base = { ...opts, templates: templates.map((t) => ({ id: t.id, name: t.name })) };
  if (!found) {
    const now = new Date();
    const tpl = preset.templateId ? templates.find((t) => t.id === preset.templateId) : undefined;
    const boardId = (tpl?.boardId ?? preset.boardId) && opts.boards.some((b) => b.id === (tpl?.boardId ?? preset.boardId)) ? (tpl?.boardId ?? preset.boardId)! : "";
    const customerId = (tpl?.customerId ?? preset.customerId) && opts.accounts.some((a) => a.id === (tpl?.customerId ?? preset.customerId)) ? (tpl?.customerId ?? preset.customerId)! : "";
    return {
      ...base,
      initial: {
        title: tpl?.title ?? "",
        date: wibDate(now),
        time: tpl?.time ?? wibTime(now).slice(0, 3) + "00",
        location: tpl?.location ?? "",
        boardId,
        groupId: tpl?.groupId ?? "",
        attendees: tpl ? [...new Set([user.id, ...tpl.attendeeIds])] : [user.id],
        externalAttendees: "",
        agenda: tpl?.agenda ?? "",
        summary: "",
        decisions: "",
        status: "draft" as const,
        category: tpl?.category ?? (customerId ? "client" : "internal"),
        customerId,
        visibility: tpl?.visibility ?? "attendees",
        departmentId: tpl?.departmentId ?? user.departmentId ?? "",
        templateId: tpl?.id ?? "",
        items: [],
      },
    };
  }
  const { meeting } = found;
  const [att, items] = await Promise.all([db.select({ userId: schema.meetingAttendees.userId }).from(schema.meetingAttendees).where(eq(schema.meetingAttendees.meetingId, meeting.id)), actionItemsWithStatus(meeting.id)]);
  return {
    ...base,
    initial: {
      id: meeting.id,
      title: meeting.title,
      date: wibDate(meeting.meetingAt),
      time: wibTime(meeting.meetingAt),
      location: meeting.location ?? "",
      boardId: meeting.boardId ?? "",
      groupId: meeting.groupId ?? "",
      attendees: att.map((a) => a.userId),
      externalAttendees: meeting.externalAttendees ?? "",
      agenda: meeting.agenda ?? "",
      summary: meeting.summary ?? "",
      decisions: meeting.decisions ?? "",
      status: meeting.status,
      category: meeting.category,
      customerId: meeting.customerId ?? "",
      visibility: meeting.visibility,
      departmentId: meeting.departmentId ?? "",
      templateId: meeting.templateId ?? "",
      items: items.map((r) => ({
        key: r.id,
        id: r.id,
        description: r.description,
        picId: r.picId,
        dueOn: r.dueOn ?? "",
        priority: r.priority ?? "",
        ...(r.boardItemId || r.taskId ? { locked: { label: r.status.label, link: r.link } } : {}),
      })),
    },
  };
}
