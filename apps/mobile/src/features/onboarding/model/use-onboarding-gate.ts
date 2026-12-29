import { useCallback, useLayoutEffect, useState } from "react";

import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { setWaitsForComputer, useComputerSetup } from "@/features/onboarding/model/computer-setup";
import { finishOnboarding, useOnboardingProgress } from "@/features/onboarding/model/onboarding-progress";
import { useMobileWorkspaceSelector } from "@/features/workspace/context/mobile-workspace-context";
import { devReplayOnboarding } from "@/shared/lib/dev-feature-overrides";

type Decision = "show" | "hide";

export function useOnboardingGate(): { active: boolean; finish: () => void; setUpComputer: () => void } {
  const { session } = useMobileSession();
  const servers = useMobileWorkspaceSelector((current) => current.servers);
  const activeServerId = useMobileWorkspaceSelector((current) => current.activeServer.id);
  const activeServerHasAgents = useMobileWorkspaceSelector((current) =>
    current.agents.some((agent) => agent.serverId === current.activeServer.id),
  );
  const serverDirectoryState = useMobileWorkspaceSelector((current) => current.serverDirectoryState);
  const userId = session?.user.id ?? null;
  const progressReady = useOnboardingProgress((state) => state.ready);
  const finished = useOnboardingProgress((state) => userId !== null && state.finished.includes(userId));
  const computerSetupReady = useComputerSetup((state) => state.ready);
  const waitsForComputer = useComputerSetup((state) => userId !== null && state.waiting.includes(userId));
  const replay = devReplayOnboarding();
  const [resumed, setResumed] = useState(false);
  const [decision, setDecision] = useState<Decision | null>(null);

  let next: Decision | null = null;
  if (decision === null && progressReady && computerSetupReady && userId !== null) {
    const selected = servers.find((server) => server.id === activeServerId);
    if ((finished && !replay && !waitsForComputer) || serverDirectoryState === "error") next = "hide";
    else if (serverDirectoryState === "ready") {
      if (servers.length === 0) next = "show";
      else if (selected?.state === "online" && !selected.initialConnectionPending) {
        const empty = !activeServerHasAgents;
        next = empty || replay ? "show" : "hide";
      }
    }
  }
  useLayoutEffect(() => {
    if (next === null) return;
    setDecision(next);
    if (next === "show") setResumed(waitsForComputer);
    else if (userId !== null && servers.length > 0) setWaitsForComputer(userId, false);
  }, [next, servers.length, userId, waitsForComputer]);

  const finish = useCallback(() => {
    if (userId !== null) {
      finishOnboarding(userId);
      setWaitsForComputer(userId, false);
    }
    setResumed(false);
    setDecision("hide");
  }, [userId]);

  const setUpComputer = useCallback(() => {
    if (userId === null) return;
    setWaitsForComputer(userId, true);
    setResumed(true);
    setDecision("show");
  }, [userId]);

  return { active: decision === "show" && (!finished || replay || resumed), finish, setUpComputer };
}
