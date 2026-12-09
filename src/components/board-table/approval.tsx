"use client";

import { useState, useTransition } from "react";
import { requestItemApproval, withdrawItemApproval } from "@/app/actions/board-items";
import type { ItemRow } from "./types";
import type { CellCtx } from "./cells";

/** Small badge on cells and cards: Waiting approval / Approved / Rejected. */
export function ApprovalBadge({ item, className = "" }: { item: Pick<ItemRow, "approvalState" | "approvalKind" | "approvalNote">; className?: string }) {
  if (!item.approvalState) return null;
  const s = item.approvalState;
  const text = s === "pending" ? (item.approvalKind === "complete" ? "Waiting approval to finish" : "Waiting approval") : s === "approved" ? "Approved" : "Rejected";
  const tone = s === "pending" ? "bg-warn-soft text-warn" : s === "approved" ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad";
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${tone} ${className}`} title={item.approvalNote ?? undefined}>
      {s === "pending" ? "⏳" : s === "approved" ? "✓" : "✕"} {text}
    </span>
  );
}

/** Item panel section: current approval + Request approval / Withdraw. */
export function ApprovalSection({ item, ctx, requireApproval }: { item: ItemRow; ctx: CellCtx; requireApproval: boolean }) {
  const [open, setOpen] = useState(false);
  const [approver, setApprover] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const can = ctx.editable(item);
  const run = (fn: () => ReturnType<typeof requestItemApproval>) =>
    start(async () => {
      const r = await fn();
      ctx.settle(item, r);
      if (r.ok) {
        setOpen(false);
        setNote("");
      }
    });

  return (
    <section className="flex flex-col gap-2" aria-label="Approval">
      <h3 className="flex items-center gap-2 font-bold">
        Approval <ApprovalBadge item={item} />
      </h3>
      <p className="text-xs text-muted">
        {requireApproval ? "This board needs an approval to finish items: setting the status to Done sends it to the board owner (or the workflow in Setting → Approval Workflows)." : "Ask the board owner — or someone you pick — to sign this item off."}
      </p>
      {item.approvalState === "rejected" && item.approvalNote && <p className="rounded-lg bg-bad-soft px-3 py-2 text-[13px]">Rejected: {item.approvalNote}</p>}
      {item.approvalState === "approved" && item.approvalNote && <p className="rounded-lg bg-ok-soft px-3 py-2 text-[13px]">Approved: {item.approvalNote}</p>}
      {can && item.approvalState === "pending" && (
        <button type="button" disabled={pending} className="btn self-start px-2.5 py-1 text-[13px]" onClick={() => run(() => withdrawItemApproval({ itemId: item.id }))}>
          Withdraw request
        </button>
      )}
      {can && item.approvalState !== "pending" && !open && (
        <button type="button" className="btn self-start px-2.5 py-1 text-[13px]" onClick={() => setOpen(true)}>
          Request approval
        </button>
      )}
      {open && (
        <div className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            Approver
            <select value={approver} onChange={(e) => setApprover(e.target.value)} className="input font-normal">
              <option value="">Board owner / workflow (default)</option>
              {ctx.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">
            Note (optional)
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="input font-normal" placeholder="What should the approver check?" />
          </label>
          <div className="flex gap-2">
            <button type="button" disabled={pending} className="btn btn-primary px-2.5 py-1 text-[13px]" onClick={() => run(() => requestItemApproval({ itemId: item.id, approverId: approver || undefined, note: note || undefined }))}>
              Send request
            </button>
            <button type="button" className="btn px-2.5 py-1 text-[13px]" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
