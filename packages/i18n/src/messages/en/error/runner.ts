import { defineMessages } from "../../../message";

export const messages = defineMessages("error.runner", {
  "error.runner.off":
    "That computer is not one of your added computers now. Add it in Server Settings > Sharing, or choose another computer.",
  "error.runner.providerMissing": "The AI provider is not installed or not signed in on this runner.",
  "error.runner.processGone": "The runner stopped the agent process.",
  "error.runner.launchTooLarge": "The instructions of the agent are too long for the runner.",
  "error.runner.offline": "{name} is offline. Turn it on, or choose another computer for this chat.",
  "error.runner.unsupported": "OpenBot on {name} is too old to run agents for this computer. Update it.",
  "error.runner.removed": "The runner of this chat was removed. Choose another computer for this chat.",
  "error.runner.providerUnsupported": "{provider} cannot run on another computer yet. Use Claude or ChatGPT.",
  "error.runner.providerSignIn": "{provider} is not ready on {name}. Install it and sign in there.",
  "error.runner.repositoriesIncomplete":
    "Git repositories that were not copied to the other computer: {count}. They have a link, a file over 100 MB, or a Git lock that stays.",
  "error.runner.signInExpired":
    "{provider} is not signed in on the computer that runs this chat. Sign in there, then send the message again.",
  "error.runner.throughLink": "{path} goes through a link. OpenBot does not copy it.",
  "error.runner.tooManyFiles": "{folder} has more than {limit} files, so OpenBot cannot copy it.",
  "error.runner.tooManyLinks": "The folder has too many links to copy.",
  "error.runner.choicesUnsupported": "Chats on this server cannot run on another computer.",
  "error.runner.chatBusy": "The agent is working. Wait until it finishes, or stop it, then change the computer.",
  "error.runner.computerBusy":
    "An agent works on {name} now. Wait until it finishes, or stop it, then remove the computer.",
  "error.runner.fileMissing": "The agent has no file or folder at {path}.",
  "error.runner.fileNotCopied": "{path} did not reach the other computer. Try again.",
  "error.runner.fileTooLarge":
    "{path} is over 100 MB, so it stays on {name}. OpenBot did not copy it to this computer.",
  "error.runner.filesUnfinished":
    "Some files did not reach the other computer: {count}. OpenBot tries again at each turn.",
  "error.runner.installScript": "The install script of OpenBot did not download. Try again in a few minutes.",
  "error.runner.linkLost":
    "{name} is not reachable now. The agent continues there, and OpenBot connects again automatically.",
  "error.runner.ownerOnly": "Only the owner can use this computer as a runner.",
  "error.runner.sshAddress": "Write an SSH address such as root@203.0.113.7 or a name from your SSH settings.",
  "error.runner.sshFailed": "The SSH connection to {address} failed. {detail}",
  "error.runner.sshHostKey":
    "This computer does not know the SSH key of that computer. Run “{command}” in a terminal, check the key and accept it. Then try again.",
  "error.runner.sshHostKeyChanged":
    "The SSH key of {address} changed. If you did not expect this, do not continue. If you did, remove the old key from your known hosts file, then try again.",
  "error.runner.sshInstall": "OpenBot was not installed on {address}. {detail}",
  "error.runner.sshMissing": "This computer has no SSH program. Install OpenSSH, then try again.",
  "error.runner.sshNoAnswer": "OpenBot on {address} does not answer over SSH.",
  "error.runner.sshNotOnline":
    "OpenBot is on {address}, but it did not connect to your account in time. Try again in a few minutes.",
  "error.runner.sshOtherAccount":
    "OpenBot on {address} is not one of your online servers, or it is too old. Sign it in to your account and update it, then try again.",
  "error.runner.sshSignIn":
    "{address} did not accept your SSH key. OpenBot uses SSH keys only, not passwords. When “{command}” opens with no password in a terminal, try again.",
  "error.runner.sshSudo": "The SSH user on {address} needs to be root, or needs sudo with no password.",
  "error.runner.sshSystem":
    "OpenBot can install itself only on Linux with systemd. Install OpenBot on {address} yourself, sign in, then connect SSH in its server settings.",
  "error.runner.sshUnknownHost": "No computer has the address {address}. Check it.",
  "error.runner.sshUnreachable":
    "{address} does not answer over SSH. Check that it is on and that its SSH port is open.",
});
