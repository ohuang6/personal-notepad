import { NextResponse } from "next/server";

import { getRevision } from "@/lib/notes";
import { isUuid } from "@/lib/validate";

type Params = { params: Promise<{ id: string; revisionId: string }> };

/** One past version's full text. Restoring is the editor saving it as usual. */
export async function GET(_request: Request, { params }: Params) {
  const { id, revisionId } = await params;
  if (!isUuid(id) || !isUuid(revisionId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const revision = await getRevision(id, revisionId);
  if (!revision) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ revision: { ...revision, createdAt: revision.createdAt.toISOString() } });
}
