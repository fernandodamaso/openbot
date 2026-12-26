import { isMobileConnectHostBinding } from "@openbot/contracts/mobile-connect";
import { isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { AuthService } from "../src/server/auth-service";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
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
const service = new AuthService({
  repository: new D1AuthRepository(sqliteD1(database)),
  delivery: null,
  exposeDevelopmentCode: true,
});

function route({ request, url, key, token, body }: AccountCall) {
  return Effect.gen(function* (): Effect.fn.Return<Answer, unknown> {
    if (key === "POST /v1/auth/email/start") {
      if (!isString(body.email)) return failure(400, "invalid_email", "Enter a valid email address.");
      const idempotencyKey = request.headers["idempotency-key"];
      return {
        status: 200,
        body: yield* service.startEmailSignIn(
          body.email,
          SOURCE_IP,
          isString(idempotencyKey) ? idempotencyKey : undefined,
        ),
      };
    }
    if (key === "POST /v1/mobile-auth/redeem") {
      if (
        !isString(body.ticket) ||
        !isString(body.deviceId) ||
        !isString(body.deviceName) ||
        (body.platform !== "ios" && body.platform !== "android" && body.platform !== "unknown")
      ) {
        return failure(400, "invalid_mobile_ticket", "The Mobile Connect code is invalid.");
      }
      const session = yield* service.redeemMobileAuthTicket(
        body.ticket,
        { id: body.deviceId, name: body.deviceName, platform: body.platform },
        SOURCE_IP,
      );
      return session
        ? { status: 200, body: session }
        : failure(401, "invalid_mobile_ticket", "The Mobile Connect code is invalid or expired.");
    }
    if (!token) return failure(401, "unauthorized", "Sign in is required.");
    if (key === "GET /v1/me") {
      const user = yield* service.authenticate(token);
      return user ? { status: 200, body: user } : failure(401, "unauthorized", "The session is invalid.");
    }
    if (key === "POST /v1/mobile-auth/ticket") {
      if (!isMobileConnectHostBinding(body.host)) {
        return failure(
          400,
          "invalid_mobile_host",
          "Update the desktop app to create a host-bound Mobile Connect code.",
        );
      }
      return { status: 200, body: yield* service.issueMobileAuthTicket(token, SOURCE_IP, body.host) };
    }
    if (key === "DELETE /v1/mobile-auth/ticket") {
      yield* service.cancelMobileAuthTickets(token, url.searchParams.get("host") ?? "");
      return { status: 204 };
    }
    if (key === "POST /v1/mobile-auth/link") {
      if (!isMobileConnectHostBinding(body.host)) return failure(400, "invalid_mobile_host", "Invalid host.");
      return { status: 200, body: yield* service.createMobileConnectLink(token, SOURCE_IP, body.host) };
    }
    if (key === "DELETE /v1/mobile-auth/link") {
      yield* service.revokeMobileConnectLink(token, url.searchParams.get("host") ?? "");
      return { status: 204 };
    }
    if (key === "GET /v1/mobile-auth/devices") {
      if (url.searchParams.get("includeDesktop") === "true") {
        return { status: 200, body: { sessions: yield* service.listAccountSessions(token) } };
      }
      return {
        status: 200,
        body: { devices: yield* service.listMobileAuthDevices(token, url.searchParams.get("host")) },
      };
    }
    const revoke = /^DELETE \/v1\/mobile-auth\/devices\/([^/]+)$/u.exec(key);
    if (revoke?.[1]) {
      if (url.searchParams.get("includeDesktop") === "true") {
        yield* service.revokeAccountSession(token, decodeURIComponent(revoke[1]));
        return { status: 204 };
      }
      yield* service.revokeMobileAuthDevice(token, decodeURIComponent(revoke[1]));
      return { status: 204 };
    }
    return failure(404, "not_found", "Not found.");
  });
}

serveAccount(service, route, () => database.close());
