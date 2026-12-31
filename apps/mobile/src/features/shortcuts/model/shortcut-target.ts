export interface ShortcutTarget {
  serverId: string;
  agentId: string;
}

export type ShortcutOpenTarget =
  | {
      screen: "chat";
      agentId: string;
      serverId: string | null;
      draft: { serverId: string; text: string } | null;
    }
  | { screen: "voice"; agentId: string; serverId: string; background: boolean }
  | {
      screen: "dictation";
      agentId: string;
      serverId: string;
      name: string | null;
      finish: boolean;
      background: boolean;
    }
  | { screen: "settings" }
  | { screen: "home" };
