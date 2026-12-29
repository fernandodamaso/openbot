import type { TranslatedLocale } from "./locale";
import { createTranslatorCache, type Message, type MessageCatalog, type PartialTranslation } from "./message";
import { source as en } from "./messages/en/source";

interface SourceMatcher {
  candidates: (text: string) => readonly Template[];
  matchingKeys: (text: string) => readonly string[];
  values: (text: string, key: string) => Readonly<Record<string, string>> | null;
}

interface Template {
  readonly key: string;
  match(text: string): readonly (readonly [name: string, value: string])[] | null;
}

const NESTED_PLACEHOLDERS = new Set(["reason", "detail"]);
const MAX_NESTING = 2;
const BUCKET_LENGTH = 4;
const CACHE_LIMIT = 256;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function forms(message: Message): readonly string[] {
  if (typeof message === "string") return [message];
  return [message.zero, message.one, message.two, message.few, message.many, message.other].filter(
    (form): form is string => form !== undefined,
  );
}

function placeholderPattern(name: string) {
  if (name === "count") return "(-?\\d+(?:\\.\\d+)?)";
  if (name === "reason" || name === "detail") return "([\\s\\S]+?)";
  return "([^\\n]+?)";
}

function compile(text: string): { pattern: RegExp; names: readonly string[] } {
  const names: string[] = [];
  let pattern = "";
  let last = 0;
  for (const match of text.matchAll(/\{(\w+)\}/g)) {
    const name = match[1] ?? "";
    pattern += escapeRegExp(text.slice(last, match.index));
    pattern += placeholderPattern(name);
    names.push(name);
    last = match.index + match[0].length;
  }
  pattern += escapeRegExp(text.slice(last));
  return { pattern: new RegExp(`^${pattern}$`), names };
}

function createTemplate(key: string, source: string): Template {
  const prefix = literalPrefix(source);
  const suffix = source.slice(source.lastIndexOf("}") + 1);
  let compiled: ReturnType<typeof compile> | undefined;
  return {
    key,
    match(text) {
      if (prefix === source) return text === source ? [] : null;
      if (!text.startsWith(prefix) || !text.endsWith(suffix)) return null;
      compiled ??= compile(source);
      const found = compiled.pattern.exec(text);
      return found && compiled.names.map((name, position) => [name, found[position + 1] ?? ""] as const);
    },
  };
}

function literalPrefix(text: string): string {
  const brace = text.indexOf("{");
  return brace === -1 ? text : text.slice(0, brace);
}

function createSourceMatcher(source: MessageCatalog): SourceMatcher {
  let byPrefix: Map<string, Template[]> | undefined;
  const byKey = new Map<string, readonly Template[]>();
  const unbucketed: Template[] = [];

  function templates(key: string): readonly Template[] {
    let known = byKey.get(key);
    if (!known) {
      const message = Object.hasOwn(source, key) ? source[key] : undefined;
      known = message === undefined ? [] : forms(message).map((text) => createTemplate(key, text));
      byKey.set(key, known);
    }
    return known;
  }

  function buckets(): ReadonlyMap<string, readonly Template[]> {
    if (byPrefix) return byPrefix;
    byPrefix = new Map();
    for (const [key, message] of Object.entries(source)) {
      for (const text of forms(message)) {
        const template = createTemplate(key, text);
        const prefix = literalPrefix(text);
        if (prefix.length < BUCKET_LENGTH) {
          unbucketed.push(template);
          continue;
        }
        const bucket = prefix.slice(0, BUCKET_LENGTH);
        const known = byPrefix.get(bucket);
        if (known) known.push(template);
        else byPrefix.set(bucket, [template]);
      }
    }
    return byPrefix;
  }

  function candidates(text: string): readonly Template[] {
    return [...(buckets().get(text.slice(0, BUCKET_LENGTH)) ?? []), ...unbucketed];
  }

  return {
    candidates,
    matchingKeys: (text) =>
      candidates(text)
        .filter((template) => template.match(text) !== null)
        .map((template) => template.key),
    values: (text, key) => {
      for (const template of templates(key)) {
        const found = template.match(text);
        if (found) return Object.fromEntries(found);
      }
      return null;
    },
  };
}

export const sourceMatcher = createSourceMatcher(en);

export function createSourceLocalizer(
  translation: (locale: TranslatedLocale) => PartialTranslation<MessageCatalog> | undefined,
): (text: string, locale: TranslatedLocale) => string {
  const translatorFor = createTranslatorCache<MessageCatalog>(en, translation);

  function localize(text: string, locale: TranslatedLocale, depth: number): string {
    for (const template of sourceMatcher.candidates(text)) {
      const found = template.match(text);
      if (!found) continue;
      const values = new Map<string, string | number>();
      for (const [name, value] of found) {
        if (name === "count") values.set(name, Number(value));
        else if (NESTED_PLACEHOLDERS.has(name) && depth < MAX_NESTING)
          values.set(name, localize(value, locale, depth + 1));
        else values.set(name, value);
      }
      return translatorFor(locale)(template.key, Object.fromEntries(values));
    }
    return text;
  }

  const cache = new Map<string, string>();

  return (text, locale) => {
    if (locale === "en") return text;
    const cacheKey = `${locale}\u0000${text}`;
    const cached = cache.get(cacheKey);
    if (cached !== undefined) {
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      return cached;
    }
    if (!translation(locale)) return text;
    const localized = localize(text, locale, 0);
    cache.set(cacheKey, localized);
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    return localized;
  };
}
