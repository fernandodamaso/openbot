import { createHash, randomBytes, webcrypto } from "node:crypto";
import { GAME_ENGINE_SCRIPT } from "@openbot/contracts/game-studio";
import { hostedLiveClient } from "@openbot/contracts/live-app-client";
import {
  decodeLiveOwnerData,
  decodeLiveSealedAnswers,
  LIVE_ANSWER_IV_BYTES,
  LIVE_ANSWER_KEY_BYTES,
  LIVE_ANSWER_KEY_INFO,
  LIVE_APP_PATH,
  type LiveAppConfig,
  type LiveOwnerData,
  type LiveSealedAnswer,
  liveAppConfig,
} from "@openbot/contracts/live-apps";
import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { type StudioAnswer, studioAnswerFields } from "@openbot/contracts/studio-apps";
import { Effect, Schema } from "effect";
import { causeHelpers } from "../backend/effect-boundary";
import { gamePageSource } from "./game-page";

const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const REQUEST_TIMEOUT_MS = 15_000;
const LIVE_WORD = /\bopenbot\b/u;
const HEAD_START = /<head(?:\s[^>]*)?>/iu;
const DOCTYPE = /^\s*<!doctype[^>]*>/iu;

export interface LiveKeys {
  ownerKey: string;
  privateKey: string;
  publicKey: string;
}

export interface LiveLink {
  url: string;
  live: LiveKeys;
}

export class LiveLinkFailure extends Schema.TaggedError<LiveLinkFailure>()("LiveLinkFailure", {
  cause: Schema.Defect(),
}) {}

const { io } = causeHelpers(LiveLinkFailure);

export function isLiveKeys(value: unknown): value is LiveKeys {
  return isDynamicRecord(value) && isString(value.ownerKey) && isString(value.privateKey) && isString(value.publicKey);
}

export function usesLiveFeatures(html: string): boolean {
  return LIVE_WORD.test(html) || (!!gamePageSource(html) && html.includes(GAME_ENGINE_SCRIPT));
}

export const createLiveKeys = Effect.fn("StudioLiveLink.createKeys")(function* () {
  return yield* io(async (): Promise<LiveKeys> => {
    const pair = await webcrypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
    const [privateKey, publicKey] = await Promise.all([
      webcrypto.subtle.exportKey("pkcs8", pair.privateKey),
      webcrypto.subtle.exportKey("raw", pair.publicKey),
    ]);
    return {
      ownerKey: randomBytes(32).toString("base64url"),
      privateKey: Buffer.from(privateKey).toString("base64"),
      publicKey: Buffer.from(publicKey).toString("base64"),
    };
  });
});

export function livePage(html: string, { publicKey }: Pick<LiveKeys, "publicKey">): string {
  const script = `<script id="openbot-live">${hostedLiveClient(publicKey)}</script>`;
  const start = HEAD_START.exec(html) ?? DOCTYPE.exec(html);
  const at = start ? start.index + start[0].length : 0;
  return html.slice(0, at) + script + html.slice(at);
}

export function liveConfig({ ownerKey, publicKey }: LiveKeys): LiveAppConfig {
  return liveAppConfig(createHash("sha256").update(ownerKey).digest("hex"), publicKey);
}

async function openAnswer(answer: LiveSealedAnswer, privateKey: webcrypto.CryptoKey): Promise<StudioAnswer | null> {
  const id = createHash("sha256").update(answer.sealed).digest("hex").slice(0, 24);
  try {
    const bytes = Buffer.from(answer.sealed, "base64");
    const salt = bytes.subarray(0, LIVE_ANSWER_KEY_BYTES);
    const text = LIVE_ANSWER_KEY_BYTES + LIVE_ANSWER_IV_BYTES;
    const { subtle } = webcrypto;
    const theirs = await subtle.importKey("raw", salt, CURVE, false, []);
    const secret = await subtle.deriveBits({ name: "ECDH", public: theirs }, privateKey, 256);
    const key = await subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info: Buffer.from(LIVE_ANSWER_KEY_INFO) },
      await subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]),
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const iv = bytes.subarray(LIVE_ANSWER_KEY_BYTES, text);
    const opened = await subtle.decrypt({ name: "AES-GCM", iv }, key, bytes.subarray(text));
    const fields = studioAnswerFields(JSON.parse(Buffer.from(opened).toString("utf8")));
    return fields && { id, at: answer.at, form: answer.form, test: false, fields };
  } catch {
    return null;
  }
}

type OwnerRequest = { upTo: number } | { what: "shared" | "scores"; key?: string };

function hasNoLiveData({ status }: Response): boolean {
  return status === 401 || status === 404;
}

function ownerCall<Value>(
  link: LiveLink,
  method: "GET" | "POST" | "DELETE",
  path: string,
  decode: (value: unknown) => Value | null,
  body?: OwnerRequest,
) {
  return io(async (): Promise<Value | null> => {
    const response = await fetch(new URL(`${LIVE_APP_PATH}${path}`, link.url), {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${link.live.ownerKey}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (hasNoLiveData(response)) return null;
    const value = response.ok ? decode(await response.json()) : null;
    if (value === null) throw new Error(`The live app answered ${response.status}.`);
    return value;
  });
}

export const collectLiveAnswers = Effect.fn("StudioLiveLink.collectAnswers")(function* <Failure>(
  link: LiveLink,
  save: (answers: StudioAnswer[]) => Effect.Effect<void, Failure>,
) {
  const key = yield* io(() =>
    webcrypto.subtle.importKey("pkcs8", Buffer.from(link.live.privateKey, "base64"), CURVE, false, ["deriveBits"]),
  );
  for (let after = 0; ; ) {
    const page = yield* ownerCall(link, "GET", `owner/answers?after=${after}`, decodeLiveSealedAnswers);
    const last = page?.answers.at(-1);
    if (!page || !last) return;
    const opened = yield* io(() => Promise.all(page.answers.map((answer) => openAnswer(answer, key))));
    yield* save(opened.filter((answer) => answer !== null));
    yield* ownerCall(link, "POST", "owner/received", accepted, { upTo: last.id });
    if (!page.more) return;
    after = last.id;
  }
});

export function readLiveData(link: LiveLink): Effect.Effect<LiveOwnerData | null, LiveLinkFailure> {
  return ownerCall(link, "GET", "owner/data", decodeLiveOwnerData);
}

export function resetLiveData(link: LiveLink, what: "shared" | "scores", key?: string) {
  return ownerCall(link, "POST", "owner/reset", accepted, { what, ...(key === undefined ? {} : { key }) });
}

export function deleteLiveData(link: LiveLink) {
  return ownerCall(link, "DELETE", "owner", accepted);
}

function accepted(value: unknown): true | null {
  return isDynamicRecord(value) && value.ok === true ? true : null;
}
