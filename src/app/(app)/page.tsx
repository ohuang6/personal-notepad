import { redirect } from "next/navigation";

/**
 * There is no dashboard: the scratchpad is the landing page. `/` stays a valid
 * address (sign-in, old bookmarks) and simply forwards there.
 */
export default function Home() {
  redirect("/scratchpad");
}
