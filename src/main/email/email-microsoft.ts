import { createHash, randomBytes } from "node:crypto";
import { type DynamicRecord, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { createOpenBotLogger, registerSecretValue } from "@openbot/logging";
import { Effect, Semaphore } from "effect";
import { MCP_OAUTH_REDIRECT_PORT } from "../../backend/mcp-oauth-provider";
import { MICROSOFT_CLIENT_ID, microsoftSignIn } from "../../backend/microsoft-mcp-sign-in";
import { MCP_OAUTH_REDIRECT_PATHS } from "../mcp-oauth-redirect-server";
import { emailError, mailFailure } from "./email-errors";
import { EmailError } from "./email-operations";

const logger = createOpenBotLogger("email-microsoft");

const AUTHORITY = "https://login.microsoftonline.com/common/oauth2/v2.0";
const SEND_URL = "https://graph.microsoft.com/v1.0/me/sendMail";
const MAIL_SCOPES =
  "offline_access https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send";
const SEND_SCOPE = "https://graph.microsoft.com/Mail.Send";
const REQUEST_TIMEOUT_MS = 20_000;
const SEND_TIMEOUT_MS = 60_000;
const SEND_BODY_LIMIT = 4_000_000;
const EXPIRY_MARGIN_MS = 5 * 60_000;
const SIGN_IN_ENDED: ReadonlySet<string> = new Set([
  "invalid_grant",
  "interaction_required",
  "consent_required",
  "login_required",
  "access_denied",
]);

export const MICROSOFT_REDIRECT_URL = `http://127.0.0.1:${MCP_OAUTH_REDIRECT_PORT}${MCP_OAUTH_REDIRECT_PATHS[0]}`;

export type MailFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface MicrosoftGrant {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
}

export interface MailTokens {
  mail: Effect.Effect<string, EmailError>;
  renewMail: Effect.Effect<string, EmailError>;
  send: Effect.Effect<string, EmailError>;
}

export function signInAgainError(): EmailError {
  return new EmailError({ code: "oauth-only", message: sourceText("error.email.signInAgain") });
}

const CONTEXT = { auth: "oauth-only", microsoft: true } as const;

function errorCodes(body: DynamicRecord): string {
  const codes = Array.isArray(body.error_codes) ? body.error_codes : [];
  return codes.filter((code) => typeof code === "number").join(",");
}

export class MicrosoftMail {
  readonly #fetch: MailFetch;
  readonly #clientId = microsoftSignIn()?.clientId ?? MICROSOFT_CLIENT_ID;

  constructor(fetch: MailFetch) {
    this.#fetch = fetch;
  }

  signInPage(address: string, redirectUrl: string): { url: string; state: string; verifier: string } {
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(48).toString("base64url");
    const url = new URL(`${AUTHORITY}/authorize`);
    url.search = new URLSearchParams({
      client_id: this.#clientId,
      response_type: "code",
      response_mode: "query",
      redirect_uri: redirectUrl,
      scope: `${MAIL_SCOPES} ${SEND_SCOPE}`,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      login_hint: address,
      prompt: "select_account",
    }).toString();
    return { url: url.href, state, verifier };
  }

  redeem(code: string, verifier: string, redirectUrl: string) {
    return this.#token({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: redirectUrl,
      scope: MAIL_SCOPES,
    });
  }

  refreshMail(refreshToken: string) {
    return this.#token({ grant_type: "refresh_token", refresh_token: refreshToken, scope: MAIL_SCOPES });
  }

  refreshSend(refreshToken: string) {
    return this.#token({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: `offline_access ${SEND_SCOPE}`,
    });
  }

  readonly send = Effect.fn("MicrosoftMail.send")(function* (this: MicrosoftMail, accessToken: string, raw: Buffer) {
    const body = raw.toString("base64");
    if (body.length > SEND_BODY_LIMIT) return yield* emailError("too-large");
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        this.#fetch(SEND_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "text/plain" },
          body,
          signal,
        }),
      catch: () => emailError("maybe-sent"),
    }).pipe(Effect.timeoutOrElse({ duration: SEND_TIMEOUT_MS, orElse: () => Effect.fail(emailError("maybe-sent")) }));
    if (response.ok) return;
    const failure = yield* readJson(response);
    const code = isDynamicRecord(failure.error) && typeof failure.error.code === "string" ? failure.error.code : "";
    logger.warn("Microsoft Graph refused an email", { status: response.status, code });
    return yield* sendRefusal(response.status, code);
  });

  readonly #token = Effect.fn("MicrosoftMail.token")(function* (this: MicrosoftMail, form: Record<string, string>) {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        this.#fetch(`${AUTHORITY}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ client_id: this.#clientId, ...form }).toString(),
          signal,
        }),
      catch: (cause) => unreachable(cause),
    }).pipe(Effect.timeoutOrElse({ duration: REQUEST_TIMEOUT_MS, orElse: () => Effect.fail(emailError("timeout")) }));
    const body = yield* readJson(response);
    const accessToken = body.access_token;
    if (!response.ok || typeof accessToken !== "string" || !accessToken) {
      const error = typeof body.error === "string" ? body.error : "";
      logger.warn("Microsoft refused a mail token", { status: response.status, error, codes: errorCodes(body) });
      return yield* SIGN_IN_ENDED.has(error) ? signInAgainError() : emailError("server");
    }
    const refreshToken = typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null;
    registerSecretValue(accessToken);
    if (refreshToken) registerSecretValue(refreshToken);
    const seconds = Number(body.expires_in);
    return {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + (Number.isFinite(seconds) ? seconds * 1_000 : 0),
    } satisfies MicrosoftGrant;
  });
}

function unreachable(cause: unknown): EmailError {
  const failure = mailFailure(cause, CONTEXT);
  return failure.code === "timeout" || failure.code === "tls" ? failure : emailError("network");
}

function readJson(response: Response): Effect.Effect<DynamicRecord> {
  return Effect.tryPromise((): Promise<unknown> => response.json()).pipe(
    Effect.map((value) => (isDynamicRecord(value) ? value : {})),
    Effect.orElseSucceed((): DynamicRecord => ({})),
  );
}

function sendRefusal(status: number, code: string): EmailError {
  if (status === 401) return signInAgainError();
  if (code === "ErrorSendAsDenied") return emailError("sender-refused");
  if (code === "ErrorInvalidRecipients") return emailError("recipient-refused");
  if (status === 413) return emailError("too-large");
  if (status === 429 || status === 503) return emailError("busy");
  return emailError(status < 500 ? "message-refused" : "maybe-sent");
}

export interface MicrosoftTokenStore {
  refreshToken(accountId: string): string | null;
  replace(accountId: string, used: string, next: string): Effect.Effect<void, EmailError>;
}

type TokenUse = "mail" | "send";

export class MicrosoftTokens {
  readonly #microsoft: MicrosoftMail;
  readonly #store: MicrosoftTokenStore;
  readonly #cached = new Map<string, Partial<Record<TokenUse, MicrosoftGrant>>>();
  readonly #ended = new Map<string, string>();
  readonly #refreshing = new Map<string, Semaphore.Semaphore>();

  constructor(microsoft: MicrosoftMail, store: MicrosoftTokenStore) {
    this.#microsoft = microsoft;
    this.#store = store;
  }

  of(accountId: string): MailTokens {
    return {
      mail: this.#token(accountId, "mail", false),
      renewMail: this.#token(accountId, "mail", true),
      send: this.#token(accountId, "send", false),
    };
  }

  drop(accountId: string): void {
    this.#cached.delete(accountId);
  }

  #token(accountId: string, use: TokenUse, renew: boolean): Effect.Effect<string, EmailError> {
    return Effect.suspend(() => {
      const lock = this.#refreshing.get(accountId) ?? Semaphore.makeUnsafe(1);
      this.#refreshing.set(accountId, lock);
      return lock.withPermit(this.#current(accountId, use, renew));
    });
  }

  readonly #current = Effect.fn("MicrosoftTokens.current")(function* (
    this: MicrosoftTokens,
    accountId: string,
    use: TokenUse,
    renew: boolean,
  ) {
    const cached = this.#cached.get(accountId)?.[use];
    if (!renew && cached && cached.expiresAt - Date.now() > EXPIRY_MARGIN_MS) return cached.accessToken;
    const used = this.#store.refreshToken(accountId);
    const endedKey = `${accountId}\n${use}`;
    if (used === null || this.#ended.get(endedKey) === used) return yield* signInAgainError();
    const refresh = use === "mail" ? this.#microsoft.refreshMail(used) : this.#microsoft.refreshSend(used);
    const grant = yield* Effect.tapError(refresh, (error) =>
      Effect.sync(() => {
        if (error.code === "oauth-only") this.#ended.set(endedKey, used);
      }),
    );
    if (this.#store.refreshToken(accountId) !== used) return grant.accessToken;
    this.#cached.set(accountId, { ...this.#cached.get(accountId), [use]: grant });
    if (grant.refreshToken !== null && grant.refreshToken !== used)
      yield* this.#store.replace(accountId, used, grant.refreshToken).pipe(Effect.ignore);
    return grant.accessToken;
  });
}
