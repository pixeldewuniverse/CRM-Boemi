import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { PrintButton } from "@/components/print-button";
import { Lockup, Logogram } from "@/components/brand/logo";
import { getDb, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { actionItemsWithStatus, loadMeeting } from "@/lib/meetings";
import { getSetting } from "@/lib/settings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const when = (d: Date) => d.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }) : "—");

export async function generateMetadata({ params }: PageProps<"/print/meetings/[id]">): Promise<Metadata> {
  const [{ id }, user] = await Promise.all([params, getCurrentUser()]);
  const found = UUID.test(id) ? await loadMeeting(user, id) : null;
  return { title: { absolute: found ? `${found.meeting.code} ${found.meeting.title}` : "Minutes of Meeting" } };
}

/** A4 Minutes of Meeting with the BOEMI letterhead. Uses the browser's "Save as PDF". */
export default async function PrintMeeting({ params }: PageProps<"/print/meetings/[id]">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const found = await loadMeeting(user, id);
  if (!found) notFound();
  const { meeting, board } = found;
  const db = getDb();
  const [attendees, items, company, author] = await Promise.all([
    db.select({ name: schema.users.name, role: schema.users.role }).from(schema.meetingAttendees).innerJoin(schema.users, eq(schema.users.id, schema.meetingAttendees.userId)).where(eq(schema.meetingAttendees.meetingId, id)).orderBy(asc(schema.users.name)),
    actionItemsWithStatus(id),
    getSetting("company"),
    meeting.createdBy ? db.select({ name: schema.users.name }).from(schema.users).where(eq(schema.users.id, meeting.createdBy)) : Promise.resolve([]),
  ]);
  const draft = meeting.status === "draft";
  const lines = (t: string | null) => (t ?? "").split("\n").map((l) => l.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);

  return (
    <>
      <style>{`@page { size: A4; margin: 14mm; } @media print { body { background: #fff !important; } }`}</style>
      <div className="mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center gap-2 px-4 print:hidden">
        <Link href={`/projects/meetings/${id}`} className="text-[13px] text-muted hover:text-accent">
          ← Back to {meeting.code}
        </Link>
        <span className="ml-auto" />
        {draft && <span className="text-[13px] text-warn">Draft — printed with a DRAFT mark.</span>}
        <PrintButton />
      </div>
      <article className="relative mx-auto min-h-[297mm] max-w-[210mm] bg-white p-[14mm] text-[12px] leading-relaxed text-neutral-900 shadow-panel print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
        {draft && (
          <p aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center text-[120px] font-black tracking-widest text-neutral-200/70 [transform:rotate(-24deg)]">
            DRAFT
          </p>
        )}
        <header className="relative flex flex-wrap items-start justify-between gap-6 border-b-2 border-[#616b37] pb-4">
          <div>
            <div className="mb-2 flex items-center gap-2.5 text-[#616b37]">
              <Logogram className="size-11" />
              <Lockup className="h-9 w-auto" title={company.name} />
            </div>
            <p className="font-bold tracking-wide">{company.name}</p>
          </div>
          <div className="text-right">
            <h1 className="font-display text-[22px] tracking-[0.12em] text-[#616b37]">MINUTES OF MEETING</h1>
            <p className="font-bold">{meeting.code}</p>
          </div>
        </header>

        <section className="relative mt-5 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1">
          <span className="text-neutral-500">Meeting</span>
          <span className="font-bold">{meeting.title}</span>
          <span className="text-neutral-500">Date &amp; time</span>
          <span>{when(meeting.meetingAt)} WIB</span>
          {meeting.location && (
            <>
              <span className="text-neutral-500">Place</span>
              <span>{meeting.location}</span>
            </>
          )}
          <span className="text-neutral-500">Project</span>
          <span>{board ? `${board.code ? `${board.code} · ` : ""}${board.name}` : "General"}</span>
          <span className="text-neutral-500">Attendees</span>
          <span>{attendees.map((a) => a.name).join(", ") || "—"}</span>
          {meeting.externalAttendees && (
            <>
              <span className="text-neutral-500">Guests</span>
              <span className="whitespace-pre-line">{meeting.externalAttendees}</span>
            </>
          )}
          <span className="text-neutral-500">Minutes by</span>
          <span>{author[0]?.name ?? "—"}</span>
        </section>

        {meeting.agenda && (
          <section className="relative mt-5">
            <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#4c5b20]">Agenda</h2>
            <p className="whitespace-pre-line">{meeting.agenda}</p>
          </section>
        )}
        <section className="relative mt-5">
          <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#4c5b20]">Summary</h2>
          <p className="whitespace-pre-line">{meeting.summary || "—"}</p>
        </section>
        {lines(meeting.decisions).length > 0 && (
          <section className="relative mt-5">
            <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#4c5b20]">Decisions</h2>
            <ol className="list-decimal space-y-0.5 pl-5">
              {lines(meeting.decisions).map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ol>
          </section>
        )}
        <section className="relative mt-5">
          <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[#4c5b20]">Action items</h2>
          {items.length ? (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-y border-[#616b37] text-left text-[11px] uppercase tracking-wider text-[#4c5b20]">
                  <th className="py-1.5 pr-2">#</th>
                  <th className="py-1.5 pr-2">Task</th>
                  <th className="py-1.5 pr-2">PIC</th>
                  <th className="py-1.5 pr-2">Due</th>
                  <th className="py-1.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r, i) => (
                  <tr key={r.id} className="border-b border-neutral-200 align-top">
                    <td className="py-1.5 pr-2">{i + 1}</td>
                    <td className="py-1.5 pr-2">{r.description}</td>
                    <td className="py-1.5 pr-2">{r.pic}</td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{day(r.dueOn)}</td>
                    <td className="py-1.5">{r.status.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p>—</p>
          )}
        </section>
      </article>
    </>
  );
}
