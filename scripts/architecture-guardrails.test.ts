import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, matchesGlob, relative, resolve, sep } from "node:path";
import {
  encodeTeamCapabilitiesV10,
  TEAM_HOST_CAPABILITIES,
  teamCapabilitiesForProtocol,
} from "@openbot/contracts/team-protocol/current";
import {
  TEAM_PROTOCOL_V10,
  TEAM_PROTOCOL_V10_ABSENT_LIMIT,
  TEAM_PROTOCOL_V10_CAPABILITY_LIMIT,
} from "@openbot/contracts/team-protocol/v10";
import { describe, expect, it } from "vitest";
import { READ_POSTS } from "../packages/team-client/src/sync-write-scope";

const repositoryRoot = resolve(import.meta.dirname, "..");
const biomeBinary = join(repositoryRoot, "node_modules/.bin/biome");
const BANNED_LINTERS = ["eslint", "prettier", "oxlint", "tslint"] as const;
const BROKEN_ELECTRON_VERSIONS = new Set(["45.8.1", "45.8.2"]);
const PROJECT_DOMAIN_RULES = ["noFloatingPromises", "noMisleadingReturnType", "noImportCycles"] as const;

interface PackageJson {
  readonly scripts?: Readonly<Record<string, string>>;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly workspaces?: string[] | { readonly packages?: readonly string[] };
}

interface BiomeDiagnostic {
  readonly category: string;
  readonly location?: { readonly path?: string };
}

interface BiomeOverrideShape {
  readonly includes?: readonly string[];
  readonly linter?: { readonly rules?: { readonly style?: { readonly noRestrictedImports?: unknown } } };
  readonly plugins?: readonly string[];
}

interface BiomeConfigShape {
  readonly linter?: { readonly enabled?: boolean; readonly rules?: object };
  readonly overrides?: readonly BiomeOverrideShape[];
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(join(repositoryRoot, relativePath), "utf8"));
}

function filesUnder(relativeDir: string, extensions: readonly string[]): string[] {
  const results: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(repositoryRoot, dir), { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "out") continue;
      const next = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (extensions.some((extension) => entry.name.endsWith(extension))) results.push(next);
    }
  };
  walk(relativeDir);
  return results;
}

function lintProbeFiles(probes: ReadonlyArray<readonly [string, string, number]>): Map<string, number> {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), "openbot-biome-overrides-")));
  try {
    const raw = readJson<BiomeConfigShape>("biome.json");
    const strippedOverrides = (raw.overrides ?? []).map(({ plugins: _plugins, ...rest }) => rest);
    writeFileSync(
      join(workspace, "biome.json"),
      JSON.stringify({
        linter: raw.linter,
        overrides: strippedOverrides,
        formatter: { enabled: false },
        assist: { enabled: false },
      }),
    );
    const paths: string[] = [];
    for (const [relativePath, source] of probes) {
      const target = join(workspace, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
      paths.push(relativePath);
    }
    const result = spawnSync(
      biomeBinary,
      ["lint", `--config-path=${workspace}`, "--reporter=json", "--max-diagnostics=none", ...paths],
      { cwd: workspace, encoding: "utf8" },
    );
    const report: { readonly diagnostics?: readonly BiomeDiagnostic[] } = JSON.parse(result.stdout);
    const counts = new Map<string, number>();
    for (const diagnostic of report.diagnostics ?? []) {
      if (diagnostic.category !== "lint/style/noRestrictedImports") continue;
      const rawPath = diagnostic.location?.path;
      if (rawPath) {
        const normalized = isAbsolute(rawPath) ? relative(workspace, rawPath) : rawPath;
        const file = normalized.replaceAll(sep, "/").replaceAll("\\", "/");
        counts.set(file, (counts.get(file) ?? 0) + 1);
      }
    }
    return counts;
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

describe("architecture guardrails", () => {
  it("keeps Biome as the sole linter and formatter across root and workspaces", () => {
    const rootManifest = readJson<PackageJson>("package.json");
    const workspaces = rootManifest.workspaces;
    const workspacePatterns =
      workspaces === undefined ? [] : Array.isArray(workspaces) ? workspaces : (workspaces.packages ?? []);
    const manifests = ["package.json"];
    for (const pattern of workspacePatterns) {
      if (pattern.endsWith("/*")) {
        const parent = pattern.slice(0, -2);
        for (const entry of readdirSync(join(repositoryRoot, parent), { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const manifestPath = `${parent}/${entry.name}/package.json`;
          try {
            readFileSync(join(repositoryRoot, manifestPath), "utf8");
            manifests.push(manifestPath);
          } catch {}
        }
      } else {
        const manifestPath = `${pattern}/package.json`;
        readFileSync(join(repositoryRoot, manifestPath), "utf8");
        manifests.push(manifestPath);
      }
    }

    const violations: string[] = [];
    for (const manifestPath of manifests) {
      const manifest = readJson<PackageJson>(manifestPath);
      const packages = [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})];
      for (const pkg of packages) {
        if (
          BANNED_LINTERS.some(
            (banned) => pkg === banned || pkg.startsWith(`${banned}-`) || pkg.startsWith(`@${banned}/`),
          )
        ) {
          violations.push(`${manifestPath}: ${pkg}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("pins Biome to 2.5.x and keeps project-domain rules out of biome.json", () => {
    const manifest = readJson<PackageJson>("package.json");
    const biomeVersion = manifest.devDependencies?.["@biomejs/biome"] ?? "";
    expect(biomeVersion.startsWith("2.5.")).toBe(true);

    const biomeRaw = readFileSync(join(repositoryRoot, "biome.json"), "utf8");
    for (const rule of PROJECT_DOMAIN_RULES) {
      expect(biomeRaw).not.toContain(`"${rule}"`);
    }
  });

  it("avoids broken Electron 45.8.1 and 45.8.2 releases", () => {
    const manifest = readJson<PackageJson>("package.json");
    const electronVersion = manifest.devDependencies?.electron ?? manifest.dependencies?.electron ?? "";
    expect(BROKEN_ELECTRON_VERSIONS.has(electronVersion)).toBe(false);
  });

  it("declares every tokens-light.css variable in tokens.css", () => {
    const darkVars = new Set(
      readFileSync(join(repositoryRoot, "packages/brand/src/tokens.css"), "utf8").match(/--openbot-[a-z0-9-]+/g) ?? [],
    );
    const lightVars = new Set(
      readFileSync(join(repositoryRoot, "packages/brand/src/tokens-light.css"), "utf8").match(
        /--openbot-[a-z0-9-]+/g,
      ) ?? [],
    );
    const missing = [...lightVars].filter((name) => !darkVars.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it("keeps features/conversation/styles imports inside conversation.css", () => {
    const roots = ["src/renderer/src", "packages/ui/src", "apps/auth-api/src"];
    const violations: string[] = [];
    for (const root of roots) {
      for (const file of filesUnder(root, [".ts", ".tsx", ".css"])) {
        if (file === "packages/ui/src/features/conversation/conversation.css") continue;
        const text = readFileSync(join(repositoryRoot, file), "utf8");
        if (
          text.includes("features/conversation/styles/") ||
          (file.startsWith("packages/ui/src/features/conversation/") && text.includes("./styles/"))
        ) {
          violations.push(file);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("has no case-insensitive path collisions in tracked files", () => {
    const tracked = execFileSync("git", ["ls-files"], {
      cwd: repositoryRoot,
      encoding: "utf8",
      maxBuffer: 64 << 20,
    })
      .split("\n")
      .filter(Boolean);
    const seen = new Map<string, string>();
    const collisions: string[] = [];
    for (const file of tracked) {
      const lowered = file.toLowerCase();
      const prior = seen.get(lowered);
      if (prior !== undefined && prior !== file) collisions.push(`${prior} <-> ${file}`);
      else seen.set(lowered, file);
    }
    expect(collisions).toEqual([]);
  });

  it("preserves base and narrower Biome noRestrictedImports boundaries across every override", () => {
    const probes: ReadonlyArray<readonly [string, string, number]> = [
      ["src/renderer/src/probe.ts", 'import "../../main/index";\nimport "../../backend/x";\n', 2],
      ["src/main/probe.ts", 'import "../renderer/App";\n', 1],
      ["packages/contracts/src/probe.ts", 'import "electron";\nimport "solid-js";\n', 2],
      ["apps/auth-api/src/server/probe.ts", 'import "electron";\nimport "../../../../src/main/index";\n', 2],
      ["packages/ui/src/probe.tsx", 'import "../../../src/renderer/App";\nimport "../../../src/main/index";\n', 2],
      ["src/backend/probe.ts", 'import "../renderer/App";\nimport "../main/index";\n', 2],
      [
        "src/backend/database/probe.ts",
        'import "../../renderer/App";\nimport "../../main/index";\nimport "../openbot-database";\n',
        3,
      ],
      [
        "src/backend/attachment-files.ts",
        'import "../renderer/App";\nimport "../main/index";\nimport "./mailbox-store";\n',
        3,
      ],
      [
        "src/backend/agent-data/agent-database-host.ts",
        'import "electron";\nimport "../openbot-database";\nimport "../../renderer/App";\n',
        3,
      ],
      ["src/preload/probe.ts", 'import "../renderer/App";\nimport "../main/index";\nimport "../backend/x";\n', 3],
      ["src/main/ipc/probe.ts", 'import "../../renderer/App";\nimport "../index";\n', 2],
      [
        "apps/mobile/src/features/probe.tsx",
        'import "lucide-react-native";\nimport "expo-haptics";\nimport { Text } from "react-native";\n',
        3,
      ],
      [
        "apps/mobile/src/shared/lib/haptics.ts",
        'import "lucide-react-native";\nimport "expo-haptics";\nimport { Text } from "react-native";\n',
        2,
      ],
      [
        "apps/mobile/src/features/chat/components/chat-markdown.tsx",
        'import "lucide-react-native";\nimport "expo-haptics";\nimport { Text } from "react-native";\n',
        2,
      ],
      ["packages/team-client/src/probe.ts", 'import "electron";\nimport "solid-js";\n', 2],
      ["packages/team-client/src/index.ts", 'import "electron";\nimport "@openbot/contracts/team-protocol/v10";\n', 2],
      ["apps/auth-api/src/server/probe-object.ts", 'import "electron";\nimport "@openbot/i18n";\n', 2],
      ["apps/site-router/src/probe.ts", 'import "electron";\nimport "../../../src/main/index";\n', 2],
    ];

    const config = readJson<BiomeConfigShape>("biome.json");
    const probePaths = probes.map(([path]) => path);
    const uncoveredOverrides: string[] = [];
    for (const [index, override] of (config.overrides ?? []).entries()) {
      if (!override.linter?.rules?.style?.noRestrictedImports) continue;
      const includes = override.includes ?? [];
      const positives = includes.filter((pattern) => !pattern.startsWith("!"));
      const negatives = includes.filter((pattern) => pattern.startsWith("!")).map((pattern) => pattern.slice(1));
      const matched = probePaths.some(
        (path) =>
          positives.some((pattern) => matchesGlob(path, pattern)) &&
          !negatives.some((pattern) => matchesGlob(path, pattern)),
      );
      if (!matched) uncoveredOverrides.push(`override[${index}] (${includes.join(", ")})`);
    }
    expect(uncoveredOverrides).toEqual([]);

    const counts = lintProbeFiles(probes);
    const failures: string[] = [];
    for (const [path, _source, expected] of probes) {
      const actual = counts.get(path) ?? 0;
      if (actual !== expected) failures.push(`${path}: expected ${expected} diagnostics, got ${actual}`);
    }
    expect(failures).toEqual([]);
  });

  it("keeps Team API protocol v10 host and client capability lists within wire limits", () => {
    const hostEncoded = encodeTeamCapabilitiesV10(TEAM_HOST_CAPABILITIES);
    const clientEncoded = encodeTeamCapabilitiesV10(teamCapabilitiesForProtocol(TEAM_PROTOCOL_V10));

    expect(hostEncoded.capabilities.length).toBeLessThanOrEqual(TEAM_PROTOCOL_V10_CAPABILITY_LIMIT);
    expect(hostEncoded.absent.length).toBeLessThanOrEqual(TEAM_PROTOCOL_V10_ABSENT_LIMIT);
    expect(clientEncoded.capabilities.length).toBeLessThanOrEqual(TEAM_PROTOCOL_V10_CAPABILITY_LIMIT);
    expect(clientEncoded.absent.length).toBeLessThanOrEqual(TEAM_PROTOCOL_V10_ABSENT_LIMIT);
  });

  it("registers every read-only empty-body host POST route in READ_POSTS", async () => {
    const protocolDir = join(repositoryRoot, "packages/contracts/src/team-protocol");
    const readKeys = new Set(["settings", "status", "read", "list"]);
    const missing: string[] = [];
    let checked = 0;

    for (const file of readdirSync(protocolDir)) {
      if (!file.startsWith("host-") || !file.endsWith(".ts")) continue;
      const source = readFileSync(join(protocolDir, file), "utf8");
      const matches = [...source.matchAll(/\[\s*(\w+_ROUTES)\.(\w+)\s*,\s*adminRoute\(\s*empty\b/g)];
      if (matches.length === 0) continue;
      const routeModule: Record<string, Record<string, string> | undefined> = await import(join(protocolDir, file));
      for (const [, routesName, key] of matches) {
        if (!key || !readKeys.has(key)) continue;
        const routePath = routesName ? routeModule[routesName]?.[key] : undefined;
        if (typeof routePath !== "string") continue;
        checked += 1;
        if (!READ_POSTS.has(routePath)) missing.push(`${file}:${routesName}.${key} (${routePath})`);
      }
    }

    expect(checked).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
