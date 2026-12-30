export function createDeps(
  customFetch: typeof fetch,
  deps: { fetch?: typeof fetch },
  Client: new (key: string, fn: typeof fetch) => unknown,
  helper: (fn: typeof fetch) => unknown,
) {
  const { fetch: extracted } = deps;
  const bad1 = {
    fetch: fetch, // flag
  };
  const bad2 = {
    fetch: globalThis.fetch, // flag
  };
  const bad3 = {
    fetch, // flag
  };
  const bad4 = {
    fetch: deps.fetch ?? fetch, // flag
  };
  const bad5 = deps.fetch ?? globalThis.fetch; // flag
  const bad6 = new Client("key", fetch); // flag
  const bad7 = helper(globalThis.fetch); // flag
  const good1 = {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
  };
  const good2 = {
    fetch: customFetch,
  };
  const good3 = {
    fetch: extracted,
  };
  const good4 = new Client("key", (input, init) => fetch(input, init));
  const good5 = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return [bad1, bad2, bad3, bad4, bad5, bad6, bad7, good1, good2, good3, good4, good5];
}
