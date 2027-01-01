const SEARCH_URL = "https://www.google.com/search?q=";

export function browserSearchUrl(query: string): string {
  return `${SEARCH_URL}${encodeURIComponent(query)}`;
}

export function browserSearchQuery(url: string): string | undefined {
  if (!url.startsWith(SEARCH_URL)) return undefined;
  try {
    return decodeURIComponent((url.slice(SEARCH_URL.length).split("&")[0] ?? "").replaceAll("+", " "));
  } catch {
    return undefined;
  }
}

export const LOOPBACK_HOST = /^(?:(?:.+\.)?localhost|127(?:\.\d+){3}|\[::1\])$/iu;

const SHORT_DOTTED_NUMBER = /^\d+(?:\.\d+){1,2}$/;

export function browserAddressUrl(value: string): string {
  if (SHORT_DOTTED_NUMBER.test(value)) return browserSearchUrl(value);
  const hasProtocol = /^https?:\/\//i.test(value);
  const candidate = hasProtocol ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (
      !/\s/.test(value) &&
      (hasProtocol || url.hostname.includes(".") || url.hostname === "localhost" || url.hostname.startsWith("["))
    ) {
      return !hasProtocol && LOOPBACK_HOST.test(url.hostname) ? `http://${value}` : candidate;
    }
  } catch {}
  return browserSearchUrl(value.replace(/^https?:\/\//i, ""));
}
