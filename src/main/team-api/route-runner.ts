import type { ServerResponse } from "node:http";
import {
  decodeRunnerClaimRequest,
  decodeRunnerDoorRequest,
  decodeRunnerForgetSessionsRequest,
  decodeRunnerListFilesRequest,
  decodeRunnerOpenRequest,
  decodeRunnerReadFileRequest,
  decodeRunnerReadRequest,
  decodeRunnerRemoveFileRequest,
  decodeRunnerStartRequest,
  decodeRunnerStopRequest,
  decodeRunnerUseRequest,
  decodeRunnerWaitsRequest,
  decodeRunnerWriteFileRequest,
  decodeRunnerWriteRequest,
  RUNNER_CODECS,
  RUNNER_LIMITS,
  RUNNER_ROUTES,
  type RunnerDoorAnswer,
  type RunnerFileChangeAnswer,
  type RunnerFileEntry,
  type RunnerListFilesAnswer,
  type RunnerReadFileAnswer,
} from "@openbot/contracts/team-protocol/runner-v1";
import { sourceText } from "@openbot/i18n/source";
import { Effect } from "effect";
import { runCauseEffect } from "../../backend/effect-boundary";
import {
  isFileError,
  type RunnerFailure,
  RunnerOff,
  RunnerProcessGone,
  RunnerRefused,
  runnerRefused,
} from "../../backend/runners/runner-failure";
import type { RunnerHost } from "../../backend/runners/runner-process-host";
import type { FolderListing } from "../../backend/runners/sync-folder";
import { HttpError } from "./http-error";
import type { RouteOutcome, TeamApiRequestContext } from "./request-context";
import { parseJsonBody, readJson, validInput } from "./request-helpers";

const LISTING_KEPT_MS = 60_000;
const ENTRY_CHARACTERS = 150;
const PAGE_CHARACTERS = 700_000;
const listings = new Map<string, { listing: FolderListing; timer: ReturnType<typeof setTimeout> }>();

async function run<Answer>(operation: Effect.Effect<Answer, RunnerFailure>): Promise<Answer> {
  try {
    return await runCauseEffect(operation);
  } catch (error) {
    if (error instanceof RunnerProcessGone) throw new HttpError(404, error.message);
    if (error instanceof RunnerOff) throw new HttpError(409, error.message);
    if (error instanceof Error && (error instanceof RunnerRefused || isFileError(error)))
      throw new HttpError(400, error.message);
    throw error;
  }
}

function untilClosed(response: ServerResponse): Effect.Effect<never, RunnerFailure> {
  return Effect.callback((resume) => {
    const closed = () => resume(Effect.fail(runnerRefused("The home computer hung up.")));
    response.once("close", closed);
    return Effect.sync(() => response.off("close", closed));
  });
}

function keepListing(key: string, listing: FolderListing): void {
  clearTimeout(listings.get(key)?.timer);
  const timer = setTimeout(() => listings.delete(key), LISTING_KEPT_MS);
  timer.unref();
  listings.set(key, { listing, timer });
}

async function listFiles(runner: RunnerHost, body: unknown): Promise<RunnerListFilesAnswer> {
  const { homeId, folder, after } = decode(decodeRunnerListFilesRequest, body);
  const key = `${homeId}\n${folder}`;
  const kept = after === null ? undefined : listings.get(key)?.listing;
  const listing = kept ?? (await run(runner.folder(homeId).pipe(Effect.flatMap((side) => side.list(folder)))));
  if (listing.skipped.length > RUNNER_LIMITS.filesPerPage)
    throw new HttpError(400, sourceText("error.runner.tooManyLinks"));
  const start = after === null ? 0 : listing.files.findIndex((file) => file.path > after);
  const files = start === -1 ? [] : pageOf(listing.files.slice(start, start + RUNNER_LIMITS.filesPerPage));
  const more = start !== -1 && start + files.length < listing.files.length;
  if (more) keepListing(key, listing);
  return {
    files,
    skipped: kept ? [] : listing.skipped,
    next: more ? (files.at(-1)?.path ?? null) : null,
  };
}

function pageOf(files: readonly RunnerFileEntry[]): RunnerFileEntry[] {
  let characters = 0;
  return files.filter((file, index) => {
    characters += file.path.length + ENTRY_CHARACTERS;
    return index === 0 || characters <= PAGE_CHARACTERS;
  });
}

function decode<Value>(decoder: (value: unknown) => Value, body: unknown): Value {
  return validInput(decoder, body, sourceText("error.team.requestFailed"));
}

async function readFile(runner: RunnerHost, body: unknown): Promise<RunnerReadFileAnswer> {
  const { homeId, path, offset } = decode(decodeRunnerReadFileRequest, body);
  const piece = await run(runner.folder(homeId).pipe(Effect.flatMap((side) => side.read(path, offset))));
  return { data: piece.data.toString("base64"), end: piece.end };
}

async function writeFile(runner: RunnerHost, body: unknown): Promise<RunnerFileChangeAnswer> {
  const { homeId, path, uploadId, offset, data, finish } = decode(decodeRunnerWriteFileRequest, body);
  const applied = await run(
    runner
      .folder(homeId)
      .pipe(Effect.flatMap((side) => side.write(path, uploadId, offset, Buffer.from(data, "base64"), finish))),
  );
  return { applied };
}

async function removeFile(runner: RunnerHost, body: unknown): Promise<RunnerFileChangeAnswer> {
  const { homeId, path, expected } = decode(decodeRunnerRemoveFileRequest, body);
  return {
    applied: await run(runner.folder(homeId).pipe(Effect.flatMap((side) => side.remove(path, expected)))),
  };
}

export type RunnerRequestContext = Pick<TeamApiRequestContext, "json" | "method" | "request" | "response" | "url"> & {
  readonly member: Pick<TeamApiRequestContext["member"], "role">;
};

export interface RunnerDoors {
  use(homeId: string, inUse: boolean): Promise<void>;
  open(homeId: string): Promise<RunnerDoorAnswer>;
  openTrial(homeId: string): Promise<RunnerDoorAnswer>;
}

export async function routeRunner(
  context: RunnerRequestContext,
  runner: RunnerHost | undefined,
  doors?: RunnerDoors,
  signed?: { readonly homeId: string; readonly body: Buffer },
): Promise<RouteOutcome> {
  const { method, url, request, json, member } = context;
  if (method !== "POST" || !RUNNER_CODECS.has(url.pathname)) return "unmatched";
  if (!runner) throw new HttpError(400, sourceText("error.runner.off"));
  if (member.role !== "owner") throw new HttpError(403, sourceText("error.runner.ownerOnly"));
  const body = signed ? parseJsonBody(request, signed.body) : await readJson(request);
  if (signed && body.homeId !== signed.homeId) throw new HttpError(403, sourceText("error.runner.ownerOnly"));
  switch (url.pathname) {
    case RUNNER_ROUTES.open:
      return json(200, await run(runner.open(decode(decodeRunnerOpenRequest, body))));
    case RUNNER_ROUTES.use: {
      if (!doors) throw new HttpError(400, sourceText("error.team.requestFailed"));
      const { homeId, inUse } = decode(decodeRunnerUseRequest, body);
      await doors.use(homeId, inUse);
      return json(200, {});
    }
    case RUNNER_ROUTES.door: {
      if (!doors) throw new HttpError(400, sourceText("error.team.requestFailed"));
      const { homeId, trial } = decode(decodeRunnerDoorRequest, body);
      return json(200, await (trial ? doors.openTrial(homeId) : doors.open(homeId)));
    }
    case RUNNER_ROUTES.start:
      return json(200, await run(runner.start(decode(decodeRunnerStartRequest, body))));
    case RUNNER_ROUTES.claim:
      return json(200, await run(runner.claim(decode(decodeRunnerClaimRequest, body))));
    case RUNNER_ROUTES.read:
      return json(
        200,
        await run(Effect.raceFirst(runner.read(decode(decodeRunnerReadRequest, body)), untilClosed(context.response))),
      );
    case RUNNER_ROUTES.write:
      await run(runner.write(decode(decodeRunnerWriteRequest, body)));
      return json(200, {});
    case RUNNER_ROUTES.stop:
      await run(runner.stop(decode(decodeRunnerStopRequest, body)));
      return json(200, {});
    case RUNNER_ROUTES.waits:
      return json(200, { processIds: await run(runner.waits(decode(decodeRunnerWaitsRequest, body))) });
    case RUNNER_ROUTES.forgetSessions:
      await run(runner.forgetSessions(decode(decodeRunnerForgetSessionsRequest, body)));
      return json(200, {});
    case RUNNER_ROUTES.listFiles:
      return json(200, await listFiles(runner, body));
    case RUNNER_ROUTES.readFile:
      return json(200, await readFile(runner, body));
    case RUNNER_ROUTES.writeFile:
      return json(200, await writeFile(runner, body));
    case RUNNER_ROUTES.removeFile:
      return json(200, await removeFile(runner, body));
    default:
      return "unmatched";
  }
}
