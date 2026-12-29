import type { OpenCodePlugin } from "./opencode-plugin";

const PLUGIN_ID = "openbot-thinking-limit";

const OPENCODE_DEFAULT_OUTPUT_LIMIT = 32_000;

const THINKING_OVER_LIMIT =
  /\bmax_completion_tokens\b[^a-z]{1,40}must be greater than thinking_budget\b[^a-z\d]{0,5}(\d+)/iu;

export function thinkingTokensOverLimit(message: string): string | null {
  return THINKING_OVER_LIMIT.exec(message)?.[1] ?? null;
}

export const OPENCODE_THINKING_LIMIT_PLUGIN: OpenCodePlugin = {
  id: PLUGIN_ID,
  source: `const THINKING_OVER_LIMIT = ${THINKING_OVER_LIMIT};
const OUTPUT_LIMIT = /\\bmax_(?:completion_|output_)?tokens\\b/iu;
const refusals = new Map();
const requestsWithoutLimit = new WeakSet();

const modelKey = (model) => model.providerID + "/" + model.id;
const answer = (text, response, status) =>
  new Response(text, {
    status,
    headers: { "content-type": response.headers.get("content-type") ?? "application/json" },
  });

const leaveOutLimit = async (event) => {
  if (!refusals.has(modelKey(event.model))) return;
  const { url, method } = event.request;
  const { max_completion_tokens, max_tokens, max_output_tokens, ...body } = await event.request.clone().json();
  const headers = new Headers(event.request.headers);
  headers.delete("content-length");
  event.request = new Request(url, { method, headers, body: JSON.stringify(body) });
  requestsWithoutLimit.add(event.request);
};

export default {
  id: ${JSON.stringify(PLUGIN_ID)},
  async setup(context) {
    const savedLimits = new Map(Object.entries(context.options.savedLimits ?? {}));
    const watchedProviders = new Map();

    const hasSavedLimit = async (model) => {
      const key = modelKey(model);
      if (!savedLimits.has(key)) {
        const listed = await context.model.list();
        const found = (listed.data ?? listed).find((item) => modelKey(item) === key);
        savedLimits.set(key, found?.limit?.output !== ${OPENCODE_DEFAULT_OUTPUT_LIMIT});
      }
      return savedLimits.get(key);
    };

    const readRefusal = async (event) => {
      const { model, request, response } = event;
      if (response.status !== 400 || (await hasSavedLimit(model))) return;
      const key = modelKey(model);
      const refusal = await response.clone().text();
      if (requestsWithoutLimit.has(request)) {
        const firstRefusal = refusals.get(key);
        if (firstRefusal === undefined || !OUTPUT_LIMIT.test(refusal)) return;
        refusals.delete(key);
        event.response = answer(firstRefusal, response, 400);
      } else if (THINKING_OVER_LIMIT.test(refusal)) {
        refusals.set(key, refusal);
        event.response = answer(refusal, response, 503);
      }
    };

    const watchProvider = (providerID) => {
      const watching =
        watchedProviders.get(providerID) ??
        Promise.all([
          context.session.hook("http.request", leaveOutLimit, { providerID }),
          context.session.hook("http.response", readRefusal, { providerID }),
        ]);
      watchedProviders.set(providerID, watching);
      return watching;
    };

    for (const request of ["context", "compaction", "generate"])
      await context.session.hook(request, async ({ model }) => {
        if (!(await hasSavedLimit(model).catch(() => true))) await watchProvider(model.providerID);
      });

    await context.session.hook("retry", (event) => {
      if (event.decision.retry && THINKING_OVER_LIMIT.test(event.error.message))
        event.decision = { retry: true, delay: 0 };
    });
  },
};
`,
};
