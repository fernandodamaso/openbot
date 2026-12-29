import { routineReportMessageId } from "@openbot/contracts/ipc";
import type { AgentMessage, RoutineRunMarkerModel } from "@openbot/ui/data";
import { startsDay } from "./agent-message-timeline";

const RUNS_BEFORE_FOLDING = 3;
const REPORT_PREFIX = routineReportMessageId("");

interface ReportedRun {
  card: AgentMessage;
  marker: RoutineRunMarkerModel;
  reports: AgentMessage[];
}

export function foldRoutineReports(
  messages: readonly AgentMessage[],
  openReportIds: ReadonlySet<string>,
  firstUnreadMessageId?: string | null,
): AgentMessage[] {
  const readCount = readMessageCount(messages, firstUnreadMessageId);
  const rows: AgentMessage[] = [];
  let stretch: AgentMessage[] = [];
  const closeStretch = () => {
    rows.push(...foldStretch(stretch, openReportIds));
    stretch = [];
  };
  for (const message of messages.slice(0, readCount)) {
    if (!routineCard(message) && !message.id.startsWith(REPORT_PREFIX)) {
      closeStretch();
      rows.push(message);
      continue;
    }
    const previous = stretch.at(-1);
    if (previous && startsDay(previous, message)) closeStretch();
    stretch.push(message);
  }
  closeStretch();
  return [...rows, ...messages.slice(readCount)];
}

function readMessageCount(messages: readonly AgentMessage[], firstUnreadMessageId?: string | null): number {
  if (!firstUnreadMessageId) return messages.length;
  return Math.max(
    0,
    messages.findIndex((message) => message.id === firstUnreadMessageId),
  );
}

function foldStretch(stretch: readonly AgentMessage[], openReportIds: ReadonlySet<string>): readonly AgentMessage[] {
  const runs = reportedRuns(stretch);
  const folded = foldedRuns(runs, openReportIds);
  if (folded.size === 0) return stretch;
  const grouped = runs.filter(joinsGroup);
  const first = grouped[0];
  if (!first) return stretch;
  const hidden = new Set([
    ...grouped.map((run) => run.card.id),
    ...[...folded].flatMap((run) => run.reports.map((report) => report.id)),
  ]);
  const group: AgentMessage = {
    ...first.card,
    actionMarker: {
      kind: "routine-run-cards",
      timestamp: first.marker.timestamp,
      runs: grouped.map((run) => ({
        id: run.card.id,
        marker: folded.has(run) ? { ...run.marker, foldedReport: foldedReport(run) } : run.marker,
      })),
    },
  };
  return [group, ...stretch.filter((message) => !hidden.has(message.id))];
}

function reportedRuns(stretch: readonly AgentMessage[]): ReportedRun[] {
  const runs: ReportedRun[] = [];
  for (const message of stretch) {
    const marker = routineCard(message);
    if (marker) runs.push({ card: message, marker, reports: [] });
    else runs.findLast((run) => reportsRun(message.id, run.marker.runId))?.reports.push(message);
  }
  return runs;
}

function reportsRun(messageId: string, runId: string): boolean {
  const reportId = routineReportMessageId(runId);
  return messageId === reportId || messageId.startsWith(`${reportId}:`);
}

function foldedRuns(runs: readonly ReportedRun[], openReportIds: ReadonlySet<string>): ReadonlySet<ReportedRun> {
  const byRoutine = new Map<string, ReportedRun[]>();
  for (const run of runs) {
    if (run.reports.length === 0) continue;
    const reported = byRoutine.get(run.marker.routineId);
    if (reported) reported.push(run);
    else byRoutine.set(run.marker.routineId, [run]);
  }
  const folded = new Set<ReportedRun>();
  for (const reported of byRoutine.values()) {
    if (reported.length < RUNS_BEFORE_FOLDING) continue;
    for (const run of reported.slice(0, -1)) {
      if (run.marker.status === "succeeded" && run.reports.every((report) => foldableReport(report, openReportIds)))
        folded.add(run);
    }
  }
  return folded;
}

function joinsGroup({ marker, reports }: ReportedRun): boolean {
  if (marker.status === "succeeded" || marker.status === "cancelled") return true;
  return (marker.status === "failed" || marker.status === "interrupted") && reports.length > 0;
}

function foldableReport(report: AgentMessage, openReportIds: ReadonlySet<string>): boolean {
  return (
    !openReportIds.has(report.id) &&
    (report.kind === undefined || report.kind === "text") &&
    !report.streaming &&
    !report.attachments?.length &&
    !report.voiceRecording &&
    !report.reaction &&
    !report.reactions?.length &&
    !report.questionPrompt &&
    !report.uiBlock &&
    !report.nearPayment
  );
}

function foldedReport(run: ReportedRun): NonNullable<RoutineRunMarkerModel["foldedReport"]> {
  return {
    messageIds: run.reports.map((report) => report.id),
    text: run.reports.map((report) => report.body.trim()).join("\n"),
  };
}

function routineCard(message: AgentMessage): RoutineRunMarkerModel | undefined {
  const marker = message.actionMarker;
  return marker?.kind === "routine-run" && marker.card ? marker : undefined;
}
