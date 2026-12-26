import { createServer, type IncomingMessage } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { type AuthService, AuthServiceError } from "../src/server/auth-service";

export const SOURCE_IP = "127.0.0.1";

export interface Answer {
  status: number;
  body?: unknown;
}

export interface AccountCall {
  request: IncomingMessage;
  url: URL;
  key: string;
  token: string | null;
  body: DynamicRecord;
}

export function failure(status: number, code: string, message: string): Answer {
  return { status, body: { error: { code, message } } };
}

export function openAccountDatabase(): DatabaseSync {
  const databasePath = process.argv[2];
  if (!databasePath) throw new Error("Pass the database path.");
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA foreign_keys = ON");
  return database;
}

function recordOf(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : {};
}

function readBody(request: IncomingMessage): Promise<DynamicRecord> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("error", reject);
    request.on("end", () => {
      try {
        resolve(chunks.length ? recordOf(JSON.parse(Buffer.concat(chunks).toString("utf8"))) : {});
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function serveAccount(
  service: AuthService,
  route: (call: AccountCall) => Effect.Effect<Answer, unknown>,
  close: () => Promise<void> | void,
): void {
  const answerOf = Effect.fn("AccountTestServer.answer")(function* (
    call: AccountCall,
  ): Effect.fn.Return<Answer, unknown> {
    if (call.key === "GET /health/live") return { status: 200, body: { status: "ok" } };
    if (call.key !== "POST /v1/auth/email/verify") return yield* route(call);
    const { challengeId, code } = call.body;
    if (!isString(challengeId) || !isString(code)) {
      return failure(400, "invalid_sign_in_code", "The sign-in code is invalid.");
    }
    return {
      status: 200,
      body: yield* service.verifyEmailCode({ challengeId, code, sourceIp: SOURCE_IP, surface: "desktop" }),
    };
  });
  const server = createServer((request, response) => {
    void readBody(request)
      .then((body) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        const token = /^Bearer (\S+)$/u.exec(request.headers.authorization ?? "")?.[1] ?? null;
        const key = `${request.method} ${url.pathname}`;
        const call = { request, url, key, token, body };
        return Effect.runPromise(
          answerOf(call).pipe(
            Effect.catchIf(
              (error) => error instanceof AuthServiceError,
              (error) => Effect.succeed(failure(error.status, error.code, error.message)),
            ),
          ),
        );
      })
      .catch(() => failure(500, "internal_error", "Internal error."))
      .then((answer) => {
        response.writeHead(answer.status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        response.end(answer.body === undefined ? undefined : JSON.stringify(answer.body));
      });
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address !== "object") throw new Error("The account server has no port.");
    process.stdout.write(`${JSON.stringify({ port: address.port })}\n`);
  });
  process.on("SIGTERM", () => {
    server.close();
    void Promise.resolve(close()).finally(() => process.exit(0));
  });
}
