import type { OpenCodePlugin } from "./opencode-plugin";

const PLUGIN_ID = "openbot-discovered-models";

export const OPENCODE_DISCOVERED_MODELS_FOLDER = "saved";

export const OPENCODE_DISCOVERED_MODELS_PLUGIN: OpenCodePlugin = {
  id: PLUGIN_ID,
  source: `import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FOLDER = fileURLToPath(new URL(${JSON.stringify(`./${OPENCODE_DISCOVERED_MODELS_FOLDER}/`)}, import.meta.url));
const SAVE_AFTER_MS = 2_000;
const CHECK_AFTER_MS = 30_000;
const ANSWER_LIMIT_MS = 15_000;
const SECRET_NAME = /^headers$|authorization|cookie|api[-_]?key|secret|password|token$/iu;

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

const folderFiles = (directory) => {
  const files = [];
  for (let folder = directory; folder !== homedir(); folder = dirname(folder)) {
    const places = [folder, join(folder, ".opencode")];
    files.unshift(...places.flatMap((place) => [join(place, "opencode.json"), join(place, "opencode.jsonc")]));
    if (dirname(folder) === folder) break;
  }
  return files;
};

const readProviders = (files) => {
  const found = new Map();
  const texts = files.map(readText).filter(Boolean);
  if (!texts.some((text) => text.includes('"discovery"'))) return found;
  for (const text of texts) {
    let providers;
    try {
      providers = Bun.JSONC.parse(text).providers;
    } catch {
      continue;
    }
    for (const [id, item] of Object.entries(providers ?? {})) {
      const entry = found.get(id) ?? { discovery: null, identity: null, env: [], models: new Set() };
      entry.discovery = item?.discovery ?? entry.discovery;
      entry.identity = item?.identity ?? entry.identity;
      entry.env.push(...(item?.env ?? []));
      for (const model of Object.keys(item?.models ?? {})) entry.models.add(model);
      found.set(id, entry);
    }
  }
  return new Map([...found].filter(([, entry]) => entry.discovery));
};

const listAddress = ({ format, path }, address) => {
  const base = new URL(address.trim());
  const folder = base.pathname.replace(/\\/+$/u, "");
  const usual = format === "litellm" ? folder.replace(/\\/v1$/u, "") + "/v1/model/info" : folder + "/models";
  const list = new URL(path ?? usual, base.origin);
  return list.origin === base.origin ? list.href : null;
};

const removeFile = (file) => {
  try {
    rmSync(file, { force: true });
  } catch {}
};

const readSaved = (key) => {
  try {
    const models = JSON.parse(readText(join(FOLDER, key + ".json")));
    return Array.isArray(models) ? models : [];
  } catch {
    return [];
  }
};

const writeSaved = (key, models) => {
  const file = join(FOLDER, key + ".json");
  if (models.length === 0) return removeFile(file);
  const text = JSON.stringify(models, (name, value) => (SECRET_NAME.test(name) ? undefined : value));
  if (readText(file) === text) return;
  const temporary = file + "." + process.pid + ".tmp";
  try {
    mkdirSync(FOLDER, { recursive: true });
    writeFileSync(temporary, text, { mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    removeFile(temporary);
  }
};

const requestNames = async (address, headers, field) => {
  const signal = AbortSignal.timeout(ANSWER_LIMIT_MS);
  const response = await fetch(address, { headers, redirect: "error", signal });
  if (response.status === 401 || response.status === 403) return [];
  const answer = await response.json();
  if (!response.ok || !Array.isArray(answer?.data) || answer.has_more || answer.next_page_token) return null;
  return answer.data.flatMap((item) => item?.[field] ?? []);
};

const requestOffered = async ({ discovery }, address, headers) => {
  const list = listAddress(discovery, address);
  if (!list) return null;
  if (discovery.format !== "litellm") return requestNames(list, headers, "id");
  const names = await requestNames(list, headers, "model_name");
  return names?.length === 0 ? requestNames(listAddress({}, address), headers, "id") : names;
};

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  async setup(context) {
    const files = [...context.options.configFiles, ...folderFiles(context.location.directory)];
    const builtIn = new Map();
    const connections = new Map();
    const checks = new Set();
    const latest = new Map();
    const later = (work, delay = 0) => void setTimeout(() => void work().catch(() => {}), delay).unref();

    const readConnection = async (integrationID) => {
      const connection = await context.integration
        .get({ integrationID })
        .then((answer) => answer.data?.connections?.[0] ?? null)
        .catch(() => null);
      const before = JSON.stringify(connections.get(integrationID) ?? null);
      connections.set(integrationID, connection);
      return before !== JSON.stringify(connection);
    };
    const describe = (id, entry, { provider }) => {
      const address = provider.settings?.baseURL;
      if (typeof address !== "string") return null;
      const integrationID = provider.integrationID ?? id;
      const connection = connections.get(integrationID) ?? null;
      const apiKey = entry.env.map((name) => process.env[name]).find(Boolean) ?? provider.settings.apiKey ?? null;
      const signIn = connection?.id ?? process.env[connection?.name] ?? apiKey;
      const parts = [id, address, entry.discovery, entry.identity, signIn, provider.headers ?? null];
      const key = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
      return { key, address, integrationID, connection, apiKey, headers: provider.headers, entry };
    };
    const check = async ({ key, address, connection, apiKey, headers: own, entry }) => {
      const usesIdentity = entry.identity || JSON.stringify(own ?? {}).includes("{identity:");
      if (usesIdentity || !checks.has(key)) return;
      const credential = connection && (await context.integration.connection.resolve(connection));
      const secret = (credential?.type === "oauth" ? credential.access : credential?.key) ?? apiKey;
      const headers = new Headers(own ?? {});
      if (secret) headers.set("authorization", "Bearer " + secret);
      const offered = await requestOffered(entry, address, headers);
      if (!offered || !checks.has(key)) return;
      writeSaved(key, readSaved(key).filter((model) => offered.includes(model.id)));
      await context.model.reload();
    };

    await Promise.all([...readProviders(files).keys()].map(readConnection));
    await context.provider.transform((providers) => {
      for (const id of readProviders(files).keys()) builtIn.set(id, new Set(providers.get(id)?.models.keys()));
    });
    await context.model.transform((models) => {
      for (const [id, entry] of readProviders(files)) {
        const record = models.provider.get(id);
        const target = record && describe(id, entry, record);
        if (!target) continue;
        later(async () => {
          if (await readConnection(target.integrationID)) await context.model.reload();
        });
        const discovered = [...record.models.values()].filter(
          (model) => !entry.models.has(model.id) && !builtIn.get(id)?.has(model.id),
        );
        latest.set(id, discovered);
        if (discovered.length > 0) {
          checks.delete(target.key);
          later(async () => {
            await readConnection(target.integrationID);
            const current = latest.get(id) === discovered && describe(id, entry, record)?.key === target.key;
            if (current) writeSaved(target.key, discovered);
          }, SAVE_AFTER_MS);
          continue;
        }
        if (target.connection?.status) continue;
        const saved = readSaved(target.key).filter((model) => !models.get(id, model.id));
        for (const model of saved) models.update(id, model.id, (draft) => void Object.assign(draft, model));
        if (saved.length === 0 || checks.has(target.key)) continue;
        checks.add(target.key);
        later(() => check(target), CHECK_AFTER_MS);
      }
    });
  },
};
`,
};
