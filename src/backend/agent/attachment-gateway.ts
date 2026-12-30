import { constants } from "node:fs";
import { basename, isAbsolute, resolve } from "node:path";
import { sortConversationMessages } from "@openbot/contracts/conversation-order";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  type AgentEvent,
  type AgentSummary,
  type AttachmentSummary,
  type ConversationMessage,
  type ConversationSnapshot,
  type ImageGenerationInfo,
  type VideoGenerationInfo,
  workspaceAccessEnforced,
} from "@openbot/contracts/ipc";
import { Deferred, Effect, Result } from "effect";
import { addedFolderRealPaths } from "../added-folder-state";
import {
  type AttachmentOperationError,
  attachmentCall,
  attachmentFailure,
  attachmentResult,
  attachmentSync,
} from "../attachment-effects";
import { cloneConversationSnapshot } from "../database/conversation-writer";
import { fsPromisesWithoutAsarArchives } from "../fs-without-asar-archives";
import type { GeneratedAttachmentSource, MailboxStore } from "../mailbox-store";
import {
  isWithin,
  isWrittenWithin,
  realRoots,
  rebaseLegacyWorkspacePath,
  sharedPathFromInput,
  workspacePathFromInput,
} from "../workspace-paths";
import type { ConversationRuntime } from "./conversation-runtime";
import { type AgentLibraryFolders, placeInLibraryFolder } from "./library-folder-tools";
import { type OpenBotToolResponse, openBotToolResult } from "./openbot-tool-result";
import { ToolOperationFailed, toToolOperationFailed } from "./tool-operation";
import { effectiveAgentFolders } from "./workspace-sandbox";

const { lstat, open, realpath, stat } = fsPromisesWithoutAsarArchives;

export interface AttachmentGatewayHooks {
  emit(event: AgentEvent): void;
  emitError(code: string, error: unknown, agentId?: string): void;
}

export interface AttachmentSourceScope {
  allowAnyReadablePath: boolean;
}

const WORKSPACE_OR_SHARED: AttachmentSourceScope = { allowAnyReadablePath: false };

const ATTACHMENT_FOLDERS =
  "this agent's workspace, the OpenBot shared directory, or a folder that the user added in this agent's settings, under Folders.";

const LINKED_FOLDER_REFUSED =
  "the file is behind a linked folder, and this agent has Workspace only access; the user can add the folder that the link points to in this agent's settings, under Folders";

const UNCONFIRMED_FILE =
  "OpenBot could not confirm that the file it opened is the file at this path; attach it again, and if that does not help, tell the user where the file is";

const sentToTeammate = (message: ConversationMessage) => message.exchange?.direction === "outgoing";
const shownInChat = (message: ConversationMessage) => !sentToTeammate(message);
const shownAndNotSentByPerson = (message: ConversationMessage) => shownInChat(message) && message.source !== "user";

const ANSWER_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ANSWER_FILES = INPUT_LIMITS.attachments;

export interface AttachmentGatewayOptions {
  conversation: ConversationRuntime;
  mailbox: MailboxStore;
  sharedRoot: string;
  libraryFolders?: AgentLibraryFolders | null;
  hooks: AttachmentGatewayHooks;
}

export class AttachmentGateway {
  readonly #conversation: ConversationRuntime;
  readonly #mailbox: MailboxStore;
  readonly #sharedRoot: string;
  readonly #libraryFolders: AgentLibraryFolders | null;
  readonly #hooks: AttachmentGatewayHooks;
  readonly #inFlight = new Map<string, Deferred.Deferred<OpenBotToolResponse, AttachmentOperationError>>();

  constructor(options: AttachmentGatewayOptions) {
    this.#conversation = options.conversation;
    this.#mailbox = options.mailbox;
    this.#sharedRoot = options.sharedRoot;
    this.#libraryFolders = options.libraryFolders ?? null;
    this.#hooks = options.hooks;
  }

  readonly addGeneratedMessage = Effect.fn("AttachmentGateway.addGeneratedMessage")(function* (
    this: AttachmentGateway,
    message: {
      agentId: string;
      threadId: string;
      turnId: string;
      messageId: string;
      file: { bytes: Uint8Array; name: string; mimeType: string };
      text: string;
      stillWanted?: () => boolean;
      itemType: string;
      eventType: string;
      detail: (attachmentId: string) => Record<string, string | number>;
      imageGeneration?: ImageGenerationInfo | undefined;
      videoGeneration?: VideoGenerationInfo | undefined;
    },
  ) {
    const attachment = yield* this.#mailbox
      .stageGenerated({ ...message.file, ownerAgentId: message.agentId, ownerThreadId: message.threadId })
      .pipe(toToolOperationFailed);
    if (message.stillWanted && !message.stillWanted()) {
      yield* this.#mailbox.discardStagedGeneratedAttachments([attachment.id]).pipe(toToolOperationFailed);
      return yield* new ToolOperationFailed({ cause: new Error("Attachment target closed") });
    }
    const savedPath = this.#mailbox.attachmentPath(attachment.id);
    const snapshot = this.#conversation.ensureSnapshot(message.agentId, message.threadId);
    snapshot.messages.push({
      id: message.messageId,
      turnId: message.turnId,
      author: "assistant",
      source: "assistant",
      text: message.text,
      createdAt: new Date().toISOString(),
      status: "completed",
      itemType: message.itemType,
      attachments: [attachment],
      ...(message.imageGeneration ? { imageGeneration: message.imageGeneration } : {}),
      ...(message.videoGeneration ? { videoGeneration: message.videoGeneration } : {}),
    });
    sortConversationMessages(snapshot.messages);
    try {
      const persisted = this.#mailbox.persistGeneratedAttachmentsWithConversation(
        snapshot,
        message.eventType,
        message.detail(attachment.id),
        [attachment.id],
      );
      snapshot.revision = persisted.revision;
    } catch (error) {
      const messageIndex = snapshot.messages.findIndex((candidate) => candidate.id === message.messageId);
      if (messageIndex >= 0) snapshot.messages.splice(messageIndex, 1);
      yield* this.#mailbox.discardStagedGeneratedAttachments([attachment.id]).pipe(toToolOperationFailed);
      return yield* new ToolOperationFailed({ cause: error });
    }
    this.#conversation.publishConversation(snapshot);
    return savedPath;
  }, Effect.uninterruptible).bind(this);

  readonly attachFiles = Effect.fn("AttachmentGateway.attachFiles")(function* (
    this: AttachmentGateway,
    senderAgentId: string,
    params: { threadId: string; turnId: string; callId: string },
    paths: string[],
    messageId: string,
    folder?: string,
  ) {
    const inFlight = this.#inFlight.get(messageId);
    if (inFlight) return yield* Deferred.await(inFlight);
    const completion = Deferred.makeUnsafe<OpenBotToolResponse, AttachmentOperationError>();
    this.#inFlight.set(messageId, completion);
    const exit = yield* Effect.exit(this.#attachFilesToResponse(senderAgentId, params, paths, messageId, folder));
    yield* Deferred.done(completion, exit);
    if (this.#inFlight.get(messageId) === completion) this.#inFlight.delete(messageId);
    return yield* exit;
  }, Effect.uninterruptible).bind(this);

  readonly attachAnswerFiles = Effect.fn("AttachmentGateway.attachAnswerFiles")(function* (
    this: AttachmentGateway,
    agentId: string,
    snapshot: ConversationSnapshot,
    answer: ConversationSnapshot["messages"][number],
    paths: string[],
  ) {
    const attachedNames = new Set(
      snapshot.messages
        .filter((message) => message.turnId === answer.turnId && shownInChat(message))
        .flatMap((message) => (message.attachments ?? []).map((attachment) => attachment.name)),
    );
    const sources: GeneratedAttachmentSource[] = [];
    for (const path of paths) {
      if (sources.length === MAX_ANSWER_FILES) break;
      if (attachedNames.has(basename(path))) continue;
      const opened = yield* Effect.result(this.#openSourceEffect(agentId, path, WORKSPACE_OR_SHARED));
      if (Result.isFailure(opened)) continue;
      const source = opened.success;
      const metadata = yield* Effect.result(attachmentCall(() => source.handle.stat()));
      if (
        Result.isSuccess(metadata) &&
        metadata.success.size <= ANSWER_FILE_BYTES &&
        !sources.some((kept) => kept.path === source.path)
      )
        sources.push(source);
      else yield* attachmentCall(() => source.handle.close()).pipe(Effect.ignore);
    }
    if (sources.length === 0) return;
    yield* Effect.gen({ self: this }, function* () {
      const staged = yield* this.#mailbox
        .stageGeneratedAttachments({ sources, ownerAgentId: agentId, ownerThreadId: snapshot.threadId })
        .pipe(Effect.mapError((failure) => attachmentFailure(failure.cause)));
      const { attachments } = yield* this.#withoutTurnCopies(snapshot, answer.turnId, staged, shownInChat);
      if (attachments.length === 0) return;
      const index = snapshot.messages.findIndex((candidate) => candidate.id === answer.id);
      const current = index === -1 ? answer : (snapshot.messages[index] ?? answer);
      const previous = current.attachments;
      const updated = { ...current, attachments: [...(previous ?? []), ...attachments] };
      if (index !== -1) snapshot.messages[index] = updated;
      try {
        const persisted = this.#mailbox.persistGeneratedAttachmentsWithConversation(
          snapshot,
          "response.path-attachments-added",
          { turnId: current.turnId, messageId: current.id, attachmentCount: attachments.length },
          attachments.map((attachment) => attachment.id),
        );
        snapshot.revision = persisted.revision;
      } catch (error) {
        if (index !== -1) snapshot.messages[index] = current;
        yield* this.#mailbox
          .discardStagedGeneratedAttachments(attachments.map((attachment) => attachment.id))
          .pipe(Effect.mapError((failure) => attachmentFailure(failure.cause)));
        return yield* attachmentFailure(error);
      }
    }).pipe(
      Effect.ensuring(
        attachmentCall(() => Promise.allSettled(sources.map((source) => source.handle.close()))).pipe(Effect.orDie),
      ),
    );
  }, Effect.uninterruptible).bind(this);

  readonly #withoutTurnCopies = Effect.fn("AttachmentGateway.withoutTurnCopies")(function* (
    this: AttachmentGateway,
    snapshot: ConversationSnapshot,
    turnId: string | undefined,
    staged: AttachmentSummary[],
    showsCopies: (message: ConversationMessage) => boolean,
  ) {
    if (turnId === undefined) return { attachments: staged, shown: [] };
    const shownByDigest = new Map<string, AttachmentSummary>();
    for (const message of snapshot.messages) {
      if (message.turnId !== turnId || !showsCopies(message)) continue;
      for (const attachment of message.attachments ?? []) {
        const digest = this.#mailbox.attachmentSha256(attachment.id);
        if (digest && !shownByDigest.has(digest)) shownByDigest.set(digest, attachment);
      }
    }
    const attachments: AttachmentSummary[] = [];
    const shown: AttachmentSummary[] = [];
    const copies: string[] = [];
    for (const attachment of staged) {
      const digest = this.#mailbox.attachmentSha256(attachment.id);
      const original = digest ? shownByDigest.get(digest) : undefined;
      if (original) {
        shown.push(original);
        copies.push(attachment.id);
      } else attachments.push(attachment);
    }
    if (copies.length > 0) yield* this.#mailbox.discardStagedGeneratedAttachments(copies).pipe(Effect.ignore);
    return { attachments, shown };
  });

  pendingCommands(): Effect.Effect<OpenBotToolResponse, AttachmentOperationError>[] {
    return [...this.#inFlight.values()].map(Deferred.await);
  }

  dispose(): void {
    this.#inFlight.clear();
  }

  readonly #attachFilesToResponse = Effect.fn("AttachmentGateway.attachFilesToResponse")(function* (
    this: AttachmentGateway,
    senderAgentId: string,
    params: { threadId: string; turnId: string; callId: string },
    paths: string[],
    messageId: string,
    folder: string | undefined,
  ): Effect.fn.Return<OpenBotToolResponse, AttachmentOperationError> {
    const publicThreadId = this.#conversation.publicThreadId(senderAgentId, params.threadId);
    const snapshot = this.#conversation.ensureSnapshot(senderAgentId, publicThreadId);
    const existing = snapshot.messages.find((message) => message.id === messageId);
    if (existing) return yield* this.#attachedResult(senderAgentId, messageId, existing.attachments ?? [], [], folder);

    return yield* Effect.acquireUseRelease(
      this.openSources(senderAgentId, paths, WORKSPACE_OR_SHARED, refusedFilesError),
      (sources) =>
        Effect.gen({ self: this }, function* () {
          const staged = yield* this.#mailbox
            .stageGeneratedAttachments({
              sources,
              ownerAgentId: senderAgentId,
              ownerThreadId: publicThreadId,
            })
            .pipe(Effect.mapError((failure) => attachmentFailure(failure.cause)));
          const { attachments, shown } = yield* this.#withoutTurnCopies(
            snapshot,
            params.turnId,
            staged,
            shownAndNotSentByPerson,
          );
          const alreadyShown = shown.map((attachment) => ({ id: attachment.id, name: attachment.name }));
          if (attachments.length === 0) {
            return yield* this.#attachedResult(senderAgentId, null, [], alreadyShown, folder);
          }
          const message: ConversationSnapshot["messages"][number] = {
            id: messageId,
            turnId: params.turnId,
            author: "assistant",
            source: "assistant",
            text: "",
            createdAt: new Date().toISOString(),
            status: "completed",
            itemType: "agent_attachment",
            attachments,
          };
          snapshot.messages.push(message);
          sortConversationMessages(snapshot.messages);
          try {
            const persisted = this.#mailbox.persistGeneratedAttachmentsWithConversation(
              snapshot,
              "response.attachments-added",
              {
                turnId: params.turnId,
                messageId,
                attachmentCount: attachments.length,
              },
              attachments.map((attachment) => attachment.id),
            );
            snapshot.revision = persisted.revision;
            this.#conversation.rememberConversationSignature(snapshot);
          } catch (error) {
            const messageIndex = snapshot.messages.findIndex((candidate) => candidate.id === messageId);
            if (messageIndex >= 0) snapshot.messages.splice(messageIndex, 1);
            yield* this.#mailbox
              .discardStagedGeneratedAttachments(attachments.map((attachment) => attachment.id))
              .pipe(Effect.mapError((failure) => attachmentFailure(failure.cause)));
            return yield* attachmentFailure(error);
          }
          try {
            this.#hooks.emit({
              type: "conversation",
              snapshot: cloneConversationSnapshot(this.#conversation.publishedWindow(snapshot)),
            });
          } catch (error) {
            try {
              this.#hooks.emitError("conversation_publication_failed", error, senderAgentId);
            } catch {}
          }
          return yield* this.#attachedResult(senderAgentId, messageId, attachments, alreadyShown, folder);
        }),
      (sources) =>
        attachmentCall(() => Promise.allSettled(sources.map((source) => source.handle.close()))).pipe(Effect.orDie),
    );
  });

  readonly #attachedResult = Effect.fn("AttachmentGateway.attachedResult")(function* (
    this: AttachmentGateway,
    senderAgentId: string,
    messageId: string | null,
    attachments: readonly { id: string; name: string }[],
    alreadyShown: readonly { id: string; name: string }[],
    folder: string | undefined,
  ): Effect.fn.Return<OpenBotToolResponse, AttachmentOperationError> {
    const placed =
      folder === undefined
        ? null
        : yield* placeInLibraryFolder(
            this.#libraryFolders,
            senderAgentId,
            folder,
            [...attachments, ...alreadyShown].map((attachment) => attachment.id),
          );
    return openBotToolResult({
      status: "attached",
      ...(messageId === null ? {} : { messageId }),
      attachments: attachments.map((attachment) => ({ id: attachment.id, name: attachment.name })),
      ...(alreadyShown.length > 0 ? { alreadyShown } : {}),
      ...(placed === null ? {} : { folder: placed }),
    });
  });

  readonly openSources = Effect.fn("AttachmentGateway.openSources")(function* (
    this: AttachmentGateway,
    agentId: string,
    paths: string[],
    scope: AttachmentSourceScope,
    describeRefusal?: (paths: readonly string[], results: readonly OpenedSource[]) => Error | null,
  ): Effect.fn.Return<GeneratedAttachmentSource[], AttachmentOperationError> {
    const results = yield* Effect.forEach(
      paths,
      (path) => Effect.result(this.#openSourceEffect(agentId, path, scope)),
      { concurrency: "unbounded" },
    );
    const sources = results.flatMap((result) => (Result.isSuccess(result) ? [result.success] : []));
    const failure = results.find(Result.isFailure);
    if (failure) {
      yield* attachmentCall(() => Promise.allSettled(sources.map((source) => source.handle.close())));
      const refusal = describeRefusal?.(paths, results) ?? null;
      return yield* refusal === null ? failure.failure : attachmentFailure(refusal);
    }
    if (sources.length !== new Set(sources.map((source) => source.path)).size) {
      yield* attachmentCall(() => Promise.allSettled(sources.map((source) => source.handle.close())));
      return yield* attachmentFailure(new Error("Duplicate attachment paths are not allowed."));
    }
    return sources;
  }).bind(this);

  readonly sentPaths = Effect.fn("AttachmentGateway.sentPaths")(function* (
    this: AttachmentGateway,
    agentId: string,
    paths: readonly string[],
  ): Effect.fn.Return<string[], AttachmentOperationError> {
    const agent = yield* attachmentSync(() => this.#conversation.requireKnownAgent(agentId));
    const found: string[] = [];
    const missing: string[] = [];
    for (const path of paths) {
      const file = isAbsolute(path) ? path : yield* firstFile(this.#candidatePaths(agent, path.trim()));
      if (file === null) missing.push(path);
      else found.push(file);
    }
    if (missing.length > 0)
      return yield* attachmentFailure(
        new Error(
          `Nothing was sent. These files are not in your workspace or the OpenBot shared directory: ${missing.join(", ")}. Correct the path, or pass the absolute path of the file.`,
        ),
      );
    return found;
  }).bind(this);

  #candidatePaths(agent: Pick<AgentSummary, "id" | "workspacePath">, value: string): string[] {
    if (isAbsolute(value))
      return [value, rebaseLegacyWorkspacePath(agent.workspacePath, agent.id, value)].filter((path) => path !== null);
    const normalized = value.replaceAll("\\", "/");
    const shared = sharedPathFromInput(this.#sharedRoot, value);
    return ["~/OpenBot/Shared/", "OpenBot/Shared/", "Shared/"].some((prefix) => normalized.startsWith(prefix))
      ? [shared]
      : [workspacePathFromInput(agent.workspacePath, agent.id, value), shared];
  }

  readonly #openSourceEffect = Effect.fn("AttachmentGateway.openSource")(function* (
    this: AttachmentGateway,
    agentId: string,
    inputPath: string,
    scope: AttachmentSourceScope,
  ): Effect.fn.Return<GeneratedAttachmentSource, AttachmentOperationError> {
    const agent = yield* attachmentSync(() => this.#conversation.requireKnownAgent(agentId));
    const value = inputPath.trim();
    const workspaceRoot = yield* attachmentCall(() => realpath(agent.workspacePath));
    const availableSharedRoots = yield* realRoots([this.#sharedRoot]);
    const folderRoots = yield* addedFolderRealPaths(effectiveAgentFolders(agent));
    const candidates = this.#candidatePaths(agent, value);

    const reasons: string[] = [];
    for (const written of candidates) {
      const candidate = scope.allowAnyReadablePath ? written : resolve(written);
      try {
        if (
          !scope.allowAnyReadablePath &&
          attachmentResult(yield* Effect.result(attachmentCall(() => lstat(candidate)))).isSymbolicLink()
        ) {
          reasons.push("the path is a symbolic link");
          continue;
        }
        const resolved = attachmentResult(yield* Effect.result(attachmentCall(() => realpath(candidate))));
        if (
          !scope.allowAnyReadablePath &&
          ![workspaceRoot, ...availableSharedRoots, ...folderRoots].some((root) => isWithin(root, resolved))
        ) {
          const behindLinkedFolder = isWrittenWithin(
            [agent.workspacePath, workspaceRoot, this.#sharedRoot, ...availableSharedRoots],
            candidate,
          );
          if (!behindLinkedFolder || workspaceAccessEnforced(agent)) {
            reasons.push(behindLinkedFolder ? LINKED_FOLDER_REFUSED : "the file is outside these folders");
            continue;
          }
        }
        const authorizedMetadata = attachmentResult(yield* Effect.result(attachmentCall(() => lstat(resolved))));
        if (authorizedMetadata.isSymbolicLink() || !authorizedMetadata.isFile()) {
          reasons.push("the path is not a regular file");
          continue;
        }
        let retained = false;
        return attachmentResult(
          yield* Effect.result(
            Effect.acquireUseRelease(
              attachmentCall(() => open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW)),
              (handle) =>
                Effect.gen(function* () {
                  const openedMetadata = yield* attachmentCall(() => handle.stat());
                  const sameIdentity =
                    openedMetadata.dev === authorizedMetadata.dev && openedMetadata.ino === authorizedMetadata.ino;
                  if (!openedMetadata.isFile() || !(sameIdentity || (yield* reopensSameFile(resolved, handle)))) {
                    return yield* attachmentFailure(new Error(UNCONFIRMED_FILE));
                  }
                  retained = true;
                  return { path: resolved, handle };
                }),
              (handle) => (retained ? Effect.void : attachmentCall(() => handle.close()).pipe(Effect.orDie)),
            ),
          ),
        );
      } catch (error) {
        reasons.push(sourceFailureReason(error));
      }
    }
    if (lostBackslashes(value)) {
      reasons.unshift("the path lost its backslashes; write it with forward slashes, such as C:/Users/…");
    }
    return yield* attachmentFailure(new SourceRefused(scope, [...new Set(reasons)].join("; ")));
  });
}

const firstFile = Effect.fnUntraced(function* (candidates: readonly string[]) {
  for (const path of candidates) {
    const metadata = yield* Effect.result(attachmentCall(() => stat(path)));
    if (Result.isSuccess(metadata) && metadata.success.isFile()) return path;
  }
  return null;
});

const reopensSameFile = Effect.fnUntraced(function* (path: string, handle: GeneratedAttachmentSource["handle"]) {
  if (process.platform !== "win32") return false;
  if ((yield* attachmentCall(() => realpath(path))) !== path) return false;
  return yield* Effect.acquireUseRelease(
    attachmentCall(() => open(path, constants.O_RDONLY | constants.O_NOFOLLOW)),
    (reopened) =>
      attachmentCall(async () => {
        const [first, second] = await Promise.all([handle.stat({ bigint: true }), reopened.stat({ bigint: true })]);
        return second.isFile() && second.ino !== 0n && first.dev === second.dev && first.ino === second.ino;
      }),
    (reopened) => attachmentCall(() => reopened.close()).pipe(Effect.orDie),
  );
});

type OpenedSource = Result.Result<GeneratedAttachmentSource, AttachmentOperationError>;

class SourceRefused extends Error {
  constructor(
    scope: AttachmentSourceScope,
    readonly reason: string,
  ) {
    super(
      `${
        scope.allowAnyReadablePath
          ? "Upload files must exist, be regular files, and be readable by OpenBot."
          : `Attachment files must exist inside ${ATTACHMENT_FOLDERS}`
      } Reason: ${reason}.`,
    );
  }
}

function refusedFilesError(paths: readonly string[], results: readonly OpenedSource[]): Error | null {
  const refusals: string[] = [];
  for (const [index, result] of results.entries()) {
    if (Result.isSuccess(result)) continue;
    const { cause } = result.failure;
    if (!(cause instanceof SourceRefused)) return null;
    refusals.push(`File ${index + 1}${quotedFileName(paths[index] ?? "")}: ${cause.reason}.`);
  }
  return new Error(
    [
      "No file was attached.",
      ...refusals,
      ...(refusals.length < results.length ? ["The other files passed this check: attach them in a new call."] : []),
      `Attachment files must be regular files in these folders: ${ATTACHMENT_FOLDERS}`,
    ].join(" "),
  );
}

function quotedFileName(path: string): string {
  const name = lostBackslashes(path) ? "" : path.trim().split(/[\\/]/u).at(-1);
  return name ? ` ${JSON.stringify(name)}` : "";
}

function lostBackslashes(path: string): boolean {
  return /^[a-z]:(?![\\/])/iu.test(path) || [...path].some((character) => character.charCodeAt(0) < 0x20);
}

function sourceFailureReason(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return "syscall" in error && typeof error.syscall === "string" ? `${error.code} from ${error.syscall}` : error.code;
  }
  return error instanceof Error ? error.message.replace(/\.$/, "") : String(error);
}
