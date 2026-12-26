import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export function refuseGoogleRequests(onRequest: (url: URL) => void = () => undefined): void {
  const sendRequest = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (!url.hostname.endsWith("googleapis.com")) return sendRequest(input, init);
      onRequest(url);
      return Promise.reject(new Error("This check sends nothing to Google."));
    },
    { preconnect: sendRequest.preconnect },
  );
}

export const writeGeminiSignIn = (folder: string, accessToken: string): Promise<void> =>
  writeFile(
    join(folder, "antigravity-oauth-token"),
    JSON.stringify({
      token: {
        access_token: accessToken,
        token_type: "Bearer",
        refresh_token: "fake-refresh",
        expiry: new Date(Date.now() + 3_600_000).toISOString(),
      },
      auth_method: "consumer",
      id_token_email: "",
    }),
    { mode: 0o600 },
  );
