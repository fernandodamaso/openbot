import { isDynamicRecord } from "../runtime-values";
import { fields, identifier, list } from "./admin-wire";

export const MEMBER_LICENSED_CAPABILITY = "member-licensed-v1";
export const MEMBER_LICENSED_LIMIT = 1000;

const snapshot = fields({ memberIds: list(identifier, MEMBER_LICENSED_LIMIT) });

export interface MemberLicensedEvent {
  type: "member-licensed-changed";
  memberIds: string[];
}

export function memberLicensedEvent(input: unknown): MemberLicensedEvent | null {
  if (!isDynamicRecord(input) || input.type !== "member-licensed-changed") return null;
  const decoded = snapshot(input);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.memberIds)) throw new Error("Invalid licensed members.");
  return {
    type: "member-licensed-changed",
    memberIds: decoded.memberIds.filter((memberId): memberId is string => typeof memberId === "string"),
  };
}

export function withMemberLicensed<Member extends { id: string; licensed?: boolean }>(
  members: readonly Member[],
  licensedIds: ReadonlySet<string>,
): Member[] {
  return members.map((member) => {
    if ((member.licensed === true) === licensedIds.has(member.id)) return member;
    const next = { ...member };
    if (licensedIds.has(member.id)) next.licensed = true;
    else delete next.licensed;
    return next;
  });
}
