import { checkWidgetReplies } from "./live-activity-autolink-e2e";

const rocket = "🚀";
const prefix = "Try `";
const short = "Try `ship🚀now`.";
const code = (width: number, icons: number) => `${prefix + "x".repeat(width) + rocket.repeat(icons)}\``;
const plain = "z".repeat(170);

await checkWidgetReplies("code-span", [
  ["emoji-code-span-cut", `${code(149, 40)}.`, `${code(149, 26)}…`],
  ["emoji-code-span-cut-odd", `${code(150, 39)}.`, `${code(150, 25)}…`],
  ["short-emoji-code-span", short, short],
  ["ascii-code-span-cut", `${code(200, 0)}.`, `${code(175, 0)}…`],
  ["emoji-text-cut", plain + rocket.repeat(30), `${plain + rocket.repeat(9)}…`],
]);
