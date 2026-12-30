import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { readFcmServiceAccount } from "../apps/auth-api/src/server/android-notification-relay";
import {
  bindBuiltMainToObjects,
  builtConfigPath,
  deployObjectsWorker,
  objectSecrets,
  objectsWrangler,
} from "./auth-api-objects-worker";
import { assertServerModuleSize } from "./auth-api-server-size";

const logger = createOpenBotLogger("deploy-auth-api");

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(scriptsRoot, "..");
const apiRoot = join(projectRoot, "apps", "auth-api");
const executableSuffix = process.platform === "win32" ? ".exe" : "";
const bunExecutable = process.execPath;
const wranglerExecutable = join(projectRoot, "node_modules", ".bin", `wrangler${executableSuffix}`);
const cloudflareEnvironment = readCloudflareEnvironment(process.argv.slice(2));
const environmentArgs = cloudflareEnvironment ? ["--env", cloudflareEnvironment] : [];

interface WorkerSecret {
  name: string;
  value: string;
}

async function main(): Promise<void> {
  assertFcmServiceAccount();
  const secrets = plannedSecrets();
  const objectsWorkerSecrets = objectSecrets((name) => (process.env[name]?.trim() ? requiredSecret(name) : undefined));
  for (const secret of secrets) await putSecret(secret);
  await run(wranglerExecutable, ["d1", "migrations", "apply", "DB", "--remote", ...environmentArgs], {
    label: "Remote D1 migrations",
  });
  await run(wranglerExecutable, ["d1", "migrations", "apply", "BILLING_DB", "--remote", ...environmentArgs], {
    label: "Remote billing D1 migrations",
  });
  await run(wranglerExecutable, ["d1", "migrations", "apply", "APPS_DB", "--remote", ...environmentArgs], {
    label: "Remote apps D1 migrations",
  });
  await run(wranglerExecutable, ["d1", "migrations", "apply", "HOST_DB", "--remote", ...environmentArgs], {
    label: "Remote host D1 migrations",
  });
  await run(wranglerExecutable, ["d1", "migrations", "apply", "SIGNIN_DB", "--remote", ...environmentArgs], {
    label: "Remote sign-in D1 migrations",
  });
  await run(bunExecutable, ["run", cloudflareEnvironment ? "build" : "build:account"], {
    label: "Auth API build",
    env: cloudflareEnvironment ? { CLOUDFLARE_ENV: cloudflareEnvironment } : undefined,
  });
  assertServerModuleSize();
  if (!cloudflareEnvironment) {
    await run(wranglerExecutable, ["deploy", "--config", "wrangler.email-relay.jsonc"], {
      label: "Email relay deployment",
    });
  }
  const environment = { ...process.env };
  delete environment.CLOUDFLARE_API_TOKEN;
  await deployObjectsWorker(apiRoot, objectsWorkerSecrets, objectsWrangler(projectRoot, apiRoot, environment), []);
  await deployMainWorker();
}

async function deployMainWorker(): Promise<void> {
  const original = bindBuiltMainToObjects(apiRoot);
  try {
    await run(wranglerExecutable, ["deploy", "--keep-vars", ...environmentArgs], {
      label: "Auth API deployment",
    });
  } finally {
    writeFileSync(builtConfigPath(apiRoot), original);
  }
}

function requiredSecret(name: string): string {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`${name} is missing from the decrypted production environment.`);
  if (value.startsWith("encrypted:"))
    throw new Error(`${name} is not decrypted. Check the environment decryption key.`);
  return value;
}

function plannedSecrets(): WorkerSecret[] {
  const secrets: WorkerSecret[] = [];
  secrets.push(plannedSecret("EMAIL_SMTP_PASSWORD"));
  secrets.push(...plannedOptionalSecret("EMAIL_SMTP_OVERFLOW_PASSWORD"));
  secrets.push(...plannedOptionalSecret("EMAIL_SMTP_OVERFLOW_2_PASSWORD"));
  secrets.push(...plannedOptionalSecret("EMAIL_SMTP_OVERFLOW_3_PASSWORD"));
  secrets.push(plannedSecret("SKILLS_ADMIN_TOKEN"));
  secrets.push(plannedSecret("SITE_REPORT_HASH_SECRET"));
  secrets.push(plannedSecret("REMOTE_TICKET_PRIVATE_JWK"));
  secrets.push(plannedSecret("REMOTE_TICKET_PUBLIC_JWKS"));
  secrets.push(plannedSecret("REMOTE_AUTH_WEBHOOK_SECRET"));
  assertStripeKeyMode();
  secrets.push(...plannedSecretSet("STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"));
  secrets.push(...plannedSecretSet("BOAT_API_KEY", "BOAT_WEBHOOK_SECRET"));
  if (cloudflareEnvironment === "test") secrets.push(...plannedOptionalSecret("HOSTED_SERVER_TEMPLATE"));
  secrets.push(...plannedOptionalSecret("GITHUB_APP_PRIVATE_KEY"));
  secrets.push(...plannedOptionalSecret("COMPANY_SIGN_IN_SECRET"));
  secrets.push(...plannedSecretSet("HOSTED_ARCHIVE_KEY_SECRET", "B2_WORKER_KEY_ID_EU", "B2_WORKER_APPLICATION_KEY_EU"));
  secrets.push(...plannedOptionalSecret("SERVER_CLAIMS_ADMIN_TOKEN"));
  secrets.push(...plannedOptionalSecret("LIVE_CREDITS_SECRET"));
  secrets.push(...plannedSecretSet("STORE_REVIEW_EMAIL", "STORE_REVIEW_CODE"));
  secrets.push(...plannedSecretSet("TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"));
  if (!cloudflareEnvironment) secrets.push(...plannedOptionalSecret("HOSTED_POOL_ALERT_WEBHOOK_URL"));
  secrets.push(...plannedSecretSet("SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_STATE_SECRET"));
  secrets.push(...plannedSecretSet("SLACK_ROUTE_PRIVATE_JWK", "SLACK_ROUTE_KEY_ID"));
  secrets.push(...plannedSecretSet("DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_STATE_SECRET"));
  secrets.push(...plannedSecretSet("DISCORD_ROUTE_PRIVATE_JWK", "DISCORD_ROUTE_KEY_ID"));
  secrets.push(...plannedSecretSet("TELEGRAM_BOT_ID", "TELEGRAM_BOT_USERNAME"));
  if (cloudflareEnvironment === "test") {
    secrets.push(...plannedTestAllowList());
    secrets.push(...plannedOptionalSecret("HOSTED_SERVERS_DEVELOPER_KEY"));
  }
  if (!cloudflareEnvironment) {
    secrets.push(plannedSecret("OPENPANEL_CLIENT_ID"));
    secrets.push(plannedSecret("OPENPANEL_CLIENT_SECRET"));
  }
  secrets.push(...plannedSecretSet("APNS_PRIVATE_KEY", "APNS_KEY_ID"));
  secrets.push(...plannedOptionalSecret("FCM_SERVICE_ACCOUNT"));
  secrets.push(...plannedOptionalSecret("NEAR_INTENTS_PARTNER_KEY"));
  secrets.push(...plannedOptionalSecret("RESEND_WEBHOOK_SECRET"));
  return secrets;
}

function plannedSecret(name: string): WorkerSecret {
  return { name, value: requiredSecret(name) };
}

async function putSecret({ name, value }: WorkerSecret): Promise<void> {
  await run(wranglerExecutable, ["secret", "put", name, ...environmentArgs], {
    input: `${value}\n`,
    label: `${name} secret`,
  });
}

function assertFcmServiceAccount(): void {
  const value = process.env.FCM_SERVICE_ACCOUNT?.trim();
  if (!value) return;
  if (value.startsWith("encrypted:"))
    throw new Error("FCM_SERVICE_ACCOUNT is not decrypted. Check the environment decryption key.");
  if (!readFcmServiceAccount(value)) throw new Error("FCM_SERVICE_ACCOUNT is not a Firebase service account key file.");
}

function assertStripeKeyMode(): void {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return;
  const live = key.startsWith("sk_live_") || key.startsWith("rk_live_");
  if (cloudflareEnvironment && live) {
    throw new Error(`STRIPE_SECRET_KEY is a live key. The ${cloudflareEnvironment} Worker takes only test keys.`);
  }
  if (!cloudflareEnvironment && !live)
    throw new Error("STRIPE_SECRET_KEY is not a live key. Production takes only live keys.");
}

function plannedTestAllowList(): WorkerSecret[] {
  const value = process.env.HOSTED_SERVERS_TEST_ALLOW_LIST?.trim();
  if (!value) {
    logger.info("HOSTED_SERVERS_TEST_ALLOW_LIST is not set. The Worker keeps its current allow list.");
    return [];
  }
  if (value.startsWith("encrypted:")) throw new Error("HOSTED_SERVERS_TEST_ALLOW_LIST is not decrypted.");
  if (value.split(",").some((entry) => entry.trim() === "*")) {
    throw new Error("HOSTED_SERVERS_TEST_ALLOW_LIST must name accounts, not `*`.");
  }
  return [{ name: "HOSTED_SERVERS_ALLOWED_USER_IDS", value }];
}

function plannedOptionalSecret(name: string): WorkerSecret[] {
  return process.env[name]?.trim() ? [plannedSecret(name)] : [];
}

function plannedSecretSet(...names: string[]): WorkerSecret[] {
  const present = names.filter((name) => process.env[name]?.trim());
  if (present.length === 0) {
    logger.info(`${names.join(", ")} are not set. The Worker keeps its current values.`);
    return [];
  }
  if (present.length !== names.length) {
    throw new Error(`Set all of ${names.join(", ")} in the decrypted production environment, or none.`);
  }
  return names.map(plannedSecret);
}

async function run(
  executable: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv | undefined; input?: string; label: string },
): Promise<void> {
  await new Promise<void>((resolveProcess, rejectProcess) => {
    const environment = { ...process.env, ...options.env };
    if (executable === wranglerExecutable) delete environment.CLOUDFLARE_API_TOKEN;
    const child = spawn(executable, args, {
      cwd: apiRoot,
      env: environment,
      shell: false,
      stdio: [options.input === undefined ? "inherit" : "pipe", "inherit", "inherit"],
    });
    child.once("error", rejectProcess);
    child.once("exit", (code, signal) => {
      if (code === 0) resolveProcess();
      else {
        rejectProcess(new Error(`${options.label} failed with ${signal ? `signal ${signal}` : `code ${code ?? 1}`}.`));
      }
    });
    if (options.input !== undefined) child.stdin?.end(options.input);
  });
}

function readCloudflareEnvironment(args: string[]): string | null {
  if (args.length === 0) return null;
  if (args.length === 2 && args[0] === "--env" && /^[a-z0-9-]+$/u.test(args[1] ?? "")) {
    return args[1] ?? null;
  }
  throw new Error("Use --env followed by a lowercase Cloudflare environment name.");
}

void main().catch((error) => {
  logger.error("Auth API deployment failed.", toLogValue(error));
  process.exitCode = 1;
});
