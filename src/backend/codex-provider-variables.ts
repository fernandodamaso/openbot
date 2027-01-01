import { CODEX_VARIABLE_PROVIDER } from "./agent/codex-model-source";

export const CODEX_ADDRESS_VARIABLE = "OPENAI_BASE_URL";

export function codexVariableOverrides(variables: Readonly<Record<string, string>>): string[] {
  const baseUrl = variables[CODEX_ADDRESS_VARIABLE]?.trim().replace(/\/+$/, "");
  if (!baseUrl || !/^https?:\/\/[^/\s]+/.test(baseUrl) || /\s/.test(baseUrl)) return [];
  return [
    `model_provider=${CODEX_VARIABLE_PROVIDER}`,
    `model_providers.${CODEX_VARIABLE_PROVIDER}.name=OpenBot`,
    `model_providers.${CODEX_VARIABLE_PROVIDER}.base_url=${baseUrl}`,
    `model_providers.${CODEX_VARIABLE_PROVIDER}.wire_api=responses`,
    ...("OPENAI_API_KEY" in variables ? [`model_providers.${CODEX_VARIABLE_PROVIDER}.env_key=OPENAI_API_KEY`] : []),
  ];
}
