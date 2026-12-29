import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAvatarMimeType, isValidAvatarImage } from "@openbot/contracts/avatar-images";
import {
  type AgentPictureReply,
  type AvatarImageInput,
  type ClientAgentSummary,
  IPC_ENDPOINTS,
  LOCAL_SERVER_ID,
} from "@openbot/contracts/ipc";
import { Deferred, Effect } from "effect";
import { type BrowserWindow, type NativeImage, nativeImage } from "electron";
import type { AgentService } from "../backend/agent-service";
import type { RemoteServerManager } from "./remote-server-manager";
import { sendToRenderer } from "./renderer-ipc";

const NOTIFICATION_WAIT_MS = 1_500;
const DRAWING_LIMIT_MS = 15_000;
const SAVED_PICTURE_LIMIT = 100;

export type AgentPictureLookup = (
  serverId: string,
  agent: ClientAgentSummary | undefined,
) => NativeImage | null | Promise<NativeImage | null>;

export interface AgentNotificationPictureDependencies {
  getMainWindow: () => BrowserWindow | null;
  getAgentService: () => Pick<AgentService, "resolveAvatar"> | null;
  getRemoteServerManager: () => Pick<RemoteServerManager, "agentWithColor" | "downloadAgentAvatar"> | null;
}

export class AgentNotificationPictures {
  readonly #dependencies: AgentNotificationPictureDependencies;
  readonly #saved = new Map<string, NativeImage>();
  readonly #drawing = new Map<string, Promise<NativeImage | null>>();
  readonly #replies = new Map<string, Deferred.Deferred<Uint8Array | null>>();

  constructor(dependencies: AgentNotificationPictureDependencies) {
    this.#dependencies = dependencies;
  }

  readonly lookup: AgentPictureLookup = (serverId, listed) => {
    if (!listed) return null;
    const agent =
      serverId === LOCAL_SERVER_ID
        ? listed
        : (this.#dependencies.getRemoteServerManager()?.agentWithColor(serverId, listed) ?? listed);
    const key = pictureKey(serverId, agent);
    const saved = this.#saved.get(key);
    if (saved) return saved;
    const drawing = this.#drawing.get(key) ?? this.#start(key, serverId, agent);
    return Effect.runPromise(
      Effect.promise(() => drawing).pipe(
        Effect.timeoutOrElse({ duration: NOTIFICATION_WAIT_MS, orElse: () => Effect.succeed(null) }),
      ),
    );
  };

  readonly answer = ({ requestId, png }: AgentPictureReply): void => {
    const reply = this.#replies.get(requestId);
    if (reply) Deferred.doneUnsafe(reply, Effect.succeed(png));
  };

  #start(key: string, serverId: string, agent: ClientAgentSummary): Promise<NativeImage | null> {
    const drawing = Effect.runPromise(
      this.#draw(key, serverId, agent).pipe(Effect.catchCause(() => Effect.succeed(null))),
    ).finally(() => this.#drawing.delete(key));
    this.#drawing.set(key, drawing);
    return drawing;
  }

  readonly #draw = Effect.fn("AgentNotificationPictures.draw")(function* (
    this: AgentNotificationPictures,
    key: string,
    serverId: string,
    agent: ClientAgentSummary,
  ) {
    const photo = agent.avatarUrl ? yield* this.#photo(serverId, agent.id, agent.avatarUrl) : null;
    const png = yield* this.#requestDrawing(agent, photo);
    if (!png) return null;
    const picture = nativeImage.createFromBuffer(Buffer.from(png));
    if (picture.isEmpty()) return null;
    if (photo || !agent.avatarUrl) this.#save(key, picture);
    return picture;
  });

  readonly #requestDrawing = Effect.fn("AgentNotificationPictures.requestDrawing")(function* (
    this: AgentNotificationPictures,
    agent: ClientAgentSummary,
    photo: AvatarImageInput | null,
  ) {
    const requestId = randomUUID();
    const reply = yield* Deferred.make<Uint8Array | null>();
    this.#replies.set(requestId, reply);
    const sent = sendToRenderer(this.#dependencies.getMainWindow(), IPC_ENDPOINTS.notifications.agentPictureRequested, {
      requestId,
      avatarSeed: agent.avatarSeed,
      avatarHue: agent.avatarHue,
      avatarColor: agent.avatarColor ?? null,
      photo,
    });
    const png = sent
      ? Deferred.await(reply).pipe(
          Effect.timeoutOrElse({ duration: DRAWING_LIMIT_MS, orElse: () => Effect.succeed(null) }),
        )
      : Effect.succeed(null);
    return yield* png.pipe(Effect.ensuring(Effect.sync(() => this.#replies.delete(requestId))));
  });

  readonly #photo = Effect.fn("AgentNotificationPictures.photo")(function* (
    this: AgentNotificationPictures,
    serverId: string,
    agentId: string,
    avatarUrl: string,
  ) {
    const photo =
      serverId === LOCAL_SERVER_ID
        ? yield* this.#localPhoto(agentId).pipe(Effect.catchCause(() => Effect.succeed(null)))
        : yield* this.#remotePhoto(serverId, agentId, avatarUrl).pipe(Effect.catchCause(() => Effect.succeed(null)));
    if (!photo) return null;
    const { mimeType, bytes } = photo;
    return isAvatarMimeType(mimeType) && isValidAvatarImage(mimeType, bytes) ? { mimeType, bytes } : null;
  });

  readonly #localPhoto = Effect.fn("AgentNotificationPictures.localPhoto")(function* (
    this: AgentNotificationPictures,
    agentId: string,
  ) {
    const avatar = this.#dependencies.getAgentService()?.resolveAvatar(agentId);
    if (!avatar) return null;
    const bytes = yield* Effect.tryPromise(() => readFile(avatar.path));
    return { mimeType: avatar.mimeType, bytes: new Uint8Array(bytes) };
  });

  readonly #remotePhoto = Effect.fn("AgentNotificationPictures.remotePhoto")(function* (
    this: AgentNotificationPictures,
    serverId: string,
    agentId: string,
    avatarUrl: string,
  ) {
    const remoteServers = this.#dependencies.getRemoteServerManager();
    const version = URL.parse(avatarUrl)?.searchParams.get("v");
    if (!remoteServers || !version) return null;
    return yield* remoteServers.downloadAgentAvatar(agentId, serverId, version);
  });

  #save(key: string, picture: NativeImage): void {
    this.#saved.set(key, picture);
    for (const oldest of this.#saved.keys()) {
      if (this.#saved.size <= SAVED_PICTURE_LIMIT) break;
      this.#saved.delete(oldest);
    }
  }
}

function pictureKey(serverId: string, agent: ClientAgentSummary): string {
  return JSON.stringify(
    agent.avatarUrl
      ? [serverId, agent.id, agent.avatarUrl]
      : [agent.avatarSeed, agent.avatarHue, agent.avatarColor ?? null],
  );
}
