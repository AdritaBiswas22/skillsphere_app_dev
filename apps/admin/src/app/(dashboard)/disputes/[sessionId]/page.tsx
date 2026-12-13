import type { Metadata } from "next";
import { DisputeDetailView } from "@/components/disputes/dispute-detail";

export const metadata: Metadata = { title: "Dispute" };

/**
 * One dispute. Only the session id comes from the address; the dispute is
 * loaded in the browser with the in-memory access token. A new id starts
 * from scratch (key), so one dispute's data is never shown for another.
 */
export default async function DisputePage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return <DisputeDetailView key={sessionId} sessionId={sessionId} />;
}
