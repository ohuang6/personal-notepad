import { Editor } from "@/components/Editor";
import { MenuBar } from "@/components/MenuBar";
import { getScratchNote } from "@/lib/notes";

export const dynamic = "force-dynamic";

/**
 * The dashboard: a greeting and the scratchpad, and nothing else.
 *
 * The weekly work timer used to sit across the top. It was taken off the page
 * because it went unused; its data (`work_sessions`), routes and components
 * are all still in place, so putting `<WorkTimer>` back here restores it.
 */
export default async function DashboardPage() {
  const note = await getScratchNote();

  return (
    <>
      <MenuBar />
      <Editor
        key={note.id}
        noteId={note.id}
        kind="scratch"
        initialContent={note.content}
        journalDate={note.journalDate}
      />
    </>
  );
}
