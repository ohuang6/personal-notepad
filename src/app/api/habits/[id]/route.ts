import { NextResponse } from "next/server";

import { parseHabitPatch } from "@/lib/habit-rules";
import { restoreHabit, softDeleteHabit, updateHabit } from "@/lib/habits";
import { isUuid } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not a habit id" }, { status: 400 });
  const body = await request.json().catch(() => null);

  if (body?.restore === true) {
    return (await restoreHabit(id))
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "That habit doesn't exist" }, { status: 404 });
  }

  const patch = parseHabitPatch(body);
  if (typeof patch === "string") return NextResponse.json({ error: patch }, { status: 400 });
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });
  if (patch.title === "") return NextResponse.json({ error: "A habit needs a name" }, { status: 400 });

  return (await updateHabit(id, patch))
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "That habit doesn't exist" }, { status: 404 });
}

/** Soft delete: hidden, restorable, and still in every backup with its history. */
export async function DELETE(_request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not a habit id" }, { status: 400 });
  return (await softDeleteHabit(id))
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "That habit doesn't exist" }, { status: 404 });
}
