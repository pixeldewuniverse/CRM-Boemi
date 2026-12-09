import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";
import { cancelApprovals, submitForApproval, type Step } from "@/lib/approvals";
import { logActivity } from "@/lib/boards/write";
import { isManager } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";

/**
 * Approval for tasks, on top of the generic approval engine.
 *
 *   Board items   board setting "Require approval to complete": moving an item
 *                 to a Done status asks for approval first (the item keeps its
 *                 status, marked "Waiting approval"); board owners and
 *                 department heads finish directly. Any item can also get a
 *                 plain sign-off ("Request approval", kind = review).
 *   Tasks         Setting → tasks.completionApproval: "assigned" (tasks someone
 *                 else gave you), "all", or "off". Moving a task to Done (or to
 *                 the Waiting approval column) asks for approval; its creator
 *                 and managers finish directly.
 *
 * Approvers: the person the requester picked, else an active workflow
 * (Setting → Approval Workflows: "Board item" / "Task"), else the board owner /
 * the task's creator, else the requester's department head / manager.
 */

const userStep = (userId: string, label: string): Step => ({ approverType: "user", roles: [], userId, label });
const headStep: Step = { approverType: "department_head", roles: [], userId: null, label: "Head of requester's department" };
const managerStep: Step = { approverType: "direct_manager", roles: [], userId: null, label: "Requester's direct manager" };

async function nameOf(id: string) {
  const [u] = await getDb().select({ name: schema.users.name, active: schema.users.active }).from(schema.users).where(eq(schema.users.id, id));
  return u?.active ? u.name : null;
}

export const itemLink = (boardId: string, itemId: string) => `/projects/${boardId}?view=table&item=${itemId}`;

/** Ask for approval on a board item. `targetStatus` set = completion approval. */
export async function requestBoardItemApproval(
  user: CurrentUser,
  item: { id: string; name: string; boardId: string },
  board: { name: string; ownerId: string | null },
  opts: { kind: "complete" | "review"; targetStatus?: string | null; approverId?: string; note?: string },
) {
  let steps: Step[] | undefined;
  if (opts.approverId) {
    const name = await nameOf(opts.approverId);
    if (!name) return { ok: false as const, error: "Pick an active approver." };
    if (opts.approverId === user.id) return { ok: false as const, error: "You can't approve your own request." };
    steps = [userStep(opts.approverId, name)];
  }
  const ownerName = board.ownerId && board.ownerId !== user.id ? await nameOf(board.ownerId) : null;
  const fallbackSteps = [ownerName && board.ownerId ? userStep(board.ownerId, `Board owner (${ownerName})`) : headStep];
  const db = getDb();
  await db
    .update(schema.boardItems)
    .set({ approvalState: "pending", approvalKind: opts.kind, approvalTargetStatus: opts.targetStatus ?? null, approvalNote: opts.note?.trim() || null })
    .where(eq(schema.boardItems.id, item.id));
  await logActivity(db, item.id, user.id, "approval", null, opts.kind === "complete" ? "requested (to complete)" : `requested${opts.note ? `: ${opts.note.trim()}` : ""}`);
  const res = await submitForApproval({
    entityType: "board_item",
    entityId: item.id,
    amount: 0,
    title: `${opts.kind === "complete" ? "Complete" : "Approve"}: ${item.name} · ${board.name}`,
    link: itemLink(item.boardId, item.id),
    requesterId: user.id,
    steps,
    fallbackSteps,
  });
  return { ok: true as const, requestId: res.status === "pending" ? res.requestId : null };
}

/** Withdraw a pending item approval (status changed away, or the requester cancels). */
export async function cancelBoardItemApproval(itemId: string, actorId: string) {
  const db = getDb();
  await cancelApprovals("board_item", itemId);
  await db.update(schema.boardItems).set({ approvalState: null, approvalKind: null, approvalTargetStatus: null }).where(and(eq(schema.boardItems.id, itemId), eq(schema.boardItems.approvalState, "pending")));
  await logActivity(db, itemId, actorId, "approval", "pending", "cancelled");
}

/** Does finishing this task need an approval, for this user? */
export async function taskNeedsApproval(user: CurrentUser, task: { assigneeId: string; createdBy: string | null }) {
  const { completionApproval } = await getSetting("tasks");
  if (completionApproval === "off") return false;
  // Whoever gave the task (and managers) can close it directly.
  if (task.createdBy === user.id && task.assigneeId !== user.id) return false;
  if (isManager(user) && task.assigneeId !== user.id) return false;
  if (completionApproval === "all") return true;
  return Boolean(task.createdBy && task.createdBy !== task.assigneeId);
}

export async function requestTaskApproval(user: CurrentUser, task: { id: string; title: string; assigneeId: string; createdBy: string | null }, approverId?: string) {
  let steps: Step[] | undefined;
  if (approverId) {
    const name = await nameOf(approverId);
    if (!name || approverId === user.id) return { ok: false as const, error: "Pick another active approver." };
    steps = [userStep(approverId, name)];
  }
  const creatorName = task.createdBy && task.createdBy !== user.id ? await nameOf(task.createdBy) : null;
  const fallbackSteps = [creatorName && task.createdBy ? userStep(task.createdBy, `Task creator (${creatorName})`) : managerStep];
  await getDb().update(schema.tasks).set({ status: "waiting_approval", completedAt: null }).where(eq(schema.tasks.id, task.id));
  const res = await submitForApproval({ entityType: "task", entityId: task.id, amount: 0, title: `Complete: ${task.title}`, link: "/sales/tasks", requesterId: user.id, steps, fallbackSteps });
  return { ok: true as const, requestId: res.status === "pending" ? res.requestId : null };
}
