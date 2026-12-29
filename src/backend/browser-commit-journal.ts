import { Schema } from "effect";

const COMMIT_MARK_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const COMMIT_MARK_MAX_LENGTH = 48;

type CommitMarkState = "not_sent" | "sent" | "confirmed";
export type WriteConfirmation = "message" | "readback";
export type WriteStatus = "not_attempted" | "may_have_applied" | "applied" | "not_applied";
export type ScriptRetryClass = "never" | "same_key" | "new_key";

export interface CommitMark {
  readonly name: string;
  readonly state: CommitMarkState;
  readonly setting?: true;
}

interface ScriptCommitOutcome {
  readonly writeStatus?: WriteStatus;
  readonly possibleCommit?: boolean;
  readonly retry?: ScriptRetryClass;
  readonly commits?: readonly CommitMark[];
}

class CommitAlreadySent extends Schema.TaggedError<CommitAlreadySent>()("CommitAlreadySent", {
  name: Schema.String,
}) {}

function validateMarkName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > COMMIT_MARK_MAX_LENGTH || !COMMIT_MARK_PATTERN.test(trimmed)) {
    throw new Error(`Invalid commit mark name: ${name}`);
  }
  return trimmed;
}

export class ScriptCommitJournal {
  readonly #marks: { name: string; state: CommitMarkState; setting?: true }[] = [];
  readonly #declared = new Set<string>();
  readonly #enteredFrom = new Map<string, CommitMarkState>();
  readonly #reverted = new Set<string>();
  #effect: "not_started" | "may_have_dispatched" | "verified" = "not_started";
  #confirmation: WriteConfirmation | undefined;
  #mutatingStepDispatched = false;

  declareCommits(names: readonly string[], settings: readonly string[] = []): void {
    const settingSet = new Set(settings.map(validateMarkName));
    for (const rawName of [...names, ...settings]) {
      const name = validateMarkName(rawName);
      this.#declared.add(name);
      const existing = this.#marks.find((mark) => mark.name === name);
      if (existing) {
        if (settingSet.has(name)) existing.setting = true;
      } else {
        this.#marks.push({ name, state: "not_sent", ...(settingSet.has(name) ? { setting: true as const } : {}) });
      }
    }
  }

  enteringCommit(rawName: string): void {
    const name = validateMarkName(rawName);
    if (this.#declared.size > 0 && !this.#declared.has(name)) {
      throw new Error(`Undeclared commit mark: ${name}`);
    }
    let mark = this.#marks.find((entry) => entry.name === name);
    const before = mark?.state ?? "not_sent";
    this.#enteredFrom.set(name, before);
    if (!mark) {
      mark = { name, state: "sent" };
      this.#marks.push(mark);
    } else {
      mark.state = "sent";
    }
    this.#confirmation = undefined;
    this.#effect = "may_have_dispatched";
  }

  notCommitted(rawName: string): void {
    const name = validateMarkName(rawName);
    if (this.#reverted.has(name) || (this.#declared.size > 0 && !this.#declared.has(name))) {
      throw new CommitAlreadySent({ name });
    }
    const mark = this.#marks.find((entry) => entry.name === name);
    if (!mark || mark.state === "not_sent") return;
    if (mark.state !== "sent" || this.#enteredFrom.get(name) !== "not_sent") {
      throw new CommitAlreadySent({ name });
    }
    this.#reverted.add(name);
    this.#enteredFrom.delete(name);
    mark.state = "not_sent";
    if (this.#marks.every((entry) => entry.state === "not_sent")) {
      this.#effect = "not_started";
    }
  }

  confirmCommit(kind: WriteConfirmation = "readback"): void {
    if (kind !== "message" && kind !== "readback") {
      throw new Error(`Invalid write confirmation kind: ${String(kind)}`);
    }
    this.#confirmation = kind;
    for (const mark of this.#marks) {
      if (mark.state === "sent") mark.state = "confirmed";
    }
    this.#enteredFrom.clear();
    this.#effect = "verified";
  }

  noteMutatingStepDispatched(): void {
    this.#mutatingStepDispatched = true;
  }

  snapshot(): readonly CommitMark[] {
    return this.#marks.map((mark) => ({ ...mark }));
  }

  classifyOutcome(status: string): ScriptCommitOutcome {
    const commits = this.snapshot();
    if (commits.length === 0) {
      if (status !== "completed" && this.#mutatingStepDispatched) {
        return { possibleCommit: true, retry: "never" };
      }
      return {};
    }
    const entered = commits.filter((mark) => mark.state !== "not_sent");
    const nonSettings = commits.filter((mark) => mark.setting !== true);
    const lastCommit = nonSettings.at(-1);
    const onlySettings = entered.length > 0 && entered.every((mark) => mark.setting === true) && nonSettings.length > 0;
    const allUnsent = entered.length === 0;
    const confirmedAll =
      this.#effect === "verified" &&
      this.#confirmation !== undefined &&
      (lastCommit === undefined || lastCommit.state === "confirmed");

    if (confirmedAll) {
      return {
        writeStatus: "applied",
        possibleCommit: false,
        retry: "never",
        commits,
      };
    }
    if (allUnsent) {
      return {
        writeStatus: "not_attempted",
        possibleCommit: false,
        retry: "same_key",
        commits,
      };
    }
    if (onlySettings) {
      return {
        writeStatus: "not_applied",
        possibleCommit: false,
        retry: "new_key",
        commits,
      };
    }
    return {
      writeStatus: "may_have_applied",
      possibleCommit: true,
      retry: "never",
      commits,
    };
  }
}

export const POSSIBLE_COMMIT_READ_BACK_ADVICE =
  "A write step may already have reached the site. Read the page or account state back before repeating the write.";
