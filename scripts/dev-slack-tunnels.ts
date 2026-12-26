import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { createOpenBotLogger } from "@openbot/logging";

import { openSignalAndApiTunnels, signalTunnelUrl, type TunnelledSpec } from "./dev-tunnels";

const logger = createOpenBotLogger("dev-slack");

const SLACK_FILE = ".env.slack-dev";
const DEVELOPMENT_SLACK_APP_ID = "A0C5G5XGS83";

function readSlackSigningSecret(file: string): string | undefined {
  const fromShell = process.env.OPENBOT_DEV_SLACK_SIGNING_SECRET;
  if (fromShell || !existsSync(file)) return fromShell;
  return readFileSync(file, "utf8")
    .split("\n")
    .map((line) => /^\s*(?:export\s+)?OPENBOT_DEV_SLACK_SIGNING_SECRET\s*=\s*(.*?)\s*$/u.exec(line)?.[1])
    .findLast((value) => value !== undefined)
    ?.replace(/^(['"])(.*)\1$/u, "$2");
}

export async function attachSlackTunnels(specs: TunnelledSpec[], projectRoot: string): Promise<() => void> {
  const signingSecret = readSlackSigningSecret(join(projectRoot, SLACK_FILE));
  if (!signingSecret) {
    throw new Error(`--slack needs OPENBOT_DEV_SLACK_SIGNING_SECRET in ${SLACK_FILE} or the shell.`);
  }
  const callbackPort = String(await freePort());
  const { signalUrl, apiUrl, close } = await openSignalAndApiTunnels(specs, "--slack");
  const tunnelled = {
    REMOTE_SIGNAL_URL: signalTunnelUrl(signalUrl),
    SLACK_DEV_PUBLIC_ORIGIN: apiUrl,
    OPENBOT_DEV_SLACK_CALLBACK_PORT: callbackPort,
  };
  for (const spec of specs) {
    Object.assign(spec.env, tunnelled);
    if (spec.name === "remote") spec.env.SLACK_SIGNING_SECRET = `${DEVELOPMENT_SLACK_APP_ID}:${signingSecret}`;
  }
  logger.info(
    `Set the development Slack app's request URL to ${signalUrl}/v1/slack/events and its redirect URL to ${apiUrl}/v2/slack/callback.`,
  );
  return close;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("No free port for the Slack install listener."))));
    });
  });
}
