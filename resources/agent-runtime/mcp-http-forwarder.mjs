// @ts-check
const url = new URL(process.env.OPENBOT_MCP_URL ?? "");
const headers = new Headers(JSON.parse(process.env.OPENBOT_MCP_HEADERS ?? "{}"));
headers.set("accept", "application/json, text/event-stream");
headers.set("content-type", "application/json");
const BUN_FETCH_WITHOUT_TIME_LIMIT = { timeout: false };
const SESSION_CLOSE_MS = 2_000;
const NOTIFICATION_WAIT_MS = 5_000;
const FAILURE_TEXT_LIMIT = 500;

if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
  process.env.NO_PROXY = url.hostname;
  process.env.no_proxy = url.hostname;
}

/** @typedef {{ id?: string | number | null, method?: string, result?: { protocolVersion?: string } }} RpcMessage */

/** @param {unknown} message */
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);

/** @param {RpcMessage} request @param {string} message */
const fail = (request, message) =>
  write({ jsonrpc: "2.0", id: request.id, error: { code: -32000, message: message.slice(0, FAILURE_TEXT_LIMIT) } });

/** @param {ReadableStream<Uint8Array>} body @param {RegExp} separator */
async function* parts(body, separator) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of body) {
    const pieces = (rest + decoder.decode(chunk, { stream: true })).split(separator);
    rest = pieces.pop() ?? "";
    yield* pieces;
  }
  if (rest.trim()) yield rest;
}

/** @param {Response} response @returns {AsyncGenerator<RpcMessage>} */
async function* answers(response) {
  if (!response.body) return;
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const text = await response.text();
    if (text.trim()) yield* [JSON.parse(text)].flat();
    return;
  }
  let data = [];
  for await (const line of parts(response.body, /\r?\n/u)) {
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    if (line !== "" || data.length === 0) continue;
    const event = data.join("\n");
    data = [];
    if (event) yield JSON.parse(event);
  }
  if (data.length > 0) yield JSON.parse(data.join("\n"));
}

/** @param {RpcMessage} message */
async function forward(message) {
  const asks = message.method !== undefined && message.id !== undefined;
  let answered = false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      ...BUN_FETCH_WITHOUT_TIME_LIMIT,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    const session = response.headers.get("mcp-session-id");
    if (session) headers.set("mcp-session-id", session);
    for await (const answer of answers(response)) {
      if (message.method === "initialize" && answer.result?.protocolVersion)
        headers.set("mcp-protocol-version", answer.result.protocolVersion);
      if (answer.id === message.id && answer.method === undefined) answered = true;
      write(answer);
    }
    if (asks && !answered) fail(message, "The MCP server closed the connection without an answer.");
  } catch (error) {
    if (asks && !answered) fail(message, String(error));
  }
}

for await (const line of parts(/** @type {any} */ (process.stdin), /\n/u)) {
  if (!line.trim()) continue;
  const message = JSON.parse(line);
  const forwarded = forward(message);
  if (message.id === undefined)
    await Promise.race([forwarded, new Promise((resume) => setTimeout(resume, NOTIFICATION_WAIT_MS))]);
}

if (headers.has("mcp-session-id"))
  await fetch(url, { method: "DELETE", headers, signal: AbortSignal.timeout(SESSION_CLOSE_MS) }).catch(() => undefined);
process.exit();
