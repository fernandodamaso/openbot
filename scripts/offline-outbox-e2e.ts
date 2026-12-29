import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { createOpenBotLogger } from "@openbot/logging";
import { plugin } from "bun";
import { waitFor } from "./wait-for";

const NAME = "offline-outbox-e2e";
const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", NAME);
const STORE = join(ROOT, "src/renderer/src/features/conversation/stores/pending-send-store.ts");
const HELD_SENDS = join(ROOT, "src/renderer/src/features/conversation/pending-send-link.ts");
const DRAFT_THREADS = join(ROOT, "src/renderer/src/features/channels/channel-draft-ids.ts");
const FIRST_MORNING = join(ROOT, "src/renderer/src/features/first-morning/first-morning-store.ts");
const FIRST_MORNING_PLAN = join(ROOT, "src/renderer/src/features/first-morning/first-morning-plan.ts");
const MOBILE_SRC = join(ROOT, "apps/mobile/src");
const MOBILE_STORE = join(MOBILE_SRC, "features/chat/model/outbox-store.ts");
const MOBILE_OUTBOX = join(MOBILE_SRC, "features/chat/model/outbox.ts");
const MOBILE_OUTBOX_FILES = join(MOBILE_SRC, "features/chat/model/outbox-files.ts");
const MOBILE_QUEUE_EDIT = join(MOBILE_SRC, "features/chat/model/queue-edit-storage.ts");
const SAVED_PREFIX = "openbot:pending-send:";
const SERVER_ID = "server-e2e";
const ACCOUNT_ID = "account-e2e";
const TARGET = { agentId: "agent-e2e", serverId: SERVER_ID };
const HOUR_MS = 60 * 60 * 1_000;

const phoneFiles = new Map<string, string>();
const phoneFile = (path: string) => {
  const text = phoneFiles.get(path);
  if (text === undefined) throw new Error(`The phone has no file ${path}.`);
  return text;
};
const phoneFileSystem = {
  documentDirectory: "phone/",
  EncodingType: { Base64: "base64" },
  getInfoAsync: async (path: string) => ({ exists: phoneFiles.has(path) }),
  readAsStringAsync: async (path: string) => phoneFile(path),
  writeAsStringAsync: async (path: string, text: string) => void phoneFiles.set(path, text),
  deleteAsync: async (path: string) => void phoneFiles.delete(path),
  makeDirectoryAsync: async () => undefined,
  copyAsync: async ({ from, to }: { from: string; to: string }) => void phoneFiles.set(to, phoneFile(from)),
  moveAsync: async ({ from, to }: { from: string; to: string }) => {
    phoneFiles.set(to, phoneFile(from));
    phoneFiles.delete(from);
  },
};
const phoneSecrets = new Map<string, string>();
const phoneSecureStore = {
  getItem: (key: string) => phoneSecrets.get(key) ?? null,
  setItem: (key: string, value: string) => void phoneSecrets.set(key, value),
  getItemAsync: async (key: string) => phoneSecrets.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void phoneSecrets.set(key, value),
  deleteItemAsync: async (key: string) => void phoneSecrets.delete(key),
};

plugin({
  name: `${NAME}-module-paths`,
  setup(build) {
    build.module("@openbot/ui/components/SkillPreview", () => ({
      loader: "object",
      exports: { skillExamplePrompt: () => "" },
    }));
    build.module("expo-file-system/legacy", () => ({ loader: "object", exports: phoneFileSystem }));
    build.module("expo-secure-store", () => ({ loader: "object", exports: phoneSecureStore }));
    build.module("expo-crypto", () => ({ loader: "object", exports: { randomUUID: () => crypto.randomUUID() } }));
    build.onResolve({ filter: /^@\// }, ({ path }) => ({
      path: Bun.resolveSync(join(MOBILE_SRC, path.slice(2)), ROOT),
    }));
  },
});

const saved = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => saved.get(key) ?? null,
  setItem: (key: string, value: string) => void saved.set(key, value),
  removeItem: (key: string) => void saved.delete(key),
  key: (index: number) => [...saved.keys()][index] ?? null,
  get length() {
    return saved.size;
  },
};
Object.assign(globalThis, {
  window: Object.assign(new EventTarget(), { localStorage, setTimeout, clearTimeout }),
  localStorage,
});

type SendResult =
  | { messageId: string }
  | { error: string; unconfirmed: true }
  | { error: string; connectionDrop?: true; notDelivered?: true };

interface OutgoingSend {
  clientMessageId: string;
  text: string;
}

interface SendView extends OutgoingSend {
  state: string;
  held: boolean;
  retrySafe: boolean;
}

interface AttachmentView {
  id: string;
}

interface LinkView {
  accountId: string;
  server(serverId: string): { online: boolean; repeatSafe: boolean | null };
  send(send: OutgoingSend): Promise<SendResult>;
}

interface ChannelCommands {
  channelCommand(command: { type: string; channelId: string; text: string }): Promise<void>;
  channelThreadCommand(command: { type: string; threadId: string; channelId: string; title: string }): Promise<void>;
}

interface StoreView {
  add(
    target: typeof TARGET,
    input: { draft: DraftView; text: string; retrySafe: boolean; channel?: boolean },
    delivery: { deliver(send: OutgoingSend): Promise<SendResult>; online(): boolean; onFailed(): void },
  ): void;
  list(target: typeof TARGET): readonly SendView[];
  connect(link: LinkView | null): void;
  retry(target: typeof TARGET, clientMessageId: string): void;
  remove(target: typeof TARGET, clientMessageId: string): SendView | undefined;
  takeMovable(serverId: string, fits: () => boolean): { draft: { text: string } }[];
  heldCount(serverId: string): number;
  holdsDraft(draftId: string): boolean;
  movableCount(serverId: string): number;
  forgetServer(serverId: string): void;
  keepServers(accountId: string, serverIds: readonly string[]): void;
}

interface DraftView {
  text: string;
  attachments: AttachmentView[];
  replyToMessageId: null;
}

type DraftMap = Record<string, DraftView>;

interface HeldSendsController {
  pendingSends: StoreView;
  editingAgentId(): string | null;
  editingServerId(): string | null;
  drafts(): DraftMap;
  setDrafts(change: (drafts: DraftMap) => DraftMap): void;
  channelDrafts(): DraftMap;
  setChannelDrafts(change: (drafts: DraftMap) => DraftMap): void;
  editingDraftBackup(): DraftView | null;
  setEditingDraftBackup(change: (backup: DraftView | null) => DraftView): void;
}

interface MobileMessage extends OutgoingSend {
  state: string;
  expired?: true;
}

interface SavedOutbox {
  messages: MobileMessage[];
}

interface MobileTarget {
  kind: "agent";
  serverId: string;
  agentId: string;
}

interface MobileStoreOptions {
  storage: {
    load(): Promise<SavedOutbox | null>;
    save(outbox: SavedOutbox): Promise<void>;
    keepUnreadable(): Promise<void>;
    writeFiles(): Promise<[]>;
    readFile(): Promise<string>;
    fileUri(): string;
    removeFiles(): Promise<void>;
  };
  deliver(
    message: OutgoingSend,
    delivery: { beforeStore(repeatSafe: boolean): Promise<void> },
  ): Promise<{ messageId: string }>;
  describeError(error: unknown): string;
  randomId(): string;
}

interface MobileStoreView {
  load(): Promise<void>;
  setOnline(serverIds: ReadonlySet<string>): void;
  add(target: MobileTarget, input: { text: string; replyToMessageId: null; files: [] }): MobileMessage;
  retry(clientMessageId: string): void;
  cancel(clientMessageId: string): Promise<void>;
  snapshot(): { messages: readonly MobileMessage[] };
}

const { createPendingSendStore }: { createPendingSendStore(saving: "restore" | "window"): StoreView } = await import(
  pathToFileURL(STORE).href
);
const {
  deliverPendingChannelSend,
  heldSendsMover,
  pendingSendServer,
}: {
  deliverPendingChannelSend(commands: ChannelCommands, send: OutgoingSend): Promise<SendResult>;
  heldSendsMover(controller: HeldSendsController, serverId: string): (() => void) | undefined;
  pendingSendServer(
    server: { state: "online"; compatibility: { capabilities: string[] } },
    connectedHere: boolean,
  ): { online: boolean; repeatSafe: boolean | null };
} = await import(pathToFileURL(HELD_SENDS).href);
const { channelDraftId }: { channelDraftId(parentChannelId: string): string } = await import(
  pathToFileURL(DRAFT_THREADS).href
);
const {
  firstMorningRecord,
  keepFirstMorningServers,
  saveFirstMorning,
}: {
  firstMorningRecord(): { serverId: string } | undefined;
  keepFirstMorningServers(accountId: string, serverIds: readonly string[]): void;
  saveFirstMorning(record: Record<string, string>): void;
} = await import(pathToFileURL(FIRST_MORNING).href);
const {
  firstMorningTask,
}: {
  firstMorningTask(source: {
    messages: readonly { author: string; body: string }[];
    setupTask?: string | undefined;
    ignored: readonly string[];
    isOwnSender(memberId: string): boolean;
  }): { task: string; title: string } | undefined;
} = await import(pathToFileURL(FIRST_MORNING_PLAN).href);
const {
  createOutboxFiles,
}: {
  createOutboxFiles(scope: string): {
    load(): Promise<SavedOutbox | null>;
    save(outbox: SavedOutbox & { version: 1 }): Promise<void>;
  } | null;
} = await import(pathToFileURL(MOBILE_OUTBOX_FILES).href);
const {
  readQueueEditAsync,
  saveQueueEdit,
  deleteQueueEdit,
}: {
  readQueueEditAsync(key: string): Promise<{ keepAttachmentIds: string[] } | null>;
  saveQueueEdit(key: string, edit: { keepAttachmentIds: string[] }): Promise<void>;
  deleteQueueEdit(key: string): Promise<void>;
} = await import(pathToFileURL(MOBILE_QUEUE_EDIT).href);
const { OutboxStore }: { OutboxStore: new (options: MobileStoreOptions) => MobileStoreView } = await import(
  pathToFileURL(MOBILE_STORE).href
);
const { decodePersistedOutbox }: { decodePersistedOutbox(value: unknown): SavedOutbox } = await import(
  pathToFileURL(MOBILE_OUTBOX).href
);

const RealDate = Date;
let clockShiftMs = 0;
Object.assign(globalThis, {
  Date: class extends RealDate {
    constructor(value?: number | string) {
      super(value ?? shiftedNow());
    }

    static override now(): number {
      return shiftedNow();
    }
  },
});

function shiftedNow(): number {
  return RealDate.now() + clockShiftMs;
}

class Host {
  online = false;
  loseNextReply = false;
  neverAnswers = false;
  refuses = false;
  attempts = 0;
  readonly messages: string[] = [];
  readonly #known = new Map<string, string>();

  constructor(readonly dropsRepeats: boolean) {}

  async receive({ clientMessageId, text }: OutgoingSend): Promise<SendResult> {
    if (!this.online) return { error: "offline", notDelivered: true };
    this.attempts += 1;
    if (this.refuses) return { error: "refused" };
    const known = this.dropsRepeats ? this.#known.get(clientMessageId) : undefined;
    const messageId = known ?? `message-${this.messages.length + 1}`;
    if (!known) {
      this.messages.push(text);
      this.#known.set(clientMessageId, messageId);
    }
    if (this.neverAnswers) return new Promise(() => undefined);
    if (!this.loseNextReply) return { messageId };
    this.loseNextReply = false;
    this.online = false;
    return { error: "connection lost", connectionDrop: true };
  }
}

const openClients = new Set<Client>();

function closeClients(): void {
  for (const client of openClients) client.store.connect(null);
  openClients.clear();
}

class Client {
  #store = createPendingSendStore("restore");

  constructor(
    readonly host: Host,
    readonly accountId = ACCOUNT_ID,
  ) {
    openClients.add(this);
    this.connect();
  }

  get store(): StoreView {
    return this.#store;
  }

  connect(): void {
    this.#store.connect({
      accountId: this.accountId,
      server: () => ({ online: this.host.online, repeatSafe: this.host.online ? this.host.dropsRepeats : null }),
      send: (send) => this.host.receive(send),
    });
  }

  write(text: string, attachments: AttachmentView[] = []): void {
    this.#store.add(
      TARGET,
      { draft: { text, attachments, replyToMessageId: null }, text, retrySafe: this.host.dropsRepeats },
      { deliver: (send) => this.host.receive(send), online: () => this.host.online, onFailed: () => undefined },
    );
  }

  restart(): Client {
    this.#store.connect(null);
    return new Client(this.host, this.accountId);
  }

  setOnline(online: boolean): void {
    this.host.online = online;
    this.connect();
  }

  states(): string[] {
    return this.#store.list(TARGET).map((send) => `${send.text}:${send.held ? "held" : send.state}`);
  }

  id(text: string): string {
    const send = this.#store.list(TARGET).find((item) => item.text === text);
    assert.ok(send, `${text} is not in the outbox`);
    return send.clientMessageId;
  }
}

function announceSaved(clientMessageId: string): void {
  const key = `${SAVED_PREFIX}${clientMessageId}`;
  window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: saved.get(key) ?? null }));
}

const savedCount = () => [...saved.keys()].filter((key) => key.startsWith(SAVED_PREFIX)).length;

const cases: { name: string; run: () => Promise<void> }[] = [
  {
    name: "Messages written offline survive a restart and arrive once, in order",
    run: async () => {
      let client = new Client(new Host(true));
      for (const text of ["one", "two", "three"]) client.write(text);
      assert.deepEqual(client.states(), ["one:held", "two:held", "three:held"]);
      assert.equal(savedCount(), 3);
      client = client.restart();
      assert.deepEqual(client.states(), ["one:held", "two:held", "three:held"]);
      assert.equal(client.store.heldCount(SERVER_ID), 3);
      client.setOnline(true);
      await waitFor("three messages arrive", () => client.states().every((state) => state.endsWith(":sent")));
      assert.deepEqual(client.host.messages, ["one", "two", "three"]);
      assert.equal(savedCount(), 0);
      client = client.restart();
      client.setOnline(true);
      assert.deepEqual(client.states(), []);
      assert.equal(client.host.attempts, 3);
    },
  },
  {
    name: "A lost reply and a restart do not make a second message",
    run: async () => {
      let client = new Client(new Host(true));
      client.host.loseNextReply = true;
      client.setOnline(true);
      client.write("one");
      client.write("two");
      await waitFor("the first message waits", () => client.states()[0] === "one:held");
      client = client.restart();
      client.setOnline(true);
      await waitFor("both messages arrive", () => client.states().every((state) => state.endsWith(":sent")));
      assert.equal(client.host.attempts, 3);
      assert.deepEqual(client.host.messages, ["one", "two"]);
    },
  },
  {
    name: "A host without the message ID capability gets no repeat",
    run: async () => {
      let client = new Client(new Host(false));
      client.write("before");
      client.setOnline(true);
      await waitFor("a first attempt is sent", () => client.host.messages.length === 1);
      client.host.loseNextReply = true;
      client.write("lost");
      await waitFor("the lost message stops", () =>
        client.states().some((state) => /^lost:(held|failed)$/u.test(state)),
      );
      client = client.restart();
      client.setOnline(true);
      await waitFor("the question shows", () => client.states().includes("lost:failed"));
      client.store.retry(TARGET, client.id("lost"));
      assert.deepEqual(client.states(), ["lost:failed"]);
      assert.deepEqual(client.host.messages, ["before", "lost"]);
      assert.equal(client.store.remove(TARGET, client.id("lost"))?.text, "lost");
      assert.equal(savedCount(), 0);
    },
  },
  {
    name: "A quit in the middle of a send repeats it only when the host drops repeats",
    run: async () => {
      for (const dropsRepeats of [true, false]) {
        saved.clear();
        let client = new Client(new Host(dropsRepeats));
        client.setOnline(true);
        client.host.neverAnswers = true;
        client.write("one");
        assert.deepEqual(client.states(), ["one:sending"]);
        client.host.neverAnswers = false;
        client.host.online = false;
        client = client.restart();
        assert.deepEqual(client.states(), ["one:held"]);
        client.setOnline(true);
        const settled = dropsRepeats ? "one:sent" : "one:failed";
        await waitFor("the message settles", () => client.states().includes(settled));
        assert.equal(client.host.attempts, dropsRepeats ? 2 : 1);
        assert.deepEqual(client.host.messages, ["one"]);
      }
    },
  },
  {
    name: "A cancelled message and a message moved to the draft are not sent",
    run: async () => {
      const client = new Client(new Host(true));
      for (const text of ["keep", "cancel"]) client.write(text);
      client.store.remove(TARGET, client.id("cancel"));
      client.setOnline(true);
      await waitFor("one message arrives", () => client.states().includes("keep:sent"));
      client.setOnline(false);
      for (const text of ["draft one", "draft two"]) client.write(text);
      assert.deepEqual(
        client.store.takeMovable(SERVER_ID, () => true).map(({ draft }) => draft.text),
        ["draft one", "draft two"],
      );
      const restarted = client.restart();
      restarted.setOnline(true);
      assert.deepEqual(restarted.states(), []);
      assert.deepEqual(client.host.messages, ["keep"]);
    },
  },
  {
    name: "A message moved while a queued message is edited stays in the draft that comes back after the edit",
    run: async () => {
      for (const editingAgentId of [TARGET.agentId, null]) {
        saved.clear();
        const client = new Client(new Host(true));
        client.write("held");
        const drafts: DraftMap = {};
        let backup: DraftView | null = { text: "my draft", attachments: [], replyToMessageId: null };
        heldSendsMover(
          {
            pendingSends: client.store,
            editingAgentId: () => editingAgentId,
            editingServerId: () => (editingAgentId === null ? null : SERVER_ID),
            drafts: () => drafts,
            setDrafts: (change) => Object.assign(drafts, change(drafts)),
            channelDrafts: () => ({}),
            setChannelDrafts: () => assert.fail("An agent message went to a channel draft."),
            editingDraftBackup: () => backup,
            setEditingDraftBackup: (change) => {
              backup = change(backup);
            },
          },
          SERVER_ID,
        )?.();
        assert.deepEqual(client.states(), []);
        const moved = Object.values(drafts).map(({ text }) => text);
        if (editingAgentId === null) {
          assert.deepEqual(moved, ["held"]);
          assert.equal(backup?.text, "my draft");
        } else {
          assert.deepEqual(moved, []);
          assert.ok(backup?.text.startsWith("my draft") && backup.text.endsWith("held"), backup?.text);
        }
      }
    },
  },
  {
    name: "A message whose files do not fit in the draft stays in the outbox",
    run: async () => {
      const client = new Client(new Host(true));
      const files = (name: string, count: number) =>
        Array.from({ length: count }, (_, index) => ({ id: `${name}-${index}` }));
      client.write("first", files("first", INPUT_LIMITS.messageAttachments - 1));
      client.write("too many", files("too-many", 2));
      const drafts: DraftMap = {};
      heldSendsMover(
        {
          pendingSends: client.store,
          editingAgentId: () => null,
          editingServerId: () => null,
          drafts: () => drafts,
          setDrafts: (change) => Object.assign(drafts, change(drafts)),
          channelDrafts: () => ({}),
          setChannelDrafts: () => assert.fail("An agent message went to a channel draft."),
          editingDraftBackup: () => null,
          setEditingDraftBackup: () => assert.fail("No message is edited."),
        },
        SERVER_ID,
      )?.();
      assert.deepEqual(client.states(), ["too many:held"]);
      assert.deepEqual(
        Object.values(drafts).map(({ text, attachments }) => [text, attachments.length]),
        [["first", INPUT_LIMITS.messageAttachments - 1]],
      );
    },
  },
  {
    name: "A message that the host can have is not moved to the draft",
    run: async () => {
      let client = new Client(new Host(true));
      client.host.loseNextReply = true;
      client.setOnline(true);
      client.write("tried");
      client.write("new");
      await waitFor("the first message waits", () => client.states()[0] === "tried:held");
      client = client.restart();
      assert.equal(client.store.heldCount(SERVER_ID), 2);
      assert.equal(client.store.movableCount(SERVER_ID), 1);
      assert.deepEqual(
        client.store.takeMovable(SERVER_ID, () => true).map(({ draft }) => draft.text),
        ["new"],
      );
      assert.equal(client.store.movableCount(SERVER_ID), 0);
      client.setOnline(true);
      await waitFor("the tried message settles", () => client.states().includes("tried:sent"));
      assert.deepEqual(client.host.messages, ["tried"]);
    },
  },
  {
    name: "A message that another window finished does not stay in this window",
    run: async () => {
      const client = new Client(new Host(true));
      for (const text of ["finished", "waiting"]) client.write(text);
      const key = `${SAVED_PREFIX}${client.id("finished")}`;
      saved.delete(key);
      window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: null }));
      assert.deepEqual(client.states(), ["waiting:held"]);
      client.setOnline(true);
      await waitFor("the other message arrives", () => client.states().includes("waiting:sent"));
      assert.deepEqual(client.host.messages, ["waiting"]);
    },
  },
  {
    name: "A refusal in one tab stops the message in the other tab until the user sends it again",
    run: async () => {
      for (const announced of [true, false]) {
        saved.clear();
        const first = new Client(new Host(true));
        first.write("refused");
        const second = new Client(new Host(true));
        assert.deepEqual(second.states(), ["refused:held"]);
        first.host.refuses = true;
        first.setOnline(true);
        await waitFor("the first tab shows the refusal", () => first.states()[0] === "refused:failed");
        if (announced) {
          announceSaved(second.id("refused"));
          assert.deepEqual(second.states(), ["refused:failed"]);
        }
        second.setOnline(true);
        assert.deepEqual(second.states(), ["refused:failed"]);
        assert.equal(second.host.attempts, 0);
        second.store.retry(TARGET, second.id("refused"));
        await waitFor("the message arrives", () => second.states()[0] === "refused:sent");
        assert.deepEqual(second.host.messages, ["refused"]);
        announceSaved(first.id("refused"));
        assert.deepEqual(first.states(), []);
        assert.equal(first.host.attempts, 1);
        closeClients();
      }
    },
  },
  {
    name: "A retry in one tab makes the refused message wait again in the other tab",
    run: async () => {
      const first = new Client(new Host(true));
      first.write("again");
      const second = new Client(new Host(true));
      first.host.refuses = true;
      first.setOnline(true);
      await waitFor("the first tab shows the refusal", () => first.states()[0] === "again:failed");
      announceSaved(second.id("again"));
      assert.deepEqual(second.states(), ["again:failed"]);
      first.setOnline(false);
      clockShiftMs = 1_000;
      first.store.retry(TARGET, first.id("again"));
      announceSaved(second.id("again"));
      assert.deepEqual(second.states(), ["again:held"]);
      second.setOnline(true);
      await waitFor("the message arrives", () => second.states()[0] === "again:sent");
      assert.deepEqual(second.host.messages, ["again"]);
    },
  },
  {
    name: "A lost connection in one tab does not replace the refusal that another tab saved",
    run: async () => {
      const first = new Client(new Host(true));
      first.write("kept");
      const second = new Client(new Host(true));
      let loseConnection: (result: SendResult) => void = () => assert.fail("The second tab did not send.");
      const connectSecond = (online: boolean) =>
        second.store.connect({
          accountId: ACCOUNT_ID,
          server: () => ({ online, repeatSafe: online ? true : null }),
          send: () =>
            new Promise((answer) => {
              loseConnection = answer;
            }),
        });
      connectSecond(true);
      assert.equal(second.store.list(TARGET)[0]?.state, "sending");
      first.host.refuses = true;
      first.setOnline(true);
      await waitFor("the first tab shows the refusal", () => first.states()[0] === "kept:failed");
      connectSecond(false);
      loseConnection({ error: "connection lost", connectionDrop: true });
      await waitFor("the second tab settles", () => second.store.list(TARGET)[0]?.state !== "sending");
      assert.deepEqual(second.states(), ["kept:failed"]);
      const restarted = new Client(new Host(true));
      restarted.setOnline(true);
      assert.deepEqual(restarted.states(), ["kept:failed"]);
      assert.equal(restarted.host.attempts, 0);
    },
  },
  {
    name: "A failure in one tab does not bring back a message that another tab finished",
    run: async () => {
      const failures: SendResult[] = [
        { error: "timed out" },
        { error: "no answer", unconfirmed: true },
        { error: "connection lost", connectionDrop: true },
      ];
      for (const failure of failures) {
        const first = new Client(new Host(true));
        for (const text of ["finished", "next"]) first.write(text);
        const second = new Client(new Host(true));
        const answers: ((result: SendResult) => void)[] = [];
        second.store.connect({
          accountId: ACCOUNT_ID,
          server: () => ({ online: true, repeatSafe: true }),
          send: () => new Promise((answer) => answers.push(answer)),
        });
        assert.equal(second.store.list(TARGET)[0]?.state, "sending");
        first.setOnline(true);
        await waitFor("the first tab delivers both", () => first.host.messages.length === 2);
        announceSaved(second.id("finished"));
        announceSaved(second.id("next"));
        answers[0]?.(failure);
        await waitFor("the second tab settles", () => second.store.list(TARGET)[0]?.state !== "sending");
        assert.deepEqual(second.states(), []);
        assert.equal(savedCount(), 0);
        closeClients();
      }
    },
  },
  {
    name: "A closed chat window does not bring back a message that the sign-out deleted",
    run: async () => {
      const chatWindow = createPendingSendStore("window");
      const host = new Host(true);
      const send = (outgoing: OutgoingSend) => host.receive(outgoing);
      chatWindow.connect({ accountId: ACCOUNT_ID, server: () => ({ online: false, repeatSafe: null }), send });
      chatWindow.add(
        TARGET,
        { draft: { text: "kept", attachments: [], replyToMessageId: null }, text: "kept", retrySafe: true },
        { deliver: send, online: () => false, onFailed: () => undefined },
      );
      assert.equal(savedCount(), 1);
      window.dispatchEvent(new Event("pagehide"));
      assert.equal(savedCount(), 1);
      saved.clear();
      window.dispatchEvent(new Event("pagehide"));
      assert.equal(savedCount(), 0);
      chatWindow.connect(null);
    },
  },
  {
    name: "A tab without the connection does not stop a message that the tab with the connection sends",
    run: async () => {
      const connected = new Client(new Host(true));
      connected.setOnline(true);
      connected.host.loseNextReply = true;
      connected.write("in flight");
      const other = createPendingSendStore("restore");
      other.connect({
        accountId: ACCOUNT_ID,
        server: () => pendingSendServer({ state: "online", compatibility: { capabilities: [] } }, false),
        send: () => assert.fail("The tab without the connection sent."),
      });
      assert.equal(other.list(TARGET)[0]?.state, "waiting");
      await waitFor("the connection is lost", () => connected.states()[0] === "in flight:held");
      connected.setOnline(true);
      await waitFor("the message arrives", () => connected.states()[0] === "in flight:sent");
      assert.deepEqual(connected.host.messages, ["in flight"]);
      other.connect(null);
    },
  },
  {
    name: "A message older than 24 hours waits for an answer",
    run: async () => {
      let client = new Client(new Host(true));
      client.write("old");
      clockShiftMs = 25 * HOUR_MS;
      client.write("new");
      client = client.restart();
      client.setOnline(true);
      assert.deepEqual(client.states(), ["old:expired", "new:held"]);
      assert.equal(client.host.attempts, 0);
      client.store.retry(TARGET, client.id("old"));
      await waitFor("both messages arrive", () => client.host.messages.length === 2);
      assert.deepEqual(client.host.messages, ["old", "new"]);
    },
  },
  {
    name: "A server removal and a different account delete the messages",
    run: async () => {
      const client = new Client(new Host(true));
      client.write("removed server");
      client.store.forgetServer(SERVER_ID);
      assert.equal(savedCount(), 0);
      client.write("other account");
      assert.equal(savedCount(), 1);
      client.store.connect(null);
      const other = new Client(client.host, "account-other");
      other.setOnline(true);
      assert.deepEqual(other.states(), []);
      assert.equal(savedCount(), 0);
      assert.equal(client.host.attempts, 0);
    },
  },
  {
    name: "A server that was removed while the app was closed loses its messages",
    run: async () => {
      let client = new Client(new Host(true));
      client.write("still joined");
      client = client.restart();
      client.store.keepServers("account-other", []);
      client.store.keepServers(ACCOUNT_ID, [SERVER_ID, "other-server"]);
      assert.deepEqual(client.states(), ["still joined:held"]);
      assert.equal(savedCount(), 1);
      client.store.keepServers(ACCOUNT_ID, ["other-server"]);
      assert.deepEqual(client.states(), []);
      assert.equal(savedCount(), 0);
      client.store.keepServers(ACCOUNT_ID, [SERVER_ID]);
      client.write("last server");
      assert.equal(savedCount(), 1);
      client.store.keepServers(ACCOUNT_ID, []);
      assert.deepEqual(client.states(), []);
      assert.equal(savedCount(), 0);
      client.store.keepServers(ACCOUNT_ID, [SERVER_ID]);
      client.write("joined again");
      assert.equal(savedCount(), 1);
      client.store.connect(null);
      client.store.keepServers(ACCOUNT_ID, ["other-server"]);
      assert.equal(savedCount(), 0);
      client.connect();
      client.setOnline(true);
      assert.deepEqual(client.states(), []);
      assert.equal(client.host.attempts, 0);
    },
  },
  {
    name: "The first message of a new channel thread makes the thread after an offline start and a restart",
    run: async () => {
      const threadId = channelDraftId("channel-e2e");
      const target = { agentId: threadId, serverId: SERVER_ID };
      const threads = new Map<string, string>();
      const received: string[] = [];
      let loseReply = true;
      const commands: ChannelCommands = {
        channelThreadCommand: async (command) => {
          assert.equal(command.type, "create");
          assert.equal(command.channelId, "channel-e2e");
          if (!threads.has(command.threadId)) threads.set(command.threadId, command.title);
          if (!loseReply) return;
          loseReply = false;
          throw new Error("The host refused the first try.");
        },
        channelCommand: async (command) => {
          assert.ok(threads.has(command.channelId), "The thread does not exist.");
          received.push(command.text);
        },
      };
      const connect = (store: StoreView, online: boolean) =>
        store.connect({
          accountId: ACCOUNT_ID,
          server: () => ({ online, repeatSafe: online ? true : null }),
          send: (send) => deliverPendingChannelSend(commands, send),
        });
      const written = createPendingSendStore("restore");
      connect(written, false);
      for (const text of ["Plan the launch", "Add a date"])
        written.add(
          target,
          { draft: { text, attachments: [], replyToMessageId: null }, text, retrySafe: true, channel: true },
          { deliver: () => assert.fail("The closed window sent."), online: () => false, onFailed: () => undefined },
        );
      written.connect(null);
      const restarted = createPendingSendStore("restore");
      connect(restarted, true);
      await waitFor("the first try fails", () => restarted.list(target)[0]?.state === "failed");
      assert.deepEqual(received, []);
      restarted.retry(target, restarted.list(target)[0]?.clientMessageId ?? "");
      await waitFor("both messages arrive", () => received.length === 2 && restarted.list(target).length === 0);
      assert.deepEqual(received, ["Plan the launch", "Add a date"]);
      assert.deepEqual([...threads], [[threadId, "Plan the launch"]]);
      assert.notEqual(channelDraftId("channel-e2e"), threadId);
    },
  },
  {
    name: "A server removed while the app was closed takes its first-morning task with it",
    run: async () => {
      const record = { accountId: ACCOUNT_ID, agentId: "agent-e2e", group: "treatment", stage: "waiting" };
      const startedAt = new Date().toISOString();
      saveFirstMorning({ ...record, startedAt, serverId: SERVER_ID });
      keepFirstMorningServers(ACCOUNT_ID, [SERVER_ID]);
      keepFirstMorningServers("other-account", []);
      assert.equal(firstMorningRecord()?.serverId, SERVER_ID);
      keepFirstMorningServers(ACCOUNT_ID, ["other-server"]);
      assert.equal(firstMorningRecord(), undefined);
      assert.equal(localStorage.getItem("openbot:first-morning"), null);
      saveFirstMorning({ ...record, startedAt, serverId: "local" });
      keepFirstMorningServers(ACCOUNT_ID, []);
      assert.equal(firstMorningRecord()?.serverId, "local");
    },
  },
  {
    name: "The attachment of a message is held until the message is sent or removed",
    run: async () => {
      const host = new Host(true);
      const client = new Client(host, "account-attachments");
      client.write("Read the plan", [{ id: "draft-sent" }]);
      client.write("Read the notes", [{ id: "draft-removed" }]);
      assert.equal(client.store.holdsDraft("draft-sent"), true);
      assert.equal(client.store.holdsDraft("draft-removed"), true);
      assert.equal(client.store.holdsDraft("draft-other"), false);
      client.store.remove(TARGET, client.store.list(TARGET)[1]?.clientMessageId ?? "");
      assert.equal(client.store.holdsDraft("draft-removed"), false);
      host.online = true;
      client.connect();
      await waitFor("the message arrives", () => host.messages.length === 1);
      await waitFor("the attachment is free", () => !client.store.holdsDraft("draft-sent"));
    },
  },
  {
    name: "The first-morning task is the request that got the reply, not the greeting before it",
    run: async () => {
      const you = (body: string) => ({ author: "you", body });
      const agent = (body: string) => ({ author: "agent", body });
      const answer = agent("Here are the three most important mails of today, with a short note for each one.");
      const found = (messages: ReturnType<typeof you>[], setupTask?: string) =>
        firstMorningTask({ messages, setupTask, ignored: ["Say hello to me"], isOwnSender: () => true });
      const request = "Summarize my unread mail from customers every day";
      assert.deepEqual(
        found([you("Hello there, how are you"), agent("What can I do for you?"), you(request), answer]),
        { task: `Hello there, how are you\n\n${request}`, title: request },
      );
      assert.deepEqual(found([you("Hi"), agent("Hi! What do you need?"), you(request), answer, you("Now do more")]), {
        task: request,
        title: request,
      });
      assert.deepEqual(found([you(request), agent("Which mailbox?"), you("Work"), answer]), {
        task: `${request}\n\nWork`,
        title: request,
      });
      assert.deepEqual(found([you("Say hello to me"), answer]), undefined);
      assert.deepEqual(found([you(`${request}\n\nUse my mailbox.`), answer], request), {
        task: request,
        title: request,
      });
      const short = "Draft invoices";
      const starter = you(`${short}\n\nAsk me the two or three things you need to know. Then show me a first result.`);
      const details = "For the three customers of this week";
      assert.equal(found([starter, answer], short), undefined);
      assert.deepEqual(found([starter, agent("For which customers?"), you(details), answer], short), {
        task: `${short}\n\n${details}`,
        title: details,
      });
      assert.deepEqual(found([starter, answer, you(request), answer], short), { task: request, title: request });
      assert.equal(found([you(request)]), undefined);
    },
  },
  {
    name: "Phone: the same rules for a restart, a cancel and an old message",
    run: async () => {
      const host = new Host(true);
      let file: string | null = null;
      let ids = 0;
      const target: MobileTarget = { kind: "agent", serverId: SERVER_ID, agentId: TARGET.agentId };
      const open = async () => {
        const store = new OutboxStore({
          storage: {
            load: async () => (file === null ? null : decodePersistedOutbox(JSON.parse(file))),
            save: async (outbox: SavedOutbox) => {
              file = JSON.stringify(outbox);
            },
            keepUnreadable: async () => undefined,
            writeFiles: async () => [],
            readFile: async () => "",
            fileUri: () => "",
            removeFiles: async () => undefined,
          },
          deliver: async (
            message: OutgoingSend,
            { beforeStore }: { beforeStore(repeatSafe: boolean): Promise<void> },
          ) => {
            await beforeStore(host.dropsRepeats);
            const result = await host.receive(message);
            if ("error" in result) throw new Error(result.error);
            return result;
          },
          describeError: String,
          randomId: () => `phone-${++ids}`,
        });
        await store.load();
        return store;
      };
      const states = (store: MobileStoreView) =>
        store.snapshot().messages.map((message) => `${message.text}:${message.expired ? "expired" : message.state}`);
      let phone = await open();
      const old = phone.add(target, { text: "old", replyToMessageId: null, files: [] });
      const cancelled = phone.add(target, { text: "cancel", replyToMessageId: null, files: [] });
      await phone.cancel(cancelled.clientMessageId);
      clockShiftMs = 25 * HOUR_MS;
      phone.add(target, { text: "new", replyToMessageId: null, files: [] });
      await waitFor("the outbox is saved", () => file?.includes('"new"') === true);
      phone = await open();
      host.online = true;
      phone.setOnline(new Set([SERVER_ID]));
      await waitFor("the old message asks", () => states(phone).includes("old:expired"));
      assert.deepEqual(states(phone), ["old:expired", "new:waiting"]);
      assert.equal(host.attempts, 0);
      phone.setOnline(new Set());
      phone.setOnline(new Set([SERVER_ID]));
      assert.equal(states(phone)[0], "old:expired");
      phone.retry(old.clientMessageId);
      await waitFor("both messages arrive", () => host.messages.length === 2);
      assert.deepEqual(host.messages, ["old", "new"]);
      assert.equal(host.attempts, 2);
    },
  },
  {
    name: "Phone: a message or a queue edit with more than 10 files stays out of the data that a released app reads",
    run: async () => {
      phoneFiles.clear();
      phoneSecrets.clear();
      const message = (id: string, count: number, minute: number) => ({
        clientMessageId: id,
        target: { kind: "agent", serverId: SERVER_ID, agentId: TARGET.agentId },
        text: id,
        replyToMessageId: null,
        files: Array.from({ length: count }, (_, index) => ({
          id: `mobile-draft-attachment-${index + 1}`,
          name: `${index}.pdf`,
          mimeType: "application/pdf",
          size: 1,
          fileName: `${index}.pdf`,
        })),
        createdAt: new Date(Date.UTC(2026, 11, 28, 8, minute)).toISOString(),
        firstAttemptAt: null,
        repeatSafe: true,
        state: "waiting",
        messageId: null,
        error: null,
        returned: false,
        stopped: false,
      });
      const outbox = createOutboxFiles("account");
      assert.ok(outbox);
      const ids = async () => (await outbox.load())?.messages.map(({ clientMessageId }) => clientMessageId);
      const messages = [message("first", 10, 0), message("large", 50, 1), message("last", 0, 2)];
      await outbox.save({ version: 1, messages });
      const released = JSON.parse(phoneFile("phone/outbox/account/messages.json"));
      assert.deepEqual(
        released.messages.map((item: { files: unknown[] }) => item.files.length),
        [10, 0],
        "The released app reads only messages that it accepts.",
      );
      assert.deepEqual(await ids(), ["first", "large", "last"]);
      phoneFiles.set("phone/outbox/account/messages.json", JSON.stringify({ version: 1, messages: [] }));
      assert.deepEqual(await ids(), ["large"], "The large message is still there after the released app ran.");
      await outbox.save({ version: 1, messages: [] });
      assert.deepEqual(await ids(), []);

      const attachments = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          id: `file-${index}`,
          name: `${index}.pdf`,
          size: 1,
          kind: "file",
          mimeType: "application/pdf",
          previewKind: "pdf",
          previewUrl: null,
        }));
      const edit = (count: number) => ({
        editId: "edit",
        initialized: true,
        delivery: {
          id: "delivery",
          messageId: "message",
          recipientAgentId: TARGET.agentId,
          sender: { kind: "user" },
          text: "Read these.",
          attachments: attachments(count),
          replyToMessageId: null,
          status: "queued",
          position: 1,
          turnId: null,
          error: null,
          createdAt: "2026-12-28T08:00:00.000Z",
        },
        text: "Read these files.",
        keepAttachmentIds: attachments(count).map(({ id }) => id),
        addedAttachments: [],
      });
      await saveQueueEdit("queue-edit", edit(10));
      assert.ok(phoneSecrets.get("queue-edit"));
      await saveQueueEdit("queue-edit", edit(50));
      assert.equal(phoneSecrets.get("queue-edit"), "", "The released app finds no edit that it cannot read.");
      assert.equal((await readQueueEditAsync("queue-edit"))?.keepAttachmentIds.length, 50);
      await saveQueueEdit("queue-edit", edit(3));
      assert.equal((await readQueueEditAsync("queue-edit"))?.keepAttachmentIds.length, 3);
      await deleteQueueEdit("queue-edit");
      assert.equal(phoneSecrets.size, 0);
    },
  },
];

const logger = createOpenBotLogger(NAME);
const results: { name: string; passed: boolean; error?: string }[] = [];
for (const { name, run } of cases) {
  saved.clear();
  clockShiftMs = 0;
  try {
    await run();
    results.push({ name, passed: true });
    logger.info(`PASS ${name}`);
  } catch (error) {
    results.push({ name, passed: false, error: String(error) });
    logger.error(`FAIL ${name}`, error instanceof Error ? { error: error.message } : undefined);
  }
  closeClients();
}
await mkdir(OUT, { recursive: true });
await writeFile(join(OUT, "report.json"), `${JSON.stringify({ results }, null, 2)}\n`);
process.exit(results.every(({ passed }) => passed) ? 0 : 1);
