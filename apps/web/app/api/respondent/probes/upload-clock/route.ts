import type { NextRequest } from "next/server";
import { Inngest } from "inngest";
import { createRecordProbeUploadClockHandler,
} from "../../../../../server/respondent/probe-prompt";
import { gate3ProbeFixtureConfig,
} from "../../../../../server/platform/gate3-probe-fixture-runtime";
import { gate1SavedAnswerFixtureConfig } from
  "../../../../../server/platform/gate1-saved-answer-fixture-runtime";
import { uploadReceiptWorkerEvents } from
  "../../../../../server/platform/gate3-probe-wake";
import { awaitGate3ProbeAfterReceipt, awaitGate3ProbeAfterSend,
} from "../../../../../server/platform/gate3-probe-race-fixture";

const fixture = gate3ProbeFixtureConfig(process.env);
const savedAnswerFixture = gate1SavedAnswerFixtureConfig(process.env);
const client = fixture && savedAnswerFixture
  ? new Inngest({ id: "envoi-labs", ...fixture.client }) : null;
const record = createRecordProbeUploadClockHandler(client
  ? async (event, signal) => {
    if (signal.aborted) throw new Error("fictional probe wake cancelled");
    const events = uploadReceiptWorkerEvents(event.data.answerId);
    if (!events) throw new Error("fictional answer ID unavailable");
    await client.send([...events]);
    await awaitGate3ProbeAfterSend(event.data.answerId);
  } : undefined, fixture ? awaitGate3ProbeAfterReceipt : undefined);

export function POST(request: NextRequest) { return record(request); }
