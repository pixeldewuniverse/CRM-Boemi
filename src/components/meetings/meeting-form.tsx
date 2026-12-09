"use client";

import Link from "next/link";
import { startTransition, useActionState, useMemo, useState } from "react";
import { saveMeeting } from "@/app/actions/meetings";
import { initialFormState, type FormState } from "@/lib/forms";
import { FormCtx } from "@/components/forms/form-dialog";
import { TextArea, TextField } from "@/components/forms/fields";
import { MEETING_CATEGORIES, MEETING_CATEGORY_LABEL, MEETING_VISIBILITY, MEETING_VISIBILITY_LABEL } from "@/lib/meeting-options";

type Person = { id: string; name: string; role: string };
type BoardOpt = { id: string; name: string; groups: { id: string; name: string }[]; people: string[] };
export type ActionRow = {
  key: string;
  id?: string;
  description: string;
  picId: string;
  dueOn: string;
  priority: string;
  /** Already on a board / in a task list: read-only here. */
  locked?: { label: string; link: string | null };
};
export type MeetingValues = {
  id?: string;
  title: string;
  date: string;
  time: string;
  location: string;
  boardId: string;
  groupId: string;
  attendees: string[];
  externalAttendees: string;
  agenda: string;
  summary: string;
  decisions: string;
  status: "draft" | "published";
  category: string;
  customerId: string;
  visibility: string;
  departmentId: string;
  templateId: string;
  items: ActionRow[];
};
type Opt = { id: string; name: string };

const PRIORITIES = [
  ["", "—"],
  ["critical", "Critical"],
  ["high", "High"],
  ["medium", "Medium"],
  ["low", "Low"],
] as const;
let seq = 0;
const newRow = (picId = ""): ActionRow => ({ key: `n${++seq}`, description: "", picId, dueOn: "", priority: "" });

/** Same matching as the server: @Full Name, or @FirstName when it is unique. */
function mentions(text: string, people: Person[]) {
  const lower = ` ${text.toLowerCase()}`;
  const hit = (n: string) => {
    let i = lower.indexOf(n);
    while (i >= 0) {
      const a = lower[i + n.length];
      if (!a || !/[\p{L}\p{N}]/u.test(a)) return true;
      i = lower.indexOf(n, i + 1);
    }
    return false;
  };
  const firsts = new Map<string, number>();
  for (const p of people) firsts.set(p.name.split(/\s+/)[0].toLowerCase(), (firsts.get(p.name.split(/\s+/)[0].toLowerCase()) ?? 0) + 1);
  return people.filter((p) => {
    const f = p.name.split(/\s+/)[0].toLowerCase();
    return hit(`@${p.name.toLowerCase()}`) || (firsts.get(f) === 1 && hit(`@${f}`));
  });
}

/**
 * MoM editor. Action items get a PIC: on a board, anyone who can be put on its
 * items; on a general MoM, one of the attendees. Publishing creates the board
 * items / tasks; rows already created are shown read-only.
 */
export function MeetingForm({
  initial,
  people,
  boards,
  me,
  departments,
  accounts,
  templates,
}: {
  initial: MeetingValues;
  people: Person[];
  boards: BoardOpt[];
  me: string;
  departments: Opt[];
  accounts: Opt[];
  templates: Opt[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveMeeting, initialFormState);
  const [boardId, setBoardId] = useState(initial.boardId);
  const [attendees, setAttendees] = useState<Set<string>>(() => new Set(initial.attendees));
  const [items, setItems] = useState<ActionRow[]>(() => (initial.items.length ? initial.items : []));
  const [filter, setFilter] = useState("");
  const [text, setText] = useState({ summary: initial.summary, decisions: initial.decisions });
  const [category, setCategory] = useState(initial.category);
  const [visibility, setVisibility] = useState(initial.visibility);
  const board = boards.find((b) => b.id === boardId);
  const published = initial.status === "published";
  const boardLocked = published && Boolean(initial.boardId);

  const picOptions = useMemo(() => {
    const allowed = board ? new Set(board.people) : new Set([...attendees, me]);
    return people.filter((p) => allowed.has(p.id));
  }, [board, attendees, people, me]);
  const tagged = mentions(`${text.summary}\n${text.decisions}`, people);
  const set = (key: string, patch: Partial<ActionRow>) => setItems((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const err = state.ok ? undefined : state.fieldErrors;

  return (
    <FormCtx value={state}>
      <form
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const fd = new FormData(e.currentTarget, submitter);
          fd.set("items", JSON.stringify(items.filter((r) => r.locked || r.description.trim() || r.picId).map((r) => ({ id: r.id, description: r.description, picId: r.picId || undefined, dueOn: r.dueOn || undefined, priority: r.priority || undefined }))));
          startTransition(() => action(fd));
        }}
      >
        {initial.id && <input type="hidden" name="id" value={initial.id} />}
        {initial.templateId && <input type="hidden" name="templateId" value={initial.templateId} />}

        {!initial.id && templates.length > 0 && (
          <section className="panel flex flex-wrap items-center gap-2 p-3 text-[13px]">
            <label htmlFor="mom-template" className="font-semibold">
              Start from a template
            </label>
            <select
              id="mom-template"
              defaultValue={initial.templateId}
              onChange={(e) => window.location.assign(e.target.value ? `/projects/meetings/new?template=${e.target.value}` : "/projects/meetings/new")}
              className="input w-auto py-1"
            >
              <option value="">— none —</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <Link href="/projects/meetings/templates" className="text-accent hover:underline">
              Manage templates
            </Link>
          </section>
        )}

        <section className="panel grid gap-3 p-4 sm:grid-cols-2">
          <h2 className="font-bold sm:col-span-2">Meeting</h2>
          <TextField name="title" label="Title" required wide defaultValue={initial.title} placeholder="e.g. Weekly sync — Alas Harum rollout" />
          <TextField name="date" label="Date" type="date" required defaultValue={initial.date} />
          <TextField name="time" label="Time (WIB)" type="time" required defaultValue={initial.time} />
          <TextField name="location" label="Place / link" wide defaultValue={initial.location} placeholder="Meeting room, Google Meet link…" />
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="mom-board" className="text-[13px] font-semibold">
              Project / board
            </label>
            <select
              id="mom-board"
              name="boardId"
              value={boardId}
              disabled={boardLocked}
              onChange={(e) => setBoardId(e.target.value)}
              className={`input ${err?.boardId ? "border-bad" : ""}`}
            >
              <option value="">General meeting — action items go to Tasks</option>
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              {initial.boardId && !boards.some((b) => b.id === initial.boardId) && <option value={initial.boardId}>(current board)</option>}
            </select>
            {boardLocked && <input type="hidden" name="boardId" value={initial.boardId} />}
            <p className={`text-xs ${err?.boardId ? "text-bad" : "text-muted"}`}>{err?.boardId ?? (board ? "Action items become items on this board (Kanban, Timeline, Calendar)." : "Action items become tasks in each PIC's Tasks & Follow-up.")}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="mom-category" className="text-[13px] font-semibold">
              Category
            </label>
            <select id="mom-category" name="category" value={category} onChange={(e) => setCategory(e.target.value)} className="input">
              {MEETING_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {MEETING_CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          {category === "client" && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mom-account" className="text-[13px] font-semibold">
                Account
              </label>
              <select id="mom-account" name="customerId" defaultValue={initial.customerId} className={`input ${err?.customerId ? "border-bad" : ""}`}>
                <option value="">—</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <p className={`text-xs ${err?.customerId ? "text-bad" : "text-muted"}`}>{err?.customerId ?? "The MoM also shows on the account's page."}</p>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="mom-visibility" className="text-[13px] font-semibold">
              Who can read
            </label>
            <select id="mom-visibility" name="visibility" value={visibility} onChange={(e) => setVisibility(e.target.value)} className="input">
              {MEETING_VISIBILITY.map((v) => (
                <option key={v} value={v}>
                  {MEETING_VISIBILITY_LABEL[v]}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted">Author, attendees, PICs, Executive and Super Admin always can{board ? ", and anyone who sees the board" : ""}.</p>
          </div>
          {visibility === "department" && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mom-dept" className="text-[13px] font-semibold">
                Department
              </label>
              <select id="mom-dept" name="departmentId" defaultValue={initial.departmentId} className={`input ${err?.departmentId ? "border-bad" : ""}`}>
                <option value="">Choose…</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <p className={`text-xs ${err?.departmentId ? "text-bad" : "text-muted"}`}>{err?.departmentId ?? "Everyone in it (and its sub-teams) and its head can read the minutes."}</p>
            </div>
          )}
          {board && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor="mom-group" className="text-[13px] font-semibold">
                Put new items in group
              </label>
              <select id="mom-group" name="groupId" defaultValue={initial.groupId} className="input">
                {board.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>

        <section className="panel flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-bold">Attendees</h2>
            <span className="text-xs text-muted">{attendees.size} selected</span>
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a person…" aria-label="Find a person" className="input ml-auto w-48 py-1 text-[13px]" />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {people
              .filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase()))
              .map((p) => (
                <label key={p.id} className="flex cursor-pointer items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[13px] has-checked:border-accent has-checked:bg-accent-soft">
                  <input
                    type="checkbox"
                    name="attendees"
                    value={p.id}
                    checked={attendees.has(p.id)}
                    onChange={(e) =>
                      setAttendees((s) => {
                        const n = new Set(s);
                        if (e.target.checked) n.add(p.id);
                        else n.delete(p.id);
                        return n;
                      })
                    }
                    className="size-3.5 accent-[var(--accent)]"
                  />
                  {p.name}
                </label>
              ))}
          </div>
          <TextArea name="externalAttendees" label="Guests (outside BOEMI)" rows={2} defaultValue={initial.externalAttendees} placeholder="Name — company, one per line" />
        </section>

        <section className="panel flex flex-col gap-3 p-4">
          <h2 className="font-bold">Notes</h2>
          <TextArea name="agenda" label="Agenda" rows={3} defaultValue={initial.agenda} />
          <div className="flex flex-col gap-1">
            <label htmlFor="mom-summary" className="text-[13px] font-semibold">
              Summary of the discussion
            </label>
            <textarea id="mom-summary" name="summary" rows={7} value={text.summary} onChange={(e) => setText((t) => ({ ...t, summary: e.target.value }))} className={`input ${err?.summary ? "border-bad" : ""}`} placeholder="What was discussed. Tag people with @Name — they get a notification when the MoM is published." />
            {err?.summary && <p className="text-xs text-bad">{err.summary}</p>}
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="mom-decisions" className="text-[13px] font-semibold">
              Decisions
            </label>
            <textarea id="mom-decisions" name="decisions" rows={4} value={text.decisions} onChange={(e) => setText((t) => ({ ...t, decisions: e.target.value }))} className="input" placeholder="One decision per line" />
          </div>
          <p className="text-xs text-muted" aria-live="polite">
            {tagged.length ? (
              <>
                Mentioned: <span className="font-semibold text-fg">{tagged.map((p) => p.name).join(", ")}</span>
              </>
            ) : (
              "Type @ followed by a name to tag someone (e.g. @Sri Wahyuni)."
            )}
          </p>
        </section>

        <section className="panel flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-bold">Action items</h2>
            <span className="text-xs text-muted">{board ? `→ ${board.name}` : "→ Tasks & Follow-up"}</span>
            <button type="button" className="btn ml-auto px-2.5 py-1 text-[13px]" onClick={() => setItems((r) => [...r, newRow()])}>
              + Action item
            </button>
          </div>
          {!items.length && <p className="text-[13px] text-muted">No action items yet. Each one gets a PIC and a due date, and lands on the PIC&apos;s board or task list when the MoM is published.</p>}
          <ol className="flex flex-col gap-2">
            {items.map((r, i) => (
              <li key={r.key} className="grid gap-2 rounded-lg border border-line p-2.5 md:grid-cols-[1.5rem_1fr_11rem_9rem_7.5rem_auto] md:items-center">
                <span className="text-xs font-semibold text-muted">{i + 1}.</span>
                {r.locked ? (
                  <>
                    <span className="text-[13px] font-semibold md:col-span-1">{r.description}</span>
                    <span className="text-[13px]">{people.find((p) => p.id === r.picId)?.name ?? "—"}</span>
                    <span className="text-[13px] tabular-nums">{r.dueOn || "—"}</span>
                    <span className="text-xs">
                      {r.locked.link ? (
                        <Link href={r.locked.link} className="font-semibold text-accent hover:underline">
                          {r.locked.label} ↗
                        </Link>
                      ) : (
                        r.locked.label
                      )}
                    </span>
                  </>
                ) : (
                  <>
                    <input aria-label={`Action item ${i + 1}`} value={r.description} onChange={(e) => set(r.key, { description: e.target.value })} placeholder="What needs to be done" className="input" />
                    <select aria-label={`PIC for action item ${i + 1}`} value={r.picId} onChange={(e) => set(r.key, { picId: e.target.value })} className="input">
                      <option value="">PIC…</option>
                      {picOptions.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                      {r.picId && !picOptions.some((p) => p.id === r.picId) && <option value={r.picId}>{people.find((p) => p.id === r.picId)?.name ?? "?"} (not allowed)</option>}
                    </select>
                    <input aria-label={`Due date for action item ${i + 1}`} type="date" value={r.dueOn} onChange={(e) => set(r.key, { dueOn: e.target.value })} className="input" />
                    <select aria-label={`Priority for action item ${i + 1}`} value={r.priority} onChange={(e) => set(r.key, { priority: e.target.value })} className="input">
                      {PRIORITIES.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                <button
                  type="button"
                  className="btn justify-self-end px-2 py-1 text-xs"
                  aria-label={r.locked ? `Unlink action item ${i + 1} (the item stays on the board)` : `Remove action item ${i + 1}`}
                  title={r.locked ? "Unlink — the board item / task stays" : "Remove"}
                  onClick={() => setItems((rows) => rows.filter((x) => x.key !== r.key))}
                >
                  ✕
                </button>
              </li>
            ))}
          </ol>
          {!board && <p className="text-xs text-muted">On a general MoM the PIC must be one of the attendees.</p>}
        </section>

        <footer className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur md:mx-0 md:rounded-xl md:border">
          {!state.ok && state.error && (
            <p role="alert" className="mr-auto text-[13px] text-bad">
              {state.error}
            </p>
          )}
          {state.ok && state.message && (
            <p role="status" className="mr-auto text-[13px] text-ok">
              {state.message}
            </p>
          )}
          {initial.id && (
            <Link href={`/projects/meetings/${initial.id}`} className="btn">
              Back
            </Link>
          )}
          {published ? (
            <button type="submit" name="intent" value="save" className="btn btn-primary" disabled={pending}>
              {pending ? "Saving…" : "Save changes"}
            </button>
          ) : (
            <>
              <button type="submit" name="intent" value={initial.id ? "save" : "draft"} className="btn" disabled={pending}>
                {pending ? "Saving…" : "Save draft"}
              </button>
              <button type="submit" name="intent" value="publish" className="btn btn-primary" disabled={pending}>
                Publish &amp; create tasks
              </button>
            </>
          )}
        </footer>
      </form>
    </FormCtx>
  );
}
