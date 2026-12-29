import type { OpenCodePlugin } from "./opencode-plugin";

const PLUGIN_ID = "openbot-media-provider";

export const OPENCODE_SENDS_NO_PROVIDER_TEXT_SINCE = "2.5.1";

export const OPENCODE_MEDIA_PROVIDER_PLUGIN: OpenCodePlugin = {
  id: PLUGIN_ID,
  source: `const OPENROUTER = "openrouter";
const MEDIA_TYPES = new Set(["image", "video"]);

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  async setup(context) {
    await context.model.transform((models) => {
      if (typeof models.provider.get(OPENROUTER)?.provider.settings?.provider !== "string") return;
      for (const { id, type } of models.list(OPENROUTER))
        if (MEDIA_TYPES.has(type))
          models.update(OPENROUTER, id, (model) => {
            model.settings = { provider: {}, ...model.settings };
          });
    });
  },
};
`,
};
