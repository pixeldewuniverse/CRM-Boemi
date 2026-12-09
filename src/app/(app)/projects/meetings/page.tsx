import type { Metadata } from "next";
import Link from "next/link";
import { and, desc, eq, exists, ilike, or, sql } from "drizzle-orm";
import { PageHeader } from "@/components/page/page-header";
import { FilterChips, SearchBox } from "@/components/ui/filter-chips";
import { Empty, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { visibleMeetingsWhere } from "@/lib/meetings";
import { MEETING_CATEGORIES, MEETING_CATEGORY_LABEL } from "@/lib/meeting-options";

export const metadata: Metadata = { title: "Minutes of Meeting" };
const HREF = "/projects/meetings";

const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default async function MeetingsPage({ searchParams }: PageProps<"/projects/meetings">) {
  const user = await getCurrentUser();
  const sp = await searchParams;
  const show = sp.show === "mine" || sp.show === "drafts" ? sp.show : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const boardId = typeof sp.board === "string" && /^[0-9a-f-]{36}$/i.test(sp.board) ? sp.board : undefined;
  const cat = MEETING_CATEGORIES.find((c) => c === sp.cat);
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
      recurring: sql<boolean>`${m.occurrenceOn} is not null`,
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
    .limit(200);
  const boardName = boardId ? (await db.select({ name: schema.boards.name }).from(schema.boards).where(eq(schema.boards.id, boardId)))[0]?.name : undefined;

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
        <FilterChips
          pathname={HREF}
          param="show"
          value={show}
          keep={{ q: q || undefined, board: boardId, cat }}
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
          keep={{ q: q || undefined, board: boardId, show }}
          options={[{ value: undefined, label: "All types" }, ...MEETING_CATEGORIES.map((c) => ({ value: c, label: MEETING_CATEGORY_LABEL[c] }))]}
        />
        {boardId && (
          <Link href={HREF} className="text-[13px] text-accent hover:underline">
            Board: {boardName ?? "—"} ✕
          </Link>
        )}
        <div className="ml-auto">
          <SearchBox action={HREF} value={q} placeholder="Search title or MOM code" keep={{ show, board: boardId, cat }} />
        </div>
      </div>
      <Panel flush>
        {!rows.length ? (
          <Empty>{q || show || boardId ? "No minutes match." : "No minutes yet — record your first meeting with + New MoM."}</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`${HREF}/${r.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-surface-2/50">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="truncate font-semibold">{r.title}</p>
                    <p className="flex flex-wrap gap-x-2 text-xs text-muted">
                      <span className="font-semibold text-fg">{r.code}</span>
                      <span>· {when(r.at)}</span>
                      <span>· {r.board ? `${r.boardCode ? `${r.boardCode} ` : ""}${r.board}` : "General"}</span>
                      {r.author && <span>· by {r.author}</span>}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Pill tone={r.category === "client" ? "accent" : r.category === "vendor" ? "info" : "neutral"}>{MEETING_CATEGORY_LABEL[r.category as keyof typeof MEETING_CATEGORY_LABEL] ?? r.category}</Pill>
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
        )}
      </Panel>
    </div>
  );
}
