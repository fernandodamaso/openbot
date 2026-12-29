import { handoffReceipt } from "@openbot/contracts/handoff-receipt";
import {
  hostOnlySignInPage,
  type McpServerConfig,
  type McpSignInRelayPage,
  type McpTestResult,
  relayCallbackQuery,
  relayPageUrl,
  type SignInRelayStatus,
} from "@openbot/contracts/ipc";
import {
  decodeWebMcpSignInReturn,
  mcpSignInReturnClient,
  WEB_MCP_SIGN_IN_CHANNEL,
} from "@openbot/contracts/mcp-sign-in-return";
import { sourceText } from "@openbot/i18n/source";
import { runTeamRequest } from "@openbot/team-client";
import {
  cancelSignInRelay,
  completeSignInRelay,
  signInRelayStatus,
  startEmailSignInRelay,
  startLinkSignInRelay,
  startMcpSignInRelay,
  startMcpSignInRelayWithReturn,
  type TeamAdminRequestError,
} from "@openbot/team-client/team-admin-requests";
import type { TeamApiRequest } from "@openbot/team-client/team-api-requests";
import type { Effect } from "effect";

const POLL_MS = 1_000;

interface RelayWait {
  page: URL;
  view: McpSignInRelayPage;
  state: string | null;
  receive: (query: string) => void;
}

export interface WebMcpRelay {
  signIn: (request: TeamApiRequest, config: McpServerConfig) => Promise<McpTestResult | null>;
  signInLink: (request: TeamApiRequest, agentId: string, url: string) => Promise<McpTestResult>;
  signInEmail: (request: TeamApiRequest, key: string, address: string) => Promise<McpTestResult>;
  page: (url: string) => McpSignInRelayPage | null;
  open: (url: string) => void;
  paste: (url: string, address: string) => Promise<void>;
  cancel: (url: string) => void;
}

export function webMcpRelay(
  onPage: (url: string, page: McpSignInRelayPage | null) => void = () => undefined,
  hostedReturn: () => boolean = () => false,
): WebMcpRelay {
  const waits = new Map<string, RelayWait>();
  const cancels = new Map<string, () => void>();
  let channel: BroadcastChannel | null = null;
  const receiveReturn = (event: MessageEvent) => {
    const returned = decodeWebMcpSignInReturn(event.data);
    const wait = returned && [...waits.values()].find((candidate) => candidate.state === returned.state);
    if (!returned || !wait) return;
    channel?.postMessage(handoffReceipt(returned.state));
    wait.receive(returned.query);
  };
  const listenForReturns = () => {
    if (channel || typeof BroadcastChannel === "undefined") return;
    channel = new BroadcastChannel(WEB_MCP_SIGN_IN_CHANNEL);
    channel.onmessage = receiveReturn;
  };
  const stopListening = () => {
    if (waits.size > 0 || !channel) return;
    channel.close();
    channel = null;
  };
  const pause = () => new Promise<null>((resolve) => setTimeout(() => resolve(null), POLL_MS));

  async function follow<H>(
    request: TeamApiRequest,
    url: string,
    start: Effect.Effect<{ flowId: string }, TeamAdminRequestError>,
    chosen: string | null,
    hostOnly: H,
  ): Promise<McpTestResult | H> {
    let cancelled = false;
    let cancelFlow: (() => void) | null = null;
    const cancel = () => {
      cancelled = true;
      cancelFlow?.();
    };
    const forgetCancel = () => {
      if (cancels.get(url) === cancel) cancels.delete(url);
    };
    cancels.set(url, cancel);
    const { flowId } = await runTeamRequest(start).catch((error: unknown) => {
      forgetCancel();
      throw error;
    });
    cancelFlow = () => void runTeamRequest(cancelSignInRelay(request, flowId)).catch(() => undefined);
    if (cancelled) {
      cancelFlow();
      forgetCancel();
      throw new Error(sourceText("error.mcp.relayEnded"));
    }
    const status = () => runTeamRequest(signInRelayStatus(request, flowId));
    let own: RelayWait | null = null;
    const forget = () => {
      if (own !== null && waits.get(url) === own) waits.delete(url);
      stopListening();
    };
    try {
      let current: SignInRelayStatus = await status();
      while (!current.result && !current.authorizeUrl) {
        await pause();
        current = await status();
      }
      if (current.result) return current.result;
      if (hostOnlySignInPage(current.authorizeUrl ?? "")) {
        await runTeamRequest(cancelSignInRelay(request, flowId)).catch(() => undefined);
        return hostOnly;
      }
      const page = webPage(current.authorizeUrl ?? "");
      if (!page) return { toolCount: 0, error: sourceText("error.backend.mcpSignInNotWebPage") };
      if (chosen !== null && page.toString() !== chosen) {
        void runTeamRequest(cancelSignInRelay(request, flowId)).catch(() => undefined);
        return { toolCount: 0, error: sourceText("error.team.signInRelayLinkUnknown") };
      }
      let receive: (query: string) => void = () => undefined;
      const pasted = new Promise<string>((resolve) => {
        receive = resolve;
      });
      const listening = mcpSignInReturnClient(page.searchParams.get("redirect_uri")) === "web";
      const view = { authorizeHost: page.host, url: relayPageUrl(page), listening, pasteable: true };
      own = { page, view, state: page.searchParams.get("state"), receive };
      waits.set(url, own);
      listenForReturns();
      onPage(url, view);
      while (true) {
        const query = await Promise.race([pasted, pause()]);
        if (query !== null) {
          forget();
          current = await runTeamRequest(completeSignInRelay(request, flowId, query));
          break;
        }
        current = await status();
        if (current.result) return current.result;
      }
      while (!current.result) {
        await pause();
        current = await status();
      }
      return current.result;
    } catch (error) {
      void runTeamRequest(cancelSignInRelay(request, flowId)).catch(() => undefined);
      throw error;
    } finally {
      forget();
      forgetCancel();
      if (!waits.has(url)) onPage(url, null);
    }
  }

  return {
    signIn: (request, config) =>
      follow(
        request,
        config.url,
        hostedReturn()
          ? startMcpSignInRelayWithReturn(request, { config }, "web")
          : startMcpSignInRelay(request, { config }),
        null,
        null,
      ),
    signInLink: (request, agentId, url) =>
      follow(request, url, startLinkSignInRelay(request, { agentId, url }), url, {
        toolCount: 0,
        error: sourceText("error.backend.mcpSignInNotWebPage"),
      }),
    signInEmail: (request, key, address) =>
      follow(request, key, startEmailSignInRelay(request, { address }), null, {
        toolCount: 0,
        error: sourceText("error.backend.mcpSignInNotWebPage"),
      }),
    page: (url) => waits.get(url)?.view ?? null,
    open: (url) => {
      const wait = waits.get(url);
      if (wait) window.open(wait.page, "_blank", "noopener,noreferrer");
    },
    paste: (url, address) => {
      const wait = waits.get(url);
      if (!wait) return Promise.reject(new Error(sourceText("error.mcp.relayEnded")));
      const query = relayCallbackQuery(address, wait.state);
      if (query === null) return Promise.reject(new Error(sourceText(pastedAddressRefusal(address))));
      wait.receive(query);
      return Promise.resolve();
    },
    cancel: (url) => cancels.get(url)?.(),
  };
}

function pastedAddressRefusal(address: string) {
  return relayCallbackQuery(address, null) === null
    ? "error.mcp.relayAddressInvalid"
    : "error.team.signInRelayMismatch";
}

function webPage(address: string): URL | null {
  const url = URL.parse(address);
  return url?.protocol === "https:" ? url : null;
}
