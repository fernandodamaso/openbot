import { AGENT_INSTRUCTION_FILE_NAMES, isAgentMemoryApp } from "@openbot/contracts/ipc";
import { isDynamicRecord, isNumber, isOneOf, isString } from "@openbot/contracts/runtime-values";
import { SHARED_COMPUTERS_CLEARED_NOTE } from "./client-computer-tools";
import {
  agentContextUpdate,
  type CodexPictureAccess,
  codexPictureAccessNote,
  type DeliveredPictureAccess,
  externalMemoryUpdate,
  type InstructionsFileText,
  instructionsFileUpdate,
  MEMORY_OFF_UPDATE,
  type MemoryContext,
  memoryContextUpdate,
  type SectionTeammates,
  SHARED_COMPUTERS_START,
  sameInstructionsFile,
  savedLoginsUpdate,
  sectionTeammatesUpdate,
} from "./developer-instructions";
import { compactionLanguageReminder, NATURAL_TURN_REMINDER } from "./openbot-personality";
import { NO_BIG_FILES_NOTE } from "./runner-files-tool";

interface SessionText<T> {
  readonly current: T;
  delivered: T | undefined;
  readonly atStart?: { readonly value: T };
}

function nextSessionText<T>(
  known: SessionText<T> | undefined,
  current: T,
  inSession: boolean,
  unknownDelivery: T | undefined,
  same: (a: T, b: T) => boolean,
): SessionText<T> {
  if (!known)
    return inSession
      ? { current, delivered: current, atStart: { value: current } }
      : { current, delivered: unknownDelivery };
  const { atStart, delivered } = known;
  return { current, delivered, ...(atStart && same(atStart.value, current) ? { atStart } : {}) };
}

export class TurnContext {
  readonly #memories = new Map<string, { current: MemoryContext; delivered: MemoryContext | null }>();
  readonly #teammates = new Map<
    string,
    { current: SectionTeammates | null; delivered: SectionTeammates | null | undefined }
  >();
  readonly #instructionsFiles = new Map<string, SessionText<InstructionsFileText | null>>();
  readonly #savedLogins = new Map<string, { current: boolean; delivered: boolean | undefined }>();
  readonly #agentContexts = new Map<string, SessionText<string>>();
  readonly #styleReminders = new Map<string, boolean>();
  readonly #sharedComputers = new Map<string, string>();
  readonly #bigFiles = new Map<string, string>();
  readonly #pictureAccess = new Map<string, DeliveredPictureAccess>();
  readonly #memoryMoved = new Map<string, string>();
  readonly #stopNotes = new Map<string, string>();
  readonly #compacted = new Set<string>();
  readonly #reminded = new Set<string>();
  readonly #restored = new Map<string, InstructionsFileText | null>();
  readonly #userLanguageSamples = new Map<string, string>();

  set(threadId: string, params: unknown, resume: boolean): void {
    if (resume && !this.#pictureAccess.has(threadId)) this.#pictureAccess.set(threadId, "unknown");
    if (isDynamicRecord(params) && params.turnStyleReminder === true) {
      if (!this.#styleReminders.has(threadId)) this.#styleReminders.set(threadId, false);
    } else this.#styleReminders.delete(threadId);
    const current = readMemoryContext(params);
    if (current) {
      const memory = this.#memories.get(threadId);
      if (memory) memory.current = current;
      else this.#memories.set(threadId, { current, delivered: null });
      this.#memoryMoved.delete(threadId);
    } else {
      if (this.#memories.get(threadId)?.delivered || (resume && carriesTurnContext(params)))
        this.#memoryMoved.set(threadId, memoryMovedUpdate(params));
      this.#memories.delete(threadId);
    }
    if (isDynamicRecord(params) && typeof params.savedLogins === "boolean") {
      const logins = this.#savedLogins.get(threadId);
      if (logins) logins.current = params.savedLogins;
      else this.#savedLogins.set(threadId, { current: params.savedLogins, delivered: resume ? undefined : false });
    }
    if (isDynamicRecord(params) && isString(params.agentContext))
      this.#agentContexts.set(
        threadId,
        nextSessionText(
          this.#agentContexts.get(threadId),
          params.agentContext,
          params.agentContextInSession === true,
          undefined,
          (a, b) => a === b,
        ),
      );
    if (isDynamicRecord(params) && "instructionsFile" in params)
      this.#instructionsFiles.set(
        threadId,
        nextSessionText(
          this.#instructionsFiles.get(threadId),
          readInstructionsFile(params.instructionsFile),
          params.instructionsFileInSession === true,
          resume ? undefined : null,
          sameInstructionsFile,
        ),
      );
    if (!isDynamicRecord(params) || !("sectionTeammates" in params)) return;
    const section = readSectionTeammates(params.sectionTeammates);
    const teammates = this.#teammates.get(threadId);
    if (teammates) teammates.current = section;
    else this.#teammates.set(threadId, { current: section, delivered: resume ? undefined : null });
  }

  rememberUserLanguage(threadId: string, params: unknown): void {
    if (isDynamicRecord(params) && isString(params.userLanguageSample) && params.userLanguageSample.length > 0)
      this.#userLanguageSamples.set(threadId, params.userLanguageSample);
  }

  noteSteer(threadId: string, input: readonly unknown[]): void {
    if (
      input.some(
        (item) =>
          isDynamicRecord(item) &&
          item.type === "text" &&
          isString(item.text) &&
          item.text.includes(SHARED_COMPUTERS_START),
      )
    )
      this.#sharedComputers.set(threadId, SHARED_COMPUTERS_START);
  }

  take(threadId: string, params: unknown, command = false, pictureAccess?: CodexPictureAccess): string[] {
    if (isDynamicRecord(params) && isString(params.openBotStopNote))
      this.#stopNotes.set(threadId, params.openBotStopNote);
    if (!command) this.rememberUserLanguage(threadId, params);
    const stopNote = command ? undefined : this.#stopNotes.get(threadId);
    if (stopNote !== undefined) this.#stopNotes.delete(threadId);
    this.#restored.delete(threadId);
    const memory = this.#memories.get(threadId);
    const teammates = this.#teammates.get(threadId);
    const file = this.#instructionsFiles.get(threadId);
    const logins = this.#savedLogins.get(threadId);
    const context = this.#agentContexts.get(threadId);
    const sharedComputers =
      !command && isDynamicRecord(params) && isString(params.openBotSharedComputers)
        ? params.openBotSharedComputers
        : undefined;
    const previousSharedComputers = this.#sharedComputers.get(threadId);
    const sharedComputersBlock =
      sharedComputers === undefined || sharedComputers === previousSharedComputers
        ? null
        : sharedComputers.length > 0
          ? sharedComputers
          : previousSharedComputers !== undefined
            ? SHARED_COMPUTERS_CLEARED_NOTE
            : null;
    const bigFiles =
      !command && isDynamicRecord(params) && isString(params.openBotBigFiles) ? params.openBotBigFiles : undefined;
    const previousBigFiles = this.#bigFiles.get(threadId) ?? "";
    const bigFilesBlock =
      bigFiles === undefined || bigFiles === previousBigFiles ? null : bigFiles || NO_BIG_FILES_NOTE;
    if (bigFiles !== undefined) this.#bigFiles.set(threadId, bigFiles);
    if (command || sharedComputers === "") this.#sharedComputers.delete(threadId);
    else if (sharedComputers !== undefined) this.#sharedComputers.set(threadId, sharedComputers);
    const deliveredAccess = this.#pictureAccess.get(threadId);
    const noPersonWaits = isDynamicRecord(params) && params.openBotNoPersonWaits === true;
    const pictureNote =
      teammates && pictureAccess ? codexPictureAccessNote(deliveredAccess, pictureAccess, noPersonWaits) : null;
    if (pictureAccess && (pictureAccess === "available" || !noPersonWaits)) {
      const hadNote = deliveredAccess !== undefined && deliveredAccess !== "available";
      this.#pictureAccess.set(threadId, pictureAccess === "available" && hadNote ? "lifted" : pictureAccess);
    }
    const blocks = command
      ? []
      : [
          stopNote ?? null,
          context ? agentContextUpdate(context.delivered, context.current) : null,
          memory ? memoryContextUpdate(memory.delivered, memory.current) : null,
          this.#memoryMoved.get(threadId) ?? null,
          teammates ? sectionTeammatesUpdate(teammates.delivered, teammates.current) : null,
          file ? instructionsFileUpdate(file.delivered, file.current) : null,
          logins ? savedLoginsUpdate(logins.delivered, logins.current) : null,
          pictureNote,
          sharedComputersBlock,
          bigFilesBlock,
          this.#styleReminders.get(threadId) === false ? NATURAL_TURN_REMINDER : null,
          this.#compacted.has(threadId) ? compactionLanguageReminder(this.#userLanguageSamples.get(threadId)) : null,
          isDynamicRecord(params) && isString(params.openBotApiReference) ? params.openBotApiReference : null,
          isDynamicRecord(params) && isString(params.openBotLocalTime) ? params.openBotLocalTime : null,
        ].filter((block): block is string => block !== null);
    if (memory) memory.delivered = command ? null : memory.current;
    if (!command) {
      this.#memoryMoved.delete(threadId);
      if (this.#compacted.delete(threadId)) this.#reminded.add(threadId);
      else this.#reminded.delete(threadId);
    }
    if (teammates) teammates.delivered = command ? undefined : teammates.current;
    if (file) file.delivered = command ? file.atStart?.value : file.current;
    if (logins) logins.delivered = command ? undefined : logins.current;
    if (context) context.delivered = command ? context.atStart?.value : context.current;
    if (this.#styleReminders.has(threadId)) this.#styleReminders.set(threadId, !command);
    return blocks;
  }

  resend(threadId: string): void {
    const memory = this.#memories.get(threadId);
    if (memory) memory.delivered = null;
    const teammates = this.#teammates.get(threadId);
    if (teammates) teammates.delivered = undefined;
    const file = this.#instructionsFiles.get(threadId);
    if (file) file.delivered = file.atStart?.value;
    const logins = this.#savedLogins.get(threadId);
    if (logins) logins.delivered = undefined;
    const context = this.#agentContexts.get(threadId);
    if (context) context.delivered = context.atStart?.value;
    if (this.#styleReminders.has(threadId)) this.#styleReminders.set(threadId, false);
    this.#sharedComputers.delete(threadId);
    this.#bigFiles.delete(threadId);
    const pictureAccess = this.#pictureAccess.get(threadId);
    if (pictureAccess && pictureAccess !== "available") this.#pictureAccess.set(threadId, "unknown");
    if (this.#reminded.delete(threadId)) this.#compacted.add(threadId);
  }

  forgetUserLanguage(threadId: string): void {
    this.#userLanguageSamples.delete(threadId);
  }

  noteCompaction(threadId: string): void {
    const restored = this.#restored.get(threadId);
    this.#restored.delete(threadId);
    this.resend(threadId);
    if (restored === undefined) {
      this.#compacted.add(threadId);
      return;
    }
    this.#compacted.delete(threadId);
    this.#reminded.add(threadId);
    const file = this.#instructionsFiles.get(threadId);
    if (file) file.delivered = restored;
  }

  lastInstructionsFile(threadId: string): InstructionsFileText | null | undefined {
    const file = this.#instructionsFiles.get(threadId);
    return file?.delivered === undefined ? file?.current : file.delivered;
  }

  restoreAfterCompaction(threadId: string, latest: InstructionsFileText | null | undefined): string {
    const file = this.#instructionsFiles.get(threadId);
    const sent = readInstructionsFile(latest);
    const known = latest === undefined ? null : (sent ?? this.lastInstructionsFile(threadId));
    if (file) file.delivered = sent;
    if (this.#compacted.delete(threadId)) this.#reminded.add(threadId);
    else this.#restored.set(threadId, sent);
    return [
      known ? instructionsFileUpdate(undefined, sent) : null,
      compactionLanguageReminder(this.#userLanguageSamples.get(threadId)),
    ]
      .filter((block): block is string => block !== null)
      .join("\n\n");
  }

  forget(threadId: string): void {
    this.#memories.delete(threadId);
    this.#teammates.delete(threadId);
    this.#instructionsFiles.delete(threadId);
    this.#savedLogins.delete(threadId);
    this.#agentContexts.delete(threadId);
    this.#styleReminders.delete(threadId);
    this.#sharedComputers.delete(threadId);
    this.#bigFiles.delete(threadId);
    this.#pictureAccess.delete(threadId);
    this.#memoryMoved.delete(threadId);
    this.#stopNotes.delete(threadId);
    this.#compacted.delete(threadId);
    this.#reminded.delete(threadId);
    this.#restored.delete(threadId);
    this.#userLanguageSamples.delete(threadId);
  }
}

function carriesTurnContext(params: unknown): boolean {
  return isDynamicRecord(params) && "sectionTeammates" in params;
}

function memoryMovedUpdate(params: unknown): string {
  const app = isDynamicRecord(params) ? params.memoryApp : undefined;
  return isAgentMemoryApp(app) ? externalMemoryUpdate(app) : MEMORY_OFF_UPDATE;
}

function readMemoryContext(params: unknown): MemoryContext | null {
  const context = isDynamicRecord(params) ? params.memoryContext : undefined;
  if (!isDynamicRecord(context) || !Array.isArray(context.memories)) return null;
  if (!isNumber(context.storedCount) || !isNumber(context.limit)) return null;
  const memories = context.memories.filter(
    (memory): memory is MemoryContext["memories"][number] =>
      isDynamicRecord(memory) &&
      isString(memory.id) &&
      isString(memory.text) &&
      isOneOf(["automatic", "manual"] as const, memory.origin),
  );
  return { memories, storedCount: context.storedCount, limit: context.limit };
}

function readSectionTeammates(value: unknown): SectionTeammates | null {
  if (!isDynamicRecord(value) || !isString(value.name) || !Array.isArray(value.members)) return null;
  const members = value.members.filter(
    (member): member is SectionTeammates["members"][number] =>
      isDynamicRecord(member) && isString(member.id) && isString(member.name) && isString(member.title),
  );
  return members.length > 0 ? { name: value.name, members } : null;
}

function readInstructionsFile(value: unknown): InstructionsFileText | null {
  if (!isDynamicRecord(value) || !isOneOf(AGENT_INSTRUCTION_FILE_NAMES, value.fileName)) return null;
  if (!isString(value.text) || value.text.length === 0 || typeof value.truncated !== "boolean") return null;
  return { fileName: value.fileName, text: value.text, truncated: value.truncated };
}
