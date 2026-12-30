export const LANDING_PREVIEW_READY_MESSAGE = "openbot:landing-preview-ready";
export const LANDING_PREVIEW_START_MESSAGE = "openbot:landing-preview-start";

export const LANDING_PREVIEW_SCENE_PARAM = "scene";
export const AUDIENCE_SLUGS = ["agencies", "small-business", "founders", "ai-consultants", "claude-chatgpt"] as const;

export type AudienceSlug = (typeof AUDIENCE_SLUGS)[number];
