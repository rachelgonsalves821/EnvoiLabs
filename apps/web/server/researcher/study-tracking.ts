import { readGate1StudyTracking } from "@envoi-labs/services/study-tracking";
import { cookies } from "next/headers";
import { sessionClient } from "../auth/supabase";

export async function readResearcherStudyTracking(studyId: string) {
  const jar = await cookies();
  const client = sessionClient({ getAll: () => jar.getAll() });
  return client ? readGate1StudyTracking(client, studyId) : { status: 503 } as const;
}

export async function readCurrentFictionalPaymentProvenance(studyId: string): Promise<boolean> {
  const jar = await cookies();
  const client = sessionClient({ getAll: () => jar.getAll() });
  if (!client) return false;
  const { data, error } = await client.rpc("read_gate2_current_researcher_receipt", {
    supplied_study_id: studyId,
  });
  return !error && data !== null && typeof data === "object" &&
    !Array.isArray(data) && data.simulationProvenance === "fictional";
}
