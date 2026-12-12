import type { Metadata } from "next";
import { DisputeList } from "@/components/disputes/dispute-list";

export const metadata: Metadata = { title: "Disputes" };

/**
 * The dispute list. Only the tab to start on is read here; the disputes
 * themselves are loaded in the browser with the in-memory access token.
 */
export default async function DisputesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { state } = await searchParams;
  return (
    <DisputeList initialState={state === "resolved" ? "resolved" : "open"} />
  );
}
