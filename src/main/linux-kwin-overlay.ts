import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Message, type MessageBus, sessionBus } from "@particle/dbus-next";
import { Effect, Schema, Semaphore } from "effect";
import { onKdeDesktop } from "./linux-tiling-desktop";
import { inWaylandSession } from "./linux-wayland-output";

const logger = createOpenBotLogger("linux-kwin-overlay");

const KWIN = "org.kde.KWin";
const SCRIPTING_PATH = "/Scripting";
const SCRIPTING = "org.kde.kwin.Scripting";
const ANSWER_TIMEOUT = "5 seconds";
const OVERLAYS_ON_ALL_DESKTOPS = `for (const window of workspace.windowList()) {
  if (window.dock && window.pid === ${process.pid}) window.onAllDesktops = true;
}
`;
const oneAtATime = Semaphore.makeUnsafe(1);

class KwinRequestFailure extends Schema.TaggedError<KwinRequestFailure>()("KwinRequestFailure", {
  cause: Schema.Defect(),
}) {}

const decodeScriptId = Schema.decodeUnknownEffect(
  Schema.Tuple([Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))]),
);

const attempt = <Value>(run: () => Promise<Value>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new KwinRequestFailure({ cause }) });

const openSessionBus = Effect.acquireRelease(
  Effect.try({
    try: () => sessionBus().on("error", () => undefined),
    catch: (cause) => new KwinRequestFailure({ cause }),
  }),
  (opened) => Effect.sync(() => opened.disconnect()),
);

const scriptFolder = Effect.acquireRelease(
  attempt(() => mkdtemp(join(tmpdir(), "openbot-kwin-"))),
  (folder) => Effect.ignore(attempt(() => rm(folder, { recursive: true, force: true }))),
);

function callKwin(bus: MessageBus, message: ConstructorParameters<typeof Message>[0]) {
  return attempt(() => bus.call(new Message({ destination: KWIN, ...message }))).pipe(
    Effect.map((reply) => reply?.body),
  );
}

const runOverlayScript = Effect.fn("LinuxKwinOverlay.runScript")(
  function* () {
    const bus = yield* openSessionBus;
    const path = join(yield* scriptFolder, "overlays.js");
    yield* attempt(() => writeFile(path, OVERLAYS_ON_ALL_DESKTOPS));
    const name = `openbot-overlays-${randomUUID()}`;
    yield* Effect.addFinalizer(() =>
      callKwin(bus, {
        path: SCRIPTING_PATH,
        interface: SCRIPTING,
        member: "unloadScript",
        signature: "s",
        body: [name],
      }).pipe(Effect.timeout(ANSWER_TIMEOUT), Effect.ignore),
    );
    const loaded = yield* callKwin(bus, {
      path: SCRIPTING_PATH,
      interface: SCRIPTING,
      member: "loadScript",
      signature: "ss",
      body: [path, name],
    });
    const [id] = yield* decodeScriptId(loaded);
    yield* callKwin(bus, { path: `${SCRIPTING_PATH}/Script${id}`, interface: "org.kde.kwin.Script", member: "run" });
  },
  Effect.timeout(ANSWER_TIMEOUT),
  Effect.scoped,
);

export function showOverlaysOnAllKwinDesktops(): void {
  if (!onKdeDesktop(process.env) || !inWaylandSession()) return;
  Effect.runFork(
    runOverlayScript().pipe(
      oneAtATime.withPermits(1),
      Effect.catch((error) =>
        Effect.sync(() => logger.warn("KWin refused to show the overlays on all desktops:", toLogValue(error))),
      ),
    ),
  );
}
