export const BROWSER_SESSION_COOKIE = "__Host-openbot-web";

export function cookieValue(request: Request, name: string): string | null {
  const values = (request.headers.get("Cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  const [value] = values;
  if (values.length !== 1 || value === undefined) return null;
  return value.slice(name.length + 1);
}

export function browserSessionToken(request: Request): string | null {
  const token = cookieValue(request, BROWSER_SESSION_COOKIE);
  return token !== null && /^[A-Za-z0-9_-]{20,512}$/u.test(token) ? token : null;
}
