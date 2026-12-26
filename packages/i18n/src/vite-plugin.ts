import { fileURLToPath } from "node:url";

const I18N_SOURCE = normalizePath(fileURLToPath(new URL("./", import.meta.url)));
const LAZY_MODULES: ReadonlyMap<string, string> = new Map([
  ["./app-catalogs", "lazy-catalogs.ts"],
  ["./source-catalogs", "lazy-catalogs.ts"],
  ["./locale-loading", "lazy-catalogs.ts"],
  ["./format-catalogs", "lazy-format-catalogs.ts"],
]);

interface LazyLanguageCatalogsPlugin {
  readonly name: string;
  readonly enforce: "pre";
  resolveId(source: string, importer: string | undefined): string | null;
}

export function lazyLanguageCatalogs(): LazyLanguageCatalogsPlugin {
  return {
    name: "openbot-lazy-language-catalogs",
    enforce: "pre",
    resolveId(source, importer) {
      const lazyModule = LAZY_MODULES.get(source);
      if (!importer || !lazyModule) return null;
      if (!normalizePath(importer).startsWith(I18N_SOURCE)) return null;
      return `${I18N_SOURCE}${lazyModule}`;
    },
  };
}

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/");
}
