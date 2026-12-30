import {
  type AttachmentSummary,
  type ClientAgentSummary,
  type ConversationSnapshot,
  SIDEBAR_UNASSIGNED_SECTION_ID,
} from "@openbot/contracts/ipc";
import type { AudienceSlug } from "@openbot/contracts/landing-preview-messages";
import productionLogoUrl from "../assets/openbot-logo-production.png";
import { LANDING_DEMO_STORY, type LandingDemoStory, type LandingSceneStep } from "./landing-demo-scripts";
import {
  createLandingPreviewOptions,
  LANDING_CONTEXT_TOKENS,
  LANDING_LEAD_AGENT_ID,
  landingAttachment,
  landingConversationReads,
  landingLocalServer,
  landingRuntimeSnapshot,
} from "./landing-fixtures";
import type { MockOpenBotOptions } from "./mock-openbot";

interface AudienceAgent {
  title: string;
  description: string;
  message: string;
}

interface AudienceDemo {
  section: string;
  agents: Record<string, AudienceAgent>;
  request: string;
  reading: string;
  handoff: string;
  replies: [agentId: string, text: string][];
  question: { header: string; text: string; multiSelect?: boolean; options: string[]; picked: string[] };
  result: { file: string; text: (picked: string[]) => string; content: (picked: string[]) => string[] };
}

const QUESTION_ID = "audience-question";
const SECTION_ID = "section-audience";
const TYPED_REPLY = {
  progress: "Reading your message",
  answer: "This is a demo. Download OpenBot to try it with your own work.",
};

const AGENCIES: AudienceDemo = {
  section: "Client work",
  agents: {
    atlas: {
      title: "Account lead",
      description: "Plans the client work and brings it to you for review.",
      message: "Client A's report is ready for your review.",
    },
    scout: {
      title: "Research",
      description: "Finds sources and checks what changed.",
      message: "I found 6 sources for Client B's article.",
    },
    forge: {
      title: "Reports",
      description: "Puts the client numbers in one table.",
      message: "The October numbers for Client A are in one table.",
    },
    pulse: {
      title: "Content",
      description: "Writes the drafts for each client.",
      message: "Client B's article draft is ready.",
    },
  },
  request: "Prepare Client A's October report with the team.",
  reading: "Reading client-a-october.csv",
  handoff: "@Forge put the numbers in one table. @Scout check what changed since September. @Pulse write the summary.",
  replies: [
    ["forge", "The table is ready. Traffic is up 12% and leads are up 8%."],
    ["scout", "Most of the growth came from two new articles."],
    ["pulse", "The one-page summary is drafted."],
  ],
  question: {
    header: "Report",
    text: "What should the report open with?",
    options: ["Leads", "Traffic", "Next steps"],
    picked: ["Leads"],
  },
  result: {
    file: "client-a-october-report.md",
    text: () => "Client A's report is ready for your review. I have not sent anything to the client.",
    content: ([opening]) => {
      const sections: Record<string, string> = {
        Leads: "Leads are up 8% since September.",
        Traffic: "Traffic is up 12% since September. Most of the growth came from two new articles.",
        "Next steps": "Check the numbers and the summary before you send this report to the client.",
      };
      const order = opening
        ? [opening, ...Object.keys(sections).filter((name) => name !== opening)]
        : Object.keys(sections);
      return [
        "# Client A: October report",
        ...order.flatMap((name) => ["", `## ${name}`, "", sections[name] ?? "The team has no data for this part yet."]),
      ];
    },
  },
};

const FOLLOW_UPS = ["Kitchen, 8 days", "Office, 12 days", "Garage, 15 days"];

const SMALL_BUSINESS: AudienceDemo = {
  section: "Office",
  agents: {
    atlas: {
      title: "Office manager",
      description: "Keeps track of the quotes and the follow-ups.",
      message: "Three quotes have no reply. The follow-ups are drafted.",
    },
    scout: {
      title: "Inbox",
      description: "Sorts the inbox and finds what needs you.",
      message: "4 emails need you today. 19 can wait.",
    },
    forge: {
      title: "Quotes",
      description: "Prepares the quotes and checks the prices.",
      message: "The kitchen quote is ready to check.",
    },
    pulse: {
      title: "Invoices",
      description: "Drafts the reminders and the follow-ups.",
      message: "3 invoice reminders are ready to review.",
    },
  },
  request: "Which quotes are still waiting for an answer?",
  reading: "Reading open-quotes.xlsx",
  handoff: "@Scout look for replies in the inbox. @Forge check the prices. @Pulse draft the follow-ups.",
  replies: [
    ["scout", "Three customers have not replied: Kitchen, Office and Garage."],
    ["forge", "The prices in all three quotes are still correct."],
    ["pulse", "Three short follow-ups are drafted."],
  ],
  question: {
    header: "Follow-ups",
    text: "Which follow-ups do you approve?",
    multiSelect: true,
    options: FOLLOW_UPS,
    picked: FOLLOW_UPS,
  },
  result: {
    file: "follow-ups.md",
    text: (picked) =>
      FOLLOW_UPS.some((quote) => picked.includes(quote))
        ? "Your approved follow-ups are ready to send. Nothing goes out without your OK."
        : "The follow-ups stay as drafts. Nothing goes out without your OK.",
    content: (picked) => [
      "# Follow-ups",
      "",
      "| Quote | Status |",
      "| --- | --- |",
      ...FOLLOW_UPS.map((quote) => `| ${quote} | ${picked.includes(quote) ? "Ready to send" : "Draft"} |`),
      "",
      "## Message",
      "",
      "Hello,",
      "",
      "I am checking in on the quote we sent you. The price is still correct. Do you have any questions?",
    ],
  },
};

const AI_CONSULTANTS: AudienceDemo = {
  section: "Client A",
  agents: {
    atlas: {
      title: "Process lead",
      description: "Runs the quote process from the request to the approval.",
      message: "The quote process for Client A is ready to test.",
    },
    scout: {
      title: "Intake",
      description: "Reads each new request.",
      message: "I read each new request and list what is missing.",
    },
    forge: {
      title: "Quotes",
      description: "Prepares the offer.",
      message: "I prepare the offer from the client's price list.",
    },
    pulse: {
      title: "Review",
      description: "Checks the offer before a person approves it.",
      message: "I check the offer and ask a person to approve it.",
    },
  },
  request: "Test Client A's quote process with a sample request.",
  reading: "Reading sample-request.pdf",
  handoff: "@Scout read the request. @Forge prepare the offer. @Pulse check it before a person approves.",
  replies: [
    ["scout", "The request is complete. Nothing is missing."],
    ["forge", "The offer is ready. All prices come from the client's price list."],
    ["pulse", "I checked the offer. It is ready for approval."],
  ],
  question: {
    header: "Approval",
    text: "Who should approve offers at Client A?",
    options: ["Owner", "Sales manager", "Office manager"],
    picked: ["Sales manager"],
  },
  result: {
    file: "client-a-quote-process.md",
    text: () => "The test is done. Here is the process, with each role and the approval step.",
    content: ([approver]) => [
      "# Client A: quote process",
      "",
      "1. **Intake.** Scout reads the request and lists what is missing.",
      "2. **Quote.** Forge prepares the offer from the client's price list.",
      "3. **Review.** Pulse checks the offer.",
      `4. **Approval.** A person approves the offer before it goes out${approver ? `: ${approver}` : ""}.`,
      "",
      "## Test",
      "",
      "The sample request was complete. The offer is ready for approval.",
    ],
  },
};

const CLAUDE_CHATGPT: AudienceDemo = {
  section: "My team",
  agents: {
    atlas: {
      title: "Team lead",
      description: "Prepares your morning brief with the team.",
      message: "Your morning brief is ready.",
    },
    scout: {
      title: "Research",
      description: "Finds the news on your topics.",
      message: "I found three articles worth your time.",
    },
    forge: {
      title: "Files",
      description: "Keeps your notes in order.",
      message: "Your notes from yesterday are in one document.",
    },
    pulse: {
      title: "Writing",
      description: "Writes the plans and the drafts.",
      message: "The first draft is ready.",
    },
  },
  request: "I type the same prompt every morning: news, my notes, a short plan. Can the team do it?",
  reading: "Reading notes.md",
  handoff: "@Scout find today's news. @Forge collect yesterday's notes. @Pulse write the plan.",
  replies: [
    ["scout", "Three articles match your topics."],
    ["forge", "Yesterday's notes are in one document. Two tasks are still open."],
    ["pulse", "The plan is drafted. It starts with the two open tasks."],
  ],
  question: {
    header: "Time",
    text: "When should I prepare this?",
    options: ["Every day at 7:00", "Every day at 8:00", "Weekdays at 9:00"],
    picked: ["Every day at 8:00"],
  },
  result: {
    file: "morning-brief.md",
    text: (picked) =>
      picked.length > 0
        ? "Here is today's brief. I will prepare the next one at the time you picked."
        : "Here is today's brief. Tell me when you want the next one.",
    content: ([time]) => [
      "# Morning brief",
      "",
      "## News",
      "",
      "Scout found three articles that match your topics.",
      "",
      "## Your notes",
      "",
      "Yesterday's notes are in one document. Two tasks are still open.",
      "",
      "## Plan",
      "",
      "1. Finish the two open tasks.",
      "2. Read the three articles.",
      "",
      "## Next brief",
      "",
      time ?? "No time is set.",
    ],
  },
};

const AUDIENCE_DEMOS: Record<Exclude<AudienceSlug, "founders">, AudienceDemo> = {
  agencies: AGENCIES,
  "small-business": SMALL_BUSINESS,
  "ai-consultants": AI_CONSULTANTS,
  "claude-chatgpt": CLAUDE_CHATGPT,
};

function resultAttachment(file: string, lines: string[]): AttachmentSummary {
  const blob = new Blob([lines.join("\n")], { type: "text/markdown" });
  return { ...landingAttachment("audience-result", file, blob.size), previewUrl: URL.createObjectURL(blob) };
}

function sceneSteps(demo: AudienceDemo): LandingSceneStep[] {
  const { question, result } = demo;
  return [
    { at: 300, kind: "user", text: demo.request },
    { at: 900, kind: "progress", detail: demo.reading },
    {
      at: 2_000,
      kind: "exchange",
      text: demo.handoff,
      recipientAgentIds: demo.replies.map(([agentId]) => agentId),
      leadChatOnly: true,
    },
    ...demo.replies.map(
      ([agentId, summary], index): LandingSceneStep => ({
        at: 3_200 + index * 1_000,
        kind: "teammate-reply",
        agentId,
        summary,
      }),
    ),
    {
      at: 6_000,
      kind: "prompt",
      questions: [
        {
          id: QUESTION_ID,
          header: question.header,
          question: question.text,
          isSecret: false,
          multiSelect: question.multiSelect ?? false,
          options: question.options.map((label) => ({ label, description: "" })),
        },
      ],
      autoAnswers: { [QUESTION_ID]: question.picked },
      autoAnswerAfter: 3_000,
    },
    { at: 6_300, kind: "progress", detail: `Writing ${result.file}` },
    {
      at: 6_900,
      kind: "answer",
      text: (answers) => result.text(answers[QUESTION_ID] ?? []),
      attachments: (answers) => [resultAttachment(result.file, result.content(answers[QUESTION_ID] ?? []))],
    },
  ];
}

function sharedOptions(options: MockOpenBotOptions, now: Date): MockOpenBotOptions {
  return {
    ...options,
    authState: {
      status: "signed_in",
      user: { id: "user-1", email: "you@example.com", name: "You", avatarUrl: null },
    },
    sentMessageStats: { firstSentAt: null, sentCount: 0 },
    servers: [landingLocalServer({ name: "My agents", active: true, logoUrl: productionLogoUrl })],
    directThreads: [],
    directSnapshots: {},
    presence: { serverId: "local", updatedAt: now.toISOString(), members: [] },
    channels: [],
  };
}

function audienceOptions(demo: AudienceDemo, options: MockOpenBotOptions, now: Date): MockOpenBotOptions {
  const agents = (options.agents ?? []).map((agent): ClientAgentSummary => {
    const role = demo.agents[agent.id];
    return role ? { ...agent, title: role.title, description: role.description, preview: role.message } : agent;
  });
  const snapshots: Record<string, ConversationSnapshot> = Object.fromEntries(
    agents.map((agent) => [
      agent.id,
      {
        agentId: agent.id,
        threadId: agent.threadId,
        activeTurnId: null,
        revision: 1,
        messages:
          agent.id === LANDING_LEAD_AGENT_ID
            ? []
            : [
                {
                  id: `audience-${agent.id}`,
                  author: "assistant",
                  source: "assistant",
                  itemType: "final_answer",
                  text: agent.preview,
                  createdAt: agent.updatedAt ?? now.toISOString(),
                  status: "completed",
                },
              ],
      },
    ]),
  );
  const agentIds = agents.map((agent) => agent.id);
  return {
    ...options,
    agents,
    snapshots,
    conversationReads: landingConversationReads(snapshots),
    runtimeSnapshot: landingRuntimeSnapshot(
      agents,
      Object.fromEntries(agentIds.map((id) => [id, LANDING_CONTEXT_TOKENS[id]?.before ?? 0])),
    ),
    sidebarLayout: {
      revision: 1,
      sections: [{ id: SECTION_ID, name: demo.section }],
      order: [SECTION_ID, SIDEBAR_UNASSIGNED_SECTION_ID],
      agentAssignments: Object.fromEntries(agentIds.map((id) => [id, SECTION_ID])),
      agentOrder: agentIds,
    },
    routines: {},
    routineRuns: {},
  };
}

export function createAudienceDemo(
  slug: AudienceSlug,
  now: Date,
): { options: MockOpenBotOptions; story: LandingDemoStory } {
  const options = sharedOptions(createLandingPreviewOptions(now), now);
  const story: LandingDemoStory = {
    ...LANDING_DEMO_STORY,
    typedReplies: Object.fromEntries((options.agents ?? []).map((agent) => [agent.id, TYPED_REPLY])),
    directScripts: {},
  };
  if (slug === "founders") return { options, story };
  const demo = AUDIENCE_DEMOS[slug];
  return {
    options: audienceOptions(demo, options, now),
    story: {
      ...story,
      scenes: { [LANDING_LEAD_AGENT_ID]: { agentId: LANDING_LEAD_AGENT_ID, steps: sceneSteps(demo) } },
    },
  };
}
