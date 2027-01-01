import {
  type ChatRunner,
  HOME_COMPUTER,
  type OpenBotDesktopApi,
  type RunnerLook,
  type RunnerSshRoute,
  type RunnerSummary,
  type SaveRunnerLookInput,
} from "@openbot/contracts/ipc";

const RUNNERS: readonly RunnerSummary[] = [
  {
    id: "server-office",
    name: "Office PC",
    added: true,
    connection: "direct",
    online: true,
    supported: true,
    enabled: true,
    providers: ["claude", "codex"],
  },
  {
    id: "server-vps",
    name: "Build VPS",
    added: false,
    connection: "direct",
    online: true,
    supported: true,
    enabled: false,
    providers: [],
  },
];

const HOME_NAME = "MacBook Pro";

export function createMockRunners(): OpenBotDesktopApi["runners"] {
  const sshRoutes = new Map<string, RunnerSshRoute>();
  const agents = new Map<string, string>();
  const chats = new Map<string, string>();
  const listeners = new Set<() => void>();
  const added = new Map(RUNNERS.map((runner) => [runner.id, runner.added]));
  const saved = new Map<string, SaveRunnerLookInput>();
  const looks = (): RunnerLook[] =>
    [{ id: HOME_COMPUTER, name: HOME_NAME }, ...RUNNERS].map(({ id, name }) => ({
      ...(saved.get(id) ?? { id, name: null, icon: null }),
      originalName: name,
    }));
  const nameOf = (id: string) => {
    const look = looks().find((candidate) => candidate.id === id);
    return look ? (look.name ?? look.originalName) : null;
  };
  const key = (agentId: string, taskId: string | null) => JSON.stringify([agentId, taskId]);
  const read = (agentId: string, taskId: string | null): ChatRunner => {
    const agentRunnerId = agents.get(agentId) ?? null;
    const chosen = chats.get(key(agentId, taskId)) ?? agentRunnerId;
    const runnerId = chosen === HOME_COMPUTER ? null : chosen;
    return {
      agentRunnerId,
      runnerId,
      runnerName: runnerId === null ? null : nameOf(runnerId),
      homeName: nameOf(HOME_COMPUTER) ?? HOME_NAME,
      sync: null,
      problem: null,
    };
  };
  return {
    list: async () =>
      RUNNERS.map((runner) => {
        const overSsh = sshRoutes.has(runner.id);
        const isAdded = added.get(runner.id) === true;
        return {
          ...structuredClone(runner),
          name: nameOf(runner.id) ?? runner.name,
          added: isAdded,
          connection: overSsh ? "ssh" : runner.connection,
          enabled: isAdded,
          providers: isAdded ? ["claude", "codex"] : [],
        };
      }),
    readChat: async ({ agentId, taskId }) => read(agentId, taskId),
    choose: async ({ agentId, taskId, runnerId }) => {
      const choices = taskId === null ? agents : chats;
      const choiceKey = taskId === null ? agentId : key(agentId, taskId);
      if (runnerId === null) choices.delete(choiceKey);
      else choices.set(choiceKey, runnerId);
      for (const listener of listeners) listener();
      return read(agentId, taskId);
    },
    looks: async () => looks(),
    add: async (id) => {
      added.set(id, true);
      for (const listener of listeners) listener();
    },
    remove: async (id) => {
      added.set(id, false);
      sshRoutes.delete(id);
      for (const listener of listeners) listener();
    },
    saveLook: async (look) => {
      saved.set(look.id, structuredClone(look));
      for (const listener of listeners) listener();
      return looks();
    },
    sshHosts: async () => [
      { name: "build-vps", detail: "deploy@203.0.113.7:2222" },
      { name: "studio", detail: "studio.example.com" },
      { name: "198.51.100.20", detail: null },
    ],
    sshRoutes: async () => structuredClone([...sshRoutes.values()]),
    retrySsh: async () => undefined,
    addOverSsh: async ({ address, install }) => {
      if (!install) return { state: "notInstalled" };
      const serverId = "server-vps";
      added.set(serverId, true);
      sshRoutes.set(serverId, { serverId, address, connected: true, problem: null, refused: false });
      return { state: "added", serverId };
    },
    cancelAddOverSsh: async () => undefined,
    onSshProgress: () => () => undefined,
    onChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
