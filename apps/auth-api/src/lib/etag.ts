export function matchesEtag(header: string | null, etag: string): boolean {
  return (header ?? "").split(",").some((value) => value.trim().replace(/^W\//u, "") === etag);
}
