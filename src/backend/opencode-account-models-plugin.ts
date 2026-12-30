import { OPENCODE_GO_PROVIDER } from "./opencode-config";
import type { OpenCodePlugin } from "./opencode-plugin";

const PLUGIN_ID = "openbot-account-models";

export const OPENCODE_ACCOUNT_MODELS_FILE = "saved-models.json";

export const OPENCODE_ACCOUNT_MODELS_PLUGIN: OpenCodePlugin = {
  id: PLUGIN_ID,
  source: `import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const GO = ${JSON.stringify(OPENCODE_GO_PROVIDER)};
const ACCOUNT = "opencode";
const FILE = fileURLToPath(new URL(${JSON.stringify(`./${OPENCODE_ACCOUNT_MODELS_FILE}`)}, import.meta.url));
const DEFAULT_SERVER = "https://opencode.ai/console";
const ANSWER_LIMIT_MS = 60_000;
const RENEWAL_LIMIT_MS = 5_000;
const RENEWAL_CHECK_MS = 15_000;
const RENEWAL_CHECKS = 20;
const RENEWAL_FAILED = Symbol("renewal failed");
const SECRET_NAME = /authorization|cookie|api[-_]?key|secret|password|token$/iu;
const OWN_GO_ENTRY = JSON.stringify(GO) + ":";
const SENT_VALUES = new Set(["settings", "headers", "options", "body"]);

const folderSettings = (directory) => {
  const texts = [];
  for (let folder = directory; folder !== homedir(); folder = dirname(folder)) {
    for (const place of [folder, join(folder, ".opencode")])
      for (const name of ["opencode.json", "opencode.jsonc"])
        try {
          texts.push(readFileSync(join(place, name), "utf8").replace(/"\\s+:/gu, '":'));
        } catch (error) {
          if (error.code !== "ENOENT" && error.code !== "ENOTDIR") texts.push(OWN_GO_ENTRY);
        }
    if (dirname(folder) === folder) break;
  }
  return texts;
};

const withoutSecrets = (value, sent = false) => {
  if (Array.isArray(value)) return value.map((item) => withoutSecrets(item, sent));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name]) => !sent || !SECRET_NAME.test(name))
      .map(([name, item]) => [name, withoutSecrets(item, sent || SENT_VALUES.has(name))]),
  );
};

const readSaved = () => {
  try {
    const saved = JSON.parse(readFileSync(FILE, "utf8"));
    return saved?.info?.id === GO && Array.isArray(saved.models) ? saved : null;
  } catch {
    return null;
  }
};

const removeFile = (file) => {
  try {
    rmSync(file, { force: true });
  } catch {}
};

const writeSaved = (saved) => {
  const text = JSON.stringify(saved);
  try {
    if (readFileSync(FILE, "utf8") === text) return;
  } catch {}
  const temporary = FILE + "." + process.pid + ".tmp";
  try {
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, FILE);
  } catch {
    removeFile(temporary);
  }
};

const readConnection = async (context) => {
  const connection = (await context.integration.get({ integrationID: ACCOUNT })).data.connections[0];
  return connection?.type === "credential" && !connection.status ? connection : null;
};

const renewed = (context, connection) => {
  let limit;
  const late = new Promise((done) => {
    limit = setTimeout(done, RENEWAL_LIMIT_MS, RENEWAL_FAILED);
  });
  const credential = context.integration.connection.resolve(connection).catch(() => RENEWAL_FAILED);
  return Promise.race([credential, late]).finally(() => clearTimeout(limit));
};

const savedSignIn = async (context, connection) => {
  const active = await readConnection(context);
  const account = readSaved()?.account;
  if (active?.id !== connection.id || !account || JSON.parse(account)[0] !== connection.id) return null;
  return { account, connection, unconfirmed: true };
};

const readSignIn = async (context) => {
  try {
    const connection = await readConnection(context);
    if (!connection) return null;
    const credential = await renewed(context, connection);
    if (credential === RENEWAL_FAILED) return await savedSignIn(context, connection);
    const secret = credential?.type === "oauth" ? credential.access : credential?.key;
    if (!secret) return null;
    const { server = DEFAULT_SERVER, orgID } = credential.metadata ?? {};
    const headers = { authorization: "Bearer " + secret, ...(orgID ? { "x-org-id": orgID } : {}) };
    return {
      account: JSON.stringify([connection.id, server, orgID ?? null]),
      connection,
      integration: orgID ? ACCOUNT + "#" + orgID : ACCOUNT,
      server,
      headers,
    };
  } catch {
    return null;
  }
};

const matches = (pattern, value) =>
  new RegExp("^" + pattern.replace(/[.+^\${}()|[\\]\\\\]/gu, "\\\\$&").replace(/\\*/gu, ".*").replace(/\\?/gu, ".") + "$", "su").test(value);

const blocks = (policies, action, resource) =>
  policies.findLast((policy) => policy?.action === action && matches(String(policy.resource), resource))?.effect ===
  "deny";

const accountGivesGo = async ({ server, headers, integration }) => {
  try {
    const address = server.replace(/^https:\\/\\/console\\.opencode\\.ai(?=\\/|$)/u, DEFAULT_SERVER);
    const response = await fetch(address + "/api/v2/config", { headers, signal: AbortSignal.timeout(ANSWER_LIMIT_MS) });
    const answer = await response.json();
    if (!response.ok) return [401, 403, 404].includes(response.status) ? false : null;
    const policies = Array.isArray(answer?.policies) ? answer.policies : [];
    return (
      Boolean(answer?.providers?.[GO]) &&
      !blocks(policies, "provider.use", GO) &&
      !blocks(policies, "integration.use", integration)
    );
  } catch {
    return null;
  }
};

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  async setup(context) {
    let signIn = await readSignIn(context);
    let refusedAccount = null;
    let checking = false;
    let confirming = false;

    const forget = (account) => {
      refusedAccount = account;
      if (readSaved()?.account === account) removeFile(FILE);
    };
    const save = async (info, models, sourceConnection) => {
      const current = await readSignIn(context);
      if (current?.connection.id !== sourceConnection.id || current.unconfirmed) return;
      const shown = (await context.model.list()).data.some((model) => model.providerID === GO);
      if (!shown) {
        const given = await accountGivesGo(current);
        if (given === false) forget(current.account);
        if (!given) return;
      }
      refusedAccount = null;
      writeSaved(withoutSecrets({ account: current.account, info, models }));
    };
    const check = async (account) => {
      const current = await readSignIn(context);
      if (current?.account !== account || current.unconfirmed) return;
      if ((await accountGivesGo(current)) !== false) return;
      forget(account);
      await context.provider.reload();
    };
    const checkSavedList = async (account) => {
      if (checking) return;
      checking = true;
      await check(account).finally(() => {
        checking = false;
      });
    };
    const followSignIn = async () => {
      const current = await readSignIn(context);
      if (current?.unconfirmed && current.connection.id === signIn?.connection.id) return;
      const sameAccount = current?.account === signIn?.account;
      const wasUnconfirmed = signIn?.unconfirmed;
      signIn = current;
      if (!sameAccount) await context.provider.reload();
      else if (wasUnconfirmed) await checkSavedList(current.account);
    };
    const confirmSignIn = async () => {
      if (confirming) return;
      confirming = true;
      for (let checks = 0; signIn?.unconfirmed && checks < RENEWAL_CHECKS; checks += 1) {
        await new Promise((done) => setTimeout(done, RENEWAL_CHECK_MS));
        await followSignIn().catch(() => {});
      }
      confirming = false;
    };
    const later = (work) => void setTimeout(() => void work().catch(() => {}), 0);

    await context.provider.transform((providers) => {
      later(followSignIn);
      const settings = folderSettings(context.location.directory);
      const listed = providers.get(GO);
      if (listed?.sourceConnection) {
        const models = [...listed.models.values()];
        if (settings.length === 0) later(() => save(listed.provider, models, listed.sourceConnection));
        return;
      }
      if (!signIn || signIn.account === refusedAccount || listed?.provider.settings?.apiKey) return;
      if (providers.list().some((entry) => entry.sourceConnection?.id === signIn.connection.id)) {
        const { account } = signIn;
        later(() => check(account));
        return;
      }
      const saved = readSaved();
      if (saved?.account !== signIn.account || settings.some((text) => text.includes(OWN_GO_ENTRY))) return;
      providers.add({ info: saved.info, models: saved.models, sourceConnection: signIn.connection });
      later(() => (signIn?.unconfirmed ? confirmSignIn() : checkSavedList(saved.account)));
    });
  },
};
`,
};
