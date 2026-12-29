import { EventEmitter } from "node:events";
import { readFile, rm } from "node:fs/promises";
import type { CentralAuthState, SavedAccountsState } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect, Result, Semaphore } from "effect";
import { setAsideDamagedFile, writeFileAtomically } from "../backend/atomic-json-file";
import { isMissingFileError } from "../backend/file-errors";
import { authCall, authDecode, CentralAuthOperationError } from "./central-auth-effects";
import {
  type AccountSessionRecord,
  type CentralAuthManager,
  isSessionRefused,
  restoreAccountSessionRecord,
} from "./central-auth-manager";
import type { SecretStorageCipher } from "./secret-storage-cipher";

interface SavedAccountsEvents {
  changed: [state: SavedAccountsState];
}

export interface SavedAccountsOptions extends SecretStorageCipher {
  centralAuth: CentralAuthManager;
  createSignIn: () => CentralAuthManager;
  storagePath: string;
}

interface SavedSession extends AccountSessionRecord {
  expired: boolean;
}

const CONFIRMATION_LIFETIME_MS = 10_000;

const logger = createOpenBotLogger("saved-accounts");

function restoreSavedSessions(value: string): SavedSession[] {
  const stored = JSON.parse(value);
  if (!isDynamicRecord(stored) || stored.version !== 1 || !Array.isArray(stored.accounts)) {
    throw new Error("Invalid saved accounts.");
  }
  const sessions = new Map<string, SavedSession>();
  for (const account of stored.accounts) {
    const record = restoreAccountSessionRecord(account);
    if (record) sessions.set(record.user.id, { ...record, expired: account.expired === true });
  }
  return [...sessions.values()];
}

export class SavedAccounts extends EventEmitter<SavedAccountsEvents> {
  readonly #options: SavedAccountsOptions;
  readonly #centralAuth: CentralAuthManager;
  readonly #turns = Semaphore.makeUnsafe(1);
  readonly #loaded: Effect.Effect<void>;
  #accounts: SavedSession[] = [];
  #storedFileUnreadable = false;
  #accountsLoaded = false;
  #activatingId: string | null = null;
  #confirmation: { sessionToken: string; expiresAt: number } | null = null;
  #signIn: CentralAuthManager | null = null;
  #signInFailure: CentralAuthState | null = null;

  constructor(options: SavedAccountsOptions) {
    super();
    this.#options = options;
    this.#centralAuth = options.centralAuth;
    this.#loaded = Effect.runSync(Effect.cached(this.#load()));
    this.#centralAuth.on("changed", this.#activeAccountChanged);
  }

  signInTarget(): CentralAuthManager {
    return this.#signIn ?? this.#centralAuth;
  }

  accountIds(): ReadonlySet<string> | null {
    if (!this.#accountsLoaded) return null;
    const ids = new Set(this.#accounts.map(({ user }) => user.id));
    if (this.#activatingId) ids.add(this.#activatingId);
    return ids;
  }

  readonly getState = Effect.fn("SavedAccounts.getState")(function* (this: SavedAccounts) {
    yield* this.#loaded;
    return this.#snapshot();
  }).bind(this);

  readonly confirmAccount = Effect.fn("SavedAccounts.confirmAccount")(
    function* (this: SavedAccounts, accountId: string): Effect.fn.Return<boolean, CentralAuthOperationError> {
      const ready = yield* this.#accountToActivate(accountId);
      if (!ready) return false;
      this.#confirmation = { sessionToken: ready.sessionToken, expiresAt: Date.now() + CONFIRMATION_LIFETIME_MS };
      return true;
    },
    (operation) => this.#turns.withPermit(operation),
  ).bind(this);

  readonly switchAccount = Effect.fn("SavedAccounts.switchAccount")(
    function* (this: SavedAccounts, accountId: string): Effect.fn.Return<void, CentralAuthOperationError> {
      const ready = yield* this.#accountToActivate(accountId);
      if (ready) yield* this.#activate(ready);
    },
    (operation) => this.#turns.withPermit(operation),
  ).bind(this);

  signOut(): Effect.Effect<CentralAuthState, CentralAuthOperationError> {
    return Effect.suspend(() => {
      const requested = this.#centralAuth.heldSession()?.user.id;
      return this.#turns.withPermit(
        Effect.suspend(() => {
          const held = this.#centralAuth.heldSession()?.user.id;
          return requested && held && held !== requested
            ? Effect.succeed(this.#centralAuth.getState())
            : this.#centralAuth.logout();
        }),
      );
    });
  }

  readonly startAdding = Effect.fn("SavedAccounts.startAdding")(
    function* (this: SavedAccounts) {
      yield* this.#loaded;
      if (this.#centralAuth.heldSession()) this.#openSignIn();
    },
    (operation) => this.#turns.withPermit(operation),
  ).bind(this);

  readonly cancelAdding = Effect.fn("SavedAccounts.cancelAdding")(
    function* (this: SavedAccounts) {
      yield* Effect.sync(() => {
        if (this.#closeSignIn()) this.#emitChanged();
      });
    },
    (operation) => this.#turns.withPermit(operation),
  ).bind(this);

  readonly dispose = Effect.fn("SavedAccounts.dispose")(function* (this: SavedAccounts) {
    this.#centralAuth.off("changed", this.#activeAccountChanged);
    this.removeAllListeners();
    this.#closeSignIn();
    yield* this.#turns.withPermit(Effect.void);
  }).bind(this);

  readonly #accountToActivate = Effect.fn("SavedAccounts.accountToActivate")(function* (
    this: SavedAccounts,
    accountId: string,
  ): Effect.fn.Return<SavedSession | null, CentralAuthOperationError> {
    yield* this.#loaded;
    const account = this.#accounts.find((candidate) => candidate.user.id === accountId);
    const held = this.#centralAuth.heldSession();
    if (!account || held?.user.id === accountId) return null;
    if (!held && this.#centralAuth.hasSession())
      return yield* new CentralAuthOperationError({ cause: new Error(sourceText("error.auth.serviceUnavailable")) });
    if (this.#recentlyConfirmed(account)) return account;
    const ready = account.expired ? null : yield* this.#confirmed(account);
    if (ready) return ready;
    if (held) this.#openSignIn({ email: account.user.email });
    else yield* this.#centralAuth.requestEmailCode(account.user.email);
    return null;
  });

  #recentlyConfirmed(account: SavedSession): boolean {
    const confirmation = this.#confirmation;
    this.#confirmation = null;
    return confirmation?.sessionToken === account.sessionToken && Date.now() < confirmation.expiresAt;
  }

  readonly #confirmed = Effect.fn("SavedAccounts.confirmed")(function* (
    this: SavedAccounts,
    account: SavedSession,
  ): Effect.fn.Return<SavedSession | null, CentralAuthOperationError> {
    const answer = yield* this.#centralAuth.checkSession(account.sessionToken).pipe(Effect.result);
    if (Result.isSuccess(answer)) {
      if (answer.success.id !== account.user.id) return account;
      const confirmed = { ...account, user: answer.success };
      this.#accounts = this.#accounts.map((candidate) => (candidate === account ? confirmed : candidate));
      return confirmed;
    }
    if (!isSessionRefused(answer.failure.cause)) return account;
    this.#accounts = this.#accounts.map((candidate) =>
      candidate === account ? { ...account, expired: true } : candidate,
    );
    this.#emitChanged();
    yield* this.#save(this.#accounts).pipe(Effect.ignore);
    return null;
  });

  readonly #activate = Effect.fn("SavedAccounts.activate")(
    function* (
      this: SavedAccounts,
      { expired: _expired, ...record }: SavedSession,
    ): Effect.fn.Return<void, CentralAuthOperationError> {
      const previous = this.#accounts;
      const held = this.#centralAuth.heldSession();
      const parked = held && held.user.id !== record.user.id ? [{ ...held, expired: false }] : [];
      const known = previous.some((account) => account.user.id === record.user.id);
      const next = known
        ? previous.flatMap((account) => (account.user.id === record.user.id ? parked : [account]))
        : [...previous, ...parked];
      yield* this.#save([...next, { ...record, expired: false }]);
      this.#accounts = next;
      this.#activatingId = record.user.id;
      const adopted = yield* this.#centralAuth.adoptSession(record).pipe(Effect.result);
      this.#activatingId = null;
      if (Result.isFailure(adopted)) {
        this.#accounts = previous;
        this.#emitChanged();
        yield* this.#save(previous).pipe(Effect.ignore);
        return yield* adopted.failure;
      }
      yield* this.#save(next).pipe(Effect.ignore);
    },
    (operation) => operation.pipe(Effect.uninterruptible),
  );

  #openSignIn(options: { email?: string; failure?: CentralAuthState } = {}): void {
    this.#closeSignIn();
    const signIn = this.#options.createSignIn();
    this.#signIn = signIn;
    this.#signInFailure = options.failure ?? null;
    signIn.on("changed", (state) => this.#signInChanged(signIn, state));
    this.#emitChanged();
    if (options.email) Effect.runFork(signIn.requestEmailCode(options.email).pipe(Effect.ignore));
  }

  #closeSignIn(): boolean {
    const signIn = this.#signIn;
    if (!signIn) return false;
    this.#signIn = null;
    this.#signInFailure = null;
    signIn.removeAllListeners();
    Effect.runFork(
      signIn
        .dispose()
        .pipe(
          Effect.andThen(Effect.suspend(() => (signIn.hasSession() ? signIn.logout() : Effect.void))),
          Effect.ignore,
        ),
    );
    return true;
  }

  #forgetSignIn(): void {
    const signIn = this.#signIn;
    this.#signIn = null;
    this.#signInFailure = null;
    if (!signIn) return;
    signIn.removeAllListeners();
    Effect.runFork(signIn.dispose());
  }

  #signInChanged(signIn: CentralAuthManager, state: CentralAuthState): void {
    if (this.#signIn !== signIn) return;
    this.#signInFailure = null;
    this.#emitChanged();
    if (state.status === "signed_in") Effect.runFork(this.#finishSignIn(signIn));
  }

  readonly #finishSignIn = Effect.fn("SavedAccounts.finishSignIn")(
    function* (this: SavedAccounts, signIn: CentralAuthManager) {
      const record = signIn.heldSession();
      if (this.#signIn !== signIn || !record) return;
      if (this.#centralAuth.heldSession()?.user.id === record.user.id) {
        this.#closeSignIn();
        this.#emitChanged();
        return;
      }
      const saved = this.#accounts.find((account) => account.user.id === record.user.id);
      const activated = yield* this.#activate({
        ...record,
        teamHostTokens: saved?.teamHostTokens ?? {},
        expired: false,
      }).pipe(Effect.result);
      if (Result.isFailure(activated)) {
        this.#openSignIn({
          failure: {
            status: "error",
            issue: { code: "account_not_saved", message: sourceText("error.auth.accountNotSaved") },
          },
        });
        return;
      }
      this.#forgetSignIn();
      this.#emitChanged();
      if (saved) yield* this.#endReplacedSession(saved, record.sessionToken);
    },
    (operation) => this.#turns.withPermit(operation),
  );

  readonly #activeAccountChanged = (state: CentralAuthState): void => {
    if (state.status === "signed_out") this.#closeSignIn();
    this.#emitChanged();
    if (state.status === "signed_in") Effect.runFork(this.#dropActiveAccount());
  };

  readonly #dropActiveAccount = Effect.fn("SavedAccounts.dropActiveAccount")(
    function* (this: SavedAccounts) {
      yield* this.#loaded;
      const held = this.#centralAuth.heldSession();
      const saved = this.#accounts.find((account) => account.user.id === held?.user.id);
      if (!held || !saved) return;
      this.#accounts = this.#accounts.filter((account) => account !== saved);
      yield* this.#save(this.#accounts).pipe(Effect.ignore);
      yield* this.#endReplacedSession(saved, held.sessionToken);
    },
    (operation) => this.#turns.withPermit(operation),
  );

  #endReplacedSession(saved: SavedSession, currentToken: string): Effect.Effect<void> {
    if (saved.expired || saved.sessionToken === currentToken) return Effect.void;
    return this.#centralAuth.endSession(saved.sessionToken).pipe(Effect.ignore);
  }

  #snapshot(): SavedAccountsState {
    const active = this.#centralAuth.getState();
    const activeId = active.status === "signed_in" ? active.user.id : null;
    return {
      accounts: this.#accounts
        .filter(({ user }) => user.id !== activeId)
        .map(({ user, expired }) => ({
          id: user.id,
          email: user.email,
          name: user.name,
          avatarUrl: user.avatarUrl,
          expired,
        })),
      complete: this.#accountsLoaded && this.#activatingId === null,
      adding: this.#signIn ? (this.#signInFailure ?? this.#signIn.getState()) : null,
    };
  }

  #emitChanged(): void {
    this.emit("changed", this.#snapshot());
  }

  readonly #load = Effect.fn("SavedAccounts.load")(function* (this: SavedAccounts) {
    const contents = yield* authCall(() => readFile(this.#options.storagePath, "utf8")).pipe(Effect.result);
    if (Result.isFailure(contents) && isMissingFileError(contents.failure.cause)) {
      this.#accountsLoaded = true;
      return;
    }
    if (!this.#options.canPersist()) return;
    const stored = yield* Effect.fromResult(contents).pipe(
      Effect.flatMap((value) =>
        authDecode(() => restoreSavedSessions(this.#options.decrypt(Buffer.from(value, "base64")))),
      ),
      Effect.result,
    );
    if (Result.isSuccess(stored)) {
      this.#accounts = stored.success;
      this.#accountsLoaded = true;
      return;
    }
    const error = stored.failure.cause;
    logger.warn("The saved accounts could not be restored.", { error: error instanceof Error ? error.name : null });
    this.#storedFileUnreadable = true;
  });

  readonly #save = Effect.fn("SavedAccounts.save")(function* (
    this: SavedAccounts,
    accounts: readonly SavedSession[],
  ): Effect.fn.Return<void, CentralAuthOperationError> {
    if (!this.#options.canPersist()) {
      logger.warn("The saved accounts were not stored: secure storage is unavailable.");
      return;
    }
    if (this.#storedFileUnreadable) {
      yield* setAsideDamagedFile(this.#options.storagePath);
      this.#storedFileUnreadable = false;
    }
    if (accounts.length === 0) return yield* authCall(() => rm(this.#options.storagePath, { force: true }));
    const encrypted = yield* authDecode(() =>
      this.#options.encrypt(JSON.stringify({ version: 1, accounts })).toString("base64"),
    );
    yield* writeFileAtomically(this.#options.storagePath, encrypted, { createDirectory: true }).pipe(
      Effect.mapError((error) => new CentralAuthOperationError({ cause: error.cause })),
      Effect.tapError(() => Effect.sync(() => logger.warn("The saved accounts were not stored."))),
    );
  });
}
