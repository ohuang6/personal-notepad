import { Editor } from "@/components/Editor";
import { MenuBar } from "@/components/MenuBar";
import { getScratchNote } from "@/lib/notes";

export const dynamic = "force-dynamic";

/**
 * The scratchpad, on a page of its own: one persistent page of whatever's in
 * your head. It used to be the dashboard; it is the same singleton row.
 */
export default async function ScratchpadPage() {
  const note = await getScratchNote();

  return (
    <>
      <MenuBar />
      <Editor
        key={note.id}
        noteId={note.id}
        kind="scratch"
        initialContent={note.content}
        initialUpdatedAt={note.updatedAt}
        journalDate={note.journalDate}
      />
    </>
  );
}
