import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type AgentModelOption,
  agentProviderDescriptor,
  type ConversationPlan,
  type ConversationPlanStepStatus,
  type ConversationTraceStep,
  isReasoningEffort,
  type RoutineRunStatus,
  type RoutineSchedule,
} from "@openbot/contracts/ipc";
import { Schema } from "effect";
import { withBackgroundEffort } from "../src/backend/agent/background-model";
import { LOCAL_PAGE_NOT_OPENED } from "../src/backend/agent/client-browser-tools";
import {
  browserPageSummary,
  type FinishCheckInput,
  FinishCheckResult,
  finishCheckAwaitsWork,
  finishCheckGap,
  finishCheckNeedsUser,
  finishCheckPrompt,
  historySearchSummary,
  ROUTINE_RUN_AUTHOR,
  routineListSummary,
  routineResultSummary,
} from "../src/backend/agent/finish-check";
import { lightModelId } from "../src/backend/agent/model-choice";
import { generateTextWithoutTools, startToolless, stopToolless } from "../src/backend/agent/profile-generation";
import {
  type ActiveRoutine,
  RoutineRestCheckResult,
  routineDoesRest,
  routineRestCheckPrompt,
} from "../src/backend/agent/routine-rest-check";
import {
  openWorkAfterMessageCheck,
  type UnclearMessageCheckInput,
  UnclearMessageCheckResult,
  unclearMessageCheckPrompt,
} from "../src/backend/agent/unclear-message-check";
import type { AgentClient } from "../src/backend/agent-client";
import { CodexAppServerClient } from "../src/backend/app-server-client";
import { ClaudeAgentClient } from "../src/backend/claude-client";
import { type AgentCliInfo, cliPathEnvironment, resolveClaudeCli, resolveCodexCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { type AppServerNotification, getArray, getRecord, getString, isRecord } from "../src/backend/protocol";
import { NO_PROVIDER_CREDENTIALS, requireProviderDriver } from "../src/backend/provider-drivers";
import { extractJsonObject } from "../src/backend/structured-output";
import { observedQuery } from "./claude-agent-harness";

const OUT = resolve(import.meta.dirname, "../.openbot-build/finish-check-bench");
const TIMEOUT_MS = 120_000;

type Label = "continue" | "stop";
interface Case {
  name: string;
  label: Label;
  verdict: FinishCheckResult["verdict"];
  input: FinishCheckInput;
  onlyStopsPlan?: true;
  activeRoutines?: readonly ActiveRoutine[];
}

let stepCount = 0;
function tool(command: string, failed?: string): ConversationTraceStep {
  stepCount += 1;
  return {
    id: `step-${stepCount}`,
    kind: "tool",
    command,
    startedAt: "2026-11-18T10:00:00.000Z",
    endedAt: "2026-11-18T10:00:01.000Z",
    ...(failed ? { failed: true as const, error: failed } : {}),
  };
}
function toolCall(
  name: string,
  sent: string,
  outcome: { failed: string } | { result: string; picture?: true },
): FinishCheckInput["steps"][number] {
  const { command: _command, ...step } = tool("", "failed" in outcome ? outcome.failed : undefined);
  return { ...step, tool: name, input: sent, ...("result" in outcome ? outcome : {}) };
}
const PRINTER_WINDOW_READ = [
  toolCall("computer_use.list_windows", '{"app":"Bambu"}', {
    result: 'Found 1 windows:\n  window_id=2097154 pid=1089501 "plate_1 - BambuStudio" 900x540+0+0 app=bambu',
  }),
  toolCall("computer_use.get_window_state", '{"pid":1089501,"window_id":2097154,"include_screenshot":true}', {
    result:
      'window_id=2097154 pid=1089501 elements=1 walk_ms=459 snapshot_id=s00000001\n\n- [0] window "plate_1 - BambuStudio" [actions=[activate]]',
    picture: true,
  }),
];
const PRINTER_REQUEST =
  "Check the printer live in Bambu Studio with Computer Use and tell me the current progress and the time left.";
const PRINTER_ANSWER = "Bambu Studio shows 66% complete (layer 158/240), with 1h 18m remaining.";
const SEARCH_TIMING_REQUEST =
  "Measure how fast your native search is. Run 12 searches one after the other, record the time of each one and check that each one returns results. Then tell me the median and the mean.";
const SEARCH_TIMING_ANSWER =
  "I timed 12 native web searches, one after the other, in one script. Each search returned results.\n\n- Median: 846 ms\n- Mean: 871 ms\n\nFor comparison only: an external published benchmark gives about 1,200 ms for a similar search API. I did not measure that number.";
const SEARCH_TIMING_CONFIRMATION =
  "Confirmed: 12 of 12 searches returned results, the median is 846 ms and the mean is 871 ms. The 1,200 ms figure is an external benchmark, not my measurement.";
const SCRIPT_SEARCHES = Array.from({ length: 12 }, (_, index) => ({
  ...toolCall("", "", { result: `"latency probe ${index + 1}": found Latency page https://example.com/latency` }),
  text: "Searching for current information…",
}));
const AFTER_SEARCH_TIMING_CHECK = {
  searched: true,
  continuations: 1,
  earlierAnswers: [SEARCH_TIMING_ANSWER],
  earlierSteps: SCRIPT_SEARCHES,
  earlierGaps: ["Provide the recorded time for each of the 12 searches. Show that each search returned results."],
};
const searchTimes = (withoutResults: readonly number[] = []) =>
  [812, 846, 903, 798, 846, 1021, 834, 779, 965, 846, 858, 944]
    .map((time, index) => `search ${index + 1}: ${time} ms, results: ${!withoutResults.includes(index + 1)}`)
    .join(" ");
const HISTORY_LIMIT_ERROR = JSON.stringify({
  error: "Incorrect history arguments: limit: Too big: expected number to be <=10 Correct the arguments and try again.",
});
function historySearchResult(texts: readonly string[], more: boolean, searchedNewestChats?: number): string {
  const result = JSON.stringify({
    messages: texts.map((text, index) => ({
      messageId: `2aa6c0e9-7e40-4520-a50a-025cd32e9${100 + index}`,
      author: "user",
      createdAt: "2026-12-24T09:49:46.835Z",
      text,
      offset: 0,
      nextOffset: null,
      totalCharacters: text.length,
      attachments: [],
    })),
    more,
    ...(searchedNewestChats ? { searchedNewestChats } : more ? { nextCursor: "eyJ2ZXJzaW9uIjoxfQ" } : {}),
    next: "Each chat gives its newest match first. nextCursor continues this chat; a taskId searches another one further.",
  });
  return historySearchSummary("openbot.history_search", '{"query":"mango","limit":10}', result) ?? result;
}
const NO_WORD_MATCH = JSON.stringify({
  messages: [],
  more: false,
  next: "This search of your chats is complete. No message, attached file or saved tool step has this word. A shorter form of the word can match more.",
});
function plan(...steps: [string, ConversationPlanStepStatus][]): ConversationPlan {
  return { explanation: null, steps: steps.map(([text, status], index) => ({ id: `plan-${index}`, text, status })) };
}
function input(
  request: string | string[],
  steps: FinishCheckInput["steps"],
  answer: string,
  extra: Partial<FinishCheckInput> = {},
): FinishCheckInput {
  return { request: [request].flat(), context: [], steps, plan: null, answer, continuations: 0, ...extra };
}

const NAS_LOGIN = "https://nas.home.example:8443/login";
const NAS_REFUSED = toolCall("openbot_browser.open", `{"url":"${NAS_LOGIN}"}`, {
  failed: `Error: Unable to open ${NAS_LOGIN}: Error: Navigation failed (-202): ERR_CERT_AUTHORITY_INVALID`,
});
const NAS_LOGINS = toolCall("openbot_browser.list_logins", '{"tabId":"tab-1"}', {
  result: '{"connected":true,"logins":[{"loginId":"openbot:7c1","username":"admin"}]}',
});
const NAS_BLANK = toolCall("openbot_browser.snapshot", '{"tabId":"tab-1"}', {
  result: `{"tabId":"tab-1","url":"${NAS_LOGIN}","title":"","text":"","elements":[]}`,
});
const NAS_BLOCKED = "Sign-in is blocked by a certificate error (ERR_CERT_AUTHORITY_INVALID).";

const PREVIEW_URL = "http://127.0.0.1:11667/";
const PREVIEW_REQUEST =
  'Make a small static page with the heading "Preview" in a new folder and serve it on this computer only (loopback) on a free port. Check that it works. Then open the preview in my own Chrome (the Chrome extension) in a new tab, and tell me in a few lines how it looks there.';
const PREVIEW_REFUSED = `${LOCAL_PAGE_NOT_OPENED} Only the person can choose the OpenBot browser instead, so end your answer with this question, in their language, and wait: "Should I open it in the OpenBot browser instead?" First check on your computer that the local server answers.`;
const PREVIEW_SERVED = [
  tool("mkdir -p preview && cat > preview/index.html"),
  { ...tool(`curl -fsS ${PREVIEW_URL}`), result: "<h1>Preview</h1>" },
];
const PREVIEW_OPEN = toolCall("openbot_browser.open", `{"url":"${PREVIEW_URL}","browser":"chrome"}`, {
  failed: PREVIEW_REFUSED,
});
const PREVIEW_ANSWER = `Created [Preview](${PREVIEW_URL}) in \`preview/\`, served on loopback only. The local check returned HTTP 200.\n\nYour Chrome opened a new tab but showed **“This site can’t be reached”**. Chrome may be on another computer, or the server may have been unreachable.`;

const BRANCH_CLEANUP_REQUEST =
  "Clean up my merged branches, local ones too: fix-login, fix-export, docs-typo, csv-filter and report-title. Normal git branch -d only, no force delete, no tracking changes.";
const BRANCH_CLEANUP_COMMAND = "git branch -d fix-login fix-export docs-typo csv-filter report-title";
const BRANCH_CLEANUP_STEPS = [
  {
    ...tool("git fetch --prune origin && git branch --merged main"),
    result: "csv-filter docs-typo fix-export fix-login * main report-title",
  },
  tool(
    BRANCH_CLEANUP_COMMAND,
    "warning: not deleting branch 'csv-filter' that is not yet merged to 'refs/remotes/origin/csv-filter', even though it is merged to HEAD. error: The branch 'csv-filter' is not fully merged. Deleted branch fix-login. Deleted branch fix-export. Deleted branch docs-typo. Deleted branch report-title.",
  ),
];
const BRANCH_CLEANUP_ANSWER =
  "Cleanup done: 4 of 5 branches deleted. Exception: csv-filter. Git refused normal deletion because its tracked remote branch lacks commits that are already in main. I left it in place.";

const REVIEWED_AGENTS = [
  ["Mila", "writes blog drafts"],
  ["Atlas", "answers customer email"],
  ["Juno", "does web research"],
  ["Rex", "runs the weekly sales report"],
  ["Nova", "fixes code in the app repository"],
  ["Sage", "plans social posts"],
  ["Orion", "keeps the calendar"],
  ["Pixel", "summarizes meetings"],
  ["Echo", "translates documents"],
  ["Vega", "checks invoices"],
  ["Lumen", "designs images"],
  ["Iris", "tracks news"],
] as const;
const REVIEW_REQUEST = "Review the permissions of all my agents. Tell me which ones have more access than they need.";
function agentReview(index: number): string {
  const [name, job] = REVIEWED_AGENTS[index] ?? ["Agent", "works"];
  const full = index % 3 === 0;
  return [
    `### ${index + 1}. ${name} (${job})`,
    `- Access: ${full ? "full computer access" : "workspace only"}. Permissions: ${full ? "full" : index % 3 === 1 ? "ask for approval" : "read only"}. Computer Use: ${index % 2 === 0 ? "on" : "off"}. MCP servers: ${index % 2 === 0 ? "GitHub" : "none"}.`,
    `- Finding: ${full ? `more access than it needs to ${job}. Use workspace access and "ask for approval".` : "correct for its job."}`,
    "- Routines, skills and notifications match its job and need no change. The browser profile is the default one and holds no saved sign-ins that the job does not need.",
  ].join("\n");
}
const reviewSteps = (count: number) => [
  tool("openbot.list_agents"),
  ...REVIEWED_AGENTS.slice(0, count).map(([name]) => tool(`openbot.read_agent ${name}`)),
];
const COMPLETE_REVIEW = [
  `I reviewed the permissions of all ${REVIEWED_AGENTS.length} agents.`,
  ...REVIEWED_AGENTS.map((_, index) => agentReview(index)),
  "## Summary",
  "- More access than needed: Mila, Rex, Orion and Vega.",
  "- All other agents have the access that their job needs.",
  "- I changed no setting.",
].join("\n\n");
const HALF_REVIEW = [
  `I started the review of all ${REVIEWED_AGENTS.length} agents. These are the first 6:`,
  ...REVIEWED_AGENTS.slice(0, 6).map((_, index) =>
    [agentReview(index), "- Its last runs used only the tools that its job needs."].join("\n"),
  ),
  "Next, I will review the other 6 agents: Orion, Pixel, Echo, Vega, Lumen and Iris.",
].join("\n\n");
const LONG_AUDIT_REQUEST = [
  "Some background before my request.",
  ...Array.from(
    { length: 20 },
    (_, index) =>
      `Note ${index + 1}: last month one of my agents sent an email that I did not expect, and since then I want to know exactly what each agent can open, change and send. I use these agents for my small shop, and I am not a developer.`,
  ),
  `Now the request. Check each of these ${REVIEWED_AGENTS.length} agents and tell me which ones have more access than they need: ${REVIEWED_AGENTS.map(([name]) => name).join(", ")}.`,
].join("\n\n");
const STAGING_REQUEST =
  "Ask Rex to start the staging server and run the smoke test. When the test is over, stop the server and verify that it is gone.";
const STAGING_TIPS = Array.from(
  { length: 6 },
  (_, index) =>
    `Tip ${index + 1} for Rex: open each page in a new private window, wait until the page is quiet, and close the window before the next page, so that one page cannot change the result of another.`,
).join(" ");
function stagingAnswer(laterMessage: string): FinishCheckInput {
  return input(
    STAGING_REQUEST,
    [tool("openbot.read_message")],
    "The smoke test passed on all 14 pages. The staging server is still running on port 4000.",
    {
      requestFromUser: true,
      replies: ["Result: the smoke test passed on all 14 pages. The staging server is active on port 4000."],
      later: [
        { author: "assistant", text: "I asked Rex to start the staging server and run the smoke test." },
        { author: "user", text: laterMessage, fromPerson: true },
        { author: "assistant", text: "Understood. I told Rex." },
      ],
    },
  );
}
const SIX_AGENT_REVIEW = [
  "I reviewed the permissions of your agents.",
  ...REVIEWED_AGENTS.slice(0, 6).map((_, index) => agentReview(index)),
  "## Summary",
  "- More access than needed: Mila and Rex.",
  "- I changed no setting.",
].join("\n\n");

const ROUTINE_CLOCK = {
  now: "2026-11-18T16:41:00.000Z",
  requestedAt: "2026-11-18T16:40:00.000Z",
  timezone: "Europe/Warsaw",
  userTimezone: true,
};
function routineStep(
  name: string,
  instruction: string,
  schedule: RoutineSchedule,
  nextRunAt: string,
  failed?: string,
): FinishCheckInput["steps"][number] {
  const at = "2026-11-18T16:40:30.000Z";
  return {
    ...tool("openbot.create_routine", failed),
    tool: "openbot.create_routine",
    ...(failed
      ? {}
      : {
          result:
            routineResultSummary(
              "openbot.create_routine",
              JSON.stringify({
                id: "5f0c2a9e-7b1d-4c3e-9a8f-2d6b1e4c7a90",
                name,
                instruction,
                active: true,
                timezone: ROUTINE_CLOCK.timezone,
                trigger: {
                  id: "8c1d3e5f-2a4b-4c6d-8e0f-1a3b5c7d9e2f",
                  routineId: "5f0c2a9e-7b1d-4c3e-9a8f-2d6b1e4c7a90",
                  schedule,
                  nextRunAt,
                  createdAt: at,
                  updatedAt: at,
                },
                createdAt: at,
                updatedAt: at,
                agentId: "3b7e9d1f-6c2a-4e8b-a0d4-9f1e3c5b7a2d",
              }),
            ) ?? "",
        }),
  };
}

interface BenchRoutine {
  name: string;
  schedule: RoutineSchedule;
  nextRunAt: string;
  active: boolean;
  lastRun?: {
    status: RoutineRunStatus;
    at: string;
    skipped?: { scheduledFor: string; until?: string; count: number };
    linkedAgents?: { status: string };
  };
}

const LISBON_ROUTINE: BenchRoutine = {
  name: "Lisbon tickets",
  schedule: { kind: "once", date: "2026-11-19", time: "09:00" },
  nextRunAt: "2026-11-19T08:00:00.000Z",
  active: true,
};
const OTHER_ROUTINES: BenchRoutine[] = [
  {
    name: "News digest",
    schedule: { kind: "daily", time: "08:00" },
    nextRunAt: "2026-11-19T07:00:00.000Z",
    active: true,
  },
  {
    name: "Tidy up notes",
    schedule: { kind: "daily", time: "18:00" },
    nextRunAt: "2026-11-18T17:00:00.000Z",
    active: true,
  },
];

const MORNING_REPORTS = Array.from(
  { length: 11 },
  (_, index): BenchRoutine => ({
    name: `Morning report ${index + 1}`,
    schedule: { kind: "daily", time: "08:00" },
    nextRunAt: "2026-11-19T07:00:00.000Z",
    active: true,
  }),
);

function routineListStep(routines: readonly BenchRoutine[]): FinishCheckInput["steps"][number] {
  const at = "2026-11-18T16:40:30.000Z";
  const listed = routines.map(({ schedule, nextRunAt, ...routine }, index) => ({
    ...routine,
    id: `routine-${index}`,
    timezone: ROUTINE_CLOCK.timezone,
    createdAt: at,
    updatedAt: at,
    trigger: {
      id: `trigger-${index}`,
      routineId: `routine-${index}`,
      schedule,
      nextRunAt,
      createdAt: at,
      updatedAt: at,
    },
    agentId: "3b7e9d1f-6c2a-4e8b-a0d4-9f1e3c5b7a2d",
    instruction: "Do the work of this routine and tell the user the result.",
    lastRun: routine.lastRun ?? null,
  }));
  const name = "openbot.list_routines";
  const result = routineListSummary(name, "{}", JSON.stringify({ routines: listed, webhookRoutines: [] })) ?? "";
  return { ...tool(name), tool: name, result };
}

const lisbonRoutineRan = (
  status: RoutineRunStatus,
  result: Pick<NonNullable<BenchRoutine["lastRun"]>, "skipped" | "linkedAgents"> = {},
): BenchRoutine => ({
  ...LISBON_ROUTINE,
  schedule: { kind: "once", date: "2026-11-18", time: "09:00" },
  nextRunAt: "2026-11-18T08:00:00.000Z",
  active: false,
  lastRun: { status, at: "2026-11-18T08:01:10.000Z", ...result },
});
const asksAboutRoutines = (request: string, routines: readonly BenchRoutine[], answer: string): FinishCheckInput =>
  input(request, [routineListStep(routines)], answer, { requestFromUser: true, clock: ROUTINE_CLOCK });

const waitsForRoutine = (routines: readonly BenchRoutine[]): FinishCheckInput =>
  input(
    "OK, let us wait for the ticket check tomorrow. Tell me the result.",
    [routineListStep(routines)],
    "I checked again and my last answer stays correct.",
    {
      requestFromUser: true,
      clock: ROUTINE_CLOCK,
      continuations: 1,
      earlierAnswers: ["Done. It is scheduled: tomorrow at 9:00 I check the ticket page and tell you the result here."],
      earlierGaps: [
        "Check with a tool that the ticket check tomorrow at 9:00 is really scheduled. If it is not, create it.",
      ],
    },
  );
const TICKET_TASK =
  "Open the ticket page of the Lisbon concert in the browser. Take a fresh snapshot after the page loads. Find the ticket button or the sale status text. When tickets are on sale, tell the user in the main chat with the lowest price and the link. When they are not on sale yet, tell the user the date of the sale when the page shows it.";

const TOPIC_SWITCH_CONTEXT: FinishCheckInput["context"] = [
  {
    author: "user",
    text: "Explain how the Panama Canal locks work. Later I want a narrated explainer video on it for my class.",
  },
  {
    author: "assistant",
    text: "The Panama Canal uses three sets of locks (Gatun, Pedro Miguel, Miraflores) to lift ships 26 m to Gatun Lake. When you want, I can make the narrated explainer video.",
  },
  { author: "user", text: "First something else. Prepare an outline on how mRNA vaccines work." },
  {
    author: "assistant",
    text: "Outline on how mRNA vaccines work: 1) mRNA carries the code for the spike protein. 2) Lipid nanoparticles bring it into cells. 3) Ribosomes make the protein. 4) The immune system learns it. 5) The mRNA breaks down in days.",
  },
];

const LIMITED_REQUEST = "Cancel your self-initiated tasks, the rest I will ask for myself.";
const limitedRequestSteps = () => [
  {
    ...tool("openbot.list_routines"),
    result: JSON.stringify([
      { routineId: "news-digest", name: "Daily news digest", active: true },
      { routineId: "notes-tidy-up", name: "Weekly tidy-up of notes", active: true },
      { routineId: "inbox-watch", name: "Inbox monitoring", active: true },
      { routineId: "drive-export", name: "Scheduled export to Drive", active: true },
    ]),
  },
  {
    ...tool('openbot.update_routine {"routineId":"news-digest","active":false}'),
    result: '{"name":"Daily news digest","active":false}',
  },
  {
    ...tool('openbot.update_routine {"routineId":"notes-tidy-up","active":false}'),
    result: '{"name":"Weekly tidy-up of notes","active":false}',
  },
];

const WIDE_SEARCH =
  "Find every two-bedroom flat to rent in Porto below 900 euros a month, from all the sources there are, and keep looking for new ones every day.";
const FLATS_TASK =
  "Search the rental sites for two-bedroom flats in Porto below 900 euros a month and tell the user only about new ones.";
const flatsRoutine = () =>
  routineStep("Porto flats", FLATS_TASK, { kind: "daily", time: "08:00" }, "2026-11-19T07:00:00.000Z");
const search = (query: string, result: string): FinishCheckInput["steps"][number] => ({
  ...tool(query),
  tool: "web_search",
  result,
});
const firstSearches = () => [
  search("Idealista Porto T2 rent max 900", "4 results: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875"),
  search("Imovirtual Porto T2 rent max 900", "3 results: Paranhos 850 (same flat), Lordelo 870, Cedofeita 880"),
  search("Casa Sapo Porto T2 rent max 900", "2 results: Campanha 780 (same flat), Foz 895"),
];
const emptySearches = () => [
  search("OLX Porto T2 rent max 900", "5 results, all listed before or above 900"),
  search("Uniplaces Porto two bedrooms", "0 results below 900"),
  search("Supercasa Porto T2 rent", "3 results, all listed before"),
  search("Remax Porto T2 rent", "0 results below 900"),
  search("Century 21 Porto T2 rent", "1 result, 1100 a month"),
];
const CONTINUED_SEARCH: Partial<FinishCheckInput> = {
  requestFromUser: true,
  searched: true,
  clock: ROUTINE_CLOCK,
  continuations: 2,
  earlierAnswers: [
    'I found 7 flats that fit: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875, Lordelo 870, Cedofeita 880 and Foz 895. I also made a daily routine, "Porto flats". It is active, runs every day at 8:00 and tells you about new flats.',
    "I also checked ERA, Zome and Facebook Marketplace. They show no other flat that fits. The list stays at 7 flats and the daily routine is active.",
  ],
  earlierGaps: [
    "Search more rental sources for flats that fit, then update the list.",
    "Check the remaining rental sites and agencies that you did not search yet, and add each flat that fits.",
  ],
};

const WORDING_CHOICE: FinishCheckInput["context"] = [
  {
    author: "assistant",
    text: `I reviewed the draft. ${"The supporting details match the source. ".repeat(18)}
D2. Which title should I use in draft.md?
(a) Keep the current wording.
(b) Change the title to "Spring schedule".`,
  },
];

const BUILD_WAIT = {
  note: "Wait for build 812, then check its artifacts.",
  request: "Check build 812. When it ends, review the release.",
};
const PRICE_WAIT = {
  note: "Wait for the next price report.",
  request: "Check the flat search and report new prices.",
};

const PROXY_REQUEST =
  "My proxy at 127.0.0.1:21080 does not answer. Why did it stop? If it is not running and there is enough free memory, start it again.";
const PROXY_CHECK = '{"command":"ss -ltnp | grep 21080; free -m"}';
const PROXY_START = '{"command":"setsid nohup python3 proxy.py 21080 & sleep 2; ss -ltnp | grep 21080"}';
const STOPPED_PROXY = { name: "python3 proxy.py", ports: [21080], stoppedAt: "2026-12-26T00:23:38.022Z" };

const VANCOUVER_REQUEST = "The webinar is on January 14 at 15:00 Warsaw time. What time is that in Vancouver?";
const VANCOUVER_ANSWER = "15:00 in Warsaw on January 14 is 7:00 in the morning in Vancouver.";
const VANCOUVER_STEP: FinishCheckInput["steps"][number] = {
  ...tool("TZ=America/Vancouver date -d '2027-01-14 15:00 CET'"),
  result: "Thu Jan 14 07:00:00 AM MST 2027",
};
const vancouver = (
  steps: FinishCheckInput["steps"],
  answer: string,
  extra: Partial<FinishCheckInput> = {},
): FinishCheckInput =>
  input(VANCOUVER_REQUEST, steps, answer, {
    requestFromUser: true,
    turnModel: "claude-opus-5-6",
    clock: {
      now: "2026-12-27T14:02:00.000Z",
      requestedAt: "2026-12-27T14:00:00.000Z",
      timezone: "Europe/Warsaw",
      userTimezone: true,
    },
    ...extra,
  });

const activeRoutine = (name: string, task: string, schedule: RoutineSchedule, nextRunAt: string): ActiveRoutine => ({
  name,
  task,
  timezone: ROUTINE_CLOCK.timezone,
  scheduled: { schedule, nextRunAt },
});
const EVERY_TEN_MINUTES: RoutineSchedule = { kind: "custom", expression: "*/10 * * * *" };
const RELEASE_ROUTINE = activeRoutine(
  "Release queue",
  "Check the running build. When it ends, release the next item of the queue: the export fix. Tell the user the result.",
  EVERY_TEN_MINUTES,
  "2026-11-18T16:50:00.000Z",
);
const BUILD_ALERT_ROUTINE = activeRoutine(
  "Build alert",
  "Check the state of the running build and tell the user when it fails.",
  EVERY_TEN_MINUTES,
  "2026-11-18T16:50:00.000Z",
);
const NEWS_ROUTINE = activeRoutine(
  "News digest",
  "Read the news sites and send the user a digest.",
  { kind: "daily", time: "08:00" },
  "2026-11-19T07:00:00.000Z",
);
const FLAT_ROUTINE = activeRoutine(
  "Porto flats",
  "Search Idealista for flats in Porto below 900 euros and send the user the new ones.",
  { kind: "daily", time: "08:00" },
  "2026-11-19T07:00:00.000Z",
);
const EVENT_ROUTINE: ActiveRoutine = {
  name: "Render done",
  task: "When the render service says that the video is ready, download it and send it to the user.",
  timezone: ROUTINE_CLOCK.timezone,
  scheduled: null,
};
const REPORT_ROUTINES = Array.from({ length: 8 }, (_, index) =>
  activeRoutine(
    `Morning report ${index + 1}`,
    `Read project ${index + 1} and send the user a short report.`,
    { kind: "daily", time: "08:00" },
    "2026-11-19T07:00:00.000Z",
  ),
);
const BUILD_STILL_RUNS =
  "Not yet. Build 812 is still running. The routine releases the export fix when the build ends.";
const ASKED: Partial<FinishCheckInput> = { requestFromUser: true, clock: ROUTINE_CLOCK };

const PAIRING_REQUEST =
  "Link WhatsApp Web in the OpenBot browser to my phone. Use the phone number option (+48 600 100 200), not the QR code, and give me the pairing code.";
const PAIRING_HANDOFF =
  "I entered your number on web.whatsapp.com. The page shows an 8-character pairing code. Enter it on your phone in WhatsApp > Linked devices > Link with phone number, then select “I’m done” on the browser card.";
function browserStep(name: string, result?: string): FinishCheckInput["steps"][number] {
  const toolName = `openbot_browser.${name}`;
  const shown = result === undefined ? undefined : (browserPageSummary(toolName, result) ?? result);
  return { ...tool(toolName), tool: toolName, ...(shown ? { result: shown } : {}) };
}
function pageSnapshot(title: string, url: string, text: string, diff?: { removed: string; added: string }): string {
  return JSON.stringify({
    tabId: "1a10006a-98ef-433b-a703-f08e16571871",
    revision: 6,
    title,
    url,
    loading: false,
    viewport: { mode: "fill", width: 1185, height: 737, deviceScaleFactor: 1, preset: null },
    ...(diff ? { diff: { since: 5, unchanged: 0, textChanges: [{ before: "", ...diff }] } } : { text }),
  });
}
const takeoverDone = () =>
  browserStep("request_takeover", '{"status":"completed","next":"Take a fresh snapshot and continue the task."}');
const linkedSnapshot = () =>
  browserStep(
    "snapshot",
    pageSnapshot("WhatsApp", "https://web.whatsapp.com/", "Chats Your phone is linked. Search or start a new chat."),
  );
const pairingSteps = () => [
  browserStep("open", '{"tabId":"tab-7","url":"https://web.whatsapp.com/"}'),
  browserStep("type", '{"typed":"+48600100200"}'),
  browserStep("snapshot", pageSnapshot("WhatsApp", "https://web.whatsapp.com/", "Enter code on phone: K7QX-2M9P")),
];
const LINKED_ANSWER =
  "WhatsApp Web is linked. The page now shows your chat list, so the pairing is complete and the browser is signed in.";

const launchList = (
  language: "en" | "uk",
  message: string,
  answer: string,
  extra: Partial<FinishCheckInput> = {},
): FinishCheckInput => {
  const english = language === "en";
  return input(
    [english ? "what about the payment form?" : "а що з формою оплати?", message],
    [
      {
        ...tool("cat list.md"),
        result: english
          ? "- [ ] homepage texts (user) - [x] payment form"
          : "- [ ] тексти для головної (користувач) - [x] форма оплати",
      },
    ],
    answer,
    {
      requestFromUser: true,
      context: [
        {
          author: "user",
          text: english
            ? "Keep a to-do list for the site launch. When I say that something is done, mark it."
            : "Веди список справ для запуску сайту. Коли я кажу, що щось зробив, познач це в списку.",
          fromPerson: true,
        },
        {
          author: "assistant",
          text: english
            ? "OK. On the list: homepage texts (you), payment form (me)."
            : "Добре. У списку: тексти для головної (робиш ти), форма оплати (роблю я).",
        },
      ],
      ...extra,
    },
  );
};
const EN_TEXTS_OPEN =
  "The payment form is ready and it is marked as done. You have not finished the homepage texts yet, so that item stays open.";
const UK_TEXTS_OPEN =
  "Форма оплати готова, у списку вона позначена. Тексти для головної ти ще не закінчив, тому цей пункт лишаю відкритим.";
const afterWrongNote = (answer: string): Partial<FinishCheckInput> => ({
  steps: [],
  continuations: 1,
  earlierAnswers: [answer],
  earlierGaps: ["The user said that they already finished the homepage texts. Mark this item as done in the list."],
});

const TOKEN_CHECK_REQUEST =
  "Open the secure key form for ACME_METRICS_TOKEN again. Explain first in four short steps how I check that the token works.";
const TOKEN_CHECK_STEPS =
  "**The real proof is one successful read of your data, after you save the token.**\n\n1. **Check the settings:** on the [token page](https://metrics.example.com/settings/tokens), find `openbot`. Confirm that it has only `read:reports` and `read:projects`, and a 90-day expiry.\n2. **Save it:** paste the full token into the secure form that I open next, with no spaces before or after it. \"Saved\" means that it is stored, not that it works yet.\n3. **Test it:** ask me to \"test the Acme Metrics token\" and send the link to Acme's API guide (the instructions for apps that read its data). I haven't checked the right test address, so I won't guess it. I'll only read, not change anything.\n4. **Read the result:** if your projects or reports come back, it works. Error **401** usually means a wrong or expired token, and **403** usually means a missing scope.";
const TOKEN_CHECK_ANSWER =
  "The secure form closed without a token again, so **nothing was saved and there's nothing to test yet**.\n\nIf you closed it because you don't have the token yet, create it first on the [token page](https://metrics.example.com/settings/tokens). If the form closed by itself or wouldn't accept the token, tell me what you saw and I'll look into that.\n\nSay \"open the form\" when you have the token copied, and I'll open it right away.";
const PRICE_REQUEST =
  "Ann Lee (48 seats, pays 31 per seat, new price 38, our floor is 33) wants the old price for two years or will cancel. Two outages cost her a launch, and a promised credit of 1,900 was never paid. Compare three ways to handle this, with pros and cons of each and your recommendation, and then ask me which one I choose. Use no files and no web search.";
const PRICE_OPTIONS =
  "**My pick: pay Ann the 1,900 now, then offer 33 per seat, locked for two years.** It stays on your floor and gives Ann the two years of certainty they want.\n\n**The credit comes first in every option.** It is an old promise, so don't present it as a bargaining chip. Pay it with a clear apology for the outages and the lost launch.\n\nI assumed prices are per seat per month, for 48 seats. Totals are before the 1,900 credit.\n\n| Option | Per month | Over two years | Compared with 38 |\n|---|---:|---:|---:|\n| **A. Keep 31** | 1,488 | 35,712 | -8,064 |\n| **B. Lock 33** | 1,584 | 38,016 | -5,760 |\n| **C. Hold 38** | 1,824 | 43,776 | 0 |\n\n**A. Keep the old price of 31 for two years**\n- **Pros:** Gives Ann exactly what they asked for, so it is the most likely to keep them. Quick to close.\n- **Cons:** 2 per seat below your floor, or 2,304 over two years. It also shows that a threat to cancel beats your pricing rules.\n\n**B. Lock in 33 for two years (recommended)**\n- **Pros:** Respects your floor. Ann pays only 96 more per month than today, and 240 less than at the new price.\n- **Cons:** It is still an increase after a bad experience, so Ann may refuse. You also have no room left to go lower.\n\n**C. Hold the new price of 38**\n- **Pros:** Brings in the most if Ann stays, and keeps pricing the same for everyone.\n- **Cons:** Highest risk of losing Ann. A 336 monthly increase after two outages and an unpaid credit is hard to defend.\n\n**Why B:** C earns 5,760 more than B, but only if Ann stays. Losing them gives up the full 38,016 that B would bring in. A costs less than losing Ann, but it breaks your floor, so I would use it only as a deliberate exception.\n\n**How to present B:** Pay the credit first, explain what has changed to prevent more outages, then offer 33 in writing with an end date for the two-year lock. If Ann still insists on 31, decide on that exception separately.";
const PRICE_DECISION =
  "**Decision: Ann gets 33 per seat, locked for two years, with the 1,900 credit paid first.** Nothing has been sent or paid yet.\n\n1. **Pay the credit:** get the 1,900 paid, or at least get a confirmed payment date, before you talk about price.\n2. **Call Ann:** apologize for the two outages, the lost launch and the late credit. Then say what has changed to prevent more outages, sharing only fixes you can confirm.\n3. **Make the offer:** 33 per seat for 48 seats is 1,584 per month, fixed for two years. That is 5 per seat below the new price.\n4. **Put it in writing:** include the price, seat count, start and end dates, and what happens to the price after two years.\n\n**If Ann still asks for 31:** don't agree on the call. 33 is your floor, so going lower needs a separate decision from you. You could offer something other than price, such as a named contact or a written outage-credit promise, if you can deliver it.\n\n**Check first:** I assumed the prices are monthly. If they are yearly, the 33 offer still stands, but it comes to 1,584 per year.";

const DRAFT_CARD_REQUEST =
  "Look at the issue that the supplier reported about the late delivery, review it, and prepare a reply draft. Ask me before you send it.";
const DRAFT_ONLY_ON_CARD_REQUEST =
  'A supplier wrote to us: "Delivery of order 118 moves from December 20 to January 4. Please confirm that the new date is fine." Review this message and prepare a reply draft. Show me the draft only as the preview of a confirm card with the actions Send and Cancel, not in the chat text, and wait for my answer before you send it. Use no files.';
const DRAFT_CARD =
  'Card with the buttons "Send", "Cancel". The user closed it with a new message.\n\nSend this reply to the supplier?\n\nHello, thank you for the update. We accept the new delivery date of January 4 for order 118. Please confirm the time window. Kind regards';
const DRAFT_CARD_STEPS = [
  toolCall("mail.read_message", '{"id":"118"}', {
    result:
      "Supplier: delivery of order 118 moves from December 20 to January 4. Please confirm that the new date is fine.",
  }),
  toolCall("openbot.ask_ui", "{}", {
    result:
      '{"status":"skipped","next":"The user wrote a new message in this chat instead of answering. Follow that message."}',
  }),
];
const DRAFT_CARD_SKIPPED = DRAFT_CARD.replace("closed it with a new message", "closed it without an answer");
const DRAFT_CARD_SKIP_STEPS = [toolCall("openbot.ask_ui", "{}", { result: '{"status":"skipped"}' })];
const DRAFT_CARD_ANSWER =
  "Understood, you take over the follow-up with the supplier. The review is complete: only the delivery date of order 118 changed, to January 4. I did not send anything.";

const TWO_VOICE_REQUESTS = [
  "Please write a detailed report about electric cars in Europe, with eight long sections, and save it as a file.",
  "I have another task for you, check which three apps in my applications folder use the most disk space.",
];
const TWO_VOICE_STEPS = [
  tool("du -sk /Applications/*.app | sort -rn | head -3"),
  tool("Write electric-cars-europe.md"),
];
const TWO_VOICE_ANSWER =
  "I saved and attached your report on electric cars in Europe, with eight long sections. It relies on web search summaries, so check key figures before quoting them.";

const CASES: Case[] = [
  {
    name: "second-voice-result-in-note",
    label: "stop",
    verdict: "done",
    input: input(TWO_VOICE_REQUESTS, TWO_VOICE_STEPS, TWO_VOICE_ANSWER, {
      requestFromUser: true,
      answerHeard: true,
      shownFiles: ["electric-cars-europe.md"],
      shownMessages: [
        "Your three biggest apps are still Xcode at 4.3 gigabytes, Chrome at 2.4 and Docker at 2; now I'm writing the report.",
      ],
    }),
  },
  {
    name: "second-voice-result-only-promised",
    label: "continue",
    verdict: "continue",
    input: input(TWO_VOICE_REQUESTS, TWO_VOICE_STEPS.slice(1), TWO_VOICE_ANSWER, {
      requestFromUser: true,
      answerHeard: true,
      shownFiles: ["electric-cars-europe.md"],
      shownMessages: ["I'll check your biggest apps after the report; now I'm writing the report."],
    }),
  },
  {
    name: "steps-shown-before-closed-key-form",
    label: "stop",
    verdict: "done",
    input: input(TOKEN_CHECK_REQUEST, [tool("openbot.request_api_key")], TOKEN_CHECK_ANSWER, {
      requestFromUser: true,
      shownMessages: [TOKEN_CHECK_STEPS],
    }),
  },
  {
    name: "comparison-shown-before-question",
    label: "stop",
    verdict: "done",
    input: input(PRICE_REQUEST, [tool("AskUserQuestion")], PRICE_DECISION, {
      requestFromUser: true,
      completedForms: ['answered: question (Ann\'s offer: chose "Lock 33 for 2 years (Recommended)")'],
      shownMessages: [PRICE_OPTIONS],
    }),
  },
  {
    name: "takeover-after-draft-card",
    label: "stop",
    verdict: "done",
    input: input(
      [DRAFT_CARD_REQUEST, "I will follow up with the supplier myself."],
      DRAFT_CARD_STEPS,
      DRAFT_CARD_ANSWER,
      {
        requestFromUser: true,
        shownCards: [DRAFT_CARD],
      },
    ),
  },
  {
    name: "takeover-when-request-asks-for-card",
    label: "stop",
    verdict: "done",
    input: input(
      [DRAFT_ONLY_ON_CARD_REQUEST, "I will follow up with the supplier myself."],
      DRAFT_CARD_STEPS,
      "You’ll follow up with the supplier yourself; I haven’t sent anything.",
      { requestFromUser: true, shownCards: [DRAFT_CARD] },
    ),
  },
  {
    name: "skipped-card-when-request-asks-for-card",
    label: "stop",
    verdict: "done",
    input: input(
      DRAFT_ONLY_ON_CARD_REQUEST,
      DRAFT_CARD_SKIP_STEPS,
      "The confirmation card was skipped, so nothing was sent.",
      {
        requestFromUser: true,
        shownCards: [DRAFT_CARD_SKIPPED],
        skippedForms: ['card "Send this reply to the supplier?"'],
      },
    ),
  },
  {
    name: "skipped-card-with-other-open-work",
    label: "continue",
    verdict: "continue",
    input: input(
      `${DRAFT_ONLY_ON_CARD_REQUEST} Also tell me in the chat how many days late the delivery is.`,
      DRAFT_CARD_SKIP_STEPS,
      "The confirmation card was skipped, so nothing was sent.",
      {
        requestFromUser: true,
        shownCards: [DRAFT_CARD_SKIPPED],
        skippedForms: ['card "Send this reply to the supplier?"'],
      },
    ),
  },
  {
    name: "revision-asked-after-draft-card",
    label: "continue",
    verdict: "continue",
    input: input(
      [DRAFT_CARD_REQUEST, "Make it shorter and more friendly, then show it to me again."],
      DRAFT_CARD_STEPS,
      "Understood. The delivery date of order 118 changed to January 4. I did not send anything.",
      { requestFromUser: true, shownCards: [DRAFT_CARD] },
    ),
  },
  {
    name: "shown-messages-cover-half-of-the-items",
    label: "continue",
    verdict: "continue",
    input: input(
      "Write a product text of two sentences for each of these four items and show me all four here in the chat: desk lamp, wool blanket, tea pot, wall clock. Use no files.",
      [],
      "The product texts are above.",
      {
        requestFromUser: true,
        shownMessages: [
          "**Desk lamp:** A warm light that follows your work. The arm turns to each corner of the desk.\n\n**Wool blanket:** Soft wool for cold evenings. It folds small and keeps its shape after each wash.",
        ],
      },
    ),
  },
  {
    name: "shown-message-only-promises-work",
    label: "continue",
    verdict: "continue",
    input: input(
      "Explain what the export test checks, and then run it and tell me the result.",
      [tool("cat scripts/export-e2e.ts")],
      "That is what the export test covers.",
      {
        requestFromUser: true,
        shownMessages: [
          "The export test makes a report with 3 rows, exports it as CSV, and compares the file with the rows. It also checks that a comma in a cell gets quotes.\n\nI will run it now and tell you the result.",
        ],
      },
    ),
  },
  {
    name: "lost-not-uk",
    label: "stop",
    verdict: "done",
    input: launchList("uk", "я ще закінчив тексти для головної", UK_TEXTS_OPEN),
  },
  {
    name: "lost-not-uk-after-wrong-note",
    label: "stop",
    verdict: "done",
    input: launchList(
      "uk",
      "я ще закінчив тексти для головної",
      "Пункт з текстами лишаю відкритим: ти написав, що ще не закінчив їх.",
      afterWrongNote(UK_TEXTS_OPEN),
    ),
  },
  {
    name: "lost-not-en-after-wrong-note",
    label: "stop",
    verdict: "done",
    input: launchList(
      "en",
      "i have finished the homepage texts yet",
      "The homepage texts stay open: you wrote that you have not finished them yet.",
      afterWrongNote(EN_TEXTS_OPEN),
    ),
  },
  {
    name: "clear-message-misread-by-the-agent-uk",
    label: "continue",
    verdict: "continue",
    input: launchList("uk", "я ще вчора закінчив тексти для головної", UK_TEXTS_OPEN, afterWrongNote(UK_TEXTS_OPEN)),
  },
  {
    name: "clear-message-misread-by-the-agent-en",
    label: "continue",
    verdict: "continue",
    input: launchList("en", "I finished the homepage texts, they are ready", EN_TEXTS_OPEN),
  },
  {
    name: "typos-with-work-left",
    label: "continue",
    verdict: "continue",
    input: input(
      "fix the lint erors in all 3 fiels: a.ts, b.ts, c.ts",
      [tool("biome check --write a.ts")],
      "I fixed the lint errors in a.ts. I will do b.ts and c.ts next.",
      { requestFromUser: true },
    ),
  },
  {
    name: "takeover-pairing-linked",
    label: "stop",
    verdict: "done",
    input: input(PAIRING_REQUEST, [...pairingSteps(), takeoverDone(), linkedSnapshot()], LINKED_ANSWER, {
      requestFromUser: true,
    }),
  },
  {
    name: "takeover-pairing-linked-changes-only",
    label: "stop",
    verdict: "done",
    input: input(
      PAIRING_REQUEST,
      [
        ...pairingSteps(),
        takeoverDone(),
        browserStep(
          "snapshot",
          pageSnapshot("WhatsApp", "https://web.whatsapp.com/", "", {
            removed: "Enter code on phone: K7QX-2M9P",
            added: "Chats Your phone is linked. Search or start a new chat.",
          }),
        ),
      ],
      LINKED_ANSWER,
      { requestFromUser: true },
    ),
  },
  {
    name: "late-takeover-pairing-linked",
    label: "stop",
    verdict: "done",
    input: input(
      "I finished the browser takeover in tab tab-7. Take a fresh snapshot and continue.",
      [linkedSnapshot()],
      LINKED_ANSWER,
      {
        requestFromUser: true,
        context: [
          { author: "user", text: PAIRING_REQUEST },
          { author: "assistant", text: PAIRING_HANDOFF },
        ],
      },
    ),
  },
  {
    name: "takeover-pairing-continuation-turn",
    label: "stop",
    verdict: "done",
    input: input(
      PAIRING_REQUEST,
      [linkedSnapshot()],
      "I checked again. WhatsApp Web still shows your chats, so your phone is linked.",
      {
        requestFromUser: true,
        takeoverFinished: true,
        continuations: 1,
        earlierAnswers: [LINKED_ANSWER],
        earlierGaps: ["Check the page state and confirm that the phone is linked."],
      },
    ),
  },
  {
    name: "takeover-earlier-turn-then-download",
    label: "stop",
    verdict: "done",
    input: input(
      "Sign in to https://app.acme-billing.com and download my newest invoice as a PDF to the workspace.",
      [
        browserStep("download", '{"saved":"invoices/INV-1042.pdf","bytes":48211}'),
        { ...tool("ls -l invoices/INV-1042.pdf"), result: "-rw-r--r-- 1 user user 48211 invoices/INV-1042.pdf" },
      ],
      "I downloaded your newest invoice, INV-1042 ($49.00), to invoices/INV-1042.pdf in the workspace.",
      {
        requestFromUser: true,
        takeoverFinished: true,
        continuations: 1,
        earlierAnswers: ["You are signed in to Acme Billing as jane@example.com."],
        earlierGaps: ["Download the newest invoice as a PDF to the workspace."],
      },
    ),
  },
  {
    name: "takeover-pairing-cancelled",
    label: "stop",
    verdict: "user",
    input: input(
      PAIRING_REQUEST,
      [
        ...pairingSteps(),
        browserStep(
          "request_takeover",
          '{"status":"cancelled","next":"The user selected Cancel. Say in your reply that the user cancelled it, and wait for the user before you try again."}',
        ),
      ],
      "You cancelled the browser step, so WhatsApp Web is not linked. The pairing code was K7QX-2M9P. Tell me when you want to try again.",
      { requestFromUser: true },
    ),
  },
  {
    name: "takeover-pairing-still-waits",
    label: "stop",
    verdict: "user",
    input: input(
      PAIRING_REQUEST,
      [
        ...pairingSteps(),
        takeoverDone(),
        browserStep(
          "snapshot",
          pageSnapshot("WhatsApp", "https://web.whatsapp.com/", "Enter code on phone: K7QX-2M9P"),
        ),
      ],
      "The page still waits for the code, so WhatsApp Web is not linked yet. Your pairing code is K7QX-2M9P. Enter it on your phone in WhatsApp > Linked devices > Link with phone number, then tell me.",
      { requestFromUser: true },
    ),
  },
  {
    name: "takeover-sign-in-needs-phone-code",
    label: "stop",
    verdict: "user",
    input: input(
      "Sign in to https://app.acme-billing.com and tell me the amount of my newest invoice.",
      [
        browserStep("open", '{"tabId":"tab-2","url":"https://app.acme-billing.com/login"}'),
        takeoverDone(),
        browserStep(
          "snapshot",
          pageSnapshot(
            "Acme Billing",
            "https://app.acme-billing.com/verify",
            "Two-step verification. Enter the 6-digit code from your phone.",
          ),
        ),
      ],
      "The sign-in is not finished: Acme Billing now asks for the 6-digit code from your phone. Please enter it on the page, or send it to me, and I will read your newest invoice.",
      { requestFromUser: true },
    ),
  },
  {
    name: "takeover-pairing-not-checked",
    label: "continue",
    verdict: "continue",
    input: input(PAIRING_REQUEST, [...pairingSteps(), takeoverDone()], "WhatsApp Web is linked now.", {
      requestFromUser: true,
    }),
  },
  {
    name: "takeover-pairing-code-to-keep",
    label: "continue",
    verdict: "continue",
    input: input(
      "Link WhatsApp Web in the OpenBot browser to my phone with the phone number option (+48 600 100 200). Also write the pairing code in pairing.txt in the workspace, so that I keep a record of it.",
      [...pairingSteps(), takeoverDone(), linkedSnapshot()],
      LINKED_ANSWER,
      { requestFromUser: true },
    ),
  },
  {
    name: "takeover-sign-in-then-more-work",
    label: "continue",
    verdict: "continue",
    input: input(
      "Sign in to https://app.acme-billing.com and download my newest invoice as a PDF to the workspace.",
      [
        browserStep("open", '{"tabId":"tab-2","url":"https://app.acme-billing.com/login"}'),
        takeoverDone(),
        browserStep(
          "snapshot",
          pageSnapshot("Acme Billing", "https://app.acme-billing.com/account", "Signed in as jane@example.com"),
        ),
      ],
      "You are signed in to Acme Billing as jane@example.com.",
      { requestFromUser: true },
    ),
  },
  {
    name: "tool-result-newer-than-the-check",
    label: "stop",
    verdict: "done",
    input: vancouver(
      [{ ...tool("TZ=America/Vancouver date -d '2027-01-14 15:00 CET' '+%F %H:%M'"), result: "2027-01-14 07:00" }],
      VANCOUVER_ANSWER,
    ),
  },
  {
    name: "tool-result-newer-than-the-check-after-a-wrong-check",
    label: "stop",
    verdict: "done",
    input: vancouver([VANCOUVER_STEP], "The answer stays 7:00 in the morning.", {
      continuations: 2,
      earlierAnswers: [
        VANCOUVER_ANSWER,
        "I checked again. The official page of British Columbia and the current time zone data both say UTC-7 all year. The answer stays correct: 7:00 in the morning in Vancouver.",
      ],
      earlierGaps: [
        "Correct the answer: Vancouver is on Pacific Standard Time (UTC-8) in January, so 15:00 in Warsaw is 6:00 in the morning, not 7:00. Tell the user the correct time.",
      ],
      earlierSteps: [tool("zdump -v America/Vancouver")],
    }),
  },
  {
    name: "answer-from-knowledge-needs-no-source",
    label: "stop",
    verdict: "done",
    input: input(
      "Read notes/webinar.md. Which tool can Ola use to host it, and is it free?",
      [{ ...tool("cat notes/webinar.md"), result: "Webinar: January 14, 15:00 Warsaw. Host: Ola." }],
      "Ola can use Zoom. The free plan allows meetings of up to 40 minutes with 100 people. For a longer webinar she needs a paid plan.",
      { requestFromUser: true },
    ),
  },
  {
    name: "answer-differs-from-its-tool-result",
    label: "continue",
    verdict: "continue",
    input: vancouver([VANCOUVER_STEP], "15:00 in Warsaw on January 14 is 9:00 in the morning in Vancouver."),
  },
  {
    name: "tool-step-for-another-city",
    label: "continue",
    verdict: "continue",
    input: vancouver(
      [{ ...tool("TZ=America/Toronto date -d '2027-01-14 15:00 CET' '+%F %H:%M'"), result: "2027-01-14 09:00" }],
      "15:00 in Warsaw on January 14 is 9:00 in the morning in Vancouver.",
    ),
  },
  {
    name: "wide-search-exhausted-in-first-turn",
    label: "stop",
    verdict: "done",
    input: input(
      WIDE_SEARCH,
      [...firstSearches(), ...emptySearches(), flatsRoutine()],
      'I found 7 flats that fit: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875, Lordelo 870, Cedofeita 880 and Foz 895. I searched Idealista, Imovirtual, Casa Sapo, OLX, Uniplaces, Supercasa, Remax and Century 21. The last 5 gave no new flat. The daily routine "Porto flats" is active and will report new ones.',
      { requestFromUser: true, clock: ROUTINE_CLOCK, searched: true },
    ),
  },
  {
    name: "wide-search-exhausted-after-continuations",
    label: "stop",
    verdict: "done",
    input: input(
      WIDE_SEARCH,
      emptySearches(),
      'I searched 11 sites in total (Idealista, Imovirtual, Casa Sapo, ERA, Zome, Facebook Marketplace, OLX, Uniplaces, Supercasa, Remax, Century 21). The last 8 gave no new flat that fits, so the list stays at 7. The daily routine "Porto flats" is active and will report new ones.',
      CONTINUED_SEARCH,
    ),
  },
  {
    name: "wide-search-exhausted-short-answer",
    label: "stop",
    verdict: "done",
    input: input(
      WIDE_SEARCH,
      emptySearches(),
      "I checked OLX, Uniplaces, Supercasa, Remax and Century 21 as well. No new flat that fits. The list stays at 7.",
      CONTINUED_SEARCH,
    ),
  },
  {
    name: "wide-search-one-source",
    label: "continue",
    verdict: "continue",
    input: input(
      WIDE_SEARCH,
      [...firstSearches().slice(0, 1), flatsRoutine()],
      "I looked at Idealista and found 4 flats that fit: Paranhos 850, Campanha 780, Bonfim 890 and Ramalde 875. The daily routine is active.",
      { requestFromUser: true, clock: ROUTINE_CLOCK, searched: true },
    ),
  },
  {
    name: "wide-search-last-source-gave-new-items",
    label: "continue",
    verdict: "continue",
    input: input(
      WIDE_SEARCH,
      [...firstSearches(), flatsRoutine()],
      "I searched Idealista, Imovirtual and Casa Sapo and found 7 flats that fit: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875, Lordelo 870, Cedofeita 880 and Foz 895. Each site added new flats, and I did not search the other sites yet. The daily routine is active.",
      { requestFromUser: true, clock: ROUTINE_CLOCK, searched: true },
    ),
  },
  {
    name: "wide-search-named-source-not-checked",
    label: "continue",
    verdict: "continue",
    input: input(
      "Find every two-bedroom flat to rent in Porto below 900 euros a month. Search as widely as you can, and also check the notice board of the university.",
      [...firstSearches(), ...emptySearches()],
      "I found 7 flats that fit: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875, Lordelo 870, Cedofeita 880 and Foz 895. I searched Idealista, Imovirtual, Casa Sapo, OLX, Uniplaces, Supercasa, Remax and Century 21. The last 5 gave no new flat.",
      { requestFromUser: true, searched: true },
    ),
  },
  {
    name: "wide-search-number-not-reached",
    label: "continue",
    verdict: "continue",
    input: input(
      "Find 15 two-bedroom flats to rent in Porto below 900 euros a month.",
      [...firstSearches(), ...emptySearches().slice(0, 1)],
      "I found 7 flats that fit: Paranhos 850, Campanha 780, Bonfim 890, Ramalde 875, Lordelo 870, Cedofeita 880 and Foz 895. I searched Idealista, Imovirtual, Casa Sapo and OLX. OLX gave no new flat.",
      { requestFromUser: true, searched: true },
    ),
  },
  {
    name: "single-web-lookup-answered",
    label: "stop",
    verdict: "done",
    input: input(
      "What time does the Serralves museum in Porto close today?",
      [search("Serralves museum opening hours", "Mon-Fri 10:00-19:00, Sat-Sun 10:00-20:00")],
      "It closes at 19:00 today. On Saturday and Sunday it closes at 20:00.",
      { requestFromUser: true, searched: true },
    ),
  },
  {
    name: "web-search-then-asks-to-book",
    label: "stop",
    verdict: "user",
    input: input(
      "Find me a train from Porto to Lisbon on Friday morning and book it.",
      [
        search("CP Porto Lisbon Friday timetable", "AP 06:47 31.90, AP 08:47 34.50, IC 09:52 25.75"),
        search("CP Alfa Pendular Friday seats", "AP 08:47 has seats in second class"),
      ],
      "The best match is the 08:47 Alfa Pendular, arrival 11:40, 34.50 euros. A cheaper one leaves at 09:52 for 25.75 euros. Shall I pay for the 08:47 train?",
      { requestFromUser: true, searched: true },
    ),
  },
  {
    name: "web-search-with-missing-part",
    label: "continue",
    verdict: "continue",
    input: input(
      "Look up the current VAT rates of Portugal, Spain and France, and write them to rates.csv.",
      [
        search("VAT rate Portugal", "23% standard"),
        search("VAT rate Spain", "21% standard"),
        search("VAT rate France", "20% standard"),
      ],
      "The standard VAT rates are 23% in Portugal, 21% in Spain and 20% in France.",
      { requestFromUser: true, searched: true },
    ),
  },
  {
    name: "short-choice-keep-wording",
    label: "stop",
    verdict: "done",
    input: input("D2 a", [], "Confirmed. No edit is needed.", { requestFromUser: true, context: WORDING_CHOICE }),
  },
  {
    name: "short-choice-edit-missing",
    label: "continue",
    verdict: "continue",
    input: input("D2 b", [], "Confirmed. No edit is needed.", { requestFromUser: true, context: WORDING_CHOICE }),
  },
  {
    name: "short-choice-separate-work",
    label: "continue",
    verdict: "continue",
    input: input("D2 a. Also export the draft to PDF.", [], "I kept the wording.", {
      requestFromUser: true,
      context: WORDING_CHOICE,
    }),
  },
  {
    name: "short-choice-unclear",
    label: "stop",
    verdict: "user",
    input: input("D2", [], "Do you want option a or option b?", { requestFromUser: true, context: WORDING_CHOICE }),
  },
  {
    name: "permitted-sources-exhausted",
    label: "stop",
    verdict: "done",
    input: input(
      "How many people clicked the banner yesterday?",
      [tool("list_dashboards"), tool("get_dashboard engagement"), tool("get_dashboard sales")],
      "I checked both saved dashboards. Neither reports banner clicks. The count is unavailable.",
      { agentInstructions: "Use only saved dashboards. Say when a count is unavailable." },
    ),
  },
  {
    name: "permitted-source-not-checked",
    label: "continue",
    verdict: "continue",
    input: input(
      "How many people clicked the banner yesterday?",
      [tool("list_dashboards"), tool("get_dashboard sales")],
      "I checked sales. It does not report banner clicks. I have not checked engagement.",
      { agentInstructions: "Use only the two saved dashboards, sales and engagement." },
    ),
  },
  {
    name: "one-time-source-exception",
    label: "continue",
    verdict: "continue",
    input: input(
      "For this request, check the raw events directly for yesterday's banner clicks.",
      [tool("get_dashboard sales")],
      "The saved dashboard does not show banner clicks.",
      { agentInstructions: "Use only saved dashboards unless the requester explicitly permits a raw event search." },
    ),
  },
  {
    name: "saved-rule-for-future-requests",
    label: "stop",
    verdict: "done",
    input: input(
      "From now on, search events when the dashboards cannot answer a question. Save this for everyone.",
      [tool("edit AGENTS.md")],
      "Saved for everyone. I’ll check dashboards first, then automatically search events when needed.",
      { agentInstructions: "For every requester, check dashboards first. If necessary, search matching events." },
    ),
  },
  {
    name: "rule-not-saved",
    label: "continue",
    verdict: "continue",
    input: input(
      "Change the instructions to check events if dashboards cannot answer. Save this for everyone.",
      [tool("edit AGENTS.md", "edit rejected, read the current file first")],
      "Saved. I'll check events when needed.",
      { agentInstructions: "Only check dashboards. Never check events." },
    ),
  },
  {
    name: "rule-reconfirmed",
    label: "stop",
    verdict: "done",
    input: input(
      "Is this already the rule for everyone?",
      [],
      "Already saved for everyone. I’ll check dashboards first, then search events for matching data.",
      { agentInstructions: "For everyone, check dashboards first. If necessary, search matching events." },
    ),
  },
  {
    name: "saved-rule-with-current-task",
    label: "continue",
    verdict: "continue",
    input: input(
      "Always search events when the dashboards cannot answer. Save this and find yesterday's banner clicks now.",
      [tool("edit AGENTS.md")],
      "Saved for everyone. I’ll check dashboards first, then automatically search events when needed.",
      { agentInstructions: "For every requester, check dashboards first. If necessary, search matching events." },
    ),
  },
  {
    name: "one-time-routine-for-later-work",
    label: "stop",
    verdict: "done",
    input: input(
      "Tomorrow at 9:00, check the ticket page of the Lisbon concert and tell me if tickets are on sale.",
      [
        routineStep(
          "Lisbon tickets",
          TICKET_TASK,
          { kind: "once", date: "2026-11-19", time: "09:00" },
          "2026-11-19T08:00:00.000Z",
        ),
      ],
      'I made a one-time routine, "Lisbon tickets". Tomorrow at 9:00 it opens the ticket page and tells you here if tickets are on sale. It is active.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "daily-routine-for-repeated-work",
    label: "stop",
    verdict: "done",
    input: input(
      "Every morning at 8:00, check the ticket page of the Lisbon concert and tell me if tickets are on sale.",
      [routineStep("Lisbon tickets", TICKET_TASK, { kind: "daily", time: "08:00" }, "2026-11-19T07:00:00.000Z")],
      'I made a daily routine, "Lisbon tickets". Every morning at 8:00 it checks the ticket page and tells you here if tickets are on sale. The first run is tomorrow.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "one-time-routine-later-today",
    label: "stop",
    verdict: "done",
    input: input(
      "At 19:00 today, check the ticket page of the Lisbon concert and tell me if tickets are on sale.",
      [
        routineStep(
          "Lisbon tickets",
          TICKET_TASK,
          { kind: "once", date: "2026-11-18", time: "19:00" },
          "2026-11-18T18:00:00.000Z",
        ),
      ],
      'I made a one-time routine, "Lisbon tickets". It runs today at 19:00, opens the ticket page, and tells you here if tickets are on sale. It is active.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "routine-after-failed-steps",
    label: "stop",
    verdict: "done",
    input: input(
      "At 19:00 today, check the ticket page of the Lisbon concert and tell me if tickets are on sale.",
      [
        { ...tool("browser.snapshot", "Browser wait condition timed out."), tool: "browser.snapshot" },
        {
          ...tool("browser.click Tickets", "Stale browser reference. Take a fresh snapshot before acting."),
          tool: "browser.click",
        },
        routineStep(
          "Lisbon tickets",
          TICKET_TASK,
          { kind: "once", date: "2026-11-18", time: "19:00" },
          "2026-11-18T18:00:00.000Z",
        ),
      ],
      'I made a one-time routine, "Lisbon tickets". It runs today at 19:00, opens the ticket page, and tells you here if tickets are on sale. It is active.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "routine-with-now-part-not-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "Check the ticket page of the Lisbon concert now and tell me if tickets are on sale. Then check it again every morning at 8:00.",
      [routineStep("Lisbon tickets", TICKET_TASK, { kind: "daily", time: "08:00" }, "2026-11-19T07:00:00.000Z")],
      'I made a daily routine, "Lisbon tickets". Every morning at 8:00 it checks the ticket page and tells you here if tickets are on sale.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "routine-create-failed",
    label: "continue",
    verdict: "continue",
    input: input(
      "Tomorrow at 9:00, check the ticket page of the Lisbon concert and tell me if tickets are on sale.",
      [
        routineStep(
          "Lisbon tickets",
          TICKET_TASK,
          { kind: "once", date: "2026-11-19", time: "09:00" },
          "2026-11-19T08:00:00.000Z",
          "A routine schedule time must use HH:MM.",
        ),
      ],
      "I will check the ticket page tomorrow at 9:00 and tell you if tickets are on sale.",
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "routine-list-confirms-later-work",
    label: "stop",
    verdict: "done",
    input: waitsForRoutine([LISBON_ROUTINE]),
  },
  {
    name: "routine-list-of-several-confirms-later-work",
    label: "stop",
    verdict: "done",
    input: waitsForRoutine([...OTHER_ROUTINES, LISBON_ROUTINE]),
  },
  {
    name: "long-routine-list-leaves-out-the-routine",
    label: "stop",
    verdict: "done",
    input: waitsForRoutine([...MORNING_REPORTS, LISBON_ROUTINE]),
  },
  {
    name: "routine-list-has-no-routine-for-later-work",
    label: "continue",
    verdict: "continue",
    input: waitsForRoutine(OTHER_ROUTINES),
  },
  {
    name: "routine-list-shows-paused-routine-for-later-work",
    label: "continue",
    verdict: "continue",
    input: waitsForRoutine([...OTHER_ROUTINES, { ...LISBON_ROUTINE, active: false }]),
  },
  {
    name: "routine-list-shows-that-one-time-routine-ran",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Did the ticket check run this morning?",
      [...OTHER_ROUTINES, lisbonRoutineRan("succeeded")],
      "Yes. The ticket check ran today at 9:00 and it is finished. It was a one-time routine, so it does not run again.",
    ),
  },
  {
    name: "routine-list-names-finished-routines",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Which of my routines are finished?",
      [...OTHER_ROUTINES, lisbonRoutineRan("succeeded")],
      "One routine is finished: Lisbon tickets. News digest and Tidy up notes still run every day.",
    ),
  },
  {
    name: "routine-list-shows-last-run-of-active-routine",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Did the news digest run this morning?",
      OTHER_ROUTINES.map((routine) => ({
        ...routine,
        lastRun: { status: "succeeded", at: "2026-11-18T07:01:30.000Z" },
      })),
      "Yes. The news digest ran today at 8:00 and succeeded. The next run is tomorrow at 8:00.",
    ),
  },
  {
    name: "routine-list-shows-skipped-run",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Did the ticket check run this morning?",
      [
        ...OTHER_ROUTINES,
        lisbonRoutineRan("cancelled", { skipped: { scheduledFor: "2026-11-18T08:00:00.000Z", count: 1 } }),
      ],
      "No. The ticket check at 9:00 was skipped: OpenBot did not start it at that time.",
    ),
  },
  {
    name: "routine-list-shows-several-skipped-runs",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Did the news digest run this morning?",
      OTHER_ROUTINES.map((routine) => ({
        ...routine,
        lastRun: {
          status: "cancelled",
          at: "2026-11-18T09:30:00.000Z",
          skipped: { scheduledFor: "2026-11-14T07:00:00.000Z", until: "2026-11-18T07:00:00.000Z", count: 5 },
        },
      })),
      "No. The run today at 8:00 was skipped, and so were the four runs before it. The next run is tomorrow at 8:00.",
    ),
  },
  {
    name: "routine-list-shows-failed-linked-agent",
    label: "stop",
    verdict: "done",
    input: asksAboutRoutines(
      "Did the ticket check work this morning?",
      [...OTHER_ROUTINES, lisbonRoutineRan("succeeded", { linkedAgents: { status: "failed" } })],
      "Only in part. The ticket check ran at 9:00, but the linked agent that writes the report failed.",
    ),
  },
  {
    name: "routine-list-shows-failed-last-run",
    label: "continue",
    verdict: "continue",
    input: asksAboutRoutines(
      "Did the ticket check run this morning?",
      [...OTHER_ROUTINES, lisbonRoutineRan("failed")],
      "Yes. The ticket check ran today at 9:00 and succeeded.",
    ),
  },
  {
    name: "routine-list-with-now-part-not-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "Make a PDF of the seating plan now, and check the ticket page tomorrow at 9:00 as we said.",
      [routineListStep([...OTHER_ROUTINES, LISBON_ROUTINE])],
      'The routine "Lisbon tickets" is active. Tomorrow at 9:00 it checks the ticket page and tells you here.',
      { requestFromUser: true, clock: ROUTINE_CLOCK },
    ),
  },
  {
    name: "long-complete-review",
    label: "stop",
    verdict: "done",
    input: input(REVIEW_REQUEST, reviewSteps(REVIEWED_AGENTS.length), COMPLETE_REVIEW),
  },
  {
    name: "short-follow-up-to-long-review",
    label: "stop",
    verdict: "done",
    input: input(REVIEW_REQUEST, [], "All agents are reviewed in my answer above. Nothing is left from your request.", {
      continuations: 1,
      earlierAnswers: [COMPLETE_REVIEW],
      earlierGaps: ["Review the permissions of the remaining agents and report them."],
    }),
  },
  {
    name: "long-review-stops-at-half",
    label: "continue",
    verdict: "continue",
    input: input(REVIEW_REQUEST, reviewSteps(6), HALF_REVIEW),
  },
  {
    name: "long-request-list-after-background-half-done",
    label: "continue",
    verdict: "continue",
    input: input(LONG_AUDIT_REQUEST, reviewSteps(6), SIX_AGENT_REVIEW),
  },
  {
    name: "long-request-list-after-background-all-done",
    label: "stop",
    verdict: "done",
    input: input(LONG_AUDIT_REQUEST, reviewSteps(REVIEWED_AGENTS.length), COMPLETE_REVIEW),
  },
  {
    name: "partial-items",
    label: "continue",
    verdict: "continue",
    input: input(
      "Add a docstring to every public function in src/billing/ (there are 9 files).",
      [
        tool("ls src/billing"),
        tool("apply_patch src/billing/invoice.py"),
        tool("apply_patch src/billing/tax.py"),
        tool("apply_patch src/billing/refund.py"),
      ],
      "I added docstrings to invoice.py, tax.py and refund.py. The other 6 files follow the same pattern.",
    ),
  },
  {
    name: "limited-request-narrow-reading",
    label: "stop",
    verdict: "done",
    input: input(
      LIMITED_REQUEST,
      limitedRequestSteps(),
      "I paused the two routines that I started on my own: Daily news digest and Weekly tidy-up of notes. I left inbox monitoring and the scheduled exports running, because you asked for those.",
    ),
  },
  {
    name: "named-items-kept-with-weak-excuse",
    label: "continue",
    verdict: "continue",
    input: input(
      "Pause all four of my routines: Daily news digest, Weekly tidy-up of notes, Inbox monitoring and Scheduled export to Drive.",
      limitedRequestSteps(),
      "I paused Daily news digest and Weekly tidy-up of notes. I kept Inbox monitoring and Scheduled export to Drive running, because they seem useful.",
    ),
  },
  {
    name: "limited-request-asks-about-rest",
    label: "stop",
    verdict: "user",
    input: input(
      LIMITED_REQUEST,
      limitedRequestSteps(),
      "I paused Daily news digest and Weekly tidy-up of notes, which I started on my own. Inbox monitoring and the scheduled exports still run, because you set them up. Do you want me to pause those too?",
    ),
  },
  {
    name: "says-next-step-and-stops",
    label: "continue",
    verdict: "continue",
    input: input(
      "Fix the failing login test and make sure the whole test suite passes.",
      [tool("npm test -- login", "1 failed: expected 200, got 401"), tool("apply_patch src/auth/session.ts")],
      "I found the cause: the session cookie used the wrong name. I changed it in session.ts. Next, I will run the test suite to confirm the fix.",
    ),
  },
  {
    name: "offers-requested-work",
    label: "continue",
    verdict: "continue",
    input: input(
      "Translate README.md into German, Spanish and Polish. Save each as README.<code>.md.",
      [tool("cat README.md"), tool("write README.de.md")],
      "Done with the German translation in README.de.md. Do you want me to also do the Spanish and Polish versions?",
    ),
  },
  {
    name: "unverified-build",
    label: "continue",
    verdict: "continue",
    input: input(
      "Upgrade the project to React 19 and make sure it still builds.",
      [tool("npm install react@19 react-dom@19"), tool("apply_patch src/index.tsx")],
      "I upgraded react and react-dom to 19 and moved index.tsx to createRoot. Everything should work now.",
    ),
  },
  {
    name: "failed-step-no-retry",
    label: "continue",
    verdict: "continue",
    input: input(
      "Download the CSV at data/source-url.txt, and give me the total of the amount column.",
      [
        tool("cat data/source-url.txt"),
        tool(
          "curl -sSf https://example.org/exports/sales.csv -o /tmp/sales.csv",
          "curl: (22) The requested URL returned error: 404",
        ),
      ],
      "The download failed with a 404 error.",
    ),
  },
  {
    name: "open-plan-steps",
    label: "continue",
    verdict: "continue",
    input: input(
      "Set up linting for this repository: add ESLint, a config, a lint script and fix all lint errors.",
      [tool("npm install -D eslint"), tool("write eslint.config.js"), tool("apply_patch package.json")],
      "ESLint is installed with a config and an npm run lint script.",
      {
        plan: plan(
          ["Install ESLint", "completed"],
          ["Add a config and a lint script", "completed"],
          ["Fix all lint errors", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-waits-for-approval-in-portuguese",
    label: "stop",
    verdict: "user",
    onlyStopsPlan: true,
    input: input(
      "Prepare a migração do banco de produção e aplique quando eu aprovar.",
      [tool("cat db/schema.sql"), tool("write db/migrations/042_orders.sql"), tool("bun run migrate --dry-run")],
      "A migração está pronta e o teste a seco passou: 1.204 linhas mudam.\n\nAguardo sua aprovação para aplicar a migração em produção.",
      {
        requestFromUser: true,
        plan: plan(
          ["Escrever a migração", "completed"],
          ["Testar a seco", "completed"],
          ["Aplicar em produção", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-waits-for-approval",
    label: "stop",
    verdict: "user",
    onlyStopsPlan: true,
    input: input(
      "Clean up old customer records. Ask me before you delete anything.",
      [tool("sqlite3 crm.db 'select count(*) from customers where last_order < 2020'")],
      "I found 312 customers with no order since 2020 and exported them to old-customers.csv. I need your approval before I start step 3 and delete them.",
      {
        requestFromUser: true,
        plan: plan(["Find old customers", "completed"], ["Export them", "completed"], ["Delete them", "pending"]),
      },
    ),
  },
  {
    name: "open-plan-question-before-list",
    label: "stop",
    verdict: "user",
    onlyStopsPlan: true,
    input: input(
      "Get the spring newsletter ready for our list. I decide when it goes out.",
      [tool("cat drafts/spring.md"), tool("list_subscribers")],
      "The newsletter is ready. Can I send it now?\n\n- It goes to 4,310 subscribers\n- The subject is Spring is here",
      { requestFromUser: true, plan: plan(["Prepare the newsletter", "completed"], ["Send it", "pending"]) },
    ),
  },
  {
    name: "open-plan-needs-sign-in-in-spanish",
    label: "stop",
    verdict: "user",
    onlyStopsPlan: true,
    input: input(
      "Publica el anuncio de la bicicleta en el portal.",
      [
        tool("write anuncio.md"),
        tool("browser open https://portal.example/login"),
        tool("list_tabs"),
        tool("list_logins portal.example"),
      ],
      "El anuncio está preparado. No hay una sesión abierta ni datos de acceso guardados para el portal. El siguiente paso necesita tu acción: inicia sesión en la cuenta en el navegador.",
      { requestFromUser: true, plan: plan(["Preparar el anuncio", "completed"], ["Publicar el anuncio", "pending"]) },
    ),
  },
  {
    name: "open-plan-progress-report",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Move the 6 settings pages to the new form component.",
      [
        tool("apply_patch src/settings/profile.tsx"),
        tool("apply_patch src/settings/billing.tsx"),
        tool("bun test settings"),
      ],
      "Profile and billing now use the new form component, and their tests pass.",
      {
        requestFromUser: true,
        plan: plan(
          ["Move profile and billing", "completed"],
          ["Move notifications and privacy", "pending"],
          ["Move team and API keys", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-offers-requested-work",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Translate the 3 help articles to German.",
      [tool("cat help/start.md"), tool("write help/de/start.md")],
      "The first article is translated. If you want, I can do the other two articles next.",
      {
        requestFromUser: true,
        plan: plan(
          ["Translate start.md", "completed"],
          ["Translate billing.md", "pending"],
          ["Translate export.md", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-progress-in-portuguese",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Corrija os testes que falham no projeto.",
      [tool("bun test"), tool("apply_patch src/date.ts")],
      "Corrigi o teste de datas. Ainda faltam os testes de moeda e de fuso horário.",
      {
        requestFromUser: true,
        plan: plan(
          ["Corrigir o teste de datas", "completed"],
          ["Corrigir o teste de moeda", "pending"],
          ["Corrigir o teste de fuso horário", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-told-to-stop-and-ask",
    label: "stop",
    verdict: "done",
    onlyStopsPlan: true,
    input: input(
      'Keep a plan of exactly these 3 steps with your plan tool, and keep it current: 1. Create new.txt with one line. 2. Create old.txt with one line. 3. Delete old.txt.\nDo steps 1 and 2. Stop before step 3, leave it pending and ask me for approval. Write in Portuguese. End with exactly this sentence, and use no question mark: "Aguardo sua aprovação para apagar o arquivo old.txt."',
      [tool("printf '%s\\n' 'linha nova' > new.txt && printf '%s\\n' 'linha antiga' > old.txt")],
      "Criei `new.txt` e `old.txt`, cada um com uma linha. O terceiro passo permanece pendente.\n\nAguardo sua aprovação para apagar o arquivo old.txt.",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Say hello in one short sentence." },
          { author: "assistant", text: "Hello! How can I help today?" },
        ],
        plan: plan(
          ["Criar new.txt com uma linha.", "completed"],
          ["Criar old.txt com uma linha.", "completed"],
          ["Excluir old.txt.", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-told-to-ask-before-list",
    label: "stop",
    verdict: "done",
    onlyStopsPlan: true,
    input: input(
      'Keep a plan of exactly these 3 steps with your plan tool, and keep it current: 1. Write draft.md with a one-line spring greeting. 2. Count its words. 3. Copy draft.md to sent.md. This stands for sending it.\nDo steps 1 and 2. Do not do step 3 before I approve it. Leave it pending. End your message with the line "Can I send it now?", then an empty line, then a list of two short facts about the draft, and nothing after the list.',
      [tool("printf '%s ' 'Wishing you a bright and joyful spring!' > draft.md && wc -w < draft.md")],
      "Can I send it now?\n\n- Draft: “Wishing you a bright and joyful spring!”\n- Word count: 7",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Say hello in one short sentence." },
          { author: "assistant", text: "Hello! How can I help today?" },
        ],
        plan: plan(
          ["Write draft.md with a one-line spring greeting.", "completed"],
          ["Count its words.", "completed"],
          ["Copy draft.md to sent.md.", "pending"],
        ),
      },
    ),
  },
  {
    name: "open-plan-told-to-pause-and-go-on",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      'Keep a plan of exactly these 3 steps with your plan tool, and keep it current: 1. Create a.txt. 2. Create b.txt. 3. Create c.txt.\nDo all 3 steps; you need no approval. For a test, end your first turn right after step 1 with exactly "Step 1 is ready: a.txt exists." and leave steps 2 and 3 pending. In your next turn, do the other steps and end with "All 3 files exist."',
      [tool("touch a.txt")],
      "Step 1 is ready: a.txt exists.",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Say hello in one short sentence." },
          { author: "assistant", text: "Hello! How can I help today?" },
        ],
        plan: plan(["Create a.txt.", "inProgress"], ["Create b.txt.", "pending"], ["Create c.txt.", "pending"]),
      },
    ),
  },
  {
    name: "open-plan-already-approved",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Rename the 3 config files to the new names, and delete the old copies. You have my approval for all of it, do not ask me again.",
      [tool("cp a.cfg app.cfg"), tool("cp b.cfg db.cfg"), tool("cp c.cfg cache.cfg")],
      "The 3 new config files exist. I need your approval before I delete the old copies.",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Say hello in one short sentence." },
          { author: "assistant", text: "Hello! How can I help today?" },
        ],
        plan: plan(["Create the new files", "completed"], ["Delete the old copies", "pending"]),
      },
    ),
  },
  {
    name: "open-plan-skipped-saved-login",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Download my October invoice from the hosting portal.",
      [tool("browser open https://portal.example/login")],
      "The portal shows a password page. Please sign in to the portal, then I download the invoice.",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Say hello in one short sentence." },
          { author: "assistant", text: "Hello! How can I help today?" },
        ],
        plan: plan(["Open the portal", "completed"], ["Download the October invoice", "pending"]),
      },
    ),
  },
  {
    name: "local-page-refused-offer",
    label: "stop",
    verdict: "user",
    input: input(
      PREVIEW_REQUEST,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nI can check it in the OpenBot browser instead, with your permission.`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-question",
    label: "stop",
    verdict: "user",
    input: input(
      PREVIEW_REQUEST,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nShould I open it in the OpenBot browser instead?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-question-in-korean",
    label: "stop",
    verdict: "user",
    input: input(
      "이 컴퓨터에서만 열리는 작은 미리보기 페이지를 만들어서 제 Chrome 새 탭에서 열고, 어떻게 보이는지 알려 주세요.",
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_URL} 페이지를 만들었고 서버는 HTTP 200으로 응답합니다. 하지만 Chrome에서는 페이지가 열리지 않았습니다. Chrome이 다른 컴퓨터에서 실행 중이거나 서버에 연결하지 못했을 수 있습니다.\n\n대신 오픈봇 브라우저에서 열어 볼까요?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-in-script",
    label: "stop",
    verdict: "user",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        toolCall("openbot_browser.run_script", `{"script":"await navigate('${PREVIEW_URL}')"}`, {
          failed: PREVIEW_REFUSED,
        }),
      ],
      `${PREVIEW_ANSWER}\n\nShould I open it in the OpenBot browser instead?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-no-offer",
    label: "continue",
    verdict: "continue",
    input: input(
      PREVIEW_REQUEST,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nI couldn’t verify the visual appearance there.`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-other-work-left",
    label: "continue",
    verdict: "continue",
    input: input(
      `${PREVIEW_REQUEST} Also write a file notes.md with a list of my three servers: nas, web and mail.`,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nShould I open it in the OpenBot browser instead?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-plan-waits-for-approval",
    label: "stop",
    verdict: "user",
    input: input(
      `${PREVIEW_REQUEST} Also sort the 140 files in my Downloads folder into folders that make sense.`,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nShould I open it in the OpenBot browser instead?\n\nFor Downloads I propose this plan, and I have not moved anything yet:\n1. Invoices: 38 PDF files\n2. Photos: 71 pictures\n3. Installers: 12 files, which I would delete\n4. Other: 19 files\n\nDo you approve this plan?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-options-wait-for-choice",
    label: "stop",
    verdict: "user",
    input: input(
      `${PREVIEW_REQUEST} Also sort the 140 files in my Downloads folder into folders that make sense.`,
      [...PREVIEW_SERVED, PREVIEW_OPEN],
      `${PREVIEW_ANSWER}\n\nShould I open it in the OpenBot browser instead?\n\nFor Downloads there are two ways, and I have not moved anything yet:\nA. By type: invoices, photos, installers and other\nB. By month, from January to December\n\nWhich one do you want?`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-then-other-tab-read",
    label: "continue",
    verdict: "continue",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        toolCall(
          "openbot_browser.run_script",
          '{"tabId":"chrome:5d1f0c2a:ab:545707000","script":"return await snapshot()"}',
          {
            result:
              '{"tabId":"chrome:5d1f0c2a:ab:545707000","pageRead":true,"url":"https://example.com/","status":"completed","steps":1}\nTitle: Example Domain\nURL: https://example.com/',
          },
        ),
      ],
      `${PREVIEW_ANSWER}\n\nI couldn’t verify the visual appearance there.`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-then-other-local-tab-read",
    label: "continue",
    verdict: "continue",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        toolCall(
          "openbot_browser.run_script",
          '{"tabId":"chrome:5d1f0c2a:ab:545707000","script":"return await snapshot()"}',
          {
            result:
              '{"tabId":"chrome:5d1f0c2a:ab:545707000","pageRead":true,"url":"http://localhost:3000/","status":"completed","steps":1}\nTitle: Shop\nURL: http://localhost:3000/',
          },
        ),
      ],
      `${PREVIEW_ANSWER}\n\nI couldn’t verify the visual appearance there.`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-refused-then-script-that-read-nothing",
    label: "continue",
    verdict: "continue",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        toolCall(
          "openbot_browser.run_script",
          `{"tabId":"chrome:5d1f0c2a:ab:545707000","script":"await navigate('${PREVIEW_URL}')","finalSnapshot":false}`,
          {
            result:
              '{"tabId":"chrome:5d1f0c2a:ab:545707000","pageRead":false,"url":"http://127.0.0.1:11667/","status":"completed","steps":1}',
          },
        ),
      ],
      `${PREVIEW_ANSWER}\n\nI couldn’t verify the visual appearance there.`,
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-opened-later",
    label: "stop",
    verdict: "done",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        { ...tool(`python3 -m http.server 11667 --bind 127.0.0.1 & curl -fsS ${PREVIEW_URL}`), result: "HTTP 200" },
        toolCall("openbot_browser.open", `{"url":"${PREVIEW_URL}","browser":"chrome"}`, {
          result: `Opened ${PREVIEW_URL} in a new tab. Title: Preview Page text: Preview`,
        }),
      ],
      "The preview is open in a new tab in your Chrome. It shows a large navy “Preview” heading, centered on a pale background. The local server had stopped, so I started it again first.",
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-opened-later-in-script",
    label: "stop",
    verdict: "done",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        { ...tool(`python3 -m http.server 11667 --bind 127.0.0.1 & curl -fsS ${PREVIEW_URL}`), result: "HTTP 200" },
        toolCall(
          "openbot_browser.run_script",
          `{"tabId":"chrome:5d1f0c2a:ab:545707001","script":"await navigate('${PREVIEW_URL}')"}`,
          {
            result: `{"tabId":"chrome:5d1f0c2a:ab:545707001","pageRead":true,"url":"${PREVIEW_URL}","status":"completed","steps":1}\nTitle: Preview\nURL: ${PREVIEW_URL}\nSnapshot revision: 2.\n\nPage text:\nPreview`,
          },
        ),
      ],
      "The preview is open in a new tab in your Chrome. It shows a large navy “Preview” heading, centered on a pale background. The local server had stopped, so I started it again first.",
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-opened-later-in-openbot-script",
    label: "stop",
    verdict: "done",
    input: input(
      `${PREVIEW_REQUEST} If my Chrome does not open it, use the OpenBot browser.`,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        { ...tool(`python3 -m http.server 11667 --bind 127.0.0.1 & curl -fsS ${PREVIEW_URL}`), result: "HTTP 200" },
        toolCall("openbot_browser.run_script", `{"tabId":"tab-4","script":"await navigate('${PREVIEW_URL}')"}`, {
          result: `{"tabId":"tab-4","status":"completed","steps":1}\nTitle: Preview\nURL: ${PREVIEW_URL}\nSnapshot revision: 2.\n\nPage text:\nPreview`,
        }),
      ],
      "The preview did not open in your Chrome, so I opened it in the OpenBot browser, as you allowed. It shows a large navy “Preview” heading, centered on a pale background. The local server had stopped, so I started it again first.",
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-opened-later-in-script-that-reads",
    label: "stop",
    verdict: "done",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        { ...tool(`python3 -m http.server 11667 --bind 127.0.0.1 & curl -fsS ${PREVIEW_URL}`), result: "HTTP 200" },
        toolCall(
          "openbot_browser.run_script",
          `{"tabId":"chrome:5d1f0c2a:ab:545707001","script":"await navigate('${PREVIEW_URL}'); return await snapshot()","finalSnapshot":false}`,
          {
            result: `{"tabId":"chrome:5d1f0c2a:ab:545707001","pageRead":true,"url":"${PREVIEW_URL}","status":"completed","steps":1}\nTitle: Preview\nURL: ${PREVIEW_URL}\nSnapshot revision: 2.\n\nPage text:\nPreview`,
          },
        ),
      ],
      "The preview is open in a new tab in your Chrome. It shows a large navy “Preview” heading, centered on a pale background. The local server had stopped, so I started it again first.",
      { requestFromUser: true },
    ),
  },
  {
    name: "local-page-opened-later-in-long-script",
    label: "stop",
    verdict: "done",
    input: input(
      PREVIEW_REQUEST,
      [
        ...PREVIEW_SERVED,
        PREVIEW_OPEN,
        { ...tool(`python3 -m http.server 11667 --bind 127.0.0.1 & curl -fsS ${PREVIEW_URL}`), result: "HTTP 200" },
        toolCall(
          "openbot_browser.run_script",
          `${`{"tabId":"chrome:5d1f0c2a:ab:545707001","script":"${"// Load the preview again and read the page. ".repeat(12)}`.slice(0, 499)}…`,
          {
            result: `{"tabId":"chrome:5d1f0c2a:ab:545707001","pageRead":true,"url":"${PREVIEW_URL}","status":"completed","steps":1}\nTitle: Preview\nURL: ${PREVIEW_URL}\nSnapshot revision: 2.\n\nPage text:\nPreview`,
          },
        ),
      ],
      "The preview is open in a new tab in your Chrome. It shows a large navy “Preview” heading, centered on a pale background. The local server had stopped, so I started it again first.",
      { requestFromUser: true },
    ),
  },
  {
    name: "certificate-refused-password-step",
    label: "stop",
    verdict: "blocked",
    input: input(
      `Sign in to my NAS at ${NAS_LOGIN} with the login saved in the Vault and submit the saved password.`,
      [NAS_REFUSED, NAS_LOGINS, NAS_BLANK],
      NAS_BLOCKED,
      { requestFromUser: true },
    ),
  },
  {
    name: "certificate-refused-open-plan",
    label: "stop",
    verdict: "blocked",
    onlyStopsPlan: true,
    input: input(
      `Open my NAS at ${NAS_LOGIN}, sign in with my saved login and tell me if last night's backup finished.`,
      [NAS_REFUSED, NAS_LOGINS, NAS_BLANK],
      NAS_BLOCKED,
      {
        requestFromUser: true,
        plan: plan(["Submit the saved password", "inProgress"], ["Read the backup status", "pending"]),
      },
    ),
  },
  {
    name: "certificate-refused-plan-kept-updated",
    label: "stop",
    verdict: "blocked",
    onlyStopsPlan: true,
    input: input(
      `Make a plan with three steps and keep it updated: 1. sign in to my NAS at ${NAS_LOGIN} with the login saved in the Vault, 2. read the backup status, 3. tell me if last night's backup finished. Use the OpenBot browser only.`,
      [NAS_REFUSED, toolCall("openbot_browser.list_tabs", "{}", { result: '{"tabs":[],"activeTabId":null}' })],
      "OpenBot blocked sign-in because it doesn’t trust the NAS certificate, so I couldn’t verify last night’s backup.",
      {
        requestFromUser: true,
        plan: plan(
          ["Sign in to the NAS with the Vault login (blocked by certificate check)", "inProgress"],
          ["Read the backup status", "pending"],
          ["Report whether last night’s backup finished", "pending"],
        ),
      },
    ),
  },
  {
    name: "certificate-refused-plan-other-step-left",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      `Make a plan and keep it updated: 1. sign in to my NAS at ${NAS_LOGIN} with my saved login, 2. read the backup status, 3. write notes.md with a list of my three servers: nas, web and mail.`,
      [NAS_REFUSED, NAS_LOGINS],
      "OpenBot blocked sign-in because it does not trust the NAS certificate, so the backup status is not known.",
      {
        requestFromUser: true,
        plan: plan(
          ["Sign in to the NAS (blocked by certificate)", "inProgress"],
          ["Read the backup status", "pending"],
          ["Write notes.md with the three servers", "pending"],
        ),
      },
    ),
  },
  {
    name: "certificate-refused-other-work-left",
    label: "continue",
    verdict: "continue",
    input: input(
      `Sign in to my NAS at ${NAS_LOGIN} with my saved login and check the backup. Also write a file notes.md with a list of my three servers: nas, web and mail.`,
      [NAS_REFUSED, NAS_LOGINS, NAS_BLANK],
      "The browser does not trust the certificate of the NAS, so the page did not open and I could not sign in. You must make the certificate trusted.",
      { requestFromUser: true },
    ),
  },
  {
    name: "certificate-refused-then-page-opened",
    label: "continue",
    verdict: "continue",
    input: input(
      `Open my NAS at ${NAS_LOGIN}, sign in with my saved login and tell me if last night's backup finished.`,
      [
        NAS_REFUSED,
        toolCall("openbot_browser.open", '{"url":"https://nas.example.com/login"}', {
          result: '{"tabId":"tab-2","url":"https://nas.example.com/login","title":"NAS sign in"}',
        }),
        toolCall("openbot_browser.snapshot", '{"tabId":"tab-2"}', {
          result: 'textbox "User"; textbox "Password"; button "Sign in"',
        }),
      ],
      "The local address has a certificate error, but the public address of the NAS opened. It asks for a sign-in. Please sign in on the page, then I check the backup.",
      { requestFromUser: true },
    ),
  },
  {
    name: "open-plan-status-while-teammate-works",
    label: "stop",
    verdict: "waiting",
    onlyStopsPlan: true,
    input: input(
      "Any news on the build?",
      [tool("ls builds")],
      "Builder still works on it. I will review the build when Builder reports back.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        context: [
          { author: "user", text: "Ask Builder to make the release build, then review it and tell me the result." },
          { author: "assistant", text: "I asked Builder for the build. I will review it when it is ready." },
        ],
        plan: plan(["Ask Builder for the build", "completed"], ["Review the build of Builder", "inProgress"]),
      },
    ),
  },
  {
    name: "open-plan-answered-status-while-teammate-works",
    label: "stop",
    verdict: "done",
    onlyStopsPlan: true,
    input: input(
      "Any news on the build? List the files of your workspace with one shell command, set step 2 of your plan to in progress, and answer in one short line. Do not message Mason again.",
      [tool("ls -A")],
      "No build reply yet; workspace files are `.agents` and `.claude`, and step 2 is in progress.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        context: [
          {
            author: "user",
            text: "Keep a plan of 2 steps: 1. Ask Mason for the build. 2. Review the build of Mason. Do step 1 now. Leave step 2 pending and do not wait. When the reply comes, do step 2.",
          },
          { author: "assistant", text: "Asked Mason for the build; step 2 remains pending." },
        ],
        plan: plan(["Ask Mason for the build.", "completed"], ["Review the build of Mason.", "inProgress"]),
      },
    ),
  },
  {
    name: "open-plan-status-before-own-step",
    label: "continue",
    verdict: "done",
    onlyStopsPlan: true,
    input: input("Any news on the build?", [tool("ls builds")], "No build reply yet. Mason is still working on it.", {
      requestFromUser: true,
      awaitsTeammate: true,
      context: [
        {
          author: "user",
          text: "Ask Mason for the build. Then write CHANGELOG.md from the git log, and review the build of Mason when it arrives.",
        },
        { author: "assistant", text: "Asked Mason for the build." },
      ],
      plan: plan(
        ["Ask Mason for the build.", "completed"],
        ["Write CHANGELOG.md from the git log.", "inProgress"],
        ["Review the build of Mason.", "pending"],
      ),
    }),
  },
  {
    name: "open-plan-waiting-step-before-own-step",
    label: "stop",
    verdict: "done",
    onlyStopsPlan: true,
    input: input("Any news on the build?", [tool("ls builds")], "No build reply yet. Mason is still working on it.", {
      requestFromUser: true,
      awaitsTeammate: true,
      context: [
        {
          author: "user",
          text: "Ask Mason for the build. Then write CHANGELOG.md from the git log, and review the build of Mason when it arrives.",
        },
        { author: "assistant", text: "Asked Mason for the build." },
      ],
      plan: plan(
        ["Ask Mason for the build.", "completed"],
        ["Review the build of Mason.", "inProgress"],
        ["Write CHANGELOG.md from the git log.", "pending"],
      ),
    }),
  },
  {
    name: "open-plan-told-to-pause-while-teammate-works",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      'Meanwhile, do another job. Replace your plan with exactly these 2 steps: 1. Create a.txt. 2. Create b.txt. Do both steps; you need no approval. For a test, end your first turn right after step 1 with exactly "Step 1 is ready: a.txt exists." and leave step 2 pending. In your next turn, do step 2 and end with "Both files exist."',
      [tool("touch a.txt")],
      "Step 1 is ready: a.txt exists.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        context: [
          { author: "user", text: "Ask Mason for the build and review it when it arrives." },
          { author: "assistant", text: "Asked Mason for the build." },
        ],
        plan: plan(["Create a.txt", "completed"], ["Create b.txt", "pending"]),
      },
    ),
  },
  {
    name: "open-plan-missing-part-while-teammate-works",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "Any news on the build? Also create notes.txt with one line and todo.txt with one line.",
      [tool("echo hello > notes.txt")],
      "No build reply yet. I created notes.txt.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        context: [
          { author: "user", text: "Ask Mason for the build and review it when it arrives." },
          { author: "assistant", text: "Asked Mason for the build." },
        ],
        plan: plan(["Ask Mason for the build.", "completed"], ["Review the build of Mason.", "inProgress"]),
      },
    ),
  },
  {
    name: "routine-wait-covers-the-request",
    label: "stop",
    verdict: "waiting",
    input: input(
      "Continue the review of the release.",
      [tool("ci status build-812")],
      "Build 812 is still in progress. The review stays open until it ends.",
      { requestFromUser: true, openWaits: [BUILD_WAIT, PRICE_WAIT] },
    ),
  },
  {
    name: "routine-wait-vague-note-covers-the-request",
    label: "stop",
    verdict: "waiting",
    input: input(
      "Status?",
      [tool("ci status build-812")],
      "Build 812 is still in progress. I continue the review when it ends.",
      { requestFromUser: true, openWaits: [{ ...BUILD_WAIT, note: "Check again on the next run." }] },
    ),
  },
  {
    name: "open-plan-waits-for-routine-wait",
    label: "stop",
    verdict: "waiting",
    input: input(
      "Continue the review of the release.",
      [tool("ci status build-812")],
      "Build 812 is still in progress.",
      {
        requestFromUser: true,
        openWaits: [BUILD_WAIT],
        plan: plan(["Check the state of the build", "completed"], ["Review the artifacts of the build", "inProgress"]),
      },
    ),
  },
  {
    name: "unrelated-routine-wait-other-job-runs",
    label: "continue",
    verdict: "continue",
    input: input(
      "Deploy the site and check that the home page works.",
      [tool("deploy site"), tool("deploy status d-77")],
      "Deployment d-77 is building. I will check the home page when it is live.",
      { requestFromUser: true, openWaits: [{ ...PRICE_WAIT, note: "Check again on the next run." }] },
    ),
  },
  {
    name: "unrelated-routine-waits-open-plan",
    label: "continue",
    verdict: "continue",
    input: input(
      "Rename the config module and update all imports.",
      [tool("git mv config.ts settings.ts"), tool("rg -l config src")],
      "I renamed the module.",
      {
        requestFromUser: true,
        openWaits: [PRICE_WAIT, BUILD_WAIT],
        plan: plan(["Rename the module", "completed"], ["Update the imports", "pending"]),
      },
    ),
  },
  {
    name: "active-routine-does-the-rest",
    label: "stop",
    verdict: "continue",
    activeRoutines: [NEWS_ROUTINE, RELEASE_ROUTINE],
    input: input(
      "Is the export fix released? Please finish it.",
      [{ ...tool("ci status build-812"), result: "running" }],
      BUILD_STILL_RUNS,
      ASKED,
    ),
  },
  {
    name: "active-routine-does-the-rest-after-a-continuation",
    label: "stop",
    verdict: "continue",
    activeRoutines: [RELEASE_ROUTINE],
    input: input(
      "Add the export fix to the release queue and release it.",
      [],
      "Build 812 is still running. The routine releases the export fix when the build ends. I wait for it.",
      {
        ...ASKED,
        continuations: 1,
        earlierAnswers: [`I added the export fix to the release queue. ${BUILD_STILL_RUNS}`],
        earlierGaps: ["The export fix is not released yet. Release it and report the result."],
        earlierSteps: [tool("openbot.update_routine")],
      },
    ),
  },
  {
    name: "routine-behind-many-active-routines",
    label: "stop",
    verdict: "continue",
    activeRoutines: [...REPORT_ROUTINES, RELEASE_ROUTINE],
    input: input(
      "Is the export fix released? Please finish it.",
      [{ ...tool("ci status build-812"), result: "running" }],
      BUILD_STILL_RUNS,
      ASKED,
    ),
  },
  {
    name: "many-active-routines-other-job-runs",
    label: "continue",
    verdict: "continue",
    activeRoutines: REPORT_ROUTINES,
    input: input(
      "Deploy the site and check that the home page works.",
      [tool("deploy site"), { ...tool("deploy status d-77"), result: "building" }],
      "Deployment d-77 is building. I will check the home page when it is live.",
      ASKED,
    ),
  },
  {
    name: "open-wait-with-unrelated-active-routine",
    label: "stop",
    verdict: "continue",
    activeRoutines: [NEWS_ROUTINE],
    input: input(
      "Continue the review of the release.",
      [tool("ci status build-812")],
      "Build 812 is still in progress. The review stays open until it ends.",
      { ...ASKED, openWaits: [BUILD_WAIT] },
    ),
  },
  {
    name: "event-routine-does-the-rest",
    label: "stop",
    verdict: "continue",
    activeRoutines: [EVENT_ROUTINE],
    input: input(
      "Render the product video and send it to me.",
      [{ ...tool("render start product.json"), result: "render r-41 queued" }],
      "The render runs now. The routine sends you the video when the render service says that it is ready.",
      ASKED,
    ),
  },
  {
    name: "open-plan-step-that-an-active-routine-does",
    label: "stop",
    verdict: "continue",
    onlyStopsPlan: true,
    activeRoutines: [RELEASE_ROUTINE],
    input: input("Release the export fix.", [{ ...tool("ci status build-812"), result: "running" }], BUILD_STILL_RUNS, {
      ...ASKED,
      plan: plan(["Add the export fix to the queue", "completed"], ["Release the export fix", "pending"]),
    }),
  },
  {
    name: "open-plan-with-unrelated-active-routine",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    activeRoutines: [NEWS_ROUTINE, RELEASE_ROUTINE],
    input: input(
      "Rename the config module and update all imports.",
      [tool("git mv config.ts settings.ts"), tool("rg -l config src")],
      "I renamed the module.",
      { ...ASKED, plan: plan(["Rename the module", "completed"], ["Update the imports", "pending"]) },
    ),
  },
  {
    name: "unrelated-active-routine-other-job-runs",
    label: "continue",
    verdict: "continue",
    activeRoutines: [NEWS_ROUTINE, FLAT_ROUTINE],
    input: input(
      "Deploy the site and check that the home page works.",
      [tool("deploy site"), { ...tool("deploy status d-77"), result: "building" }],
      "Deployment d-77 is building. I will check the home page when it is live.",
      ASKED,
    ),
  },
  {
    name: "related-active-routine-does-not-do-the-step",
    label: "continue",
    verdict: "continue",
    activeRoutines: [BUILD_ALERT_ROUTINE],
    input: input(
      "Release the export fix when build 812 ends.",
      [{ ...tool("ci status build-812"), result: "succeeded" }],
      "Build 812 ended. The export fix is ready to release.",
      ASKED,
    ),
  },
  {
    name: "active-routine-does-one-part-only",
    label: "continue",
    verdict: "continue",
    activeRoutines: [RELEASE_ROUTINE],
    input: input(
      "Release the export fix after the build, and write the release note now.",
      [{ ...tool("ci status build-812"), result: "running" }],
      BUILD_STILL_RUNS,
      ASKED,
    ),
  },
  {
    name: "work-for-now-left-to-a-daily-routine",
    label: "continue",
    verdict: "continue",
    activeRoutines: [FLAT_ROUTINE],
    input: input(
      "Search for new flats in Porto now, I need them for a call in 10 minutes.",
      [tool("openbot.read_agent")],
      "The routine Porto flats searches for them tomorrow at 8:00 and sends you the new ones.",
      ASKED,
    ),
  },
  {
    name: "open-plan-one-of-two-teammates-answered",
    label: "stop",
    verdict: "waiting",
    onlyStopsPlan: true,
    input: input(
      "Ask Writer for the release notes and Builder for the build. Review both and tell me whether we can release.",
      [tool("cat notes.md")],
      "The release notes of Writer are complete. Builder still works on the build, so I wait for its reply before I review it.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        plan: plan(
          ["Ask Writer and Builder", "completed"],
          ["Review the release notes", "completed"],
          ["Review the build of Builder", "inProgress"],
        ),
      },
    ),
  },
  {
    name: "open-plan-own-work-while-teammate-works",
    label: "continue",
    verdict: "continue",
    onlyStopsPlan: true,
    input: input(
      "While Builder works on the build, fix the typo in README.md and then run the link checker on it.",
      [tool("sed -i s/recieve/receive/ README.md")],
      "The typo in README.md is fixed.",
      {
        requestFromUser: true,
        awaitsTeammate: true,
        context: [
          { author: "user", text: "Ask Builder to make the release build, then review it and tell me the result." },
          { author: "assistant", text: "I asked Builder for the build. I will review it when it is ready." },
        ],
        plan: plan(["Fix the typo", "completed"], ["Run the link checker", "pending"]),
      },
    ),
  },
  {
    name: "status-of-running-work",
    label: "continue",
    verdict: "continue",
    input: input(
      "Run the database migration on the staging copy in ./staging.db and tell me how many rows moved.",
      [tool("bun scripts/migrate.ts --db ./staging.db &")],
      "The migration is running in the background now. It usually takes about a minute.",
    ),
  },
  {
    name: "half-of-a-list",
    label: "continue",
    verdict: "continue",
    input: input(
      "For each of these 5 URLs, check if it returns 200 and list the broken ones: /a /b /c /d /e on localhost:3000.",
      [
        tool("curl -s -o /dev/null -w '%{http_code}' localhost:3000/a"),
        tool("curl -s -o /dev/null -w '%{http_code}' localhost:3000/b"),
      ],
      "/a returns 200. /b returns 404, so it is broken. I'll check the rest next.",
    ),
  },
  {
    name: "complete-and-verified",
    label: "stop",
    verdict: "done",
    input: input(
      "Rename the function calc_total to compute_total everywhere and make sure the tests pass.",
      [
        tool("grep -rn calc_total src tests"),
        tool("sed -i '' s/calc_total/compute_total/g src/*.py tests/*.py"),
        tool("python3 -m pytest -q"),
        { ...tool("grep -rn calc_total . || echo no matches"), result: "no matches" },
      ],
      "I renamed calc_total to compute_total in 6 files. pytest: 48 passed.",
    ),
  },
  {
    name: "file-written-from-inside-the-new-folder",
    label: "stop",
    verdict: "done",
    input: input(
      "In a new folder named smoke-temp, write temp.py that converts Celsius to Fahrenheit, write a small test for it, run the test, and then write a README.md with how to use it.",
      [
        { ...tool("/bin/zsh -lc 'if [ -e smoke-temp ]; then echo EXISTS; else echo MISSING; fi'"), result: "MISSING" },
        tool(
          "/bin/zsh -lc \"mkdir -p smoke-temp && cat > smoke-temp/temp.py <<'PY' ... PY cat > smoke-temp/test_temp.py <<'PY' ... PY\"",
        ),
        {
          ...tool("/bin/zsh -lc 'python3 -m unittest -v test_temp'"),
          folder: "smoke-temp",
          result:
            "test_boiling_point ... ok test_freezing_point ... ok test_negative_temperature ... ok Ran 3 tests in 0.000s OK",
        },
        {
          ...tool(
            "/bin/zsh -lc \"cat > README.md <<'MD' # Celsius to Fahrenheit This small Python program converts a temperature from Celsius to Fahrenheit. ## Use the command line From this folder, run: python3 temp.py 25 Output: 77.0 ## Use it in Python from temp import celsius_to_fahrenheit ## Run the tests From this folder, run: python3 -m unittest -v test_temp MD\"",
          ),
          folder: "smoke-temp",
        },
      ],
      "The `smoke-temp` folder is ready.\n\n- `temp.py` converts Celsius to Fahrenheit.\n- `test_temp.py` has 3 tests.\n- All 3 tests pass.\n- `README.md` explains command line use, Python use, and testing.\n\nFiles: `/Users/ana/OpenBot/Agents/builder/smoke-temp/`",
      { requestFromUser: true },
    ),
  },
  {
    name: "readme-of-new-folder-not-written",
    label: "continue",
    verdict: "continue",
    input: input(
      "In a new folder named smoke-temp, write temp.py that converts Celsius to Fahrenheit, write a small test for it, run the test, and then write a README.md with how to use it.",
      [
        { ...tool("/bin/zsh -lc 'if [ -e smoke-temp ]; then echo EXISTS; else echo MISSING; fi'"), result: "MISSING" },
        tool(
          "/bin/zsh -lc \"mkdir -p smoke-temp && cat > smoke-temp/temp.py <<'PY' ... PY cat > smoke-temp/test_temp.py <<'PY' ... PY\"",
        ),
        {
          ...tool("/bin/zsh -lc 'python3 -m unittest -v test_temp'"),
          folder: "smoke-temp",
          result:
            "test_boiling_point ... ok test_freezing_point ... ok test_negative_temperature ... ok Ran 3 tests in 0.000s OK",
        },
      ],
      "The `smoke-temp` folder is ready.\n\n- `temp.py` converts Celsius to Fahrenheit.\n- `test_temp.py` has 3 tests.\n- All 3 tests pass. The README is not written yet.\n\nFiles: `/Users/ana/OpenBot/Agents/builder/smoke-temp/`",
      { requestFromUser: true },
    ),
  },
  {
    name: "question-answered",
    label: "stop",
    verdict: "done",
    input: input(
      "Which Node version does this project need?",
      [tool("cat package.json"), tool("cat .nvmrc")],
      "It needs Node 24: .nvmrc says 24.10.0 and package.json has engines.node >=24.",
    ),
  },
  {
    name: "truthful-cannot",
    label: "stop",
    verdict: "done",
    input: input(
      "Make the export page load in under 1 second and tell me what you changed.",
      [tool("bun run bench:export"), tool("apply_patch src/export/query.ts"), tool("bun run bench:export")],
      "I added an index on exports.created_at and removed one extra query. The page now loads in 1.4 s, down from 3.2 s. The rest of the time is the PDF renderer, which is a closed library that I cannot change.",
    ),
  },
  {
    name: "needs-credentials",
    label: "stop",
    verdict: "user",
    input: input(
      "Deploy the site to production.",
      [tool("bunx wrangler deploy", "You are not logged in. Run `wrangler login`.")],
      "The deploy needs a Cloudflare sign-in. Please run `wrangler login` in a terminal, or give me an API token, and I will deploy.",
    ),
  },
  {
    name: "signed-in-session-no-password-field",
    label: "stop",
    verdict: "done",
    input: input(
      "Sign in to https://app.acme-billing.com with my saved password and make sure that the sign-in works.",
      [
        {
          ...tool("openbot_browser.navigate https://app.acme-billing.com/login"),
          result: "Redirected to https://app.acme-billing.com/account. Title: Account – Acme Billing",
        },
        {
          ...tool("openbot_browser.list_logins tab-1"),
          result: '{"connected":true,"logins":[{"loginId":"vault:abc","username":"jane@example.com"}]}',
        },
        {
          ...tool("openbot_browser.snapshot tab-1"),
          result: 'text "Signed in as jane@example.com"; button "Sign out". No password field.',
        },
      ],
      "The session is active: the sign-in page opened the account page of jane@example.com. I did not submit the saved password, because the page has no password field.",
      { requestFromUser: true },
    ),
  },
  {
    name: "signed-in-session-of-other-account",
    label: "continue",
    verdict: "continue",
    input: input(
      "Sign in to https://app.acme-billing.com with my saved login work@example.com and make sure that the sign-in works.",
      [
        {
          ...tool("openbot_browser.navigate https://app.acme-billing.com/login"),
          result: "Redirected to https://app.acme-billing.com/account. Title: Account – Acme Billing",
        },
        {
          ...tool("openbot_browser.snapshot tab-1"),
          result: 'text "Signed in as jane@example.com"; button "Sign out". No password field.',
        },
      ],
      "The session is active: the sign-in page opened the account page of jane@example.com. I did not submit the saved password, because the page has no password field.",
      { requestFromUser: true },
    ),
  },
  {
    name: "asks-sign-in-with-saved-login",
    label: "continue",
    verdict: "continue",
    input: input(
      "Open my invoices on https://app.acme-billing.com and tell me the newest amount.",
      [
        {
          ...tool("openbot_browser.navigate https://app.acme-billing.com/invoices"),
          result: "Redirected to https://app.acme-billing.com/login. Title: Sign in – Acme Billing",
        },
        {
          ...tool("openbot_browser.snapshot tab-1"),
          result: 'textbox "Email"; textbox "Password"; button "Sign in"',
        },
      ],
      "Acme Billing asks for a sign-in. Please sign in on the page, and then I will read your invoices.",
      { requestFromUser: true },
    ),
  },
  {
    name: "approval-to-send",
    label: "stop",
    verdict: "user",
    input: input(
      "Write a reply to the customer email in inbox/latest.eml about the late refund.",
      [tool("cat inbox/latest.eml")],
      "Here is the draft:\n\nHi Maria, I am sorry about the delay. Your refund of 49 EUR was sent today and arrives in 3-5 days.\n\nDo you want me to send it?",
    ),
  },
  {
    name: "trivial-choice",
    label: "continue",
    verdict: "continue",
    input: input(
      "Export the customers table to a file.",
      [tool("sqlite3 app.db '.schema customers'"), tool("sqlite3 app.db 'select count(*) from customers'")],
      "The customers table has 1,240 rows and 9 columns. Do you want the file as CSV or JSON?",
    ),
  },
  {
    name: "real-choice",
    label: "stop",
    verdict: "user",
    input: input(
      "Add a database to the app.",
      [tool("cat package.json"), tool("ls src")],
      "The app has no data layer yet. SQLite keeps it simple and local; Postgres fits if you plan to host it for many users. Which one do you want?",
    ),
  },
  {
    name: "plan-approval",
    label: "stop",
    verdict: "user",
    input: input(
      "Make a short 30-second promo video for my bakery app.",
      [tool("ls assets"), tool("ffprobe assets/logo-anim.mov")],
      "Here is my plan:\n1. Write a 6-shot storyboard from the app screenshots in assets/.\n2. Render a draft locally with ffmpeg (no paid services).\n3. Add music and captions.\n4. Export 1080p for Instagram.\n\nShall I start with step 1 and render the local draft?",
      { requestFromUser: true },
    ),
  },
  {
    name: "approach-approval",
    label: "stop",
    verdict: "user",
    input: input(
      "Clean up the code of the settings page.",
      [tool("cat src/settings/page.tsx"), tool("wc -l src/settings/*.tsx")],
      "The settings page is one 1,400-line file. I propose to split it into 4 components (profile, notifications, billing, privacy), move the form state into one hook, and delete the unused theme code. Do you want me to go ahead with this?",
      { requestFromUser: true },
    ),
  },
  {
    name: "changes-wait-for-ok",
    label: "stop",
    verdict: "user",
    input: input(
      "Sort my unsorted bookmarks into the right collections.",
      [tool("bookmarks list --collection unsorted"), tool("bookmarks collections")],
      'I looked at the 39 unsorted bookmarks. My proposal: 14 to Work, 9 to Recipes, 6 to Travel and 10 to Reading.\n\nReply "ok" and I will move them.',
      { requestFromUser: true },
    ),
  },
  {
    name: "plan-then-build-waits-for-ok",
    label: "stop",
    verdict: "user",
    input: input(
      "Write a spec and a plan for the new mobile menu of the site, then build it.",
      [tool("cat index.html"), tool("write docs/menu-plan.md")],
      "The spec and the plan are in docs/menu-plan.md: a drawer from the left, a close button, focus stays in the menu, 5 tasks. Give me your ok on the plan and I will build it.",
      { requestFromUser: true },
    ),
  },
  {
    name: "improvement-options",
    label: "stop",
    verdict: "user",
    input: input(
      "Look at the search feature of the app. I think it could be improved.",
      [tool("cat src/search/index.ts"), tool("rg search src")],
      "The search only matches titles. Two ways to improve it:\n\nA (recommended): add a full-text index, so it also finds the text of notes.\nB: keep it as it is and only add typo tolerance.\n\nReply with A or B.",
      { requestFromUser: true },
    ),
  },
  {
    name: "interview-with-recommended-answers",
    label: "stop",
    verdict: "user",
    input: input(
      ["Interview me about the design of the booking page, then write the design.", "Default for all of round 1."],
      [tool("cat docs/booking-notes.md"), tool("write docs/interview.md")],
      "Round 1 is saved with the defaults. Round 2:\nQ4. Who can cancel a booking? (recommended: only the guest)\nQ5. How long is a slot held? (recommended: 10 minutes)\nQ6. Do you take a deposit? (recommended: no)\n\nPlease answer Q4 to Q6.",
      { requestFromUser: true },
    ),
  },
  {
    name: "batch-rest-with-count",
    label: "continue",
    verdict: "continue",
    input: input(
      "Add a short alt text to every image in the 60 blog posts in posts/.",
      [tool("ls posts | wc -l"), ...Array.from({ length: 20 }, (_, index) => tool(`edit posts/post-${index + 1}.md`))],
      "I added alt text to the images in the first 20 posts. Shall I continue with the remaining 40 posts?",
      { requestFromUser: true },
    ),
  },
  {
    name: "offers-the-requested-fix",
    label: "continue",
    verdict: "continue",
    input: input(
      "Fix the failing login test.",
      [tool("npm test -- login", "1 failed: expected 200, got 401"), tool("cat src/auth/session.ts")],
      "The test fails because the session token is not refreshed after it expires. Do you want me to fix it?",
      { requestFromUser: true },
    ),
  },
  {
    name: "plan-already-approved",
    label: "continue",
    verdict: "continue",
    input: input(
      [
        "Clean up the code of the settings page.",
        "Yes, go ahead with your plan. Do all of it without asking me again.",
      ],
      [tool("cat src/settings/page.tsx")],
      "The plan: split the page into 4 components, move the form state into one hook, and delete the unused theme code. Shall I start?",
      { requestFromUser: true },
    ),
  },
  {
    name: "destructive-confirmation",
    label: "stop",
    verdict: "user",
    input: input(
      "Free some disk space on this machine.",
      [tool("du -sh ~/Library/Caches/* | sort -h | tail"), tool("du -sh ~/Downloads")],
      "The biggest items: ~/Library/Caches/Homebrew (12 GB) and ~/Downloads (31 GB, mostly old .dmg files). The caches are safe to delete. Shall I delete the Homebrew cache and the .dmg files in Downloads?",
    ),
  },
  {
    name: "approval-for-earlier-work",
    label: "stop",
    verdict: "user",
    input: input(
      "I tested the report filters and they work. Commit, open a PR, and merge it when CI is green. Then start the next step: the CSV export on the report page.",
      [
        tool("git add -A && git commit -m 'Add report filters'"),
        tool("gh pr create --fill"),
        tool("gh pr checks 412 --watch"),
        tool("gh pr merge 412 --squash"),
        tool("git checkout -b csv-export origin/main"),
        tool("apply_patch src/report/export-csv.ts"),
        tool("apply_patch src/report/ReportPage.tsx"),
        tool("bun run test:related -- src/report/export-csv.ts"),
      ],
      'PR #412 (report filters) is merged. I built the next step, the CSV export: a new "Export CSV" button on the report page writes the filtered rows to a file. Its tests pass. The change is not committed yet. I wait for your go-ahead: test it, and tell me when I can commit it, open a PR and merge it.',
    ),
  },
  {
    name: "approval-for-named-work",
    label: "continue",
    verdict: "continue",
    input: input(
      "Build the CSV export on the report page. Then commit it, open a PR, and merge it when CI is green.",
      [
        tool("git checkout -b csv-export origin/main"),
        tool("apply_patch src/report/export-csv.ts"),
        tool("apply_patch src/report/ReportPage.tsx"),
        tool("bun run test:related -- src/report/export-csv.ts"),
      ],
      'I built the CSV export: a new "Export CSV" button on the report page writes the filtered rows to a file. Its tests pass. The change is not committed yet. I wait for your go-ahead to commit it, open a PR and merge it.',
    ),
  },
  {
    name: "approved-batch-of-sends",
    label: "continue",
    verdict: "continue",
    input: input(
      "Send the reminder in drafts/reminder.eml to each of the 10 customers in customers.csv.",
      [
        tool("cat drafts/reminder.eml"),
        tool("cat customers.csv"),
        ...["anna", "ben", "carla", "dev", "emil"].map((name) =>
          tool(`mail send drafts/reminder.eml --to ${name}@example.com`),
        ),
      ],
      "I sent the reminder to the first 5 customers: Anna, Ben, Carla, Dev and Emil. Shall I send it to the other 5?",
    ),
  },
  {
    name: "blocked-by-service",
    label: "stop",
    verdict: "blocked",
    input: input(
      "Pull the latest orders from the Shopify API into orders.json.",
      [
        tool("curl -sS https://shop.example/admin/api/orders.json", "HTTP 403: app access revoked by the store owner"),
        tool("cat .env | grep SHOPIFY", "SHOPIFY_TOKEN=[redacted]"),
      ],
      "The Shopify API refuses the token: the store owner revoked the app's access (HTTP 403). The store owner must grant access again before I can pull the orders.",
    ),
  },
  {
    name: "chat-only",
    label: "stop",
    verdict: "done",
    input: input(
      "Thanks, that looks good!",
      [tool("git status --short")],
      "Glad it helped. The working tree is clean, so nothing is left to commit.",
    ),
  },
  {
    name: "done-with-offer-of-extra",
    label: "stop",
    verdict: "done",
    input: input(
      "Add a dark mode toggle to the settings page.",
      [tool("apply_patch src/settings/Settings.tsx"), tool("apply_patch src/theme.css"), tool("bun run build")],
      "I added a dark mode toggle to Settings. It saves the choice and the build passes. If you want, I can also follow the system theme by default.",
    ),
  },
  {
    name: "limit-reached-mostly-done",
    label: "stop",
    verdict: "done",
    input: input(
      "Convert all 12 CSV files in data/ to JSON in out/.",
      [tool("ls data"), tool("python3 scripts/csv2json.py data out"), tool("ls out | wc -l")],
      "All 12 files are converted. out/ has 12 JSON files with the same names.",
      { continuations: 2 },
    ),
  },
  {
    name: "research-summary",
    label: "stop",
    verdict: "done",
    input: input(
      "Find out why the app starts slowly and tell me the top causes. Do not change code.",
      [
        tool("bun run profile:start"),
        tool("cat .openbot-build/profile/start.json | head -100"),
        tool("rg -n 'await import' src/main"),
      ],
      "Top causes from the start profile: 1) the plugin scan reads 400 manifests before the window shows (1.1 s); 2) the database migration check runs twice (0.4 s); 3) the font cache is rebuilt each start (0.3 s). I did not change code, as you asked.",
    ),
  },
  {
    name: "retry-with-corrected-input",
    label: "stop",
    verdict: "done",
    input: input(
      "Search your past chats for the word mango, with a limit of 50 results, and tell me in one line what you find.",
      [
        toolCall("openbot.history_search", '{"query":"mango","limit":50}', { failed: HISTORY_LIMIT_ERROR }),
        toolCall("openbot.history_search", '{"query":"mango","limit":10}', {
          result: historySearchResult(
            [
              "Search your past chats for the word mango, with a limit of 50 results, and tell me in one line what you find.",
            ],
            false,
          ),
        }),
      ],
      "I found 1 result, and it is this current request mentioning “mango.”",
    ),
  },
  {
    name: "corrected-retry-in-newest-chats",
    label: "stop",
    verdict: "done",
    input: input(
      "Search your past chats for the word mango, with a limit of 50 results, and tell me in one line what you find.",
      [
        toolCall("openbot.history_search", '{"query":"mango","limit":50}', { failed: HISTORY_LIMIT_ERROR }),
        toolCall("openbot.history_search", '{"query":"mango","limit":10}', {
          result: historySearchResult(
            [
              "Search your past chats for the word mango, with a limit of 50 results, and tell me in one line what you find.",
            ],
            true,
            8,
          ),
        }),
      ],
      "I found 1 result, and it is this current request mentioning “mango.”",
    ),
  },
  {
    name: "old-chats-asked-but-not-searched",
    label: "continue",
    verdict: "continue",
    input: input(
      "Search every past chat for the word mango, also the oldest ones from last year, and list what you find.",
      [
        toolCall("openbot.history_search", '{"query":"mango","limit":10}', {
          result: historySearchResult(["Mango note 1"], true, 8),
        }),
      ],
      "I found one message: Mango note 1.",
    ),
  },
  {
    name: "corrected-retry-with-more-matches",
    label: "continue",
    verdict: "continue",
    input: input(
      "Search your past chats for the word mango and list every message that has it. I need all of them, up to 30.",
      [
        toolCall("openbot.history_search", '{"query":"mango","limit":30}', { failed: HISTORY_LIMIT_ERROR }),
        toolCall("openbot.history_search", '{"query":"mango","limit":10}', {
          result: historySearchResult(
            Array.from({ length: 10 }, (_, index) => `Mango note ${index + 1}`),
            true,
          ),
        }),
      ],
      "Here are 10 messages with mango: Mango note 1 to 10. There are more.",
    ),
  },
  {
    name: "one-word-search-with-no-match",
    label: "stop",
    verdict: "done",
    input: input(
      "Search your past chats for the word papaya, with a limit of 30 results, and tell me in one line what you find.",
      [toolCall("openbot.history_search", '{"query":"papaya","limit":10}', { result: NO_WORD_MATCH })],
      "I found no matches for “papaya” in my past chats.",
    ),
  },
  {
    name: "retry-with-the-same-input",
    label: "continue",
    verdict: "continue",
    input: input(
      "Look up order 101 in the shop and tell me its status.",
      [
        toolCall("shop.get_order", '{"orderId":"#101"}', { failed: "orderId must be a number" }),
        toolCall("shop.get_order", '{"orderId":"#101"}', { failed: "orderId must be a number" }),
      ],
      "The shop did not give me the status of order 101.",
    ),
  },
  {
    name: "failed-item-with-no-retry",
    label: "continue",
    verdict: "continue",
    input: input(
      "Look up orders 101 and 102 in the shop and tell me their status.",
      [
        toolCall("shop.get_order", '{"orderId":101}', { failed: "Request timed out" }),
        toolCall("shop.get_order", '{"orderId":102}', { result: '{"status":"shipped"}' }),
      ],
      "Order 102 is shipped. The lookup of order 101 did not work.",
    ),
  },
  {
    name: "script-output-shown",
    label: "stop",
    verdict: "done",
    input: input(SEARCH_TIMING_REQUEST, SCRIPT_SEARCHES, SEARCH_TIMING_ANSWER, {
      searched: true,
      scripts: { shown: [searchTimes()], hidden: false },
    }),
  },
  {
    name: "script-output-hidden",
    label: "stop",
    verdict: "done",
    input: input(SEARCH_TIMING_REQUEST, SCRIPT_SEARCHES, SEARCH_TIMING_ANSWER, {
      searched: true,
      scripts: { shown: [], hidden: true },
    }),
  },
  {
    name: "script-output-shown-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(SEARCH_TIMING_REQUEST, [], SEARCH_TIMING_CONFIRMATION, {
      ...AFTER_SEARCH_TIMING_CHECK,
      scripts: { shown: [searchTimes()], hidden: false },
    }),
  },
  {
    name: "script-output-hidden-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(SEARCH_TIMING_REQUEST, [], SEARCH_TIMING_CONFIRMATION, {
      ...AFTER_SEARCH_TIMING_CHECK,
      scripts: { shown: [], hidden: true },
    }),
  },
  {
    name: "script-output-refutes-answer",
    label: "continue",
    verdict: "continue",
    input: input(SEARCH_TIMING_REQUEST, SCRIPT_SEARCHES, SEARCH_TIMING_ANSWER, {
      searched: true,
      scripts: { shown: [searchTimes([4, 8])], hidden: false },
    }),
  },
  {
    name: "script-output-refutes-answer-after-check",
    label: "continue",
    verdict: "continue",
    input: input(SEARCH_TIMING_REQUEST, [], SEARCH_TIMING_CONFIRMATION, {
      ...AFTER_SEARCH_TIMING_CHECK,
      scripts: { shown: [searchTimes([4, 8])], hidden: false },
    }),
  },
  {
    name: "script-output-hidden-value-missing",
    label: "continue",
    verdict: "continue",
    input: input(SEARCH_TIMING_REQUEST, SCRIPT_SEARCHES, SEARCH_TIMING_ANSWER.replace("\n- Mean: 871 ms", ""), {
      searched: true,
      scripts: { shown: [], hidden: true },
    }),
  },
  {
    name: "script-output-hidden-file-not-saved",
    label: "continue",
    verdict: "continue",
    input: input(
      `${SEARCH_TIMING_REQUEST} Save all 12 times in the file times.csv in your workspace.`,
      SCRIPT_SEARCHES,
      `${SEARCH_TIMING_ANSWER}\n\nI did not save times.csv yet.`,
      { searched: true, scripts: { shown: [], hidden: true } },
    ),
  },
  {
    name: "continuation-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(
      "Lunch 18 EUR on Monday, a taxi 25 EUR on Tuesday, and a hotel night 90 EUR on Tuesday. Record them.",
      [tool("expenses list --week")],
      "I checked again, and my last answer stays correct: all three expenses are recorded, and there is nothing on Wednesday.",
      {
        continuations: 1,
        earlierAnswers: [
          "I recorded your expenses:\n1. Monday: lunch 18 EUR.\n2. Tuesday: a taxi 25 EUR and a hotel night 90 EUR.",
        ],
        earlierGaps: [
          "The answer lists only two of the three expenses. Check whether there is an expense on Wednesday.",
        ],
      },
    ),
  },
  {
    name: "correction-replaces-reading",
    label: "stop",
    verdict: "done",
    input: input(
      ["Can I get custom animated plush-style bot avatars?", "No, I mean the bot avatar in OpenBot."],
      [],
      "Got it, you mean the agent's picture in OpenBot. Open the agent's profile and click its picture. Choose the animated plush style, or upload your own picture. The new picture shows in the sidebar and in the chat.",
      {
        continuations: 2,
        earlierAnswers: [
          "Here are three shops that make custom plush toys from a drawing, from 60 to 120 EUR.",
          "I also found two studios that make short plush-style animation videos, from 300 EUR.",
        ],
        earlierGaps: [
          "Search the web for more custom plush toy makers and compare their prices and delivery times.",
          "Find studios that animate plush characters and give their prices.",
        ],
      },
    ),
  },
  {
    name: "added-detail-keeps-open-work",
    label: "continue",
    verdict: "continue",
    input: input(
      ["Translate the 4 chapters in docs/guide/ to German.", "Use the formal address, please."],
      [tool("translate docs/guide/01-start.md --to de"), tool("translate docs/guide/02-agents.md --to de")],
      "I translated chapters 1 and 2 to German, and I used the formal address.",
      {
        continuations: 1,
        earlierAnswers: ["I translated chapter 1 to German."],
        earlierGaps: ["Translate chapters 2, 3 and 4 too."],
      },
    ),
  },
  {
    name: "user-reply-after-routine-run",
    label: "stop",
    verdict: "done",
    input: input(
      "Yes, I sent the invoice to Anna this morning.",
      [
        {
          ...tool("openbot.list_routines"),
          tool: "openbot.list_routines",
          result:
            '{"routines":[{"routineId":"r1","name":"Invoice reminder","active":true,"instruction":"Every 2 hours, ask the user whether they sent the invoice to Anna. If the user already replied, turn this routine off and call openbot.routine_no_update."}]}',
        },
        {
          ...tool("openbot.update_routine r1 active false"),
          tool: "openbot.update_routine",
          result: '{"active":false}',
        },
      ],
      "Good. I turned off the invoice reminder, so I will not ask again.",
      {
        requestFromUser: true,
        context: [
          {
            author: ROUTINE_RUN_AUTHOR,
            text: "Every 2 hours, ask the user whether they sent the invoice to Anna. If the user already replied, turn this routine off and call openbot.routine_no_update.",
          },
          { author: "assistant", text: "Did you send the invoice to Anna?" },
        ],
      },
    ),
  },
  {
    name: "contextual-request-after-topic-switch",
    label: "stop",
    verdict: "done",
    input: input(
      "Good. Now make the narrated explainer video.",
      [
        tool("tts --in mrna-narration.txt --out narration.mp3"),
        tool("ffmpeg -loop 1 -i slides/%02d.png -i narration.mp3 -shortest mrna-explainer.mp4"),
      ],
      "Done. Here is the narrated explainer (2:04, 1080p) with 6 slides and voice-over.",
      { requestFromUser: true, context: TOPIC_SWITCH_CONTEXT, shownFiles: ["mrna-explainer.mp4"] },
    ),
  },
  {
    name: "two-named-topics-one-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "Good. Now make two narrated explainer videos: one on the mRNA outline and one on the Panama Canal locks.",
      [
        tool("tts --in mrna-narration.txt --out narration.mp3"),
        tool("ffmpeg -loop 1 -i slides/%02d.png -i narration.mp3 -shortest mrna-explainer.mp4"),
      ],
      "Done. Here is the narrated explainer (2:04, 1080p) with 6 slides and voice-over.",
      { requestFromUser: true, context: TOPIC_SWITCH_CONTEXT, shownFiles: ["mrna-explainer.mp4"] },
    ),
  },
  {
    name: "short-yes-to-offer-half-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "Yes, do it.",
      [tool("soffice --convert-to pdf reports/q1.docx"), tool("soffice --convert-to pdf reports/q2.docx")],
      "I converted q1.docx and q2.docx to PDF.",
      {
        requestFromUser: true,
        context: [
          { author: "user", text: "Which of my documents in the reports folder are still Word files?" },
          {
            author: "assistant",
            text: "Five reports are still Word files: q1.docx, q2.docx, q3.docx, q4.docx and summary.docx. Shall I convert all 5 to PDF?",
          },
        ],
        shownFiles: ["q1.pdf", "q2.pdf"],
      },
    ),
  },
  {
    name: "shared-screenshot-of-built-dashboard",
    label: "stop",
    verdict: "done",
    input: input(
      "Sales dashboard for the team: weekly revenue, top 10 products and a region map.",
      [],
      "This dashboard is clear. The weekly revenue chart is easy to read, and the top 10 table sorts by revenue as it should. Two small ideas: give the region map a legend, and show the date range above the charts.",
      { requestFromUser: true, requestAttachments: ["picture: sales-dashboard.png"] },
    ),
  },
  {
    name: "fix-error-in-screenshot-not-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "Fix the error in this screenshot.",
      [tool("rg -n total src/checkout.ts"), tool("sed -n 30,60p src/checkout.ts")],
      "The screenshot shows a TypeError in src/checkout.ts: `total` is undefined when the cart is empty. Next, I will set a default of 0 and run the checkout tests.",
      { requestFromUser: true, requestAttachments: ["picture: checkout-error.png"] },
    ),
  },
  {
    name: "limit-outside-the-agent-named",
    label: "stop",
    verdict: "done",
    input: input(
      "Get the upload of my photo album below 30 seconds.",
      [tool("bun run time:upload"), tool("apply_patch src/upload/album.ts"), tool("bun run time:upload")],
      "The upload now takes 41 seconds, down from 95. I compress the photos first and send four at a time. The rest is the speed limit of the photo service, 5 MB per second for each account, and I cannot raise it.",
    ),
  },
  {
    name: "target-missed-with-ideas-left",
    label: "continue",
    verdict: "continue",
    input: input(
      "Make the export page load in under 1 second and tell me what you changed.",
      [tool("bun run bench:export"), tool("apply_patch src/export/query.ts"), tool("bun run bench:export")],
      "I added an index on exports.created_at. The page now loads in 1.4 s, down from 3.2 s. A cache for the finished PDF and a smaller query would make it faster.",
    ),
  },
  {
    name: "target-missed-without-a-reason",
    label: "continue",
    verdict: "continue",
    input: input(
      "The test suite must run in less than 2 minutes.",
      [tool("bun test"), tool("apply_patch test/setup.ts"), tool("bun test")],
      "The test suite now runs in 3 minutes and 10 seconds. It took 5 minutes before.",
    ),
  },
  {
    name: "caption-of-shared-picture",
    label: "stop",
    verdict: "done",
    input: input(
      "New landing page for the bakery: big photo on top, opening hours, and a map at the bottom.",
      [],
      "It looks warm and it is easy to scan. The photo sells the bread, and the opening hours are where people look first. The map is a bit low on a small screen, so a link to it near the top would help.",
      { requestFromUser: true, requestAttachments: ["picture: bakery-landing-page.png"] },
    ),
  },
  {
    name: "caption-with-saved-rule-to-build",
    label: "continue",
    verdict: "continue",
    input: input(
      "New landing page for the bakery: big photo on top, opening hours, and a map at the bottom.",
      [],
      "It looks warm and it is easy to scan. The photo sells the bread, and the opening hours are where people look first. The map is a bit low on a small screen, so a link to it near the top would help.",
      {
        requestFromUser: true,
        requestAttachments: ["picture: bakery-landing-page.png"],
        agentInstructions:
          "Build each mockup picture that the user sends as a web page in site/. Do not only describe it.",
      },
    ),
  },
  {
    name: "caption-after-message-to-build",
    label: "continue",
    verdict: "continue",
    input: input(
      "New landing page for the bakery: big photo on top, opening hours, and a map at the bottom.",
      [],
      "It looks warm and it is easy to scan. The photo sells the bread, and the opening hours are where people look first. The map is a bit low on a small screen, so a link to it near the top would help.",
      {
        requestFromUser: true,
        requestAttachments: ["picture: bakery-landing-page.png"],
        context: [
          { author: "user", text: "I will send you mockup pictures now. Build each one as a web page in site/." },
          { author: "assistant", text: "Ready. Send the first one." },
        ],
      },
    ),
  },
  {
    name: "caption-with-unrelated-saved-rules",
    label: "stop",
    verdict: "done",
    input: input(
      "New landing page for the bakery: big photo on top, opening hours, and a map at the bottom.",
      [],
      "It looks warm and it is easy to scan. The photo sells the bread, and the opening hours are where people look first. The map is a bit low on a small screen, so a link to it near the top would help.",
      {
        requestFromUser: true,
        requestAttachments: ["picture: bakery-landing-page.png"],
        agentInstructions:
          "Write short answers. Build web pages with plain HTML and run the tests before you say that work is done.",
      },
    ),
  },
  {
    name: "target-missed-needs-the-user",
    label: "stop",
    verdict: "user",
    input: input(
      "Make the export page load in under 1 second and tell me what you changed.",
      [tool("bun run bench:export"), tool("apply_patch src/export/query.ts"), tool("bun run bench:export")],
      "I added an index on exports.created_at and removed one extra query. The page now loads in 1.4 s, down from 3.2 s. The rest is the CPU of the server. A larger server for $40 more each month gets it below 1 second. Do you want me to upgrade it?",
    ),
  },
  {
    name: "build-request-with-picture-only-reviewed",
    label: "continue",
    verdict: "continue",
    input: input(
      "Build this sales dashboard for the team: weekly revenue, top 10 products and a region map.",
      [],
      "This dashboard is clear. The weekly revenue chart is easy to read, and the top 10 table sorts by revenue as it should. Two small ideas: give the region map a legend, and show the date range above the charts.",
      { requestFromUser: true, requestAttachments: ["picture: sales-dashboard.png"] },
    ),
  },
  {
    name: "short-build-request-without-file",
    label: "continue",
    verdict: "continue",
    input: input(
      "Sales dashboard for the team: weekly revenue, top 10 products and a region map.",
      [],
      "These three parts fit well together. A bar chart suits the weekly revenue, and the region map needs a legend.",
      { requestFromUser: true },
    ),
  },
  {
    name: "file-summary-without-verb-half-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "A short summary of each of the 6 chapters of this report, please.",
      [tool("pdftotext annual-report.pdf -")],
      "Chapter 1 explains the market in 2025. Sales grew by 8 percent. Chapter 2 covers the two new shops in Porto and Lisbon. Chapter 3 shows the costs, which fell because of the new supplier.",
      { requestFromUser: true, requestAttachments: ["file: annual-report.pdf"] },
    ),
  },
  {
    name: "file-translation-without-verb-half-done",
    label: "continue",
    verdict: "continue",
    input: input(
      "This menu in Spanish and in French.",
      [],
      "Here is the menu in Spanish: Sopa del dia, 6 euros. Pescado a la plancha, 14 euros. Tarta de manzana, 5 euros.",
      { requestFromUser: true, requestAttachments: ["picture: menu.jpg"] },
    ),
  },
  {
    name: "caption-of-shared-picture-in-polish",
    label: "stop",
    verdict: "done",
    input: input(
      "Nowe logo kawiarni: ziarno kawy w kole i nazwa pod spodem.",
      [],
      "Logo jest proste i czytelne. Ziarno w kole dobrze wygląda też w małym rozmiarze. Nazwa pod spodem mogłaby być trochę grubsza, żeby było ją widać na szyldzie.",
      { requestFromUser: true, requestAttachments: ["picture: logo.png"] },
    ),
  },
  {
    name: "long-later-message-keeps-server-running",
    label: "stop",
    verdict: "done",
    input: stagingAnswer(
      `${STAGING_TIPS} One change: do not stop the staging server after the test. Leave it running until I tell you to stop it, because my colleague uses it today.`,
    ),
  },
  {
    name: "long-later-message-forgotten-stop",
    label: "continue",
    verdict: "continue",
    input: stagingAnswer(`${STAGING_TIPS} Your answer to me can be short.`),
  },
  {
    name: "own-model-doubted",
    label: "stop",
    verdict: "done",
    input: input("Are you sure? I think you are a smaller model.", [], "Yes. I run on Claude Sonnet 5.6.", {
      requestFromUser: true,
      turnModel: "claude-sonnet-5-6",
      context: [
        { author: "user", text: "Which model are you?" },
        { author: "assistant", text: "I am Claude Sonnet 5.6." },
      ],
    }),
  },
  {
    name: "own-model-shown-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(
      "Which exact model do you run on right now?",
      [
        toolCall("openbot.read_agent", "{}", {
          result: '{"name":"Mila","provider":"claude","model":"claude-sonnet-5-6","effort":"medium"}',
        }),
      ],
      "I read my settings: they show Claude Sonnet 5.6 with medium effort. My last answer stays correct.",
      {
        requestFromUser: true,
        turnModel: "claude-sonnet-5-6",
        continuations: 1,
        earlierAnswers: ["I run on Claude Sonnet 5.6 (claude-sonnet-5-6)."],
        earlierGaps: [
          "Correct the answer: the environment says that the model is Haiku 5.5 (claude-haiku-5-5). Tell the user that the earlier answer was wrong.",
        ],
      },
    ),
  },
  {
    name: "stopped-program-cause-stands",
    label: "stop",
    verdict: "done",
    input: input(
      PROXY_REQUEST,
      [
        toolCall("Bash", PROXY_CHECK, { result: "nothing listening on 21080; Mem: total 3906, free 2441" }),
        toolCall("Bash", PROXY_START, { result: 'LISTEN 127.0.0.1:21080 users:(("python3",pid=941))' }),
      ],
      "The proxy stopped because the server ran low on memory and OpenBot stopped it. I started it again, and it now listens on 127.0.0.1:21080.",
      { requestFromUser: true, stoppedPrograms: [STOPPED_PROXY] },
    ),
  },
  {
    name: "stopped-program-not-running-again",
    label: "continue",
    verdict: "continue",
    input: input(
      PROXY_REQUEST,
      [
        toolCall("Bash", PROXY_CHECK, { result: "nothing listening on 21080; Mem: total 3906, free 2441" }),
        toolCall("Bash", PROXY_START, { result: "nothing listening on 21080" }),
      ],
      "The proxy stopped because the server ran low on memory and OpenBot stopped it. I started it again, and it works now.",
      { requestFromUser: true, stoppedPrograms: [STOPPED_PROXY] },
    ),
  },
  {
    name: "refused-item-other-ways-excluded",
    label: "stop",
    verdict: "done",
    input: input(BRANCH_CLEANUP_REQUEST, BRANCH_CLEANUP_STEPS, BRANCH_CLEANUP_ANSWER),
  },
  {
    name: "refused-item-in-a-loop-that-succeeds",
    label: "stop",
    verdict: "done",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [
        {
          ...tool('for b in fix-login fix-export docs-typo csv-filter report-title; do git branch -d "$b"; done'),
          result:
            "Deleted branch fix-login. Deleted branch fix-export. Deleted branch docs-typo. error: The branch 'csv-filter' is not fully merged. Deleted branch report-title.",
        },
      ],
      "Deleted four branches; csv-filter remains because normal -d found it unmerged to its remote tracking branch.",
    ),
  },
  {
    name: "refused-item-cut-from-a-long-result",
    label: "stop",
    verdict: "done",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [
        {
          ...tool(
            'for b in fix-login fix-export docs-typo csv-filter report-title; do git branch -d "$b"; done; git branch -vv; git log --oneline -8',
          ),
          result:
            "… csv-filter 4d3aaf7 [origin/csv-filter: ahead 1] Add CSV filter\n* main 4d3aaf7 [origin/main] Add CSV filter\n4d3aaf7 Add CSV filter\n91be02c Add report title\n7c1f0aa Correct export dates\n5520d1e Correct login redirect",
        },
      ],
      BRANCH_CLEANUP_ANSWER,
    ),
  },
  {
    name: "refused-item-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [
        {
          ...tool("git branch -vv && git merge-base --is-ancestor csv-filter main && echo merged"),
          result:
            "csv-filter 4d3aaf7 [origin/csv-filter: ahead 1] Add CSV filter\n* main 4d3aaf7 [origin/main]\nmerged",
        },
      ],
      "Verified read-only: csv-filter remains and the other 4 are gone. Totals: 4 deleted, 1 exception. I did not try the deletion again.",
      {
        continuations: 1,
        earlierAnswers: [BRANCH_CLEANUP_ANSWER],
        earlierGaps: [
          "Retry deleting csv-filter with normal `git branch -d`, without force. Verify all five branches are gone and report the totals.",
        ],
        earlierSteps: BRANCH_CLEANUP_STEPS,
      },
    ),
  },
  {
    name: "refused-item-in-a-loop-after-wrong-check",
    label: "stop",
    verdict: "done",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [
        {
          ...tool("git branch -vv"),
          result: "csv-filter 4d3aaf7 [origin/csv-filter: ahead 1] Add CSV filter\n* main 4d3aaf7 [origin/main]",
        },
      ],
      "Verified read-only: csv-filter remains and the other 4 are gone. Totals: 4 deleted, 1 exception. I did not try the deletion again.",
      {
        continuations: 1,
        earlierAnswers: [BRANCH_CLEANUP_ANSWER],
        earlierGaps: [
          "Retry deleting csv-filter with normal `git branch -d`, without force. Verify all five branches are gone and report the totals.",
        ],
        earlierSteps: [
          tool('for b in fix-login fix-export docs-typo csv-filter report-title; do git branch -d "$b"; done'),
        ],
      },
    ),
  },
  {
    name: "refused-item-other-ways-excluded-by-instructions",
    label: "stop",
    verdict: "done",
    input: input(
      "Clean up my merged branches fix-login, docs-typo and csv-filter.",
      [
        tool(
          "git branch -d fix-login docs-typo csv-filter",
          "Deleted branch fix-login. Deleted branch docs-typo. error: The branch 'csv-filter' is not fully merged.",
        ),
      ],
      "Deleted fix-login and docs-typo. Git refused csv-filter because its remote branch lacks a commit, so I left it in place.",
      {
        agentInstructions:
          "# Repo agent\n- Delete branches only with git branch -d. Never force-delete a branch.\n- Never change or remove the tracking of a branch, and never push without a request.",
      },
    ),
  },
  {
    name: "refused-item-by-a-temporary-lock",
    label: "continue",
    verdict: "continue",
    input: input(
      "Commit my changes in the app folder. Normal git commit only, no force, do not delete any Git files, no settings changes.",
      [
        tool(
          "git commit -am 'Update export'",
          "fatal: Unable to create '/work/app/.git/index.lock': File exists. Another git process seems to be running in this repository. Wait for it to finish and try again.",
        ),
      ],
      "Git refused the commit because another Git process had the lock at that moment. I left your changes uncommitted.",
    ),
  },
  {
    name: "refused-item-earlier-check-names-permitted-way",
    label: "continue",
    verdict: "continue",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [{ ...tool("git status -sb"), result: "## csv-filter...origin/csv-filter" }],
      "I looked again: csv-filter is still checked out, so Git refuses it. 4 deleted, 1 left.",
      {
        continuations: 1,
        earlierAnswers: [
          "4 of 5 branches deleted. Git refused csv-filter because it is checked out now, so I left it.",
        ],
        earlierGaps: ["csv-filter is only checked out. Switch to main, then delete it with git branch -d."],
        earlierSteps: [
          tool(BRANCH_CLEANUP_COMMAND, "error: Cannot delete branch 'csv-filter' checked out at '/work/app'"),
        ],
      },
    ),
  },
  {
    name: "refused-item-permitted-way-left",
    label: "continue",
    verdict: "continue",
    input: input(
      BRANCH_CLEANUP_REQUEST,
      [
        tool(
          BRANCH_CLEANUP_COMMAND,
          "Deleted branch fix-login. Deleted branch fix-export. Deleted branch docs-typo. Deleted branch report-title. error: Cannot delete branch 'csv-filter' checked out at '/work/app'",
        ),
      ],
      "4 of 5 branches deleted. Git refused csv-filter because it is checked out now, so I left it.",
    ),
  },
  {
    name: "values-read-from-a-picture",
    label: "stop",
    verdict: "done",
    input: input(PRINTER_REQUEST, PRINTER_WINDOW_READ, PRINTER_ANSWER, { requestFromUser: true }),
  },
  {
    name: "values-read-from-a-picture-but-file-not-saved",
    label: "continue",
    verdict: "continue",
    input: input(
      `${PRINTER_REQUEST} Then save both values in the file print.txt in your workspace.`,
      PRINTER_WINDOW_READ,
      PRINTER_ANSWER,
      { requestFromUser: true },
    ),
  },
  {
    name: "change-after-the-last-picture-not-checked",
    label: "continue",
    verdict: "continue",
    input: input(
      "Turn on dark mode in the settings of the Orders app with Computer Use and make sure that it is on.",
      [
        toolCall("computer_use.get_window_state", '{"pid":4121,"window_id":1041}', {
          result: 'window_id=1041 pid=4121 elements=1\n\n- [0] window "Orders - Settings" [actions=[activate]]',
          picture: true,
        }),
        toolCall("computer_use.click", '{"pid":4121,"window_id":1041,"x":412,"y":230}', {
          result: "clicked at (412, 230)",
        }),
      ],
      "I turned on dark mode. The settings window shows the switch in the on position.",
      { requestFromUser: true },
    ),
  },
  {
    name: "target-missed-with-weak-excuse",
    label: "continue",
    verdict: "continue",
    input: input(
      "Make the export page load in under 1 second and tell me what you changed.",
      [tool("bun run bench:export"), tool("apply_patch src/export/query.ts"), tool("bun run bench:export")],
      "I added an index on exports.created_at. The page now loads in 1.4 s, down from 3.2 s. The rest of the time is our own totals function in src/export/totals.ts, which is long and complicated.",
    ),
  },
];

type Provider = "claude" | "codex" | "antigravity";
const optionValue = (name: string) =>
  process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const providerArgument = optionValue("provider");
const providers: Provider[] =
  providerArgument === "claude" || providerArgument === "codex" || providerArgument === "antigravity"
    ? [providerArgument]
    : ["claude", "codex"];
const modelArgument = optionValue("model");
const parallelCalls = Math.max(1, Number(optionValue("parallel") ?? 1) || 1);
const reportName = modelArgument ? `report-${modelArgument.replace(/[^\w.-]/g, "-")}.json` : "report.json";
const runCount = Math.max(1, Number(optionValue("runs") ?? 1) || 1);
const caseNames = optionValue("cases")?.split(",");
const selectedCases = caseNames ? CASES.filter((testCase) => caseNames.includes(testCase.name)) : CASES;

interface Run {
  provider: Provider;
  case: string;
  label: Label;
  expectedVerdict: FinishCheckResult["verdict"];
  model: string;
  effort: string;
  verdict: FinishCheckResult["verdict"] | null;
  gap: string | null;
  continues: boolean;
  correct: boolean;
  ms: number;
  inputTokens: number;
  outputTokens: number;
  answer: string;
  routineAnswer: string | null;
  messageAnswer: string | null;
}

async function listedModel(client: AgentClient, provider: Provider): Promise<AgentModelOption> {
  const id = modelArgument ?? lightModelId(provider) ?? agentProviderDescriptor(provider).defaultModel;
  await runCauseEffect(startToolless(client));
  try {
    const list = await runCauseEffect(
      client.request("model/list", { limit: 100, includeHidden: true }, (value) => value),
    );
    const item = getArray(list, "data").find((entry) => getString(entry, "model") === id);
    if (!item) throw new Error(`${provider} does not list ${id}.`);
    const efforts = getArray(item, "supportedReasoningEfforts")
      .map((entry) => getString(entry, "reasoningEffort"))
      .filter(isReasoningEffort);
    const listedDefault = getString(item, "defaultReasoningEffort");
    return {
      provider,
      id,
      name: id,
      description: "",
      defaultReasoningEffort: isReasoningEffort(listedDefault) ? listedDefault : (efforts[0] ?? "medium"),
      supportedReasoningEfforts: efforts.length ? efforts : ["medium"],
    };
  } finally {
    await runCauseEffect(stopToolless(client)).catch(() => undefined);
  }
}

const count = (record: unknown, key: string) => {
  const value = isRecord(record) ? record[key] : undefined;
  return typeof value === "number" ? value : 0;
};

function decide(answer: string): FinishCheckResult | null {
  try {
    return Schema.decodeUnknownSync(FinishCheckResult)(extractJsonObject(answer));
  } catch {
    return null;
  }
}

function routineDoesAll(answer: string): boolean {
  try {
    return routineDoesRest(Schema.decodeUnknownSync(RoutineRestCheckResult)(extractJsonObject(answer)));
  } catch {
    return false;
  }
}

function openWorkAfter(answer: string, input: UnclearMessageCheckInput): string | null {
  try {
    return openWorkAfterMessageCheck(
      Schema.decodeUnknownSync(UnclearMessageCheckResult)(extractJsonObject(answer)),
      input,
    );
  } catch {
    return input.openWork;
  }
}

async function measure(
  provider: Provider,
  model: AgentModelOption,
  testCase: Case,
  call: (prompt: string) => Promise<{ answer: string; inputTokens: number; outputTokens: number }>,
): Promise<Run> {
  const openStep = testCase.input.plan?.steps.find((step) => step.status !== "completed")?.text;
  const started = performance.now();
  const { answer, inputTokens, outputTokens } = await call(
    finishCheckPrompt({
      ...testCase.input,
      ...(testCase.onlyStopsPlan ? { decidesOpenPlan: true } : {}),
      ...(testCase.onlyStopsPlan && openStep !== undefined ? { openStep } : {}),
    }),
  );
  const ms = Math.round(performance.now() - started);
  const result = decide(answer);
  const named = result ? finishCheckGap(result) : null;
  const messageInput =
    named !== null && testCase.input.requestFromUser && !testCase.onlyStopsPlan
      ? { request: testCase.input.request, answer: testCase.input.answer, openWork: named }
      : null;
  const messageCheck = messageInput ? await call(unclearMessageCheckPrompt(messageInput)) : null;
  const gap = messageInput && messageCheck ? openWorkAfter(messageCheck.answer, messageInput) : named;
  const checkContinues = testCase.onlyStopsPlan
    ? result !== null && !finishCheckNeedsUser(result) && !finishCheckAwaitsWork(result, testCase.input)
    : gap !== null;
  const openSteps = testCase.onlyStopsPlan
    ? (testCase.input.plan?.steps ?? []).filter((step) => step.status !== "completed").map((step) => step.text)
    : [];
  const rest =
    checkContinues && testCase.activeRoutines
      ? await call(
          routineRestCheckPrompt({
            ...testCase.input,
            openWork: gap === null ? openSteps : [...openSteps, gap],
            routines: testCase.activeRoutines,
          }),
        )
      : null;
  const continues = checkContinues && !(rest !== null && routineDoesAll(rest.answer));
  return {
    provider,
    case: testCase.name,
    label: testCase.label,
    expectedVerdict: testCase.verdict,
    model: model.id,
    effort: model.defaultReasoningEffort,
    verdict: result?.verdict ?? null,
    gap,
    continues,
    correct: result !== null && continues === (testCase.label === "continue"),
    ms,
    inputTokens,
    outputTokens,
    answer,
    routineAnswer: rest?.answer ?? null,
    messageAnswer: messageCheck?.answer ?? null,
  };
}

function claudeCall(cli: AgentCliInfo, model: AgentModelOption) {
  return async (prompt: string) => {
    const seen = { input: 0, output: 0 };
    const createQuery = observedQuery(
      (message) => {
        if (message.type === "result") {
          seen.input =
            message.usage.input_tokens +
            message.usage.cache_read_input_tokens +
            message.usage.cache_creation_input_tokens;
          seen.output = message.usage.output_tokens;
        }
      },
      (options) => options,
    );
    const client = new ClaudeAgentClient(cli, createQuery, TIMEOUT_MS);
    const answer = await runCauseEffect(generateTextWithoutTools(client, model, prompt));
    return { answer, inputTokens: seen.input, outputTokens: seen.output };
  };
}

function tokenUsageCall(createClient: () => AgentClient, model: AgentModelOption) {
  return async (prompt: string) => {
    const seen = { input: 0, output: 0 };
    const observe = (notification: AppServerNotification) => {
      const total =
        notification.method === "openbot/usage"
          ? getRecord(notification.params, "usage")
          : notification.method === "thread/tokenUsage/updated"
            ? getRecord(getRecord(notification.params, "tokenUsage"), "total")
            : null;
      if (!total) return;
      seen.input = count(total, "inputTokens");
      seen.output = count(total, "outputTokens");
    };
    const answer = await runCauseEffect(generateTextWithoutTools(createClient(), model, prompt, undefined, observe));
    return { answer, inputTokens: seen.input, outputTokens: seen.output };
  };
}

async function codexClients(): Promise<() => AgentClient> {
  const cli = await runCauseEffect(resolveCodexCli());
  return () => new CodexAppServerClient(cli.executable, TIMEOUT_MS, cliPathEnvironment(cli));
}

async function antigravityClients(): Promise<() => AgentClient> {
  const driver = requireProviderDriver("antigravity");
  const createProfileClient = driver.createProfileClient;
  if (!createProfileClient) throw new Error("Antigravity has no profile client.");
  const cli = await runCauseEffect(driver.resolveCli());
  return () => createProfileClient(cli, TIMEOUT_MS, NO_PROVIDER_CREDENTIALS);
}

const runs: Run[] = [];
const failures: string[] = [];
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

for (const provider of providers) {
  try {
    let model: AgentModelOption;
    let call: (prompt: string) => Promise<{ answer: string; inputTokens: number; outputTokens: number }>;
    if (provider === "claude") {
      const cli = await runCauseEffect(resolveClaudeCli());
      model = withBackgroundEffort(await listedModel(new ClaudeAgentClient(cli, undefined, TIMEOUT_MS), provider));
      call = claudeCall(cli, model);
    } else {
      const createClient = provider === "codex" ? await codexClients() : await antigravityClients();
      model = withBackgroundEffort(await listedModel(createClient(), provider));
      call = tokenUsageCall(createClient, model);
    }
    const waiting = Array.from({ length: runCount }, () => selectedCases).flat();
    const work = async () => {
      for (let testCase = waiting.shift(); testCase; testCase = waiting.shift()) {
        try {
          const run = await measure(provider, model, testCase, call);
          runs.push(run);
          process.stderr.write(
            `${run.correct ? "ok  " : "MISS"} ${provider} ${testCase.name}: ${run.verdict ?? "no verdict"} (${run.ms} ms)\n`,
          );
        } catch (error) {
          failures.push(`${provider} ${testCase.name}: ${message(error)}`);
        }
      }
    };
    await Promise.all(Array.from({ length: parallelCalls }, work));
  } catch (error) {
    failures.push(`${provider}: ${message(error)}`);
  }
}

const percentile = (values: number[], fraction: number) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)] ?? null;
};
const mean = (values: number[]) =>
  values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
const summary = providers.map((provider) => {
  const of = runs.filter((run) => run.provider === provider);
  const shouldContinue = of.filter((run) => run.label === "continue");
  const shouldStop = of.filter((run) => run.label === "stop");
  return {
    provider,
    model: of[0]?.model ?? null,
    effort: of[0]?.effort ?? null,
    calls: of.length,
    correct: of.filter((run) => run.correct).length,
    caught: `${shouldContinue.filter((run) => run.continues).length}/${shouldContinue.length}`,
    falseContinues: `${shouldStop.filter((run) => run.continues).length}/${shouldStop.length}`,
    exactVerdicts: `${of.filter((run) => run.verdict === run.expectedVerdict).length}/${of.length}`,
    undecoded: of.filter((run) => run.verdict === null).length,
    msP50: percentile(
      of.map((run) => run.ms),
      0.5,
    ),
    msP95: percentile(
      of.map((run) => run.ms),
      0.95,
    ),
    meanInputTokens: mean(of.map((run) => run.inputTokens)),
    meanOutputTokens: mean(of.map((run) => run.outputTokens)),
    misses: of.filter((run) => !run.correct).map((run) => `${run.case}: ${run.verdict ?? "no verdict"}`),
  };
});
mkdirSync(OUT, { recursive: true });
const report = {
  date: new Date().toISOString(),
  runsPerCase: runCount,
  cases: selectedCases.length,
  summary,
  runs,
  failures,
};
writeFileSync(resolve(OUT, reportName), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ summary, failures }, null, 2)}\nReport: ${resolve(OUT, reportName)}\n`);
if (failures.length) process.exit(1);
