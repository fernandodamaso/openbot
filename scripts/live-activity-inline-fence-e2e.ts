import { checkWidgetReplies } from "./live-activity-autolink-e2e";

const command = "```git status``` shows changes.";
const block = "```ts\nlet result = true;\n```";
const tail = "The file is ready.";

await checkWidgetReplies("inline-fence", [
  ["inline-triple-backticks", command, command],
  ["inline-triple-backticks-then-line", `${command}\nRead the list.`, `${command} Read the list.`],
  ["backtick-fence", `${block}\n${tail}`, tail],
  ["tilde-fence-info-backtick", `~~~ use \`code\` here\nhello\n~~~\n${tail}`, tail],
  ["backtick-fence-only", block, "`let result = true;`"],
]);
