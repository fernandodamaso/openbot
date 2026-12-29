import { X509Certificate } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { Effect, Schema } from "effect";

interface ParsedCertificate {
  readonly pem: string;
  readonly trimmed: string;
  readonly certificate: X509Certificate | null;
}

let cachedSystemCertificates: readonly string[] | null = null;
let cachedParsedCertificates: Map<string, X509Certificate | null> | null = null;

export function trustSystemCertificates(): void {
  const system = getCACertificates("system");
  cachedSystemCertificates = system;
  if (system.length === 0) {
    cachedParsedCertificates = null;
    return;
  }
  const cache = new Map<string, X509Certificate | null>();
  cachedParsedCertificates = cache;
  setDefaultCACertificates(anchoredCertificates([...getCACertificates("default"), ...system], cache));
}

function addIssuer(issuersBySubject: Map<string, X509Certificate[]>, certificate: X509Certificate): void {
  const key = certificate.subject.toLowerCase();
  const group = issuersBySubject.get(key);
  if (group) group.push(certificate);
  else issuersBySubject.set(key, [certificate]);
}

function anchoredCertificates(pems: readonly string[], cache: Map<string, X509Certificate | null>): string[] {
  const entries = currentUniqueCertificates(pems, cache);
  const anchored = new Set<ParsedCertificate>();
  const issuersBySubject = new Map<string, X509Certificate[]>();
  for (const entry of entries) {
    if (entry.certificate === null || isSelfIssued(entry.certificate)) {
      anchored.add(entry);
      if (entry.certificate !== null) addIssuer(issuersBySubject, entry.certificate);
    }
  }
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of entries) {
      const { certificate } = entry;
      if (anchored.has(entry) || certificate === null) continue;
      const candidates = issuersBySubject.get(certificate.issuer.toLowerCase());
      if (!candidates?.some((issuer) => certificate.checkIssued(issuer))) continue;
      anchored.add(entry);
      addIssuer(issuersBySubject, certificate);
      grew = true;
    }
  }
  return entries.filter((entry) => anchored.has(entry)).map(({ pem }) => pem);
}

function isSelfIssued(certificate: X509Certificate): boolean {
  return certificate.subject === certificate.issuer || certificate.checkIssued(certificate);
}

function currentUniqueCertificates(
  pems: readonly string[],
  cache: Map<string, X509Certificate | null>,
): ParsedCertificate[] {
  const now = Date.now();
  const seenRaw = new Set<string>();
  const seenFingerprints = new Set<string>();
  const unique: ParsedCertificate[] = [];
  for (const pem of pems) {
    const trimmed = pem.trim();
    if (seenRaw.has(trimmed)) continue;
    seenRaw.add(trimmed);
    const certificate = readCertificate(pem, trimmed, cache);
    if (certificate === null) {
      unique.push({ pem, trimmed, certificate: null });
      continue;
    }
    if (certificate.validToDate.getTime() <= now || seenFingerprints.has(certificate.fingerprint256)) continue;
    seenFingerprints.add(certificate.fingerprint256);
    unique.push({ pem, trimmed, certificate });
  }
  return unique;
}

function readCertificate(
  pem: string,
  trimmed: string,
  cache: Map<string, X509Certificate | null>,
): X509Certificate | null {
  if (cache.has(trimmed)) return cache.get(trimmed) ?? null;
  let certificate: X509Certificate | null;
  try {
    certificate = new X509Certificate(pem);
  } catch {
    certificate = null;
  }
  cache.set(trimmed, certificate);
  return certificate;
}

function entryFingerprint(entry: ParsedCertificate): string {
  return entry.certificate ? entry.certificate.fingerprint256 : new X509Certificate(entry.pem).fingerprint256;
}

export const AGENT_CERTIFICATES_FILE = "agent-certificates.pem";

const USER_CERTIFICATE_VARIABLES = ["SSL_CERT_FILE", "SSL_CERT_DIR"] as const;

class AgentCertificatesFailed extends Schema.TaggedError<AgentCertificatesFailed>()("AgentCertificatesFailed", {
  cause: Schema.Defect(),
}) {}

export const agentCertificateEnvironment = Effect.fn("SystemCertificates.agentEnvironment")(function* (file: string) {
  const systemRaw = cachedSystemCertificates;
  const cache = cachedParsedCertificates ?? new Map<string, X509Certificate | null>();
  cachedSystemCertificates = null;
  cachedParsedCertificates = null;
  if (USER_CERTIFICATE_VARIABLES.some((name) => process.env[name])) return {};
  const roots = yield* Effect.try({
    try: () => {
      const bundledRaw = getCACertificates("bundled");
      const bundledTrimmed = new Set<string>();
      for (const pem of bundledRaw) bundledTrimmed.add(pem.trim());
      const system = currentUniqueCertificates(systemRaw ?? getCACertificates("system"), cache);
      let bundledFingerprints: Set<string> | null = null;
      const inBundled = (entry: ParsedCertificate): boolean => {
        if (bundledTrimmed.has(entry.trimmed)) return true;
        if (bundledFingerprints === null) {
          bundledFingerprints = new Set<string>();
          for (const pem of bundledRaw) {
            const trimmed = pem.trim();
            const certificate = readCertificate(pem, trimmed, cache);
            bundledFingerprints.add(certificate ? certificate.fingerprint256 : new X509Certificate(pem).fingerprint256);
          }
        }
        return bundledFingerprints.has(entryFingerprint(entry));
      };
      if (system.every(inBundled)) return null;
      const unique = new Map<string, string>();
      for (const entry of currentUniqueCertificates(
        [...getCACertificates("default"), ...system.map(({ pem }) => pem)],
        cache,
      )) {
        unique.set(entryFingerprint(entry), entry.trimmed);
      }
      return `${[...unique.values()].join("\n")}\n`;
    },
    catch: (cause) => new AgentCertificatesFailed({ cause }),
  });
  if (roots === null) return {};
  const current = yield* Effect.promise(() => readFile(file, "utf8").catch(() => null));
  if (current !== roots)
    yield* Effect.tryPromise({
      try: async () => {
        const temporary = `${file}.${process.pid}.tmp`;
        await writeFile(temporary, roots);
        await rename(temporary, file).catch(async (error: unknown) => {
          await rm(temporary, { force: true });
          throw error;
        });
      },
      catch: (cause) => new AgentCertificatesFailed({ cause }),
    });
  return { SSL_CERT_FILE: file };
});
