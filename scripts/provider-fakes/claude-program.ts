interface ClaudeProgramOptions {
  version: string;
  body: string;
  onMessage?: string;
  onEnd?: string;
}

const NEWLINE = String.raw`"\n"`;

export function claudeProgram({
  version,
  body,
  onMessage = "",
  onEnd = "process.exit(0);",
}: ClaudeProgramOptions): string {
  return `#!${process.execPath}
const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("${version} (Claude Code)" + ${NEWLINE});
  process.exit(0);
}
const option = (name) => {
  const index = args.findIndex((arg) => arg === name || arg.startsWith(name + "="));
  if (index < 0) return null;
  return args[index] === name ? (args[index + 1] ?? null) : args[index].slice(name.length + 1);
};
const write = (message) => process.stdout.write(JSON.stringify(message) + ${NEWLINE});
${body}
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf(${NEWLINE});
  while (newline >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    newline = buffer.indexOf(${NEWLINE});
    if (!line) continue;
    const message = JSON.parse(line);
    ${onMessage}
    if (message.type === "control_request")
      write({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    else if (message.type === "user") turn(message);
  }
});
process.stdin.on("end", () => {
  ${onEnd}
});
`;
}

export function claudeTranscript(projectsDir: string): string {
  return `const sessionId = option("--resume") ?? option("--session-id") ?? randomUUID();
const transcript = join(${JSON.stringify(projectsDir)}, sessionId + ".jsonl");
let parentUuid = null;
const save = (entry) => {
  fs.appendFileSync(transcript, JSON.stringify({ ...entry, parentUuid, sessionId, timestamp: new Date().toISOString(), isSidechain: false }) + ${NEWLINE});
  parentUuid = entry.uuid;
};
const frame = (message) => ({ ...message, parent_tool_use_id: null, session_id: sessionId });`;
}
