import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, eq, exists, gte, ilike, lt, or, sql } from "drizzle-orm";
import { PageHeader } from "@/components/page/page-header";
import { MeetingCalendar, type CalendarEntry } from "@/components/meetings/meeting-calendar";
import { FilterChips, SearchBox } from "@/components/ui/filter-chips";
import { Empty, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { MEETING_CATEGORIES, MEETING_CATEGORY_LABEL, meetsOn } from "@/lib/meeting-options";
import { readableDepartments, visibleMeetingsWhere } from "@/lib/meetings";

export const metadata: Metadata = { title: "Minutes of Meeting" };
const HREF = "/projects/meetings";

const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const wibDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
const wibTime = (d: Date) => d.toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false });
const catTone = (c: string) => (c === "client" ? "accent" : c === "vendor" ? "info" : "neutral") as "accent" | "info" | "neutral";

export default async function MeetingsPage({ searchParams }: PageProps<"/projects/meetings">) {
  const user = await getCurrentUser();
  const sp = await searchParams;
  const view = sp.view === "calendar" ? "calendar" : "list";
  const show = sp.show === "mine" || sp.show === "drafts" ? sp.show : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const boardId = typeof sp.board === "string" && /^[0-9a-f-]{36}$/i.test(sp.board) ? sp.board : undefined;
  const cat = MEETING_CATEGORIES.find((c) => c === sp.cat);
  const today = wibDate(new Date());
  const month = typeof sp.month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const [y, mo] = month.split("-").map(Number);
  const monthStart = new Date(`${month}-01T00:00:00+07:00`);
  const monthEnd = new Date(`${new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7)}-01T00:00:00+07:00`);

  const db = getDb();
  const m = schema.meetings;
  const a = schema.meetingActionItems;
  const visible = await visibleMeetingsWhere(user);
  const self = sql`${sql.identifier("meetings")}.${sql.identifier("id")}`;
  const mine = or(
    eq(m.createdBy, user.id),
    exists(db.select({ one: sql`1` }).from(schema.meetingAttendees).where(and(sql`${schema.meetingAttendees.meetingId} = ${self}`, eq(schema.meetingAttendees.userId, user.id)))),
    exists(db.select({ one: sql`1` }).from(a).where(and(sql`${a.meetingId} = ${self}`, eq(a.picId, user.id)))),
  );
  const where = and(
    visible,
    boardId ? eq(m.boardId, boardId) : undefined,
    q ? or(ilike(m.title, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`), ilike(m.code, `%${q}%`)) : undefined,
    show === "mine" ? mine : undefined,
    show === "drafts" ? and(eq(m.status, "draft"), eq(m.createdBy, user.id)) : undefined,
    cat ? eq(m.category, cat) : undefined,
    view === "calendar" ? and(gte(m.meetingAt, monthStart), lt(m.meetingAt, monthEnd)) : undefined,
  );
  const rows = await db
    .select({
      id: m.id,
      code: m.code,
      title: m.title,
      at: m.meetingAt,
      status: m.status,
      category: m.category,
      visibility: m.visibility,
      recurring: sql<boolean>`${m.templateId} is not null`,
      templateId: m.templateId,
      boardId: m.boardId,
      board: schema.boards.name,
      boardCode: schema.boards.code,
      author: schema.users.name,
      total: sql<number>`(select count(*)::int from ${a} where ${a.meetingId} = ${m.id})`,
      done: sql<number>`(select count(*)::int from ${a} left join ${schema.boardItems} bi on bi.id = ${a.boardItemId} left join ${schema.tasks} t on t.id = ${a.taskId} where ${a.meetingId} = ${m.id} and (bi.completed_at is not null or t.status = 'done'))`,
      minePending: sql<number>`(select count(*)::int from ${a} left join ${schema.boardItems} bi on bi.id = ${a.boardItemId} left join ${schema.tasks} t on t.id = ${a.taskId} where ${a.meetingId} = ${m.id} and ${a.picId} = ${user.id} and bi.completed_at is null and coalesce(t.status::text, '') <> 'done')`,
    })
    .from(m)
    .leftJoin(schema.boards, eq(schema.boards.id, m.boardId))
    .leftJoin(schema.users, eq(schema.users.id, m.createdBy))
    .where(where)
    .orderBy(desc(m.meetingAt))
    .limit(view === "calendar" ? 500 : 300);
  const boardName = boardId ? (await db.select({ name: schema.boards.name }).from(schema.boards).where(eq(schema.boards.id, boardId)))[0]?.name : undefined;
  const keep = { q: q || undefined, board: boardId, cat, show, view: view === "calendar" ? "calendar" : undefined, month: view === "calendar" ? month : undefined };

  // Calendar: planned meetings of recurring templates this user may see, from today, where no MoM exists yet.
  let planned: CalendarEntry[] = [];
  if (view === "calendar" && !q && show !== "drafts") {
    const templates = await db.select().from(schema.meetingTemplates).where(and(eq(schema.meetingTemplates.active, true), sql`${schema.meetingTemplates.recurrence} is not null`));
    const depts = await readableDepartments(user);
    const seesAll = user.role === "admin" || user.role === "executive";
    const made = new Set(rows.filter((r) => r.templateId).map((r) => `${r.templateId}|${wibDate(r.at)}`));
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    for (const t of templates) {
      const may = seesAll || t.ownerId === user.id || t.attendeeIds.includes(user.id) || t.visibility === "everyone" || (t.visibility === "department" && t.departmentId && depts.includes(t.departmentId));
      if (!may || (cat && t.category !== cat) || (boardId && t.boardId !== boardId) || (show === "mine" && t.ownerId !== user.id && !t.attendeeIds.includes(user.id))) continue;
      for (let d = 1; d <= last; d++) {
        const ymd = `${month}-${String(d).padStart(2, "0")}`;
        if (ymd < today || !meetsOn(t, ymd) || made.has(`${t.id}|${ymd}`)) continue;
        planned.push({ id: `${t.id}-${ymd}`, date: ymd, time: t.time, title: t.title, href: t.ownerId === user.id || user.role === "admin" ? `${HREF}/templates` : null, kind: "planned", category: t.category });
      }
    }
    planned = planned.sort((x, z) => (x.date + x.time).localeCompare(z.date + z.time));
  }

  // List: grouped like Boards & Projects — one panel per project/board, general meetings first.
  const groups = new Map<string, { title: string; code: string | null; boardId: string | null; list: typeof rows }>();
  for (const r of rows) {
    const k = r.boardId ?? "general";
    if (!groups.has(k)) groups.set(k, { title: r.board ?? "General — no project", code: r.boardCode, boardId: r.boardId, list: [] });
    groups.get(k)!.list.push(r);
  }
  const ordered = [...groups.values()].sort((x, z) => (x.boardId === null ? -1 : z.boardId === null ? 1 : z.list[0].at.getTime() - x.list[0].at.getTime()));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        href={HREF}
        actions={
          <>
            <Link href={`${HREF}/templates`} className="btn">
              Templates
            </Link>
            <Link href={boardId ? `${HREF}/new?board=${boardId}` : `${HREF}/new`} className="btn btn-primary">
              + New MoM
            </Link>
          </>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="View" className="flex rounded-lg border border-line p-0.5 text-[13px]">
          {(["list", "calendar"] as const).map((v) => (
            <Link
              key={v}
              href={{ pathname: HREF, query: Object.fromEntries(Object.entries({ ...keep, view: v === "calendar" ? "calendar" : undefined, month: v === "calendar" ? month : undefined }).filter(([, x]) => x)) }}
              aria-current={view === v ? "page" : undefined}
              className={`rounded-md px-2.5 py-1 ${view === v ? "bg-accent-soft font-semibold text-accent" : "text-muted"}`}
            >
              {v === "list" ? "List" : "Calendar"}
            </Link>
          ))}
        </nav>
        <FilterChips
          pathname={HREF}
          param="show"
          value={show}
          keep={{ ...keep, show: undefined }}
          options={[
            { value: undefined, label: "All" },
            { value: "mine", label: "My meetings" },
            { value: "drafts", label: "My drafts" },
          ]}
        />
        <FilterChips
          pathname={HREF}
          param="cat"
          value={cat}
          keep={{ ...keep, cat: undefined }}
          options={[{ value: undefined, label: "All types" }, ...MEETING_CATEGORIES.map((c) => ({ value: c, label: MEETING_CATEGORY_LABEL[c] }))]}
        />
        {boardId && (
          <Link href={{ pathname: HREF, query: Object.fromEntries(Object.entries({ ...keep, board: undefined }).filter(([, x]) => x)) }} className="text-[13px] text-accent hover:underline">
            Board: {boardName ?? "—"} ✕
          </Link>
        )}
        {view === "list" && (
          <div className="ml-auto">
            <SearchBox action={HREF} value={q} placeholder="Search title or MOM code" keep={{ show, board: boardId, cat }} />
          </div>
        )}
      </div>

      {view === "calendar" ? (
        <MeetingCalendar
          month={month}
          today={today}
          keep={Object.fromEntries(Object.entries({ ...keep, month: undefined }).filter(([, x]) => x)) as Record<string, string>}
          entries={[
            ...rows.map((r) => ({ id: r.id, date: wibDate(r.at), time: wibTime(r.at), title: r.title, href: `${HREF}/${r.id}`, kind: r.status, category: r.category, progress: r.total ? `${r.done}/${r.total}` : undefined, mine: r.minePending > 0 }) satisfies CalendarEntry),
            ...planned,
          ]}
        />
      ) : !rows.length ? (
        <Panel>
          <Empty>{q || show || boardId || cat ? "No minutes match." : "No minutes yet — record your first meeting with + New MoM."}</Empty>
        </Panel>
      ) : (
        ordered.map((g) => {
          const done = g.list.reduce((s, r) => s + r.done, 0);
          const total = g.list.reduce((s, r) => s + r.total, 0);
          return (
            <Panel
              key={g.boardId ?? "general"}
              title={g.code ? `${g.code} · ${g.title}` : g.title}
              description={`${g.list.length} meeting${g.list.length === 1 ? "" : "s"}${total ? ` · ${done}/${total} action items done` : ""}`}
              actions={
                g.boardId ? (
                  <>
                    <Link href={`/projects/${g.boardId}`} className="btn px-2.5 py-1 text-xs">
                      Open board
                    </Link>
                    <Link href={`${HREF}/new?board=${g.boardId}`} className="btn px-2.5 py-1 text-xs">
                      + MoM
                    </Link>
                  </>
                ) : undefined
              }
              flush
            >
              <ul className="divide-y divide-line">
                {g.list.map((r) => (
                  <li key={r.id}>
                    <Link href={`${HREF}/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-surface-2/50">
                      <div className="min-w-0 flex-1 basis-64">
                        <p className="truncate font-semibold">{r.title}</p>
                        <p className="flex flex-wrap gap-x-2 text-xs text-muted">
                          <span className="font-semibold text-fg">{r.code}</span>
                          <span>· {when(r.at)}</span>
                          {r.author && <span>· by {r.author}</span>}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Pill tone={catTone(r.category)}>{MEETING_CATEGORY_LABEL[r.category as keyof typeof MEETING_CATEGORY_LABEL] ?? r.category}</Pill>
                        {r.recurring && <Pill tone="info">↻ Recurring</Pill>}
                        {r.visibility !== "attendees" && <Pill>{r.visibility === "everyone" ? "Everyone" : "Department"}</Pill>}
                        {r.status === "draft" ? <Pill tone="warn">Draft</Pill> : <Pill tone="ok">Published</Pill>}
                        {r.minePending > 0 && <Pill tone="accent">{r.minePending} for you</Pill>}
                      </div>
                      <div className="flex w-full items-center gap-2 sm:w-40" title={`${r.done} of ${r.total} action items done`}>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${r.total ? Math.round((r.done / r.total) * 100) : 0}%` }} />
                        </div>
                        <span className="w-12 text-right text-xs tabular-nums text-muted">
                          {r.done}/{r.total}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          );
        })
      )}
    </div>
  );
}
