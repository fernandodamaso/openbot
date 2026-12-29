import { INPUT_LIMITS } from "@openbot/contracts/input-limits";

export function peerInstructions(text: string): string {
  if (text.length <= INPUT_LIMITS.agentDescription) return text;
  const cut = text.slice(0, INPUT_LIMITS.agentDescription);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export function peerAgent<T extends { description: string }>(agent: T): T {
  const description = peerInstructions(agent.description);
  return description === agent.description ? agent : { ...agent, description };
}

export function sendsBackCutInstructions(text: string, stored: string): boolean {
  return stored.length > INPUT_LIMITS.agentDescription && text.trim() === peerInstructions(stored).trim();
}
