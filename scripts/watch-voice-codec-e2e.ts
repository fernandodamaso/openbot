import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { decodeWatchVoiceRequest } from "@openbot/contracts/watch-voice";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, ".openbot-build", "watch-voice-codec-e2e");
const SWIFT = {
  watch: join(ROOT, "apps/mobile/targets/watch/VoiceCodec.swift"),
  phone: join(ROOT, "apps/mobile/modules/watch/ios/WatchVoiceCodec.swift"),
  main: join(ROOT, "scripts/watch-voice-codec/main.swift"),
};
const KOTLIN = {
  watch: join(ROOT, "apps/mobile/wear/src/main/java/run/openbot/mobile/wear/voice/WatchVoiceCodec.kt"),
  phone: join(ROOT, "apps/mobile/modules/watch/android/src/main/java/run/openbot/watch/WatchVoiceCodec.kt"),
  main: join(ROOT, "scripts/watch-voice-codec/Main.kt"),
};
const KOTLIN_VERSION = "2.2.10";
const GRADLE_CACHE = join(homedir(), ".gradle", "caches", "modules-2", "files-2.1");
const COMPILER = [
  ["org.jetbrains.kotlin", "kotlin-compiler-embeddable", KOTLIN_VERSION],
  ["org.jetbrains.kotlin", "kotlin-stdlib", KOTLIN_VERSION],
  ["org.jetbrains.kotlin", "kotlin-script-runtime", KOTLIN_VERSION],
  ["org.jetbrains.kotlin", "kotlin-reflect", null],
  ["org.jetbrains.kotlin", "kotlin-daemon-embeddable", KOTLIN_VERSION],
  ["org.jetbrains.intellij.deps", "trove4j", null],
  ["org.jetbrains.kotlinx", "kotlinx-coroutines-core-jvm", null],
  ["org.jetbrains", "annotations", null],
] as const;
const RATE = 16_000;
const FRAME = 1_600;
const FRAMES = 50;
const SPEECH_FRAMES = 48;
const MINIMUM_SNR_DB = 20;
const BURST_FRAMES = 15;
const REPLY_FRAME = 4_800;

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

function run(command: string, args: string[], input?: Uint8Array): Buffer {
  const result = spawnSync(command, args, { input, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed: ${result.stderr.toString("utf8").slice(0, 2_000)}`);
  return result.stdout;
}

function jar(group: string, artifact: string, version: string | null): string {
  const base = join(GRADLE_CACHE, group, artifact);
  if (!existsSync(base)) throw new Error(`Missing ${group}:${artifact}. Build the wear module once.`);
  const chosen =
    version ??
    readdirSync(base)
      .filter((name) => !name.includes("-"))
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))
      .at(-1);
  if (!chosen) throw new Error(`Missing ${group}:${artifact}.`);
  for (const hash of readdirSync(join(base, chosen))) {
    const path = join(base, chosen, hash, `${artifact}-${chosen}.jar`);
    if (existsSync(path)) return path;
  }
  throw new Error(`Missing ${artifact}-${chosen}.jar.`);
}

function speechLike(): Int16Array {
  const samples = new Int16Array(FRAME * FRAMES);
  let noise = 1;
  for (let index = 0; index < samples.length; index += 1) {
    const time = index / RATE;
    noise = (noise * 48_271) % 2_147_483_647;
    const loud = Math.max(0, Math.sin(2 * Math.PI * 1.7 * time));
    const voice = Math.sin(2 * Math.PI * 170 * time) + 0.5 * Math.sin(2 * Math.PI * 510 * time);
    const hiss = (noise / 2_147_483_647 - 0.5) * 0.02;
    samples[index] = Math.round(Math.max(-1, Math.min(1, loud * voice * 0.6 + hiss)) * 32_767);
  }
  samples.fill(32_767, FRAME * SPEECH_FRAMES, FRAME * SPEECH_FRAMES + 200);
  samples.fill(-32_768, FRAME * SPEECH_FRAMES + 200, FRAME * SPEECH_FRAMES + 400);
  return samples;
}

function snr(original: Int16Array, decoded: Int16Array): number {
  let signal = 0;
  let error = 0;
  for (let index = 0; index < original.length; index += 1) {
    const sample = original[index] ?? 0;
    signal += sample * sample;
    error += (sample - (decoded[index] ?? 0)) ** 2;
  }
  return 10 * Math.log10(signal / Math.max(1, error));
}

function samplesOf(bytes: Buffer): Int16Array {
  return Int16Array.from({ length: bytes.length / 2 }, (_, index) => bytes.readInt16LE(index * 2));
}

function swiftBlocks(framed: Buffer): Buffer[] {
  const blocks: Buffer[] = [];
  for (let at = 0; at < framed.length; ) {
    const length = framed.readUInt32LE(at);
    blocks.push(framed.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return blocks;
}

function swiftFrames(blocks: readonly Buffer[]): Buffer {
  return Buffer.concat(
    blocks.flatMap((block) => {
      const length = Buffer.alloc(4);
      length.writeUInt32LE(block.length);
      return [length, block];
    }),
  );
}

const lines = (output: Buffer) => output.toString("utf8").trim().split("\n");
const withoutPackage = (path: string) => readFileSync(path, "utf8").replace(/^package .*$/mu, "");

mkdirSync(join(OUT, "classes"), { recursive: true });
const swiftBinary = join(OUT, "codec-swift");
run("xcrun", ["swiftc", SWIFT.watch, SWIFT.main, "-o", swiftBinary]);
const classes = join(OUT, "classes");
const compiler = COMPILER.map(([group, artifact, version]) => jar(group, artifact, version));
const stdlib = jar("org.jetbrains.kotlin", "kotlin-stdlib", KOTLIN_VERSION);
run("java", [
  "-cp",
  compiler.join(":"),
  "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler",
  "-no-stdlib",
  "-no-reflect",
  "-classpath",
  stdlib,
  "-d",
  classes,
  KOTLIN.watch,
  KOTLIN.main,
]);
const kotlin = (mode: string, input: string[]) =>
  lines(
    run(
      "java",
      ["-cp", `${classes}:${stdlib}`, "run.openbot.mobile.wear.interop.MainKt", mode],
      Buffer.from(`${input.join("\n")}\n`),
    ),
  );

const original = speechLike();
const pcm = Buffer.alloc(original.length * 2);
for (const [index, sample] of original.entries()) pcm.writeInt16LE(sample, index * 2);
const pcmFrames = Array.from({ length: FRAMES }, (_, index) =>
  pcm.subarray(index * FRAME * 2, (index + 1) * FRAME * 2).toString("base64"),
);

const swiftEncoded = swiftBlocks(run(swiftBinary, ["encode", String(FRAME)], pcm));
const kotlinEncoded = kotlin("encode", pcmFrames).map((line) => Buffer.from(line, "base64"));
const swiftDecoded = run(swiftBinary, ["decode"], swiftFrames(kotlinEncoded));
const kotlinDecoded = Buffer.concat(
  kotlin(
    "decode",
    swiftEncoded.map((block) => block.toString("base64")),
  ).map((line) => Buffer.from(line, "base64")),
);
const lateBlock = swiftEncoded[30];
const aloneDecoded = lateBlock ? run(swiftBinary, ["decode"], swiftFrames([lateBlock])) : Buffer.alloc(0);
const speechSamples = FRAME * SPEECH_FRAMES;
const quality = snr(original.subarray(0, speechSamples), samplesOf(kotlinDecoded).subarray(0, speechSamples));
const call = "0a1b2c3d-1111";

const burstFrames = Buffer.alloc(4);
burstFrames.writeUInt32LE(BURST_FRAMES);
const burst = lines(run(swiftBinary, ["burst", String(REPLY_FRAME)], burstFrames)).map((line) =>
  line.split(" ").map(Number),
);
const burstArrived = burst.reduce((total, [frames = 0]) => total + frames, 0);

const checks: Check[] = [
  {
    name: "the two Swift copies of the codec are the same",
    ok: readFileSync(SWIFT.watch).equals(readFileSync(SWIFT.phone)),
  },
  {
    name: "the two Kotlin copies of the codec are the same",
    ok: withoutPackage(KOTLIN.watch) === withoutPackage(KOTLIN.phone),
  },
  {
    name: "Swift and Kotlin encode to the same bytes",
    ok: swiftEncoded.length === FRAMES && Buffer.concat(swiftEncoded).equals(Buffer.concat(kotlinEncoded)),
    detail: `${swiftEncoded.length} and ${kotlinEncoded.length} blocks`,
  },
  {
    name: "Swift and Kotlin decode to the same samples",
    ok: swiftDecoded.length === pcm.length && swiftDecoded.equals(kotlinDecoded),
    detail: `${swiftDecoded.length} and ${kotlinDecoded.length} bytes`,
  },
  {
    name: "a block decodes alone, after lost blocks",
    ok: aloneDecoded.equals(kotlinDecoded.subarray(30 * FRAME * 2, 31 * FRAME * 2)),
  },
  {
    name: `the speech keeps more than ${MINIMUM_SNR_DB} dB`,
    ok: quality > MINIMUM_SNR_DB,
    detail: `${quality.toFixed(1)} dB`,
  },
  {
    name: "a frame of 100 ms stays small",
    ok: swiftEncoded.every((block) => block.length <= 6 + FRAME / 2),
    detail: `${swiftEncoded[0]?.length} bytes`,
  },
  {
    name: "a burst of 3 seconds of reply reaches the watch before its first answer",
    ok: burstArrived === BURST_FRAMES,
    detail: `${burstArrived} of ${BURST_FRAMES} frames in ${burst.length} messages, first after ${burst[0]?.[1]} ms`,
  },
  {
    name: "the phone reads a start request and refuses a broken one",
    ok:
      decodeWatchVoiceRequest(JSON.stringify({ type: "start", call, kind: "agent", serverId: "s", id: "a" }))?.type ===
        "start" &&
      decodeWatchVoiceRequest(JSON.stringify({ type: "start", call, kind: "file", serverId: "s", id: "a" })) === null &&
      decodeWatchVoiceRequest(JSON.stringify({ type: "mute", call })) === null &&
      decodeWatchVoiceRequest("{") === null,
  },
];
for (const check of checks)
  process.stdout.write(`${check.ok ? "PASS" : "FAIL"} ${check.name}${check.detail ? ` (${check.detail})` : ""}\n`);
const report = join(OUT, "report.json");
writeFileSync(report, `${JSON.stringify({ passed: checks.every((check) => check.ok), checks }, null, 2)}\n`);
process.stdout.write(`Report: ${report}\n`);
if (!checks.every((check) => check.ok)) process.exit(1);
