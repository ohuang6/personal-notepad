import { JournalPage } from "@/components/JournalPage";

/**
 * The journal, as a page. Everything it shows is already in AppShell's memory
 * (the layout sends every entry), so there is nothing to fetch here.
 */
export default function Journal() {
  return <JournalPage />;
}
