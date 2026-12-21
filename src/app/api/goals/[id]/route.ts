import { NextResponse } from "next/server";

import { parseGoalPatch } from "@/lib/goal-rules";
import { restoreGoal, softDeleteGoal, updateGoal } from "@/lib/goals";
import { isUuid } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not a goal id" }, { status: 400 });

  const body = await request.json().catch(() => null);

  // Undoing a delete.
  if (body?.restore === true) {
    const goal = await restoreGoal(id);
    if (!goal) return NextResponse.json({ error: "That goal isn't deleted" }, { status: 404 });
    return NextResponse.json({ goal, updatedAt: goal.updatedAt });
  }

  const patch = parseGoalPatch(body);
  if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });

  const goal = await updateGoal(id, patch);
  if (!goal) return NextResponse.json({ error: "That goal doesn't exist" }, { status: 404 });

  return NextResponse.json({ goal, updatedAt: goal.updatedAt });
}

/**
 * Soft delete: the goal is hidden but its row stays (restorable with
 * `{ restore: true }`, and included in every backup). There is no hard delete.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not a goal id" }, { status: 400 });

  const deleted = await softDeleteGoal(id);
  if (!deleted) return NextResponse.json({ error: "That goal doesn't exist" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
