import { join } from "node:path";
import { Effect, Option, Schema } from "effect";
import { readOpenCodeDatabase as readProviderDatabase } from "./opencode-usage";
import { hermesHome } from "./process-confinement";

class HermesUsageFailed extends Schema.TaggedError<HermesUsageFailed>()("HermesUsageFailed", {
  cause: Schema.Defect(),
}) {}

const CHAT_TOTALS_QUERY = `WITH RECURSIVE chat(id) AS (
  SELECT ?1 UNION SELECT child.id FROM sessions child JOIN chat ON child.parent_session_id = chat.id
    WHERE child.chat_id = ?1 AND child.source <> 'subagent'
) SELECT coalesce(sum(input_tokens), 0) AS inputTokens, coalesce(sum(output_tokens), 0) AS outputTokens,
  coalesce(sum(cache_read_tokens), 0) AS cachedReadTokens, coalesce(sum(cache_write_tokens), 0) AS cachedWriteTokens
  FROM sessions WHERE id IN (SELECT id FROM chat)`;
const ChatTotals = Schema.Struct({
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cachedReadTokens: Schema.Number,
  cachedWriteTokens: Schema.Number,
});

export const readHermesSessionTotals = Effect.fn("Hermes.readSessionTotals")(function* (
  sessionId: string,
  env: NodeJS.ProcessEnv,
) {
  const row = yield* Effect.try({
    try: () =>
      readProviderDatabase(join(hermesHome(env), "state.db"), (database) =>
        database.prepare(CHAT_TOTALS_QUERY).get(sessionId),
      ),
    catch: (cause) => new HermesUsageFailed({ cause }),
  }).pipe(Effect.orElseSucceed(() => null));
  const tokens = Option.getOrNull(Schema.decodeUnknownOption(ChatTotals)(row));
  if (!tokens) return null;
  return {
    ...tokens,
    totalTokens: tokens.inputTokens + tokens.outputTokens + tokens.cachedReadTokens + tokens.cachedWriteTokens,
  };
});
