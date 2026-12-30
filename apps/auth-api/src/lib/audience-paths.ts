import { AUDIENCE_SLUGS, type AudienceSlug } from "@openbot/contracts/landing-preview-messages";

export { AUDIENCE_SLUGS, type AudienceSlug };

export type AudiencePath = `/for/${AudienceSlug}`;

export function audiencePath(slug: AudienceSlug): AudiencePath {
  return `/for/${slug}`;
}

export const AUDIENCE_PATHS: readonly AudiencePath[] = AUDIENCE_SLUGS.map(audiencePath);
