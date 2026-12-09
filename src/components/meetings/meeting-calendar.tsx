import Link from "next/link";

export type CalendarEntry = {
  id: string;
  date: string;
  time: string;
  title: string;
  href: string | null;
  /** draft | published = a MoM · planned = a recurring meeting that has no MoM yet */
  kind: string;
  category: string;
  progress?: string;
  mine?: boolean;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STYLE: Record<string, string> = {
  published: "border-l-ok bg-ok-soft",
  draft: "border-l-warn bg-warn-soft",
  planned: "border-l-info border border-dashed border-info/50 bg-surface",
};
const dow = (ymd: string) => (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;
const short = (ymd: string) => new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });

function Chip({ e }: { e: CalendarEntry }) {
  const body = (
    <span className={`flex min-w-0 flex-col rounded border-l-4 px-1.5 py-0.5 text-[11px] ${STYLE[e.kind] ?? STYLE.published} ${e.mine ? "ring-2 ring-accent" : ""}`}>
      <span className="flex min-w-0 gap-1">
        <span className="flex-none tabular-nums text-muted">{e.time}</span>
        <span className="truncate font-semibold">{e.title}</span>
      </span>
      {(e.kind === "planned" || e.progress) && <span className="text-muted">{e.kind === "planned" ? "↻ planned" : `${e.progress} done`}</span>}
    </span>
  );
  return e.href ? (
    <Link href={e.href} className="block hover:opacity-80" title={e.title}>
      {body}
    </Link>
  ) : (
    <span title={e.title}>{body}</span>
  );
}

/** Month of meetings: MoMs (draft / published) and recurring meetings still to come. Phones: agenda list. */
export function MeetingCalendar({ month, today, entries, keep }: { month: string; today: string; entries: CalendarEntry[]; keep: Record<string, string> }) {
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = dow(first);
  const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => {
    const d = i - lead + 1;
    return d >= 1 && d <= days ? `${month}-${String(d).padStart(2, "0")}` : null;
  });
  const byDay = new Map<string, CalendarEntry[]>();
  for (const e of entries) byDay.set(e.date, [...(byDay.get(e.date) ?? []), e].sort((a, b) => a.time.localeCompare(b.time)));
  const shift = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const link = (mm: string) => ({ pathname: "/projects/meetings", query: { ...keep, view: "calendar", month: mm } });
  const daysWith = [...byDay.keys()].sort();

  return (
    <section className="panel flex flex-col gap-3 p-3" aria-label="Meeting calendar">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={link(shift(-1))} className="btn px-2.5" aria-label="Previous month">
          ‹
        </Link>
        <h2 className="min-w-40 text-center font-bold">
          {MONTHS[m - 1]} {y}
        </h2>
        <Link href={link(shift(1))} className="btn px-2.5" aria-label="Next month">
          ›
        </Link>
        <Link href={link(today.slice(0, 7))} className="btn">
          Today
        </Link>
        <span className="ml-auto flex flex-wrap gap-3 text-xs text-muted">
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm bg-ok" /> Published
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm bg-warn" /> Draft
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2.5 rounded-sm border border-dashed border-info" /> Planned (recurring)
          </span>
        </span>
      </div>
      <div role="grid" aria-label={`${MONTHS[m - 1]} ${y}`} className="hidden overflow-hidden rounded-lg border-l border-t border-line md:grid md:grid-cols-7">
        {WEEK.map((w) => (
          <div key={w} role="columnheader" className="border-b border-r border-line bg-surface-2/60 px-2 py-1 text-xs font-semibold text-muted">
            {w}
          </div>
        ))}
        {cells.map((d, i) => (
          <div key={d ?? `x${i}`} role="gridcell" aria-label={d ?? undefined} className={`flex min-h-24 min-w-0 flex-col gap-1 border-b border-r border-line p-1.5 ${d ? "" : "bg-surface-2/40"}`}>
            {d && <span className={`self-end text-xs tabular-nums ${d === today ? "grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1 font-bold text-accent-ink" : "text-muted"}`}>{Number(d.slice(8))}</span>}
            {d && (byDay.get(d) ?? []).map((e) => <Chip key={e.id} e={e} />)}
          </div>
        ))}
      </div>
      <ol className="flex flex-col gap-3 md:hidden">
        {daysWith.map((d) => (
          <li key={d} className="flex flex-col gap-1.5">
            <h3 className={`text-[13px] font-bold ${d === today ? "text-accent" : ""}`}>{short(d)}</h3>
            {byDay.get(d)!.map((e) => (
              <Chip key={e.id} e={e} />
            ))}
          </li>
        ))}
        {!daysWith.length && <li className="py-6 text-center text-[13px] text-muted">No meetings this month.</li>}
      </ol>
    </section>
  );
}
