import { Effect } from "effect";
import { AgentLifecycleFailed } from "../src/backend/agent-service";
import type { McpOAuth } from "../src/backend/mcp-oauth-provider";
import { inspectMcpServer } from "../src/backend/mcp-probe";
import { McpHostSignIns } from "../src/main/mcp-host-sign-ins";
import { SignInRelayHost } from "../src/main/sign-in-relay-host";

export function relayHost(oauth: McpOAuth) {
  const unused = () => Effect.die(new Error("This case does not use it."));
  const signIns = new McpHostSignIns({
    service: {
      signInMcpServer: (input, open, returnUrl) =>
        inspectMcpServer(
          input.config,
          20_000,
          undefined,
          { accessToken: (url) => oauth.accessToken(url), signIn: (url) => oauth.signIn(url, open, returnUrl) },
          "here",
        ).pipe(Effect.mapError((cause) => new AgentLifecycleFailed({ operation: "signInMcpServer", cause }))),
      cancelMcpSignIn: (input) => void oauth.cancelSignIn(input.url),
      signOutMcpServer: unused,
      listMcpSignIns: () => [],
      mcpSignInApp: () => {
        throw new Error("This case does not use it.");
      },
      saveMcpSignInApp: unused,
      removeMcpSignInApp: unused,
    },
    browser: { openPrivate: unused, privateTab: () => null, close: () => Effect.void },
  });
  const host = new SignInRelayHost({
    mcp: signIns,
    providers: { startRelay: unused, relayStatus: () => ({ pageUrl: null, result: null }), cancel: unused },
    accounts: { startRelay: unused, relayStatus: () => ({ pageUrl: null, result: null }), cancelSignIn: unused },
    receiveMcpGrant: (state, code) => oauth.receiveAuthorizationCode(state, code),
    receiveMcpRefusal: (state) => oauth.refuseAuthorization(state),
    cancelMcpSignInPage: (state) => oauth.cancelSignInPage(state),
    printedLink: () => false,
  });
  return { host, signIns };
}
