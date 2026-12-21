import { NextResponse } from "next/server";

import { parseHabitPatch } from "@/lib/habit-rules";
import { createHabit, listHabits } from "@/lib/habits";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ habits: await listHabits() });
}

export async function POST(request: Request) {
  const patch = parseHabitPatch((await request.json().catch(() => null)) ?? {});
  if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
  if (!patch.title) return NextResponse.json({ error: "Give the habit a name" }, { status: 400 });
  return NextResponse.json({ habit: await createHabit(patch) }, { status: 201 });
}
