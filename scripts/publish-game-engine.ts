import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import {
  GAME_ENGINE_FILES,
  HOSTED_GAME_ENGINE_LICENSE,
  type HostedGameEngineEncoding,
  hostedGameEngineKey,
  hostedGameEngineType,
} from "@openbot/contracts/game-studio";
import { Effect } from "effect";
import { GameEngine } from "../src/main/game-engine";
import { gameEngineScript } from "../src/main/game-engine-protocol";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = join(ROOT, ".openbot-build", "hosted-game-engine");
const BUCKETS = ["openbot-sites", "openbot-sites-test"];
const LICENSE_NOTE = `/*! Godot Engine, MIT license: ${HOSTED_GAME_ENGINE_LICENSE} */\n`;

const { values } = parseArgs({
  options: { bucket: { type: "string" }, remote: { type: "boolean", default: false }, persist: { type: "string" } },
});
if (values.bucket !== undefined && !BUCKETS.includes(values.bucket))
  throw new Error(`Use --bucket=${BUCKETS.join(" or --bucket=")}.`);

const engine = new GameEngine({ directory: join(ROOT, ".openbot-build", "game-engine"), target: "linux-x64" });
const files = new Map([[HOSTED_GAME_ENGINE_LICENSE, readFileSync(join(ROOT, "build", "licenses", "Godot-LICENSE"))]]);
for (const [file, { name }] of GAME_ENGINE_FILES) {
  const bytes = await Effect.runPromise(engine.webFile("web", name));
  files.set(file, file === "boot.js" ? Buffer.concat([Buffer.from(LICENSE_NOTE), gameEngineScript(bytes)]) : bytes);
}
await Effect.runPromise(engine.dispose());

function packed(bytes: Uint8Array, encoding: HostedGameEngineEncoding) {
  if (encoding === "gzip") return gzipSync(bytes, { level: 9 });
  return brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.byteLength },
  });
}

const uploads = [...files].flatMap(([file, bytes]) =>
  (["br", "gzip"] as const).map((encoding) => ({
    file,
    key: hostedGameEngineKey(file, encoding),
    size: bytes.byteLength,
    stored: packed(bytes, encoding),
  })),
);

for (const { file, key, size, stored } of uploads) {
  const path = join(OUTPUT, key);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, stored);
  process.stdout.write(`${key}: ${size} bytes, ${stored.byteLength} bytes stored\n`);
  if (values.bucket === undefined) continue;
  const place = values.remote ? ["--remote"] : ["--local", ...(values.persist ? ["--persist-to", values.persist] : [])];
  const result = spawnSync(
    join(ROOT, "node_modules/.bin/wrangler"),
    [
      "r2",
      "object",
      "put",
      `${values.bucket}/${key}`,
      "--file",
      path,
      "--content-type",
      hostedGameEngineType(file) ?? "application/octet-stream",
      ...place,
    ],
    { cwd: join(ROOT, "apps/site-router"), stdio: "inherit" },
  );
  if (result.status !== 0) throw new Error(`The upload of ${key} failed.`);
}
