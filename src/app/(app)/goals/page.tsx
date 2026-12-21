import { GoalsBoard } from "@/components/GoalsBoard";
import { listGoals } from "@/lib/goals";

export const dynamic = "force-dynamic";

/** Long-term goals: a board of cards, each one a small markdown document. */
export default async function GoalsPage() {
  return <GoalsBoard initialGoals={await listGoals()} />;
}
