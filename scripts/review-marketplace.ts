import { type DynamicRecord, isDynamicRecord, isNumber, isString } from "@openbot/contracts/runtime-values";
import { cloudflareAccessHeaders } from "./cloudflare-access-headers";
import { listingsWithoutCards, outDirectoryArgument, refreshCardAfterReview, runCardCommand } from "./marketplace-card";

const [kind, command, targetId, ...rest] = process.argv.slice(2);
if (kind !== "agent" && kind !== "skill") {
  throw new Error("Usage: bun scripts/review-marketplace.ts agent|skill <command>");
}
const apiUrl = process.env.OPENBOT_AUTH_API_URL ?? "http://127.0.0.1:3100";
const token = process.env.SKILLS_ADMIN_TOKEN;

if (!token) throw new Error("SKILLS_ADMIN_TOKEN is required.");

const api = { apiUrl, token };
const adminPath = kind === "agent" ? "/v1/marketplace/agents/admin" : "/v1/skills/admin";
const on = rest[0] === "on";
const isSwitch = on || rest[0] === "off";

if (command === "list") {
  const submissions = await (await adminRequest("submissions")).json();
  if (!Array.isArray(submissions)) throw new Error("The API returned an invalid submissions list.");
  for (const item of submissions) {
    if (!isDynamicRecord(item) || !isString(item.id) || !isString(item.name) || !isNumber(item.version))
      throw new Error("The API returned an invalid submission.");
    const contents = kind === "agent" ? `${item.skillCount} skills\t${item.routineCount} routines` : `${item.category}`;
    process.stdout.write(`${item.id}\t${item.name}\tv${item.version}\t${contents}\n`);
  }
} else if ((command === "approve" || command === "reject") && targetId) {
  const approved = command === "approve";
  const noteIndex = rest.indexOf("--note");
  const note =
    noteIndex >= 0
      ? rest
          .slice(noteIndex + 1)
          .join(" ")
          .trim()
      : undefined;
  if (!approved && !note) {
    throw new Error(`Rejecting ${kind === "agent" ? "an agent" : "a skill"} requires --note <reason>.`);
  }
  const listingId = approved ? await submissionListingId(targetId) : null;
  const decision = kind === "agent" ? { status: approved ? "approved" : "rejected" } : { action: command };
  await adminRequest(`submissions/${encodeURIComponent(targetId)}`, { ...decision, ...(note ? { note } : {}) });
  process.stdout.write(`${approved ? "Approved" : "Rejected"} ${targetId}.\n`);
  if (listingId) await refreshCardAfterReview(api, kind, listingId);
} else if (command === "feature" && targetId && isSwitch) {
  await adminRequest(`featured/${encodeURIComponent(targetId)}`, { featured: on });
  process.stdout.write(`${on ? "Featured" : "Unfeatured"} ${targetId}.\n`);
} else if (command === "verify" && targetId && isSwitch) {
  await adminRequest(`verified/${encodeURIComponent(targetId)}`, { verified: on });
  process.stdout.write(`${on ? "Verified" : "Unverified"} ${targetId}.\n`);
  await refreshCardAfterReview(api, kind, targetId);
} else if (command === "card" && targetId) {
  await runCardCommand(api, kind, [targetId], outDirectoryArgument(rest));
} else if (command === "cards") {
  await runCardCommand(
    api,
    kind,
    await listingsWithoutCards(api, kind),
    outDirectoryArgument([targetId ?? "", ...rest]),
  );
} else {
  throw new Error(
    `Usage: bun run ${kind}s:review -- list | approve <version-id> | reject <version-id> --note <reason> | feature <${kind}-id> on|off | verify <${kind}-id> on|off | card <${kind}-id> [--out <dir>] | cards [--out <dir>]`,
  );
}

async function adminRequest(path: string, change?: DynamicRecord): Promise<Response> {
  const response = await fetch(new URL(`${adminPath}/${path}`, apiUrl), {
    headers: {
      ...cloudflareAccessHeaders(apiUrl),
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    ...(change ? { method: kind === "agent" ? "PATCH" : "POST", body: JSON.stringify(change) } : {}),
  });
  if (!response.ok) throw new Error(await response.text());
  return response;
}

async function submissionListingId(versionId: string): Promise<string> {
  const submissions = await (await adminRequest("submissions")).json();
  const submission = Array.isArray(submissions)
    ? submissions.find((item) => isDynamicRecord(item) && item.id === versionId)
    : undefined;
  const listingId = isDynamicRecord(submission) ? submission[`${kind}Id`] : undefined;
  if (!isString(listingId)) throw new Error(`No ${kind} submission waits for review with the id ${versionId}.`);
  return listingId;
}
