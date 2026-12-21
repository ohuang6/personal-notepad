import { HabitsBoard } from "@/components/HabitsBoard";
import { listHabits } from "@/lib/habits";

export const dynamic = "force-dynamic";

/** Habits: check off each day, watch the streaks and the grid fill in. */
export default async function HabitsPage() {
  return <HabitsBoard initialHabits={await listHabits()} />;
}
