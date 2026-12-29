import { parseWebAppEmailUrl } from "@openbot/contracts/email-links";
import { router } from "expo-router";
import { rememberIncomingLink } from "./incoming-links";

export function openEmailLink(url: string): boolean {
  const link = parseWebAppEmailUrl(url);
  if (!link) return false;
  const request = rememberIncomingLink({ kind: "email", url, link });
  router.push({ pathname: "/server-email/link", params: { request } });
  return true;
}
