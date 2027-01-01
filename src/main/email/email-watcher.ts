import type { EmailDomainRule, EmailErrorCode, EmailRule } from "@openbot/contracts/ipc";
import { emailDomainCovers } from "@openbot/contracts/ipc";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Exit, Result, Scope } from "effect";
import type { FetchMessageObject, ImapFlow, MailboxObject } from "imapflow";
import { refsByFolder } from "./email-apply";
import { emailError } from "./email-errors";
import { closeImap, connectImap, failureContext, type ImapSession, imapSession, type MailAccess } from "./email-imap";
import { messageTime, person } from "./email-list";
import type { EmailError } from "./email-operations";
import type { EmailAutoSubmitted } from "./email-send";
import { hasAttachments } from "./email-structure";
import { messageIds, parseHeaderBlock } from "./email-text";
import type { EmailThrottle } from "./email-throttle";

const logger = createOpenBotLogger("email");
const INBOX = "INBOX";
const FIRST_BACKOFF_MS = 30_000;
const LAST_BACKOFF_MS = 5 * 60_000;
const POLL_MS = 2 * 60_000;
const SETTLE_MS = 1_000;
const FIRST_PASS_MESSAGES = 100;
const ARRIVAL_WINDOW_MS = 24 * 60 * 60_000;
const MISSING_WINDOW_MS = 10 * 60_000;
const MISSING_LIMIT = 100;

export interface EmailArrival {
  accountId: string;
  folderPath: string;
  uid: number | null;
  messageId: string | null;
  from: { name: string; address: string };
  subject: string;
  at: string;
  files: boolean;
  automatic: EmailAutoSubmitted | null;
  labels?: string[];
}

export interface EmailWatcherOptions {
  rules: (accountId: string) => readonly EmailRule[];
  domainRules: (accountId: string) => readonly EmailDomainRule[];
  onMail: (accountId: string) => void;
  wantsArrivals: (accountId: string) => boolean;
  onArrived: (arrivals: readonly EmailArrival[]) => void;
  onState: (accountId: string, error: EmailErrorCode | null) => void;
  throttle: EmailThrottle;
}

interface Signals {
  pending: boolean;
  arrived: boolean;
  closed: boolean;
  wake: (() => void) | null;
}

function listen(client: ImapFlow): Signals {
  const signals: Signals = { pending: false, arrived: false, closed: false, wake: null };
  const wake = () => {
    const resume = signals.wake;
    signals.wake = null;
    resume?.();
  };
  const changed = () => {
    signals.pending = true;
    wake();
  };
  client.on("exists", () => {
    signals.arrived = true;
    changed();
  });
  client.on("expunge", changed);
  client.on("flags", changed);
  client.on("close", () => {
    signals.closed = true;
    wake();
  });
  return signals;
}

function nextSignal(signals: Signals): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    if (signals.pending || signals.closed) {
      resume(Effect.void);
      return;
    }
    signals.wake = () => resume(Effect.void);
    return Effect.sync(() => {
      signals.wake = null;
    });
  });
}

interface SenderRules {
  exact: readonly EmailRule[];
  domains: readonly EmailDomainRule[];
}

function senderMatches(rules: SenderRules) {
  const byAddress = new Map(rules.exact.map((rule) => [rule.address.toLowerCase(), rule.folderPath]));
  const longestFirst = [...rules.domains].sort((left, right) => right.domain.length - left.domain.length);
  return (address: string | undefined) => {
    if (!address) return undefined;
    const lower = address.toLowerCase();
    return byAddress.get(lower) ?? longestFirst.find((rule) => emailDomainCovers(rule.domain, lower))?.folderPath;
  };
}

function rulesFor(options: EmailWatcherOptions, accountId: string): SenderRules {
  return { exact: options.rules(accountId), domains: options.domainRules(accountId) };
}

interface SeenInbox {
  validity: string;
  uid: number;
  missing: ReadonlyMap<number, number>;
}

const NONE_MISSING: SeenInbox["missing"] = new Map();

function stillMissing(
  asked: readonly number[],
  received: ReadonlySet<number>,
  before: SeenInbox["missing"],
  now: number,
): SeenInbox["missing"] {
  const missing = new Map<number, number>();
  let added = 0;
  let dropped = 0;
  for (const uid of asked) {
    if (received.has(uid)) continue;
    const missedAt = before.get(uid) ?? now;
    if (now - missedAt > MISSING_WINDOW_MS || missing.size >= MISSING_LIMIT) {
      dropped += 1;
      continue;
    }
    missing.set(uid, missedAt);
    if (!before.has(uid)) added += 1;
  }
  if (added > 0)
    logger.warn("The mail server did not return a new email yet, and OpenBot asks again.", { count: added });
  if (dropped > 0)
    logger.warn("The mail server did not return a new email, and OpenBot stops asking.", { count: dropped });
  return missing;
}

function newUids(found: readonly number[], afterUid: number): number[] {
  const fresh = found.filter((uid) => uid > afterUid).sort((left, right) => right - left);
  return afterUid > 0 ? fresh : fresh.slice(0, FIRST_PASS_MESSAGES);
}

function batches(uids: readonly number[]): number[][] {
  const result: number[][] = [];
  for (let start = 0; start < uids.length; start += FIRST_PASS_MESSAGES)
    result.push(uids.slice(start, start + FIRST_PASS_MESSAGES));
  return result;
}

interface InboxPass {
  accountId: string;
  rules: SenderRules;
  arrivals: boolean;
}

function automaticOf(message: FetchMessageObject): EmailAutoSubmitted | null {
  const headers = parseHeaderBlock(message.headers);
  const submitted = (headers.get("auto-submitted") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  const precedence = (headers.get("precedence") ?? "").trim().toLowerCase();
  if (submitted === "auto-replied" || precedence === "auto_reply") return "auto-replied";
  return submitted && submitted !== "no" ? "auto-generated" : null;
}

function arrivalOf(
  accountId: string,
  message: FetchMessageObject,
  folderPath: string,
  uid: number | null,
): EmailArrival {
  const sender = person(message.envelope?.from?.[0] ?? message.envelope?.sender?.[0]);
  return {
    accountId,
    folderPath,
    uid,
    messageId: messageIds(message.envelope?.messageId)[0] ?? null,
    from: sender,
    subject: message.envelope?.subject ?? "",
    at: new Date(messageTime(message) || Date.now()).toISOString(),
    files: hasAttachments(message.bodyStructure),
    automatic: automaticOf(message),
    ...(message.labels ? { labels: [...message.labels].filter((label) => !label.startsWith("\\")) } : {}),
  };
}

function recent(message: FetchMessageObject, now: number): boolean {
  const received = message.internalDate ? new Date(message.internalDate).getTime() : now;
  return Number.isFinite(received) && now - received <= ARRIVAL_WINDOW_MS;
}

const lastUid = Effect.fn("EmailWatcher.lastUid")(function* (session: ImapSession, mailbox: MailboxObject) {
  if (mailbox.uidNext) return mailbox.uidNext - 1;
  if (mailbox.exists === 0) return 0;
  const last = yield* session.call((client) => client.fetchOne("*", { uid: true }));
  const uid = last ? last.uid : 0;
  if (uid) return uid;
  logger.warn("The mail server did not give the position of the last email, and OpenBot tries again.");
  return yield* Effect.fail<EmailError>(emailError("server"));
});

const applyRules = Effect.fn("EmailWatcher.applyRules")(function* (
  session: ImapSession,
  pass: InboxPass,
  seen: SeenInbox | null,
) {
  const { rules } = pass;
  const found: EmailArrival[] = [];
  const reached = yield* session.withMailbox(INBOX, (mailbox) =>
    Effect.gen(function* () {
      const validity = String(mailbox.uidValidity);
      const known = seen?.validity === validity;
      const afterUid = known ? seen.uid : 0;
      const missing = known ? seen.missing : NONE_MISSING;
      const empty = rules.exact.length === 0 && rules.domains.length === 0;
      const reports = pass.arrivals && known;
      if (empty && afterUid === 0 && !reports)
        return { validity, uid: yield* lastUid(session, mailbox), missing: NONE_MISSING } satisfies SeenInbox;
      const baseline = known ? 0 : yield* lastUid(session, mailbox);
      const searched = yield* session.call((client) =>
        client.search(afterUid > 0 ? { uid: [...missing.keys(), `${afterUid + 1}:*`].join(",") } : { all: true }, {
          uid: true,
        }),
      );
      const uids = newUids(searched || [], afterUid);
      const wanted = [...uids, ...(searched || []).filter((uid) => missing.has(uid))];
      const reached: SeenInbox = {
        validity,
        uid: Math.max(afterUid, uids[0] ?? 0, baseline),
        missing: searched ? NONE_MISSING : missing,
      };
      const destinationOf = senderMatches(rules);
      if (wanted.length === 0 || (empty && !reports)) return reached;
      const now = Date.now();
      const received = new Set<number>();
      for (const batch of batches(wanted)) {
        const fetched = yield* session.call((client) =>
          client.fetchAll(
            batch,
            reports
              ? {
                  uid: true,
                  envelope: true,
                  bodyStructure: true,
                  internalDate: true,
                  labels: true,
                  headers: ["auto-submitted", "precedence"],
                }
              : { uid: true, envelope: true },
            { uid: true },
          ),
        );
        for (const message of fetched) received.add(message.uid);
        const moves = fetched.flatMap((message) => {
          const destination = destinationOf(message.envelope?.from?.[0]?.address);
          return destination && destination !== INBOX ? [{ folderPath: destination, uid: message.uid }] : [];
        });
        const movedTo = new Map<number, string>();
        const newUid = new Map<number, number>();
        for (const [destination, moved] of refsByFolder(moves)) {
          const result = yield* session
            .call((client) => client.messageMove(moved, destination, { uid: true }))
            .pipe(Effect.catch(() => Effect.succeed(false as const)));
          if (!result) continue;
          for (const uid of moved) movedTo.set(uid, destination);
          if (result.uidMap) for (const [from, to] of result.uidMap) newUid.set(from, to);
        }
        if (!reports) continue;
        for (const message of fetched) {
          if (!recent(message, now)) continue;
          const destination = movedTo.get(message.uid);
          found.push(
            destination
              ? arrivalOf(pass.accountId, message, destination, newUid.get(message.uid) ?? null)
              : arrivalOf(pass.accountId, message, INBOX, message.uid),
          );
        }
      }
      return known ? { ...reached, missing: stillMissing(wanted, received, missing, now) } : reached;
    }),
  );
  return { reached, arrivals: found.sort((left, right) => left.at.localeCompare(right.at)) };
});

const watchConnection = Effect.fn("EmailWatcher.connection")(function* (
  access: MailAccess,
  options: EmailWatcherOptions,
  inbox: { seen: SeenInbox | null },
) {
  const accountId = access.account.id;
  return yield* Effect.acquireUseRelease(
    connectImap(access, true, options.throttle),
    (client) =>
      Effect.gen(function* () {
        const session = imapSession(client, failureContext(access.account, options.throttle));
        const signals = listen(client);
        options.onState(accountId, null);
        const pass = (): InboxPass => ({
          accountId,
          rules: rulesFor(options, accountId),
          arrivals: options.wantsArrivals(accountId),
        });
        const check = Effect.fn("EmailWatcher.check")(function* () {
          const result = yield* applyRules(session, pass(), inbox.seen);
          inbox.seen = result.reached;
          if (result.arrivals.length > 0) options.onArrived(result.arrivals);
        });
        yield* check();
        while (!signals.closed) {
          const woke = yield* Effect.raceFirst(
            Effect.as(nextSignal(signals), true),
            Effect.as(Effect.sleep(POLL_MS), false),
          );
          if (signals.closed) break;
          if (!woke) {
            yield* session.call((current) => current.noop());
            const before = inbox.seen;
            yield* check();
            const recovered = (inbox.seen?.missing.size ?? 0) < (before?.missing.size ?? 0);
            if (recovered || inbox.seen?.uid !== before?.uid) options.onMail(accountId);
            continue;
          }
          yield* Effect.sleep(SETTLE_MS);
          if (signals.closed) break;
          const arrived = signals.arrived;
          signals.pending = false;
          signals.arrived = false;
          if (arrived) yield* check();
          options.onMail(accountId);
        }
        return yield* Effect.fail<EmailError>(emailError("network"));
      }),
    (client) => closeImap(client),
  );
});

function watchAccount(
  access: MailAccess,
  options: EmailWatcherOptions,
  inbox: { seen: SeenInbox | null },
): Effect.Effect<never> {
  return Effect.suspend(() => {
    let backoff = FIRST_BACKOFF_MS;
    return Effect.forever(
      Effect.gen(function* () {
        const started = Date.now();
        const result = yield* Effect.result(watchConnection(access, options, inbox));
        if (Result.isFailure(result)) options.onState(access.account.id, result.failure.code);
        if (Date.now() - started > LAST_BACKOFF_MS) backoff = FIRST_BACKOFF_MS;
        yield* Effect.sleep(Math.max(backoff, options.throttle.remaining(access.account.id)));
        backoff = Math.min(backoff * 2, LAST_BACKOFF_MS);
      }),
    );
  });
}

export class EmailWatcher {
  readonly #options: EmailWatcherOptions;
  readonly #inboxes = new Map<string, { seen: SeenInbox | null }>();
  #scope: Scope.Closeable | null = null;

  constructor(options: EmailWatcherOptions) {
    this.#options = options;
  }

  restart(accesses: readonly MailAccess[]): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      yield* this.stop();
      const scope = Scope.makeUnsafe();
      this.#scope = scope;
      const inboxes = this.#inboxes;
      for (const accountId of inboxes.keys())
        if (!accesses.some((access) => access.account.id === accountId)) inboxes.delete(accountId);
      for (const access of accesses) {
        const inbox = inboxes.get(access.account.id) ?? { seen: null };
        inboxes.set(access.account.id, inbox);
        yield* Effect.forkIn(watchAccount(access, this.#options, inbox), scope);
      }
    });
  }

  stop(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const scope = this.#scope;
      this.#scope = null;
      return scope ? Scope.close(scope, Exit.void) : Effect.void;
    });
  }
}
