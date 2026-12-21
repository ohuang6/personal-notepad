import { NextResponse } from "next/server";

import { parseGoalPatch } from "@/lib/goal-rules";
import { createGoal, listGoals } from "@/lib/goals";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ goals: await listGoals() });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const patch = parseGoalPatch(body ?? {});
  if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });

  const goal = await createGoal(patch);
  return NextResponse.json({ goal }, { status: 201 });
}
