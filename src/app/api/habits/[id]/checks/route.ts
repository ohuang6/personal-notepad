import { NextResponse } from "next/server";

import { isCheckDate } from "@/lib/habit-rules";
import { setCheck } from "@/lib/habits";
import { isUuid } from "@/lib/validate";

type Params = { params: Promise<{ id: string }> };

/** `{ date: "YYYY-MM-DD", done: boolean }` — the browser's local day. */
export async function PUT(request: Request, { params }: Params) {
  const { id } = await params;
  if (!isUuid(id)) return NextResponse.json({ error: "Not a habit id" }, { status: 400 });

  const body = await request.json().catch(() => null);
  const serverToday = new Date().toISOString().slice(0, 10);
  if (!isCheckDate(body?.date, serverToday)) {
    return NextResponse.json({ error: "date must be a real day, not in the future" }, { status: 400 });
  }
  if (typeof body?.done !== "boolean") return NextResponse.json({ error: "done must be true or false" }, { status: 400 });

  return (await setCheck(id, body.date, body.done))
    ? NextResponse.json({ ok: true })
    : NextResponse.json({ error: "That habit doesn't exist" }, { status: 404 });
}
