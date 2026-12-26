import { isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { isAccessToken } from "../src/server/access-tokens";
import { AuthService, analyticsRegionDefault, readAnalyticsAnswer } from "../src/server/auth-service";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { setReplicaRoute } from "../src/server/observed-d1";
import {
  type AccountCall,
  type Answer,
  failure,
  openAccountDatabase,
  SOURCE_IP,
  serveAccount,
} from "./account-test-server";
import { sqliteD1 } from "./sqlite-d1";

const database = openAccountDatabase();
let laggingReplica = false;
const primaryQueries: string[] = [];
const primary = sqliteD1(database, async (query) => {
  primaryQueries.push(query.replace(/\s+/gu, " ").trim());
});
const replicaBase = sqliteD1(database);
const emptyResult = <T>(): D1Result<T> => ({
  success: true,
  results: [],
  meta: { changes: 0, duration: 0, last_row_id: 0, changed_db: false, size_after: 0, rows_read: 0, rows_written: 0 },
});
function laggingStatement(source: D1PreparedStatement): D1PreparedStatement {
  return {
    bind: (...values: unknown[]) => laggingStatement(source.bind(...values)),
    first: async <T>(column?: string) => (laggingReplica ? null : column ? source.first<T>(column) : source.first<T>()),
    all: async <T>() => (laggingReplica ? emptyResult<T>() : source.all<T>()),
    run: async <T>() => source.run<T>(),
    raw: () => {
      throw new Error("Unused raw");
    },
  };
}
const replica: D1Database = {
  prepare: (query) => laggingStatement(replicaBase.prepare(query)),
  batch: (statements) => replicaBase.batch(statements),
  exec: (query) => replicaBase.exec(query),
  withSession: (constraint) => {
    const session = replicaBase.withSession(constraint);
    return {
      prepare: (query) => laggingStatement(session.prepare(query)),
      batch: (statements) => session.batch(statements),
      getBookmark: () => session.getBookmark(),
    };
  },
  dump: () => replicaBase.dump(),
};
setReplicaRoute(primary, replica);
const service = new AuthService({
  repository: new D1AuthRepository(primary),
  accessTokenSecret: "server-analytics-e2e-access-token-secret",
  delivery: null,
  exposeDevelopmentCode: true,
});

let edgeCountry: string | null = null;
const analyticsRequests: { method: string; accessToken: boolean; token: string }[] = [];

function edgeRequest(url: URL, country: string | null): Request {
  return new Request(url, { method: "POST", headers: country === null ? {} : { "cf-ipcountry": country } });
}

function route({ request, url, key, token, body }: AccountCall) {
  return Effect.gen(function* (): Effect.fn.Return<Answer, unknown> {
    if (key === "POST /test/edge-country") {
      edgeCountry = isString(body.country) ? body.country : null;
      return { status: 204 };
    }
    if (key === "POST /test/lagging-replica") {
      laggingReplica = body.lagging === true;
      return { status: 204 };
    }
    if (key === "GET /test/primary-queries") return { status: 200, body: primaryQueries };
    if (key === "POST /test/region-rule") {
      const country = isString(body.country) ? body.country : null;
      return { status: 200, body: { onByDefault: analyticsRegionDefault(edgeRequest(url, country), body) } };
    }
    if (key === "GET /test/analytics-requests") return { status: 200, body: analyticsRequests };
    if (key === "POST /v1/auth/email/start") {
      if (!isString(body.email)) return failure(400, "invalid_email", "Enter a valid email address.");
      return { status: 200, body: yield* service.startEmailSignIn(body.email, SOURCE_IP) };
    }
    if (!token) return failure(401, "unauthorized", "Sign in is required.");
    if (key === "POST /v1/auth/access-token") {
      if (isAccessToken(token)) return failure(401, "unauthorized", "Sign in is required.");
      return { status: 200, body: yield* service.issueAccessToken(token) };
    }
    if (key === "GET /v1/me") {
      const user = isAccessToken(token)
        ? yield* service.authenticateAccessToken(token)
        : yield* service.authenticate(token);
      return user ? { status: 200, body: user } : failure(401, "unauthorized", "The session is invalid.");
    }
    if (url.pathname !== "/v1/me/analytics") return failure(404, "not_found", "Not found.");
    analyticsRequests.push({ method: request.method ?? "", accessToken: isAccessToken(token), token });
    if (request.method === "GET") return { status: 200, body: yield* service.readAnalytics(token) };
    if (request.method === "POST") {
      const onByDefault = analyticsRegionDefault(edgeRequest(url, edgeCountry), body);
      return { status: 200, body: yield* service.recordAnalyticsRegion(token, onByDefault) };
    }
    if (request.method === "PUT") {
      const answer = readAnalyticsAnswer(body);
      if (!answer) return failure(400, "invalid_analytics_preference", "The analytics setting is not valid.");
      return { status: 200, body: yield* service.updateAnalytics(token, answer) };
    }
    return failure(404, "not_found", "Not found.");
  });
}

serveAccount(service, route, () => database.close());
