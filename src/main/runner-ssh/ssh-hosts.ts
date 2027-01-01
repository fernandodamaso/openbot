import { glob, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { RunnerSshHost } from "@openbot/contracts/ipc";
import { parseSshAddress, sshAddress } from "./ssh-command";

const HOSTS_SHOWN = 200;
const DIRECTIVE = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.*?)\s*$/u;
const PATTERN = /[*?!]/u;

interface ConfiguredHost {
  readonly name: string;
  host: string | null;
  user: string | null;
  port: number | null;
}

async function textOf(path: string): Promise<string> {
  return await readFile(path, "utf8").catch(() => "");
}

function wordsOf(value: string): string[] {
  return [...value.matchAll(/"([^"]*)"|(\S+)/gu)].map(([, quoted, plain]) => quoted ?? plain ?? "");
}

async function readConfig(
  path: string,
  home: string,
  seen: Set<string>,
  hosts: Map<string, ConfiguredHost>,
): Promise<void> {
  if (seen.has(path)) return;
  seen.add(path);
  let current: ConfiguredHost[] = [];
  for (const line of (await textOf(path)).split(/\r?\n/u)) {
    const [, directive = "", value = ""] = DIRECTIVE.exec(line) ?? [];
    const words = wordsOf(value);
    const [first = ""] = words;
    switch (directive.toLowerCase()) {
      case "host":
        current = words
          .filter((name) => !PATTERN.test(name))
          .map((name) => {
            const host = hosts.get(name) ?? { name, host: null, user: null, port: null };
            hosts.set(name, host);
            return host;
          });
        break;
      case "match":
        current = [];
        break;
      case "hostname":
        for (const host of current) host.host ??= first.replaceAll("%h", host.name);
        break;
      case "user":
        for (const host of current) host.user ??= first;
        break;
      case "port":
        for (const host of current) host.port ??= Number(first) || null;
        break;
      case "include":
        for (const word of words) {
          const included = word.replace(/^~(?=[\\/])/u, home);
          const pattern = isAbsolute(included) ? included : join(home, ".ssh", included);
          for await (const file of glob(pattern)) await readConfig(file, home, seen, hosts);
        }
        break;
    }
  }
}

function knownNames(text: string): string[] {
  return text.split(/\r?\n/u).flatMap((line) => {
    const [names = ""] = line.trim().split(/\s+/u);
    return /^[|@#]/u.test(names) ? [] : names.split(",").filter((name) => name !== "" && !PATTERN.test(name));
  });
}

export async function readSshHosts(home: string = homedir()): Promise<RunnerSshHost[]> {
  const configured = new Map<string, ConfiguredHost>();
  await readConfig(join(home, ".ssh", "config"), home, new Set(), configured).catch(() => undefined);
  const found = new Map<string, string | null>();
  const named = new Set<string>();
  for (const { name, host, user, port } of configured.values()) {
    const detail = sshAddress({ host: host ?? name, user, port });
    found.set(name, detail === name ? null : detail);
    named.add(name).add(host ?? name);
  }
  for (const name of knownNames(await textOf(join(home, ".ssh", "known_hosts")))) {
    const target = parseSshAddress(name);
    if (target && !named.has(target.host)) found.set(sshAddress(target), null);
  }
  return [...found]
    .filter(([name]) => parseSshAddress(name) !== null)
    .slice(0, HOSTS_SHOWN)
    .map(([name, detail]) => ({ name, detail }));
}
