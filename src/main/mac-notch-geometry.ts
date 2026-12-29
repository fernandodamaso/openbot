import { execFile } from "node:child_process";
import type { DynamicIslandNotchSize } from "@openbot/contracts/ipc";
import { Effect, Schema } from "effect";

const READ_TIMEOUT_MS = 5_000;
const NOTCH_SCRIPT = `
ObjC.import("AppKit");
const screens = $.NSScreen.screens;
const readings = [];
for (let index = 0; index < screens.count; index += 1) {
  const screen = screens.objectAtIndex(index);
  const id = ObjC.unwrap(screen.deviceDescription.objectForKey("NSScreenNumber"));
  const insets = screen.safeAreaInsets;
  const left = screen.auxiliaryTopLeftArea.size.width;
  const right = screen.auxiliaryTopRightArea.size.width;
  const width = screen.frame.size.width;
  if (![id, insets.top, left, right, width].every((value) => typeof value === "number")) {
    throw new Error("Unreadable screen geometry");
  }
  const notched = insets.top > 0 && left > 0 && right > 0;
  readings.push({ id, notch: notched ? { width: width - left - right, height: insets.top } : null });
}
JSON.stringify(readings);
`;

const PositiveNumber = Schema.Finite.check(Schema.isGreaterThan(0));
const decodeReadings = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.Finite,
        notch: Schema.NullOr(Schema.Struct({ width: PositiveNumber, height: PositiveNumber })),
      }),
    ),
  ),
);

export class MacNotchReadFailed extends Schema.TaggedError<MacNotchReadFailed>()("MacNotchReadFailed", {
  cause: Schema.Defect(),
}) {}

export const readMacNotches = Effect.fn("readMacNotches")(function* () {
  const output = yield* Effect.tryPromise({
    try: (signal) =>
      new Promise<string>((resolve, reject) => {
        execFile(
          "/usr/bin/osascript",
          ["-l", "JavaScript", "-e", NOTCH_SCRIPT],
          { timeout: READ_TIMEOUT_MS, signal },
          (error, stdout) => (error ? reject(error) : resolve(stdout)),
        );
      }),
    catch: (cause) => new MacNotchReadFailed({ cause }),
  });
  const readings = yield* decodeReadings(output.trim()).pipe(
    Effect.mapError((cause) => new MacNotchReadFailed({ cause })),
  );
  return new Map<number, DynamicIslandNotchSize | null>(
    readings.map((reading) => [
      reading.id,
      reading.notch && { width: Math.round(reading.notch.width), height: Math.round(reading.notch.height) },
    ]),
  );
});
