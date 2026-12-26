import { readFile, rm } from "node:fs/promises";
import type { AgentProviderId, ProviderApiKeyStatus } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import { registerSecretValue } from "@openbot/logging";
import { Effect, Result, Schema, Semaphore } from "effect";
import { z } from "zod";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { causeHelpers } from "../backend/effect-boundary";

export class CredentialStoreFailure extends Schema.TaggedError<CredentialStoreFailure>()("CredentialStoreFailure", {
  cause: Schema.Defect(),
}) {}

const { io: credentialIO, sync: credentialSync } = causeHelpers(CredentialStoreFailure);

function loadFailure(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(sourceText("error.provider.credentialFileUnreadable"));
}

export type OpenBotSecretName = `openbot:${string}`;

function accountKeyName(provider: AgentProviderId, accountId: string): string {
  return `${provider}:${accountId}`;
}

const envelopeSchema = z.object({
  version: z.literal(1),
  credentials: z.record(z.string(), z.string()),
});

const MAX_ENVELOPE_BYTES = 64 * 1024;

export class CredentialFileTooLarge extends Error {
  constructor() {
    super(sourceText("error.provider.credentialFileTooLarge"));
    this.name = "CredentialFileTooLarge";
  }
}

export class CredentialFileUnavailable extends Error {
  constructor() {
    super(sourceText("error.provider.credentialFileUnreadable"));
    this.name = "CredentialFileUnavailable";
  }
}

export interface SecretCipher {
  encrypt: (value: string) => Buffer;
  decrypt: (value: Buffer) => string;
}

export class ProviderCredentialStore {
  readonly #path: string;
  readonly #cipher: SecretCipher;
  #keys = new Map<string, string>();
  #loaded = false;
  #loadError: Error | null = null;
  #undecrypted: Map<string, string> | null = null;
  #writes = Semaphore.makeUnsafe(1);

  constructor(path: string, cipher: SecretCipher) {
    this.#path = path;
    this.#cipher = cipher;
  }

  load(): Effect.Effect<Error | null> {
    return Effect.gen({ self: this }, function* () {
      const envelope = yield* Effect.result(this.#readEnvelope());
      const read = yield* this.#decrypt(Result.isSuccess(envelope) ? envelope.success : null);
      const undecrypted = read.undecrypted.size > 0 ? read.undecrypted : null;
      this.#keys = read.keys;
      this.#undecrypted = undecrypted;
      this.#loadError = Result.isFailure(envelope)
        ? loadFailure(envelope.failure.cause)
        : undecrypted && loadFailure(read.failure);
      this.#loaded = true;
      return this.#loadError;
    });
  }

  get(provider: AgentProviderId): string | null {
    if (!this.#loaded) throw new Error("The provider credential store is not loaded.");
    return this.#keys.get(provider) ?? null;
  }

  status(provider: AgentProviderId): ProviderApiKeyStatus {
    if (this.get(provider) !== null) return "saved";
    if (!this.#loadError) return "missing";
    return !this.#undecrypted || this.#undecrypted.has(provider) ? "unreadable" : "missing";
  }

  accountKey(provider: AgentProviderId, accountId: string): string | null {
    if (!this.#loaded) throw new Error("The provider credential store is not loaded.");
    return this.#keys.get(accountKeyName(provider, accountId)) ?? null;
  }

  setAccountKey(
    provider: AgentProviderId,
    accountId: string,
    key: string | null,
  ): Effect.Effect<void, CredentialStoreFailure> {
    const name = accountKeyName(provider, accountId);
    return this.#edit((keys, undecrypted) => {
      if (key === null) {
        const removed = keys.delete(name);
        return undecrypted.delete(name) || removed;
      }
      this.#requireEnvelope();
      registerSecretValue(key);
      keys.set(name, key);
      undecrypted.delete(name);
      return true;
    });
  }

  secret(name: OpenBotSecretName): string | null {
    if (!this.#loaded) throw new Error("The provider credential store is not loaded.");
    return this.#keys.get(name) ?? null;
  }

  setSecrets(
    changes: readonly (readonly [OpenBotSecretName, string | null])[],
  ): Effect.Effect<void, CredentialStoreFailure> {
    return this.#edit((keys, undecrypted) => {
      let changed = false;
      for (const [name, value] of changes) {
        if (value !== null) this.#requireEnvelope();
        const removed = undecrypted.delete(name);
        if (value === null) {
          changed = keys.delete(name) || removed || changed;
          continue;
        }
        registerSecretValue(value);
        keys.set(name, value);
        changed = true;
      }
      return changed;
    });
  }

  set(provider: AgentProviderId, key: string): Effect.Effect<void, CredentialStoreFailure> {
    return this.#edit((keys, undecrypted) => {
      registerSecretValue(key);
      keys.set(provider, key);
      undecrypted.delete(provider);
      return true;
    });
  }

  clear(provider: AgentProviderId): Effect.Effect<void, CredentialStoreFailure> {
    return this.#edit((keys, undecrypted) => {
      if (this.status(provider) === "missing") return false;
      keys.delete(provider);
      undecrypted.delete(provider);
      return true;
    });
  }

  #requireEnvelope(): void {
    if (this.#loadError && !this.#undecrypted) throw new Error(sourceText("error.provider.credentialFileUnreadable"));
  }

  #edit(
    change: (keys: Map<string, string>, undecrypted: Map<string, string>) => boolean,
  ): Effect.Effect<void, CredentialStoreFailure> {
    return this.#writes.withPermit(
      Effect.gen({ self: this }, function* () {
        yield* credentialSync(() => {
          if (!this.#loaded) throw new Error("The provider credential store is not loaded.");
        });
        if (this.#loadError instanceof CredentialFileUnavailable) yield* this.load();
        const next = new Map(this.#keys);
        const undecrypted = new Map(this.#undecrypted ?? []);
        if (!(yield* credentialSync(() => change(next, undecrypted)))) return;
        if (this.#loadError instanceof CredentialFileUnavailable)
          return yield* new CredentialStoreFailure({ cause: this.#loadError });
        yield* this.#commit(next, undecrypted);
      }).pipe(Effect.uninterruptible),
    );
  }

  #commit = Effect.fn("ProviderCredentialStore.commit")(function* (
    this: ProviderCredentialStore,
    next: Map<string, string>,
    undecrypted: Map<string, string>,
  ) {
    if (next.size + undecrypted.size === 0) yield* credentialIO(() => rm(this.#path, { force: true }));
    else yield* this.#write(next, undecrypted);
    this.#keys = next;
    this.#undecrypted = undecrypted.size > 0 ? undecrypted : null;
    if (!this.#undecrypted) this.#loadError = null;
  });

  #readEnvelope = Effect.fn("ProviderCredentialStore.readEnvelope")(function* (this: ProviderCredentialStore) {
    const source = yield* credentialIO(() => readFile(this.#path, "utf8")).pipe(
      Effect.catch(({ cause }) =>
        cause instanceof Error && "code" in cause && cause.code === "ENOENT"
          ? Effect.succeed(null)
          : Effect.fail(new CredentialStoreFailure({ cause: new CredentialFileUnavailable() })),
      ),
    );
    if (source === null) return null;
    return yield* credentialSync(() => {
      if (source.length > MAX_ENVELOPE_BYTES) throw new Error(sourceText("error.provider.credentialFileTooLarge"));
      return envelopeSchema.parse(JSON.parse(source));
    });
  });

  #decrypt = Effect.fn("ProviderCredentialStore.decrypt")(function* (
    this: ProviderCredentialStore,
    envelope: z.infer<typeof envelopeSchema> | null,
  ) {
    const keys = new Map<string, string>();
    const undecrypted = new Map<string, string>();
    let failure: unknown = null;
    for (const [name, encrypted] of Object.entries(envelope?.credentials ?? {})) {
      const decrypted = yield* Effect.result(
        credentialSync(() => this.#cipher.decrypt(Buffer.from(encrypted, "base64"))),
      );
      if (Result.isSuccess(decrypted)) {
        registerSecretValue(decrypted.success);
        keys.set(name, decrypted.success);
      } else {
        undecrypted.set(name, encrypted);
        failure ??= decrypted.failure.cause;
      }
    }
    return { keys, undecrypted, failure };
  });

  #write = Effect.fn("ProviderCredentialStore.write")(function* (
    this: ProviderCredentialStore,
    keys: Map<string, string>,
    undecrypted: Map<string, string>,
  ) {
    const content = yield* credentialSync(() => {
      const credentials: Record<string, string> = Object.fromEntries(undecrypted);
      for (const [provider, key] of keys) credentials[provider] = this.#cipher.encrypt(key).toString("base64");
      const text = `${JSON.stringify({ version: 1, credentials })}\n`;
      if (text.length > MAX_ENVELOPE_BYTES) throw new CredentialFileTooLarge();
      return text;
    });
    yield* writeFileAtomically(this.#path, content, { createDirectory: true }).pipe(
      Effect.mapError(({ cause }) => new CredentialStoreFailure({ cause })),
    );
  });
}
