/**
 * The in-app backup: every note, journal entry, goal and image laid out as a
 * folder a person can browse — the folder tree mirrored, the journal filed by
 * year and month, pictures as real files with the notes' links pointed at
 * them — plus `notes.json`, the exact rows, for a restore.
 *
 * Pure: it takes the export payload and the image bytes and returns file
 * paths and contents. The browser fetches, this lays out, `zip.ts` packs.
 */

export type BackupNote = {
  id: string;
  kind: "scratch" | "saved" | "daily";
  content: string;
  title: string | null;
  journalDate: string | null;
  folderId: string | null;
  /** Set on a note attached to a goal; it's filed beside that goal. */
  goalId?: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BackupFolder = { id: string; name: string; parentId: string | null };
export type BackupImage = { id: string; mime: string };
export type BackupGoal = {
  id: string;
  title: string;
  content: string;
  area: string | null;
  status: string;
  targetDate: string | null;
  achievedAt: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};
export type BackupHabit = {
  id: string;
  title: string;
  cue: string | null;
  targetPerWeek: number;
  archivedAt: string | null;
  deletedAt?: string | null;
  createdAt: string;
};
export type BackupHabitCheck = { habitId: string; localDate: string; done: boolean };
export type BackupSession = {
  localDate: string;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  source: string;
  autoStopped: boolean;
};

export type BackupPayload = {
  notes: BackupNote[];
  folders: BackupFolder[];
  images: BackupImage[];
  goals?: BackupGoal[];
  habits?: BackupHabit[];
  habitChecks?: BackupHabitCheck[];
  workSessions?: BackupSession[];
};

export type BackupFile = { path: string; data: string | Uint8Array; modified?: Date };

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** A name that is safe as a file or folder name on every OS, still readable. */
export function safeName(name: string, fallback = "Untitled"): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

/** The first line with words on it, markdown stripped — how the app titles a note. */
function firstLine(content: string): string {
  const line = content.split("\n").find((candidate) => /\w/.test(candidate)) ?? "";
  return line
    .replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*)/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|==|~~|`)/g, "")
    .trim();
}

function journalName(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return `${key} ${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}`;
}

export function buildBackupFiles(
  payload: BackupPayload,
  imageBytes: Map<string, Uint8Array>,
  root: string,
): BackupFile[] {
  const files: BackupFile[] = [];
  const taken = new Set<string>();

  /** Adds a file, suffixing " (2)", " (3)"… when two notes share a name. */
  function add(dir: string[], name: string, ext: string, data: string | Uint8Array, modified?: Date): string {
    const base = [root, ...dir].join("/");
    let path = `${base}/${name}${ext}`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${base}/${name} (${n})${ext}`;
    taken.add(path.toLowerCase());
    files.push({ path, data, modified });
    return path;
  }

  // Images first, so note links can point at them.
  const imagePath = new Map<string, string>();
  for (const image of payload.images) {
    const bytes = imageBytes.get(image.id);
    if (!bytes) continue;
    const name = `${image.id}.${EXTENSIONS[image.mime] ?? "bin"}`;
    files.push({ path: `${root}/images/${name}`, data: bytes });
    imagePath.set(image.id.toLowerCase(), `images/${name}`);
  }

  /** Points /api/images/<id> links at the copied file, relative to the note's folder. */
  function relink(content: string, depth: number): string {
    const up = "../".repeat(depth);
    return content.replace(/\/api\/images\/([0-9a-f-]{36})/gi, (whole, id: string) => {
      const target = imagePath.get(id.toLowerCase());
      return target ? `${up}${target}` : whole;
    });
  }

  const folders = new Map(payload.folders.map((folder) => [folder.id, folder]));
  function folderPath(id: string | null): string[] {
    const parts: string[] = [];
    const seen = new Set<string>();
    for (let folder = id ? folders.get(id) : undefined; folder && !seen.has(folder.id); ) {
      seen.add(folder.id);
      parts.unshift(safeName(folder.name, "Folder"));
      folder = folder.parentId ? folders.get(folder.parentId) : undefined;
    }
    return parts;
  }

  function goalDir(goal: BackupGoal): string[] {
    const statusDir = { active: "In motion", paused: "Paused", achieved: "Achieved", archived: "Archived" }[
      goal.status
    ] ?? safeName(goal.status);
    return ["Goals", goal.deletedAt ? "Deleted" : statusDir];
  }
  const goalsById = new Map((payload.goals ?? []).map((goal) => [goal.id, goal]));

  for (const note of payload.notes) {
    const modified = new Date(note.updatedAt);
    const goal = note.goalId ? goalsById.get(note.goalId) : undefined;
    let dir: string[];
    let name: string;

    if (note.deletedAt) {
      dir = ["Trash"];
      name = safeName(note.title ?? (note.journalDate ? journalName(note.journalDate) : firstLine(note.content)));
    } else if (note.kind === "scratch") {
      dir = [];
      name = "Scratchpad";
    } else if (note.kind === "daily" && note.journalDate) {
      const [y, m] = note.journalDate.split("-").map(Number);
      dir = ["Journal", String(y), `${String(m).padStart(2, "0")} ${MONTHS[m - 1]}`];
      name = safeName(note.title ?? journalName(note.journalDate));
    } else if (goal) {
      dir = [...goalDir(goal), `${safeName(goal.title, "Untitled goal")} - ${note.journalDate ? "journal" : "notes"}`];
      name = safeName(note.title ?? (note.journalDate ? journalName(note.journalDate) : firstLine(note.content)));
    } else {
      dir = ["Notes", ...folderPath(note.folderId)];
      name = safeName(note.title ?? firstLine(note.content));
    }

    add(dir, name, ".md", relink(note.content, dir.length), modified);
  }

  for (const goal of payload.goals ?? []) {
    const dir = goalDir(goal);
    const header = [
      "---",
      `title: ${JSON.stringify(goal.title)}`,
      `status: ${goal.status}`,
      ...(goal.area ? [`area: ${JSON.stringify(goal.area)}`] : []),
      ...(goal.targetDate ? [`target: ${goal.targetDate}`] : []),
      ...(goal.achievedAt ? [`achieved: ${goal.achievedAt.slice(0, 10)}`] : []),
      `created: ${goal.createdAt.slice(0, 10)}`,
      "---",
      "",
      `# ${goal.title || "Untitled goal"}`,
      "",
    ].join("\n");
    add(dir, safeName(goal.title, "Untitled goal"), ".md", header + relink(goal.content, dir.length), new Date(goal.updatedAt));
  }

  // Habits: details up top, then every day done — readable as a log.
  const checks = new Map<string, string[]>();
  for (const check of payload.habitChecks ?? []) {
    if (check.done) checks.set(check.habitId, [...(checks.get(check.habitId) ?? []), check.localDate]);
  }
  for (const habit of payload.habits ?? []) {
    const days = (checks.get(habit.id) ?? []).sort();
    const dir = ["Habits", ...(habit.deletedAt ? ["Deleted"] : habit.archivedAt ? ["Archived"] : [])];
    const text = [
      "---",
      `title: ${JSON.stringify(habit.title)}`,
      ...(habit.cue ? [`cue: ${JSON.stringify(habit.cue)}`] : []),
      `target_per_week: ${habit.targetPerWeek}`,
      `created: ${habit.createdAt.slice(0, 10)}`,
      `check_ins: ${days.length}`,
      "---",
      "",
      `# ${habit.title}`,
      "",
      ...(habit.cue ? [habit.cue, ""] : []),
      "## Days done",
      "",
      ...(days.length ? days.map((day) => `- [x] ${day}`) : ["None yet."]),
      "",
    ].join("\n");
    add(dir, safeName(habit.title, "Untitled habit"), ".md", text);
  }

  const sessions = payload.workSessions ?? [];
  if (sessions.length) {
    const csv = [
      "local_date,started_at,ended_at,duration_seconds,hours,source,auto_stopped",
      ...sessions.map((row) =>
        [
          row.localDate,
          row.startedAt,
          row.endedAt ?? "",
          row.durationSeconds,
          (row.durationSeconds / 3600).toFixed(2),
          row.source,
          row.autoStopped,
        ].join(","),
      ),
    ].join("\n");
    files.push({ path: `${root}/work.csv`, data: `${csv}\n` });
  }

  const live = payload.notes.filter((note) => !note.deletedAt);
  const missing = payload.images.filter((image) => !imageBytes.has(image.id)).length;
  files.push({
    path: `${root}/README.md`,
    data: [
      `# Notepad backup`,
      "",
      `Taken ${new Date().toString()}.`,
      "",
      `- ${live.filter((n) => n.kind === "saved" && !(n.goalId && goalsById.has(n.goalId))).length} notes in \`Notes/\`, filed in their folders`,
      `- ${live.filter((n) => n.kind === "daily").length} journal entries in \`Journal/<year>/<month>/\``,
      `- ${(payload.goals ?? []).length} goals in \`Goals/\` (deleted ones in \`Goals/Deleted/\`), each goal's notes and journal in \`<goal> - notes/\` and \`<goal> - journal/\` folders beside it`,
      `- ${(payload.habits ?? []).length} habits in \`Habits/\`, each with every day it was done`,
      `- ${payload.notes.length - live.length} notes from the trash in \`Trash/\``,
      `- ${payload.images.length - missing} images in \`images/\`${missing ? ` (${missing} could not be fetched)` : ""}`,
      ...(sessions.length ? [`- ${sessions.length} work sessions in \`work.csv\``] : []),
      "",
      "Everything is plain markdown and opens in any editor. `notes.json` holds every",
      "row exactly as stored, which is what a restore would read.",
      "",
    ].join("\n"),
  });

  files.push({ path: `${root}/notes.json`, data: JSON.stringify(payload, null, 2) });

  return files;
}
