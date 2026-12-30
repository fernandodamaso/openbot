import { isNumber, isString } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { createAccountDeletion } from "../src/server/account-deletion-runtime";
import { AgentMarketplaceError } from "../src/server/agent-marketplace";
import { AgentTemplates } from "../src/server/agent-templates";
import { AuthService } from "../src/server/auth-service";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { HostedSiteService } from "../src/server/hosted-site-service";
import { RemoteControlPlane } from "../src/server/remote-control-plane";
import { StudioExploreService } from "../src/server/studio-explore";
import {
  type AccountCall,
  type Answer,
  failure,
  openAccountDatabase,
  SOURCE_IP,
  serveAccount,
} from "./account-test-server";
import { sqliteD1 } from "./sqlite-d1";
import { ticketKeys } from "./test-keys";

const database = openAccountDatabase();
const d1 = sqliteD1(database);
const repository = new D1AuthRepository(d1);
const service = new AuthService({ repository, delivery: null, exposeDevelopmentCode: true });

const remote = new RemoteControlPlane(
  {
    DB: d1,
    ...(await ticketKeys()),
  },
  { schedule: () => undefined },
);
const storage = new Miniflare(
  convertV4MiniflareOptions({
    modules: true,
    script: "",
    r2Buckets: { SKILLS: "account-deletion-skills", SITES: "account-deletion-sites" },
  }),
);
const { SKILLS: images, SITES: siteFiles } = await storage.getBindings<{ SKILLS: R2Bucket; SITES: R2Bucket }>();
let imageDeletesLeft = Number.POSITIVE_INFINITY;
const failingImages: R2Bucket = Object.create(images, {
  delete: {
    value: async (keys: string | string[]) => {
      if (imageDeletesLeft <= 0) throw new Error("The image bucket failed.");
      imageDeletesLeft -= 1;
      await images.delete(keys);
    },
  },
});
const templates = new AgentTemplates({ DB: d1, SKILLS: failingImages });
const deletion = createAccountDeletion({
  database: d1,
  hosts: d1,
  repository,
  remote: () => remote,
  avatars: null,
  templates,
  sites: new HostedSiteService(d1, siteFiles),
  explore: new StudioExploreService({ DB: d1, SKILLS: failingImages }),
  profileChanged: () => Effect.void,
});

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const imageKeys = Effect.fn("AccountDeletionServer.imageKeys")(function* () {
  const listed = yield* Effect.tryPromise(() => images.list());
  return listed.objects.map((object) => object.key);
});

const DELETION_ACTIONS: Partial<Record<string, "status" | "schedule" | "cancel">> = {
  GET: "status",
  POST: "schedule",
  DELETE: "cancel",
};

function route({ request, url, key, token, body }: AccountCall) {
  return Effect.gen(function* (): Effect.fn.Return<Answer, unknown> {
    if (key === "POST /v1/auth/email/start") {
      if (!isString(body.email)) return failure(400, "invalid_email", "Enter a valid email address.");
      return { status: 200, body: yield* service.startEmailSignIn(body.email, SOURCE_IP) };
    }
    if (key === "POST /test/tick") {
      if (!isNumber(body.now)) return failure(400, "invalid_now", "Pass the time.");
      return { status: 200, body: yield* deletion.tick(body.now) };
    }
    if (key === "GET /test/images") return { status: 200, body: { keys: yield* imageKeys() } };
    if (key === "POST /test/images") {
      const imageKey = body.key;
      if (!isString(imageKey)) return failure(400, "invalid_key", "Pass the image key.");
      yield* Effect.tryPromise(() => images.put(imageKey, "image"));
      return { status: 200, body: {} };
    }
    if (key === "GET /test/site-files") {
      const listed = yield* Effect.tryPromise(() => siteFiles.list());
      return { status: 200, body: { keys: listed.objects.map((object) => object.key) } };
    }
    if (key === "GET /test/site-file") {
      const file = yield* Effect.tryPromise(() => siteFiles.get(url.searchParams.get("key") ?? ""));
      return { status: 200, body: { text: file ? yield* Effect.tryPromise(() => file.text()) : "" } };
    }
    if (key === "POST /test/site-files") {
      const { key: fileKey, text } = body;
      if (!isString(fileKey) || !isString(text)) return failure(400, "invalid_key", "Pass the file.");
      yield* Effect.tryPromise(() => siteFiles.put(fileKey, text));
      return { status: 200, body: {} };
    }
    if (key === "POST /test/image-deletes") {
      imageDeletesLeft = isNumber(body.left) ? body.left : Number.POSITIVE_INFINITY;
      return { status: 200, body: {} };
    }
    const templateId = /^\/v1\/agent-templates\/([^/]+)$/u.exec(url.pathname)?.[1];
    if (templateId && request.method === "GET") return { status: 200, body: yield* templates.get(templateId) };
    if (!token) return failure(401, "unauthorized", "Sign in is required.");
    const user = yield* service.authenticate(token);
    if (!user) return failure(401, "unauthorized", "The session is invalid.");
    if (key === "GET /v1/me") return { status: 200, body: user };
    if (key === "POST /v1/agent-templates") {
      return {
        status: 200,
        body: yield* templates.publish({
          user,
          sourceAgentId: body.sourceAgentId,
          snapshot: body.snapshot,
          avatar: { bytes: pngHeader(1, 1), mimeType: "image/png" },
          card: pngHeader(1200, 630),
        }),
      };
    }
    if (templateId && request.method === "DELETE") {
      yield* templates.unpublish(user.id, templateId);
      return { status: 200, body: { deleted: true } };
    }
    const action = url.pathname === "/v1/me/deletion" ? DELETION_ACTIONS[request.method ?? ""] : undefined;
    if (action) return { status: 200, body: yield* deletion[action](user.id) };
    return failure(404, "not_found", "Not found.");
  }).pipe(
    Effect.catchIf(
      (error) => error instanceof AgentMarketplaceError,
      (error) => Effect.succeed(failure(error.status, error.code, error.message)),
    ),
  );
}

serveAccount(service, route, async () => {
  database.close();
  await storage.dispose();
});
