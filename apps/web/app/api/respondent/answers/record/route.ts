import type { NextRequest } from "next/server";
import { Inngest } from "inngest";
import { createRecordAnswerHandler } from "../../../../../server/respondent/interview-write";
import { gate1SavedAnswerFixtureConfig } from
  "../../../../../server/platform/gate1-saved-answer-fixture-runtime";

const fixture = gate1SavedAnswerFixtureConfig(process.env);
const client = fixture ? new Inngest({ id: "envoi-labs", isDev: true }) : null;
const record = createRecordAnswerHandler(client ? async (event, signal) => {
  if (signal.aborted) throw new Error("fictional answer wake cancelled");
  await client.send(event);
} : undefined);

export function POST(request: NextRequest) { return record(request); }
