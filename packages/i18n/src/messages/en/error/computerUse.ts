import { defineMessages } from "../../../message";

export const messages = defineMessages("error.computerUse", {
  "error.computerUse.noAppToDrag": "This build of OpenBot has no application to drag.",
  "error.computerUse.helpWindowChanged": "The permission help window changed before the drag started.",
  "error.computerUse.noAppToShow": "This build of OpenBot has no application to show.",
  "error.computerUse.screenModel": "Glide needs an available Codex, Claude or Gemini model that can read images.",
  "error.computerUse.assistantFailed": "The assistant could not complete this step. Try again.",
  "error.computerUse.noAnswer": "I got no answer from the model. Please say it again.",
  "error.computerUse.signedOut": "The AI account is signed out. Sign in again in OpenBot.",
  "error.computerUse.busy": "OpenBot is busy with other requests. Try again in a moment.",
  "error.computerUse.overloaded": "The model is busy right now. Try again in a moment.",
  "error.computerUse.offline": "I can't reach the model. Check the internet connection.",
  "error.computerUse.permissionRequest": "Review the system permission request. OpenBot stopped and cleared the queue.",
  "error.computerUse.queueFull": "The queue is full. Wait for a request to finish.",
  "error.computerUse.enable": "Enable Computer Use in OpenBot and allow screen access to control apps.",
  "error.computerUse.changed": "The target window changed. Tell me what to do next.",
  "error.computerUse.promptInTheWay": "A macOS message covers that spot. Answer it, then ask me again.",
  "error.computerUse.backgroundDrag": "I cannot drag in this window without moving your pointer. I stopped.",
  "error.computerUse.protectedApp":
    "I cannot control OpenBot, password managers, terminals, or system settings and tools. Please do this step yourself.",
  "error.computerUse.limit": "I paused this task. Ask me to continue.",
  "error.computerUse.noDriver": "This computer has no Computer Use driver.",
  "error.computerUse.socketPathTooLong":
    "The Computer Use socket path is {length} characters, and this system allows {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "The Computer Use socket directory {path} is not a directory.",
  "error.computerUse.socketDirectoryOtherOwner": "The Computer Use socket directory {path} belongs to another user.",
  "error.computerUse.socketDirectoryShared": "The Computer Use socket directory {path} is open to other users.",
  "error.computerUse.socketNotReady": "It did not accept a connection in {seconds} seconds. {reason}",
  "error.computerUse.stoppedByUser":
    "The user stopped Computer Use for this agent. Do not use Computer Use again in this turn.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. The app did not confirm this press, so it may already have taken effect. Before you press again, read the window and check the result, for example a print queue.",
});
