import type { NextRequest } from "next/server";
import { Inngest } from "inngest";
import { createRecordProbeUploadClockHandler,
} from "../../../../../server/respondent/probe-prompt";
import { gate3ProbeFixtureConfig,
} from "../../../../../server/platform/gate3-probe-fixture-runtime";
import { awaitGate3ProbeAfterReceipt, awaitGate3ProbeAfterSend,
} from "../../../../../server/platform/gate3-probe-race-fixture";

const fixture = gate3ProbeFixtureConfig(process.env);
const client = fixture ? new Inngest({ id: "envoi-labs", ...fixture.client }) : null;
const record = createRecordProbeUploadClockHandler(client
  ? async (event, signal) => {
    if (signal.aborted) throw new Error("fictional probe wake cancelled");
    await client.send(event);
    await awaitGate3ProbeAfterSend(event.data.answerId);
  } : undefined, fixture ? awaitGate3ProbeAfterReceipt : undefined);

export function POST(request: NextRequest) { return record(request); }
