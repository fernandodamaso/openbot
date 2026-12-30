import type { ProviderLogoVariant } from "@openbot/brand";
import { licenseMonthlyAmount } from "@openbot/contracts/license";
import { type AudienceSlug, audiencePath } from "./audience-paths";
import { ADA, GRACE, type LandingTeammate, LINUS } from "./landing-content";
import { englishPageHead } from "./site-page-head";

const LICENSE_FROM_PRICE = new Intl.NumberFormat("en", { style: "currency", currency: "USD" }).format(
  licenseMonthlyAmount({ tier: "starter", interval: "year", bundle: false }, 1, "usd") / 100,
);

export const AUDIENCE_PROVIDERS: readonly { provider: ProviderLogoVariant; name: string }[] = [
  { provider: "claude", name: "Claude" },
  { provider: "codex", name: "ChatGPT" },
  { provider: "antigravity", name: "Gemini" },
  { provider: "grok", name: "Grok" },
];

interface AudienceTask {
  agent: LandingTeammate;
  title: string;
  detail: string;
}

export type AudienceVisual =
  | {
      kind: "report";
      agent: LandingTeammate;
      source: string;
      rows: readonly { label: string; share: number }[];
      legend: readonly [string, string];
      file: string;
      title: string;
      sections: readonly { title: string; text: string }[];
      schedule: string;
      status: string;
    }
  | {
      kind: "relay";
      tasks: readonly AudienceTask[];
      file: string;
      title: string;
      text: string;
      status: string;
    }
  | {
      kind: "drafts";
      agent: LandingTeammate;
      heading: string;
      items: readonly { subject: string; waiting: string; draft: string }[];
      status: string;
    }
  | {
      kind: "quote";
      agent: LandingTeammate;
      priceList: string;
      request: string;
      lines: readonly { text: string; quantity: string }[];
      file: string;
      status: string;
      action: string;
    }
  | {
      kind: "triage";
      agent: LandingTeammate;
      heading: string;
      columns: readonly { title: string; items: readonly { text: string; note?: string }[] }[];
    }
  | {
      kind: "changelog";
      agent: LandingTeammate;
      schedule: string;
      title: string;
      entries: readonly { tag: string; text: string; detail: string }[];
      status: string;
    }
  | {
      kind: "handoff";
      from: AudienceTask;
      to: AudienceTask & { removed: string; added: string };
      reply: string;
      status: string;
    }
  | {
      kind: "connect";
      heading: string;
      plans: readonly { provider: ProviderLogoVariant; name: string; status: string; connected: boolean }[];
      team: string;
      agents: readonly { agent: LandingTeammate; plan: string }[];
    }
  | {
      kind: "routine";
      agent: LandingTeammate;
      prompt: string;
      schedule: string;
      days: readonly { label: string; active: boolean }[];
      result: { file: string; title: string; text: string };
    }
  | {
      kind: "model";
      agent: LandingTeammate;
      role: string;
      from: { provider: ProviderLogoVariant; name: string };
      to: { provider: ProviderLogoVariant; name: string };
      keeps: readonly string[];
    }
  | {
      kind: "thread";
      channel: string;
      messages: readonly { from: LandingTeammate; time: string; text: string; file?: string }[];
    }
  | {
      kind: "import";
      file: string;
      heading: string;
      agents: readonly { agent: LandingTeammate; role: string }[];
      status: string;
    };

export interface AudienceApproval {
  agent: LandingTeammate;
  workflow: string;
  steps: readonly [string, string];
  ask: string;
  subject: string;
  draft: string;
}

export interface AudienceExample {
  title: string;
  text: string;
  visual: AudienceVisual;
}

export interface AudiencePageContent {
  slug: AudienceSlug;
  title: string;
  description: string;
  imageAlt: string;
  heading: string;
  intro: string;
  examples: readonly [AudienceExample, AudienceExample, AudienceExample];
  approval: AudienceApproval;
  starterPrompt: string;
  closing: string;
  beam: string;
}

export const AUDIENCE_TEXT = {
  trust: {
    people: { before: "Trusted by", count: "200,000 people", after: "." },
    stars: { before: "Starred by", count: (count: string) => `${count} on GitHub`, after: "." },
    models: { before: "Works with", after: "and any other model." },
  },
  examplesHeading: "What your agents can do",
  steps: {
    heading: "Your first agent in four steps",
    items: [
      "Download OpenBot on your computer.",
      "Connect the AI plan you already have.",
      "Describe to the agent what you want.",
      "Agents will start doing real work.",
    ],
  },
  control: {
    heading: "You decide what goes out",
    text: "Add an approval step to a workflow. The agent prepares the work and waits for your yes, on your computer or your phone.",
    done: "Done",
    waiting: "Waiting for your approval",
    approve: "Approve",
    reject: "Reject",
  },
  faq: {
    heading: "Questions and answers",
    items: [
      {
        question: "Is it free?",
        answer: `Yes, for personal use. To use OpenBot at work you need a license, from ${LICENSE_FROM_PRICE} a month, billed yearly. Your AI plan is paid separately.`,
      },
      {
        question: "Which AI can I use?",
        answer: "Claude, ChatGPT, Gemini, Grok and others. You can switch the model and keep the agent.",
      },
      { question: "Do I need to code?", answer: "No. You describe the agent in plain words." },
      {
        question: "Can I use it on my phone?",
        answer:
          "Yes, after you set it up on your computer. Then you can follow the work and approve steps from your phone.",
      },
      {
        question: "Does my computer need to be on?",
        answer:
          "Yes, with OpenBot open, if it runs on your computer. If you want agents to work while it is off, you can use a paid hosted server.",
      },
    ],
  },
  closing: { action: "Download OpenBot" },
  download: {
    macos: "Download for Mac",
    windows: "Download for Windows",
    linux: "Download for Linux",
    choose: "Choose your computer",
    platforms: "Download OpenBot for your computer",
    options: {
      macos: "Mac with Apple silicon",
      "macos-intel": "Mac with Intel",
      windows: "Windows",
      linux: "Linux x64",
      "linux-arm": "Linux ARM",
    },
  },
  next: {
    heading: "OpenBot is downloading. Here’s what to do next.",
    steps: ["Open the installer.", "Connect your AI plan.", "Tell your first agent what you need."],
    retry: "Download again",
    retryNote: "Nothing happened?",
    back: "Back to the page",
    installer: {
      macos: { note: "Drag OpenBot to Applications and open it from there." },
      windows: {
        note: "Follow the steps on the screen. If Windows shows a warning, select More info, check that the publisher name starts with SYNTHETIFY LABS, then select Run anyway.",
      },
      linux: {
        note: "Allow the file to run as a program, then open it. On Ubuntu 23.10 or newer and Debian 13, follow the setup guide first.",
        guide: "Linux setup guide",
      },
    },
    planNote:
      "Enter your email and the code we send you. Then sign in to Claude, ChatGPT or another AI plan you already have.",
    messageNote: "OpenBot asks you a few setup questions first. Then write to your agent in plain words.",
    picture: {
      app: "OpenBot",
      applications: "Applications",
      setup: "OpenBot Setup",
      installing: "Installing…",
      file: "OpenBot.AppImage",
      permission: "Allow running as a program",
      message: "Message your agent",
    },
  },
  contact: "Contact",
  phone: {
    heading: "OpenBot starts on your computer.",
    text: "Send yourself the link and set it up there. After that you can use it on your phone.",
    label: "Your email",
    placeholder: "you@example.com",
    submit: "Send me the link",
    sending: "Sending…",
    sent: "Check your inbox. Open the link on your computer.",
    invalid: "Enter a valid email address.",
    rateLimited: "Too many emails. Try again later.",
    failed: "The email was not sent. Try again.",
    sentTo: "Sent to",
    again: "Use a different email",
  },
  demo: { title: "The OpenBot app", loading: "Loading the app", skip: "Skip the demo" },
} as const;

export const AUDIENCE_PAGES: Record<AudienceSlug, AudiencePageContent> = {
  agencies: {
    slug: "agencies",
    title: "AI agents for agencies · OpenBot",
    description: "AI agents that research, write the drafts and prepare the client reports. You review and send.",
    imageAlt: "Your agency’s team of AI agents. Three OpenBot agents among colored client folders",
    heading: "Your agency’s team of AI agents.",
    intro: "They research, write the drafts and prepare the client reports. You review and send.",
    examples: [
      {
        title: "Weekly client reports.",
        text: "An agent turns the numbers you give it into a draft every Monday.",
        visual: {
          kind: "report",
          agent: ADA,
          source: "last-week.csv",
          rows: [
            { label: "Search", share: 0.86 },
            { label: "Social", share: 0.52 },
            { label: "Email", share: 0.68 },
            { label: "Ads", share: 0.34 },
          ],
          legend: ["Search", "Ads"],
          file: "client-report.md",
          title: "Weekly report",
          sections: [
            { title: "What changed", text: "Search brought more visits. Ads stayed flat." },
            { title: "What worked", text: "The guide and the Tuesday email." },
            { title: "Next week", text: "Test a new ad. Update the guide." },
          ],
          schedule: "Every Monday, 9:00 AM",
          status: "Waiting for your review",
        },
      },
      {
        title: "Content for each client.",
        text: "One agent researches, one writes, one checks.",
        visual: {
          kind: "relay",
          tasks: [
            { agent: ADA, title: "Research", detail: "Four sources, six key points" },
            { agent: LINUS, title: "Write", detail: "First draft from the research" },
            { agent: GRACE, title: "Check", detail: "Two facts corrected, links work" },
          ],
          file: "client-article.md",
          title: "How to choose a running shoe",
          text: "Start with where you run. A road shoe and a trail shoe solve different problems.",
          status: "Ready for you",
        },
      },
      {
        title: "Follow-ups.",
        text: "An agent finds what is waiting for a reply and drafts it.",
        visual: {
          kind: "drafts",
          agent: GRACE,
          heading: "Waiting for a reply",
          items: [
            {
              subject: "Campaign brief",
              waiting: "3 days",
              draft: "Hi, a quick check on the campaign brief. Is there anything you still need from us?",
            },
            { subject: "New visuals", waiting: "2 days", draft: "Hi, here are the two versions…" },
            { subject: "Report questions", waiting: "1 day", draft: "Hi, the answers to your questions…" },
          ],
          status: "Draft, not sent",
        },
      },
    ],
    approval: {
      agent: ADA,
      workflow: "Weekly client report",
      steps: ["Read the numbers", "Write the draft"],
      ask: "Send it to the client",
      subject: "Weekly report",
      draft: "Search brought more visits this week. Ads stayed flat. Next week we test a new ad.",
    },
    starterPrompt: "Create an agent that prepares weekly client reports.",
    closing: "Next Monday, the report\nis waiting for you.",
    beam: "#a46cf5",
  },
  "small-business": {
    slug: "small-business",
    title: "AI agents for small business · OpenBot",
    description: "AI agents that draft quotes, follow-ups and invoice reminders for you to approve.",
    imageAlt:
      "You run the business. Agents prepare the admin. One OpenBot agent in the window of a small paper shop and one at the door with a parcel",
    heading: "You run the business.\nLet AI agents prepare the admin.",
    intro: "Quotes, follow-ups and invoice reminders, drafted for you to approve.",
    examples: [
      {
        title: "Quotes.",
        text: "Give the agent your price list and the request. It prepares the quote.",
        visual: {
          kind: "quote",
          agent: ADA,
          priceList: "price-list.csv",
          request: "Can you quote for repainting the kitchen and the hall?",
          lines: [
            { text: "Preparation", quantity: "1 day" },
            { text: "Paint and materials", quantity: "2 rooms" },
            { text: "Painting, two coats", quantity: "2 days" },
          ],
          file: "quote-draft.pdf",
          status: "Waiting for your approval",
          action: "Approve",
        },
      },
      {
        title: "Follow-ups.",
        text: "Every week it checks the open quotes and drafts the messages.",
        visual: {
          kind: "drafts",
          agent: LINUS,
          heading: "Open quotes",
          items: [
            {
              subject: "Kitchen repaint",
              waiting: "8 days",
              draft: "Hi, do you have any questions about the quote for the kitchen? I am happy to go through it.",
            },
            { subject: "Garden fence", waiting: "6 days", draft: "Hi, the quote is still open…" },
            { subject: "Office floor", waiting: "5 days", draft: "Hi, would another date help…" },
          ],
          status: "Draft, not sent",
        },
      },
      {
        title: "Inbox.",
        text: "It sorts what needs you today and what can wait.",
        visual: {
          kind: "triage",
          agent: GRACE,
          heading: "Inbox",
          columns: [
            {
              title: "Needs you today",
              items: [
                { text: "Delivery moved to today", note: "Someone must be there" },
                { text: "Question about a quote", note: "Reply drafted" },
              ],
            },
            {
              title: "Can wait",
              items: [{ text: "Supplier newsletter" }, { text: "Receipt for October" }, { text: "Webinar invitation" }],
            },
          ],
        },
      },
    ],
    approval: {
      agent: LINUS,
      workflow: "Quote follow-up",
      steps: ["Find open quotes", "Write the message"],
      ask: "Send the message",
      subject: "Kitchen repaint",
      draft: "Hi, do you have any questions about the quote? I am happy to go through it.",
    },
    starterPrompt: "Create an agent that helps me follow up on quotes.",
    closing: "Every quote gets\na follow-up this week.",
    beam: "#ff7a2f",
  },
  founders: {
    slug: "founders",
    title: "AI agents for solo founders · OpenBot",
    description: "Give research, content, support and code to AI agents that work together.",
    imageAlt: "A team for the founder who doesn’t have one. Three OpenBot agents and a paper rocket at lift-off",
    heading: "A team for the founder who doesn’t have one.",
    intro: "Give research, content, support and code to AI agents that work together.",
    examples: [
      {
        title: "Changelog.",
        text: "Every Friday an agent collects what shipped and drafts the update.",
        visual: {
          kind: "changelog",
          agent: ADA,
          schedule: "Every Friday, 4:00 PM",
          title: "What shipped this week",
          entries: [
            { tag: "New", text: "Export to CSV", detail: "Save any table as a file." },
            { tag: "Better", text: "Faster search", detail: "Results show while you type." },
            { tag: "Fixed", text: "Login on Safari", detail: "The code field accepts a paste again." },
          ],
          status: "Draft ready",
        },
      },
      {
        title: "Support.",
        text: "An agent drafts replies and passes bugs to your coding agent.",
        visual: {
          kind: "handoff",
          from: { agent: GRACE, title: "Support", detail: "“The export button does nothing.”" },
          to: {
            agent: LINUS,
            title: "Code",
            detail: "Fix the export button",
            removed: "<Button disabled>",
            added: "<Button onClick={exportFile}>",
          },
          reply: "Thanks for the report. We found the problem…",
          status: "Reply drafted",
        },
      },
      {
        title: "Launches.",
        text: "One agent researches, another writes the post.",
        visual: {
          kind: "relay",
          tasks: [
            { agent: ADA, title: "Research", detail: "What people ask about exports" },
            { agent: LINUS, title: "Write", detail: "Launch post from the answers" },
          ],
          file: "launch-post.md",
          title: "You can now export to CSV",
          text: "One click, and your data opens in any spreadsheet.",
          status: "Ready for you",
        },
      },
    ],
    approval: {
      agent: ADA,
      workflow: "Weekly changelog",
      steps: ["Collect what shipped", "Write the update"],
      ask: "Post the update",
      subject: "What shipped this week",
      draft: "You can now export to CSV. Search is faster, and login works on Safari again.",
    },
    starterPrompt: "Create an agent that writes my weekly product update.",
    closing: "This Friday, your update\nis already drafted.",
    beam: "#38c8ff",
  },
  "ai-consultants": {
    slug: "ai-consultants",
    title: "AI agents for your clients · OpenBot",
    description: "Set up a team of agents around a real client process, with roles, schedules and approval steps.",
    imageAlt: "AI agents your clients can actually use. Three OpenBot agents in an opened delivery box",
    heading: "Build AI agents your clients can actually use.",
    intro: "Set up a team of agents around a real client process, with roles, schedules and approval steps.",
    examples: [
      {
        title: "Start from the client’s AI plan.",
        text: "Connect the Claude or ChatGPT plan they already use.",
        visual: {
          kind: "connect",
          heading: "AI plans",
          plans: [
            { provider: "claude", name: "Claude", status: "Connected", connected: true },
            { provider: "codex", name: "ChatGPT", status: "Connected", connected: true },
            { provider: "antigravity", name: "Gemini", status: "Connect", connected: false },
          ],
          team: "Agents",
          agents: [
            { agent: ADA, plan: "Claude" },
            { agent: LINUS, plan: "ChatGPT" },
            { agent: GRACE, plan: "Claude" },
          ],
        },
      },
      {
        title: "Turn a weekly task into a routine",
        text: "that ends in a finished file.",
        visual: {
          kind: "routine",
          agent: ADA,
          prompt: "Collect the week’s orders and write the summary.",
          schedule: "Every Thursday, 8:00 AM",
          days: [
            { label: "Mon", active: false },
            { label: "Tue", active: false },
            { label: "Wed", active: false },
            { label: "Thu", active: true },
            { label: "Fri", active: false },
            { label: "Sat", active: false },
            { label: "Sun", active: false },
          ],
          result: {
            file: "weekly-summary.docx",
            title: "Orders this week",
            text: "Two orders wait for stock. The rest are on their way.",
          },
        },
      },
      {
        title: "Change the model later.",
        text: "The agent keeps its instructions, files and conversation.",
        visual: {
          kind: "model",
          agent: LINUS,
          role: "Order desk",
          from: { provider: "claude", name: "Claude" },
          to: { provider: "codex", name: "ChatGPT" },
          keeps: ["Instructions", "Files", "Conversation"],
        },
      },
    ],
    approval: {
      agent: GRACE,
      workflow: "Order questions",
      steps: ["Read the new question", "Write the reply"],
      ask: "Send the reply",
      subject: "Wool rug, another size",
      draft: "Hi, we can change the size. Which one would you like?",
    },
    starterPrompt: "Help me design a team of agents for a client process.",
    closing: "Bring your client a team,\nnot a slide deck.",
    beam: "#3d6bff",
  },
  "claude-chatgpt": {
    slug: "claude-chatgpt",
    title: "A team of agents on your AI plan · OpenBot",
    description: "Run agents on your Claude or ChatGPT plan. They share files, hand off tasks and work on a schedule.",
    imageAlt:
      "You already pay for the AI. Now give it a team. Four OpenBot agents on a ring around a glowing glass ball",
    heading: "You already pay for the AI.\nNow give it a team.",
    intro: "Run agents on your Claude or ChatGPT plan. They share files, hand off tasks and work on a schedule.",
    examples: [
      {
        title: "Stop copying between chats.",
        text: "Agents message each other and share files.",
        visual: {
          kind: "thread",
          channel: "newsletter",
          messages: [
            { from: ADA, time: "9:12 AM", text: "The research is done.", file: "research.md" },
            { from: LINUS, time: "9:13 AM", text: "Got it. I am writing the draft." },
            { from: GRACE, time: "9:13 AM", text: "Send it to me and I will check it." },
          ],
        },
      },
      {
        title: "Turn the prompt you type every morning",
        text: "into a routine.",
        visual: {
          kind: "routine",
          agent: GRACE,
          prompt: "Summarize what is new since yesterday.",
          schedule: "Every weekday, 8:00 AM",
          days: [
            { label: "Mon", active: true },
            { label: "Tue", active: true },
            { label: "Wed", active: true },
            { label: "Thu", active: true },
            { label: "Fri", active: true },
            { label: "Sat", active: false },
            { label: "Sun", active: false },
          ],
          result: {
            file: "morning-brief.md",
            title: "Since yesterday",
            text: "Three replies came in overnight. One needs an answer today.",
          },
        },
      },
      {
        title: "Coming from Grok Bot?",
        text: "Bring your agents in one ZIP file.",
        visual: {
          kind: "import",
          file: "my-agents.zip",
          heading: "Import agents",
          agents: [
            { agent: ADA, role: "Research" },
            { agent: LINUS, role: "Writing" },
            { agent: GRACE, role: "Planning" },
          ],
          status: "Ready to import",
        },
      },
    ],
    approval: {
      agent: GRACE,
      workflow: "Newsletter",
      steps: ["Collect the research", "Write the issue"],
      ask: "Send the newsletter",
      subject: "This week’s issue",
      draft: "Three things worth reading, and one tool we tried.",
    },
    starterPrompt: "Ask me which prompt I repeat most often. Turn it into an agent.",
    closing: "Stop typing the same\nprompt every week.",
    beam: "#dfe6ff",
  },
};

export function audiencePageHead(page: AudiencePageContent, siteUrl: string) {
  const head = englishPageHead(siteUrl, {
    path: audiencePath(page.slug),
    title: page.title,
    description: page.description,
    image: { path: `/social/for/${page.slug}.png`, alt: page.imageAlt },
  });
  return { ...head, meta: [...head.meta, { name: "robots", content: "noindex, follow" }] };
}
