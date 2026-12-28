import { decodePasswordManagerStatus, type PasswordManagerStatus } from "@openbot/contracts/ipc";
import { parsedDecoder } from "@openbot/contracts/ipc-decoding";

export const decodePasswordManagerResponse = parsedDecoder(decodePasswordManagerStatus, "password manager response");

export function decodePasswordManagerResponses(value: unknown): PasswordManagerStatus[] {
  if (!Array.isArray(value)) throw new Error("Invalid password manager list response.");
  return value.map(decodePasswordManagerResponse);
}
