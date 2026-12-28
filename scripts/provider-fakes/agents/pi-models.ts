import { join } from "node:path";
import { answer, type RpcRecord, serveFakePi } from "../pi-agent";

if (process.argv.includes("--version")) {
  process.stdout.write("1.12.0\n");
  process.exit(0);
}
if (process.argv.includes("update")) process.exit(0);

const MODELS = [
  { provider: "deepseek", id: "deepseek-flash", name: "DeepSeek Flash", reasoning: false },
  { provider: "local", id: "small", name: "Local Small", reasoning: false },
];
const sessionFile = join(process.cwd(), `pi-${process.pid}.jsonl`);

serveFakePi({
  get_state: (command: RpcRecord) => answer(command, { sessionFile, isStreaming: false, isCompacting: false }),
  get_available_models: (command: RpcRecord) => {
    setTimeout(() => answer(command, { models: MODELS }), Number(process.env.FAKE_LIST_MS ?? 0));
  },
});
