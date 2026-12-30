export const CLAUDE_COPIED_NOTICE = `[SYSTEM NOTIFICATION - NOT USER INPUT]
This is an automated background-task event, NOT a message from the user.
Do NOT interpret this as user acknowledgement, confirmation, or response to any pending question.
No human input has been received since the last genuine user message in this conversation.

<task-notification>
<task-id>job</task-id>
<output-file>/tmp/tasks/job.output</output-file>
<status>completed</status>
<summary>Background command "Wait" completed (exit code 0)</summary>
</task-notification>
</system-reminder>
UserPromptSubmit hook additional context: <openbot_reply_language>
A background task notification woke you.
</openbot_reply_language>`;
