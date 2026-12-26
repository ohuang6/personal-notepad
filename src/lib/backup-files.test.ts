import { describe, expect, it } from "vitest";

import { buildBackupFiles, safeName, type BackupPayload } from "./backup-files";
import { crc32, createZip } from "./zip";

const IMG = "11111111-2222-3333-4444-555555555555";
const FOLDER = "aaaaaaaa-0000-0000-0000-000000000001";
const CHILD = "aaaaaaaa-0000-0000-0000-000000000002";
const GOAL = "gggggggg-0000-0000-0000-000000000001";

function note(over: Partial<BackupPayload["notes"][number]>): BackupPayload["notes"][number] {
  return {
    id: crypto.randomUUID(),
    kind: "saved",
    content: "",
    title: null,
    journalDate: null,
    folderId: null,
    deletedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...over,
  };
}

const payload: BackupPayload = {
  folders: [
    { id: FOLDER, name: "Work", parentId: null },
    { id: CHILD, name: "Q1: plans", parentId: FOLDER },
  ],
  images: [{ id: IMG, mime: "image/png" }],
  notes: [
    note({ kind: "scratch", content: "scratch text" }),
    note({ content: "# Ideas\nmore", folderId: CHILD }),
    note({ content: "# Ideas\nsecond copy", folderId: CHILD }),
    note({ content: `look ![](/api/images/${IMG})` }),
    note({ kind: "daily", journalDate: "2026-12-21", content: "today" }),
    note({ content: "gone", deletedAt: "2026-12-02T00:00:00.000Z" }),
    note({ content: `# Shoe research\nfound ![](/api/images/${IMG})`, goalId: GOAL }),
    note({ content: "sent two emails", goalId: GOAL, journalDate: "2026-12-21" }),
    note({ content: "one reply", goalId: GOAL, journalDate: "2026-12-21" }),
    note({ content: "# Orphan\nits goal is not in this backup", goalId: "gggggggg-0000-0000-0000-00000000dead" }),
  ],
  habits: [
    {
      id: "hhhhhhhh-0000-0000-0000-000000000001",
      title: "Read 15 minutes",
      cue: "every night before bed",
      targetPerWeek: 7,
      archivedAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ],
  habitChecks: [
    { habitId: "hhhhhhhh-0000-0000-0000-000000000001", localDate: "2026-12-21", done: true },
    { habitId: "hhhhhhhh-0000-0000-0000-000000000001", localDate: "2026-12-20", done: true },
    { habitId: "hhhhhhhh-0000-0000-0000-000000000001", localDate: "2026-12-19", done: false },
  ],
  goals: [
    {
      id: GOAL,
      title: "Run a marathon",
      content: "- [ ] 10k",
      area: "Health",
      status: "active",
      targetDate: "2027-10-01",
      achievedAt: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
  ],
};

describe("buildBackupFiles", () => {
  const files = buildBackupFiles(payload, new Map([[IMG, new Uint8Array([1, 2, 3])]]), "root");
  const paths = files.map((file) => file.path);
  const text = (path: string) => files.find((file) => file.path === path)?.data as string;

  it("mirrors folders, files the journal by date and keeps duplicates apart", () => {
    expect(paths).toContain("root/Scratchpad.md");
    expect(paths).toContain("root/Notes/Work/Q1- plans/Ideas.md");
    expect(paths).toContain("root/Notes/Work/Q1- plans/Ideas (2).md");
    expect(paths).toContain("root/Journal/2026/12 December/2026-12-21 Monday.md");
    expect(paths).toContain("root/Trash/gone.md");
    expect(paths).toContain("root/Goals/In motion/Run a marathon.md");
    expect(paths).toContain("root/images/11111111-2222-3333-4444-555555555555.png");
    expect(paths).toContain("root/notes.json");
  });

  it("includes every note exactly once, with its text intact", () => {
    const md = files.filter(
      (file) =>
        file.path.endsWith(".md") &&
        !/\/Goals\/[^/]+\/[^/]+\.md$/.test(file.path) && // the goals themselves
        !file.path.includes("/Habits/") &&
        !file.path.endsWith("README.md"),
    );
    expect(md).toHaveLength(payload.notes.length);
    expect(text("root/Notes/Work/Q1- plans/Ideas (2).md")).toBe("# Ideas\nsecond copy");
  });

  it("points image links at the copied files", () => {
    expect(text("root/Notes/look.md")).toBe(`look ![](../images/${IMG}.png)`);
  });

  it("keeps the full rows in notes.json", () => {
    expect(JSON.parse(text("root/notes.json"))).toEqual(payload);
  });

  it("writes each habit with the days it was done, unticked days left out", () => {
    const habit = text("root/Habits/Read 15 minutes.md");
    expect(habit).toContain("check_ins: 2");
    expect(habit).toContain("- [x] 2026-12-20\n- [x] 2026-12-21");
    expect(habit).not.toContain("2026-12-19");
  });

  it("files a goal's notes beside the goal, and a note whose goal is missing under Notes", () => {
    expect(text("root/Goals/In motion/Run a marathon - notes/Shoe research.md")).toBe(
      `# Shoe research\nfound ![](../../../images/${IMG}.png)`,
    );
    expect(paths).toContain("root/Notes/Orphan.md");
  });

  it("files a goal's journal by day beside the goal, several entries a day kept apart", () => {
    const dir = "root/Goals/In motion/Run a marathon - journal";
    expect(text(`${dir}/2026-12-21 Monday.md`)).toBe("sent two emails");
    expect(text(`${dir}/2026-12-21 Monday (2).md`)).toBe("one reply");
  });

  it("writes goal details as front matter", () => {
    expect(text("root/Goals/In motion/Run a marathon.md")).toContain('area: "Health"\ntarget: 2027-10-01');
  });
});

describe("safeName", () => {
  it("strips characters no filesystem accepts", () => {
    expect(safeName('a/b:c*?"<>|d')).toBe("a-b-c-d");
    expect(safeName("...")).toBe("Untitled");
  });
});

describe("zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("writes a well-formed archive", () => {
    const zip = createZip([
      { path: "a/b.md", data: "héllo" },
      { path: "c.bin", data: new Uint8Array([0, 255]) },
    ]);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
  });
});
