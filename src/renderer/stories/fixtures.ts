import type { CustomProviderSummary } from "@openbot/contracts/ipc";

export * from "../src/preview/fixtures";

export const STORY_CUSTOM_PROVIDERS: CustomProviderSummary[] = [
  {
    id: "studio-local",
    name: "Studio Local",
    baseUrl: "http://127.0.0.1:11434/v1",
    hasApiKey: false,
    models: [{ id: "qwen3-coder:30b", name: "Qwen3 Coder 30B" }],
  },
  {
    id: "house-router",
    name: "House Router",
    baseUrl: "https://models.example.com/v1",
    hasApiKey: true,
    models: [{ id: "gpt-oss-120b", name: "GPT OSS 120B" }],
  },
];

export const USAGE_RESETS_AT = Date.UTC(2026, 8, 21, 9, 0) / 1_000;

export const STORY_REPLY_QUOTE_BODY = [
  "## Launch plan",
  "",
  "I asked **Build** to run `bun run check` before the tag. See [the release guide](https://openbot.run/docs).",
  "",
  "- Tag `v0.47.0`",
  "- Publish <b>the notes</b>",
  "",
  "```bash",
  "bun run check",
  "```",
].join("\n");
