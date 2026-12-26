import {
  DISCONNECTED_GITHUB_CONNECTOR,
  type GitHubConnectorRepositories,
  type GitHubConnectorStatus,
  githubConnectorAccountsState,
} from "@openbot/contracts/ipc";
import { classifyFailure } from "@openbot/telemetry";
import { toast } from "@openbot/ui";
import type { GitHubConnectorPanelProps } from "@openbot/ui/features/settings/GitHubConnectorPanel";
import { currentText } from "@openbot/ui/text";
import { createEffect, createSignal, onCleanup, onSettled } from "solid-js";
import {
  type ConnectorAnalyticsAction,
  type ConnectorController,
  createConnectorActions,
  NO_WATCH,
} from "./connector-controller";
import type { GitHubConnectorPort } from "./github-connector-port";

const REPOSITORIES_FAILED_TOAST = "github-repositories-failed";
const STATUS_RETRY_MS = [2_000, 4_000, 8_000];

export interface GitHubConnectorController extends ConnectorController {
  readonly detail: { id: "github"; props: GitHubConnectorPanelProps };
}

export function createGitHubConnector(
  port: () => GitHubConnectorPort,
  hostName: () => string | undefined = () => undefined,
): GitHubConnectorController {
  const [status, setStatus] = createSignal<GitHubConnectorStatus>(DISCONNECTED_GITHUB_CONNECTOR);
  const [repositories, setRepositories] = createSignal<GitHubConnectorRepositories | null>(null);
  const [repositoriesError, setRepositoriesError] = createSignal<string | null>(null);
  const [read, setRead] = createSignal(false);
  const actions = createConnectorActions("connector.github.actionFailed", "github");
  let repositoriesRead = 0;
  let statusRead = 0;
  let statusFailed = false;
  let statusRetry: ReturnType<typeof setTimeout> | undefined;
  let awaitingInstall = false;

  const readRepositories = () => {
    const read = ++repositoriesRead;
    void port()
      .repositories()
      .then((next) => {
        if (actions.disposed() || read !== repositoriesRead) return;
        setRepositories(next);
        setRepositoriesError(null);
      })
      .catch((error: unknown) => {
        if (actions.disposed() || read !== repositoriesRead) return;
        const { t, errorMessage } = currentText();
        const message = errorMessage(error, t("connector.github.repositoriesFailed"));
        setRepositoriesError(message);
        toast.error(message, {
          id: REPOSITORIES_FAILED_TOAST,
          report: { operation: "other", source: "system", cause_code: classifyFailure(error) },
        });
      });
  };
  createEffect(
    () => githubRepositoriesKey(status()),
    (key) => {
      if (key !== null) {
        readRepositories();
        return;
      }
      repositoriesRead += 1;
      setRepositories(null);
      setRepositoriesError(null);
    },
  );
  const onFocus = () => {
    if (!awaitingInstall || status().state !== "connected") return;
    awaitingInstall = false;
    readRepositories();
  };
  window.addEventListener("focus", onFocus);

  const showStatus = (next: GitHubConnectorStatus) => {
    clearTimeout(statusRetry);
    statusFailed = false;
    setStatus(next);
    setRead(true);
  };
  const unsubscribe = port().onChanged((next) => {
    if (!actions.disposed()) showStatus(next);
  });
  const readStatus = (retries: readonly number[]) => {
    const current = ++statusRead;
    clearTimeout(statusRetry);
    void port()
      .status()
      .then((next) => {
        if (!actions.disposed()) showStatus(next);
      })
      .catch(() => {
        if (actions.disposed() || current !== statusRead) return;
        const [delay, ...later] = retries;
        if (delay !== undefined) {
          statusRetry = setTimeout(() => readStatus(later), delay);
          return;
        }
        statusFailed = true;
        setRead(true);
      });
  };
  const reload = () => {
    if (status().state === "connected") readRepositories();
    if (statusFailed) {
      statusFailed = false;
      setRead(false);
    }
    readStatus(STATUS_RETRY_MS);
  };
  onSettled(reload);
  onCleanup(() => {
    unsubscribe();
    clearTimeout(statusRetry);
    window.removeEventListener("focus", onFocus);
  });

  const run = (
    action: () => Promise<GitHubConnectorStatus | undefined>,
    waits = true,
    track?: ConnectorAnalyticsAction,
  ) =>
    actions.run(action, {
      waits,
      ...(track ? { track } : {}),
      done: (next) => {
        if (next) setStatus(next);
      },
    });
  const connect = () => run(() => port().connect(), true, "connect_started");

  return {
    id: "github",
    ready: read,
    available: () => status().available,
    busy: actions.busy,
    connect,
    reload,
    watch: NO_WATCH,
    detail: {
      id: "github",
      props: {
        get hostName() {
          return hostName();
        },
        get status() {
          return status();
        },
        get busy() {
          return actions.busy();
        },
        get repositories() {
          return repositories();
        },
        get repositoriesError() {
          return repositoriesError();
        },
        onConnect: connect,
        onCancel: () => run(() => port().cancel(), false),
        onDisconnect: () => run(() => port().disconnect(), true, "disconnected"),
        onDisconnectAccount: (login) => run(() => port().disconnectAccount(login), true),
        onOpenVerification: () => run(async () => void (await port().openVerification())),
        onOpenInstall: () =>
          run(async () => {
            awaitingInstall = true;
            await port().openInstall();
          }),
      },
    },
  };
}

function githubRepositoriesKey(status: GitHubConnectorStatus): string | null {
  if (githubConnectorAccountsState(status) !== "connected") return null;
  return (status.accounts ?? [])
    .filter((account) => account.state === "connected")
    .map((account) => account.login.toLowerCase())
    .join("\n");
}
