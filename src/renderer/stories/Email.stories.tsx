import { EMAIL_MICROSOFT_SIGN_IN, type TeamMemberSummary } from "@openbot/contracts/ipc";
import { Toaster } from "@openbot/ui";
import { EmailRulesDialog } from "@openbot/ui/features/email/EmailRules";
import { createEmailView } from "@openbot/ui/features/email/email-state";
import { onCleanup } from "solid-js";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { EmailScreen } from "../src/features/email/EmailScreen";
import { createEmailController } from "../src/features/email/email-controller";
import { desktopEmailHost, type EmailLinkTarget } from "../src/features/email/email-port";
import { createRemoteChatContent, RemoteChatContentProvider } from "../src/features/servers/remote-chat-content";
import { PlatformProvider } from "../src/platform";
import { STORY_MODELS } from "../src/preview/fixtures";
import {
  type MockEmailMessage,
  type MockEmailSeed,
  mockEmailDemo,
  mockEmailTwoAccounts,
  mockEmailWithoutNames,
} from "../src/preview/mock-email";
import { useMockOpenBot } from "./use-mock-openbot";

const MEMBER_AVATAR = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#f3c9a8"/><circle cx="32" cy="26" r="12" fill="#7a4a2e"/><path d="M10 64c2-14 11-22 22-22s20 8 22 22z" fill="#2f6f73"/></svg>',
)}`;

const STORY_LINK_TARGET: EmailLinkTarget = {
  serverId: "story-server",
  webOrigin: "https://openbot.run",
  copy: async () => undefined,
};

function storyPeople(): TeamMemberSummary[] {
  return [
    {
      id: "member-ola",
      username: "ola",
      email: "ola@northwind.studio",
      name: "Ola Nowak",
      avatarUrl: MEMBER_AVATAR,
      role: "member",
      createdAt: "2026-11-02T09:00:00.000Z",
      disabled: false,
    },
  ];
}

function EmailStory(props: { seed: MockEmailSeed; canManage?: boolean }) {
  const mock = useMockOpenBot({ email: props.seed });
  const remoteContent = createRemoteChatContent(mock.api.hostAdmin);
  const people = storyPeople();
  onCleanup(() => remoteContent.dispose());
  const canManage = props.canManage !== false;
  return (
    <PlatformProvider>
      <RemoteChatContentProvider value={remoteContent}>
        <div style={{ height: "100vh", "--left-header-height": "38px" }}>
          <EmailScreen
            host={desktopEmailHost("local")}
            canManage={() => canManage}
            multiAccount={() => true}
            templates={() => true}
            canReorder={() => true}
            features={() => ({
              suggest: true,
              files: true,
              signatureCards: true,
              domainRules: true,
              bcc: true,
              links: true,
            })}
            drafts={() => true}
            serverId="local"
            dictation={{}}
            models={() => STORY_MODELS}
            sendShortcut="enter"
            people={() => people}
            linkTarget={() => STORY_LINK_TARGET}
          />
        </div>
      </RemoteChatContentProvider>
      <Toaster />
    </PlatformProvider>
  );
}

function RulesStory(props: { domainRules: boolean }) {
  useMockOpenBot({ email: mockEmailDemo() });
  const domainRules = props.domainRules;
  const model = createEmailController(
    desktopEmailHost("local"),
    {
      canManage: () => true,
      multiAccount: () => true,
      canReorder: () => true,
      drafts: () => true,
      templates: () => true,
    },
    () => ({ suggest: true, files: true, signatureCards: true, domainRules, bcc: true, links: true }),
    "local",
    () => STORY_LINK_TARGET,
  );
  const view = createEmailView(model);
  return (
    <PlatformProvider>
      <div style={{ height: "100vh" }}>
        <EmailRulesDialog view={view} onClose={() => undefined} />
      </div>
      <Toaster />
    </PlatformProvider>
  );
}

const OLDER_ROUNDS = 4;
const WEEK_MS = 7 * 86_400_000;
const UID_STEP = 1000;

function withUidOffset(message: MockEmailMessage, offset: number): MockEmailMessage {
  return { ...message, ref: { ...message.ref, uid: message.ref.uid + offset } };
}

function longInboxSeed(): MockEmailSeed {
  const demo = mockEmailDemo();
  const messages = demo.messages ?? [];
  const older = Array.from({ length: OLDER_ROUNDS }, (_, round) =>
    messages.map((message) => ({
      ...withUidOffset(message, (OLDER_ROUNDS - 1 - round) * UID_STEP),
      threadId: `${message.threadId}-older-${round}`,
      at: new Date(Date.parse(message.at) - (round + 1) * WEEK_MS).toISOString(),
      unread: false,
    })),
  );
  const newest = messages.map((message) => withUidOffset(message, OLDER_ROUNDS * UID_STEP));
  return { ...demo, messages: [...newest, ...older.flat()] };
}

const BLOCKED_PICTURES_HTML = [
  "<style>.icon-sm{width:14px;height:14px}.footer-cell span{font-size:0;line-height:0}</style>",
  '<table width="560" cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif;color:#1f2937">',
  '<tr><td style="padding:16px 0">',
  '<img src="https://img.example.test/track.gif" width="1" height="1" alt="">',
  '<img src="https://img.example.test/brand.png" name="createElement" width="160" height="40" alt="Northwind Status" style="display:block!important">',
  '<img src="https://img.example.test/brand-dark.png" width="160" height="40" alt="Northwind Status dark" style="display:none">',
  "</td></tr>",
  '<tr><td style="padding:16px;border:1px solid #d1d5db">',
  '<h2 style="margin:0 0 12px;font-size:18px">Rotate your build token</h2>',
  '<table cellpadding="0" cellspacing="0" style="table-layout:fixed;width:400px">',
  '<tr><td width="12" style="width:12px"><img src="https://img.example.test/repo.png" width="12" alt="repo-icon-badge"></td>',
  '<td style="padding-left:8px">northwind/web</td></tr>',
  '<tr><td width="12" style="width:12px"><img src="https://img.example.test/branch.png" width="12" alt="branch-icon-badge" style="display:block;width:100%"></td>',
  '<td style="padding-left:8px">release/v2</td></tr>',
  '<tr><td width="14" style="width:14px"><img src="https://img.example.test/env.png" class="icon-sm" alt="env-icon-badge"></td>',
  '<td style="padding-left:8px">production</td></tr>',
  "</table>",
  '<table cellpadding="0" cellspacing="0" width="500"><tr><td width="500" style="width:500px;padding:8px 0">',
  '<img src="https://img.example.test/banner.png" width="16" style="display:block;width:100%" alt="Security banner">',
  "</td></tr></table>",
  '<table cellpadding="0" cellspacing="0"><tr><td style="padding:8px">',
  '<img src="https://img.example.test/hero.png" width="560" style="display:block!important;width:100%" alt="Hero banner">',
  "</td></tr></table>",
  '<p style="margin:12px 0">Review the token and create a new one.</p>',
  '<p style="margin:8px 0"><a href="https://example.test/alert/42">',
  '<img src="https://img.example.test/arrow.png" width="16" height="16" alt="arrow-icon">',
  '<img src="https://img.example.test/cta.png" width="180" height="44" alt="Open alert" style="display:block"></a></p>',
  '<p style="margin:8px 0"><a href="https://example.test/audit/42">',
  '<img src="https://img.example.test/audit-a.png" width="120" height="32" alt="Audit log">',
  '<img src="https://img.example.test/audit-b.png" width="120" height="32" alt="Full report"></a></p>',
  "</td></tr>",
  '<tr><td class="footer-cell" style="padding:16px 0;font-size:0;line-height:0">',
  '<a href="https://example.test/status"><img src="https://img.example.test/status.png" width="24" height="24" alt="Status"></a>',
  '<a href="https://example.test/docs"><img src="https://img.example.test/docs.png" width="24" height="24" alt="Docs"></a>',
  "</td></tr>",
  '<tr><td><img src="cid:fieldnotes-logo@fieldnotes.io" width="48" height="48" alt="Inline badge">',
  '<img src="cid:missing-seal@example.test" width="180" alt="Verification seal"></td></tr>',
  "</table>",
].join("");

function blockedPicturesSeed(): MockEmailSeed {
  const demo = mockEmailDemo();
  const messages = (demo.messages ?? [])
    .filter((message) => message.html !== undefined)
    .map((message) => ({ ...message, subject: "Rotate your build token", html: BLOCKED_PICTURES_HTML }));
  return { ...demo, messages };
}

const meta = {
  title: "Features/Email",
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Inbox: Story = { render: () => <EmailStory seed={mockEmailDemo()} /> };
export const BlockedPictures: Story = { render: () => <EmailStory seed={blockedPicturesSeed()} /> };
export const TwoAccounts: Story = { render: () => <EmailStory seed={mockEmailTwoAccounts()} /> };
export const AccountsWithoutNames: Story = { render: () => <EmailStory seed={mockEmailWithoutNames()} /> };
export const LongInbox: Story = { render: () => <EmailStory seed={longInboxSeed()} /> };
function syncSeed(): MockEmailSeed {
  const demo = mockEmailDemo();
  const retryAt = new Date(Date.now() + 4 * 60_000).toISOString();
  const sync = (demo.accounts ?? []).map((account) => ({ accountId: account.id, loaded: 7, total: 20, retryAt }));
  return { ...demo, sync };
}

export const SyncStatus: Story = { render: () => <EmailStory seed={syncSeed()} /> };
export const Rules: Story = { render: () => <RulesStory domainRules /> };
export const RulesOnOlderServer: Story = { render: () => <RulesStory domainRules={false} /> };
function signInEndedSeed(): MockEmailSeed {
  const demo = mockEmailTwoAccounts();
  const accounts = (demo.accounts ?? []).map((account, index) =>
    index === 0
      ? { ...account, state: "error" as const, errorCode: "oauth-only" as const, signIn: EMAIL_MICROSOFT_SIGN_IN }
      : account,
  );
  return { ...demo, accounts };
}

export const SignInEnded: Story = { render: () => <EmailStory seed={signInEndedSeed()} /> };
export const Connect: Story = { render: () => <EmailStory seed={{}} /> };
export const MemberWithoutAccount: Story = { render: () => <EmailStory seed={{}} canManage={false} /> };
