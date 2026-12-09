"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { updateItemField } from "@/app/actions/board-items";
import { moveTask } from "@/app/actions/tasks";
import { Kanban } from "@/components/board/kanban";
import { Pill } from "@/components/ui/pill";
import type { Tone } from "@/lib/labels";

export type ActionItemRow = {
  id: string;
  description: string;
  pic: string | null;
  picId: string;
  dueOn: string | null;
  priority: string | null;
  boardItemId: string | null;
  taskId: string | null;
  itemStatus: string | null;
  taskStatus: string | null;
  itemApproval: string | null;
  status: { label: string; done: boolean; tone: Tone };
  bucket: "todo" | "doing" | "done";
  labels: { key: string; label: string; category?: string }[];
  link: string | null;
  canChange: boolean;
};

const PRIORITY: Record<string, string> = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
const TASK_STATUSES = [
  ["open", "Open"],
  ["in_progress", "In progress"],
  ["waiting_approval", "Waiting approval"],
  ["done", "Done"],
] as const;
const COLUMNS = [
  { key: "todo", label: "Not started" },
  { key: "doing", label: "Working on it" },
  { key: "done", label: "Done" },
];
const day = (d: string | null) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }) : "—");

/**
 * Action items of a MoM as a small board: Table (change status in place) and
 * Kanban (drag between Not started / Working on it / Done). Changes go to the
 * real board item or task, so approval rules there still apply.
 */
export function ActionItems({ items, userId, today }: { items: ActionItemRow[]; userId: string; today: string }) {
  const router = useRouter();
  const [view, setView] = useState<"table" | "kanban">("table");
  const [msg, setMsg] = useState<{ text: string; tone: "ok" | "warn" | "bad" } | null>(null);
  const [pending, start] = useTransition();

  const setStatus = (r: ActionItemRow, value: string) =>
    start(async () => {
      const res = r.boardItemId ? await updateItemField({ itemId: r.boardItemId, field: "status", value }) : await moveTask({ taskId: r.taskId!, status: value as (typeof TASK_STATUSES)[number][0] });
      if (!res.ok) setMsg({ text: res.error, tone: "bad" });
      else setMsg(res.notice ? { text: res.notice, tone: "warn" } : { text: `Saved: ${r.description}`, tone: "ok" });
      router.refresh();
    });
  /** Kanban column → a status of that item's own board (or the task's). */
  const target = (r: ActionItemRow, col: string) => {
    if (r.taskId) return col === "todo" ? "open" : col === "doing" ? "in_progress" : "done";
    const cat = col === "todo" ? "not_started" : col === "doing" ? "working" : "done";
    return r.labels.find((l) => l.category === cat)?.key ?? null;
  };

  if (!items.length) return <p className="px-4 py-6 text-center text-[13px] text-muted">No action items.</p>;
  const done = items.filter((i) => i.status.done).length;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <div role="tablist" aria-label="Action items view" className="flex rounded-lg border border-line p-0.5 text-[13px]">
          {(["table", "kanban"] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`rounded-md px-2.5 py-1 capitalize ${view === v ? "bg-accent-soft font-semibold text-accent" : "text-muted"}`}>
              {v === "table" ? "Table" : "Kanban"}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">
          {done} of {items.length} done
        </span>
        <div className="ml-auto h-1.5 w-32 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round((done / items.length) * 100)}%` }} />
        </div>
      </div>
      {msg && (
        <p role="status" className={`px-4 pt-2 text-[13px] ${msg.tone === "bad" ? "text-bad" : msg.tone === "warn" ? "text-warn" : "text-ok"}`}>
          {msg.text}
        </p>
      )}

      {view === "table" ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-xs text-muted">
                <th className="px-4 py-2 font-semibold">Task</th>
                <th className="px-2 py-2 font-semibold">PIC</th>
                <th className="px-2 py-2 font-semibold">Due</th>
                <th className="px-2 py-2 font-semibold">Priority</th>
                <th className="px-4 py-2 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((r) => {
                const late = r.dueOn && !r.status.done && r.dueOn < today;
                return (
                  <tr key={r.id} className={r.picId === userId ? "bg-accent-soft/40" : ""}>
                    <td className="px-4 py-2">
                      <span className="font-semibold">{r.description}</span>
                      {r.link && (
                        <Link href={r.link} className="ml-2 whitespace-nowrap text-xs font-semibold text-accent hover:underline">
                          {r.boardItemId ? "Open item" : "Open tasks"} ↗
                        </Link>
                      )}
                    </td>
                    <td className="px-2 py-2">{r.pic}</td>
                    <td className={`px-2 py-2 tabular-nums ${late ? "font-semibold text-bad" : ""}`}>{day(r.dueOn)}</td>
                    <td className="px-2 py-2">{r.priority ? PRIORITY[r.priority] : "—"}</td>
                    <td className="px-4 py-2">
                      <span className="flex items-center gap-2">
                        {r.canChange && (r.boardItemId || r.taskId) ? (
                          <select
                            aria-label={`Status of ${r.description}`}
                            disabled={pending}
                            value={(r.boardItemId ? r.itemStatus : r.taskStatus) ?? ""}
                            onChange={(e) => setStatus(r, e.target.value)}
                            className="input w-auto py-1 text-[13px]"
                          >
                            {r.boardItemId
                              ? r.labels.map((l) => (
                                  <option key={l.key} value={l.key}>
                                    {l.label}
                                  </option>
                                ))
                              : TASK_STATUSES.map(([k, l]) => (
                                  <option key={k} value={k}>
                                    {l}
                                  </option>
                                ))}
                          </select>
                        ) : (
                          <Pill tone={r.status.tone}>{r.status.label}</Pill>
                        )}
                        {r.itemApproval === "pending" && <Pill tone="warn">⏳ Waiting approval</Pill>}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-3">
          <Kanban
            columns={COLUMNS}
            cards={items.map((r) => ({ ...r, column: r.bucket, movable: r.canChange && Boolean(r.boardItemId || r.taskId), title: r.description }))}
            minWidth={600}
            emptyText="—"
            onDrop={(card, col) => {
              if (card.bucket === col) return;
              const to = target(card, col);
              if (!to) return setMsg({ text: "This board has no status for that column.", tone: "bad" });
              setStatus(card, to);
            }}
            renderCard={(c) => (
              <article className="panel flex flex-col gap-1.5 p-3 text-[13px]">
                <span className="font-semibold">{c.description}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <span>{c.pic}</span>
                  {c.dueOn && <span className={c.dueOn < today && !c.status.done ? "font-semibold text-bad" : ""}>· due {day(c.dueOn)}</span>}
                  {c.priority && <span>· {PRIORITY[c.priority]}</span>}
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  <Pill tone={c.status.tone}>{c.status.label}</Pill>
                  {c.itemApproval === "pending" && <Pill tone="warn">⏳ Waiting approval</Pill>}
                  {c.link && (
                    <Link href={c.link} className="ml-auto text-xs font-semibold text-accent hover:underline" onPointerDown={(e) => e.stopPropagation()}>
                      Open ↗
                    </Link>
                  )}
                </span>
              </article>
            )}
          />
        </div>
      )}
    </div>
  );
}
