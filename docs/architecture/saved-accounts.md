# Several accounts on one desktop

The desktop app can keep several OpenBot accounts signed in. One account is active. The others are
saved. The web client and the phone app have one account: the web session is one `HttpOnly` cookie,
and a new sign-in replaces it.

## Files

| File in userData | Content |
| --- | --- |
| `openbot-central-auth-v1.bin` | The session of the active account. The format did not change, so an older release opens it. |
| `openbot-saved-accounts-v1.bin` | The sessions and profiles of the saved accounts, sealed with the secret storage cipher. Without secure storage, the accounts stay in memory only. |
| `openbot-remote-servers-v1.json` | `accountId` is the owner of `servers`, `activeServerId` and `computerSharing`. `otherAccounts` holds the same three values for each saved account. |

## Switch

`SavedAccounts.switchAccount` (`src/main/saved-accounts.ts`) asks the account service for the saved
session first. A refused session becomes "Sign in again" and the active account stays. When the
service does not answer, the switch continues with the saved profile.

The switch writes three times: the list with both sessions, the active session, then the list without
the active session. A stop between two writes loses no session. The next start removes the copy
of the active account from the list and does not end the session.

`CentralAuthManager` then emits `changed`, and `RemoteServerManager.openSignedInAccount` replaces the
server list and disconnects the servers of the previous account. Servers with an address (HTTPS and
the servers on this computer) belong to the computer and stay for all accounts. The windows of
servers that are not in the new list close.

The renderer shows the new workspace after the account and its server list agree
(`serversMatchAccount`), with the same color wave as a change of the server.

## What belongs to an account

- Per account: servers, their order and selection, computer sharing, unsent drafts, messages that wait
  for a server, sidebar pins of joined servers, credits, license and channel selection.
- Per computer: local agents, chats and files, agent providers, theme, language and other device
  settings.

The local server is registered to the active account. Its members and the phones of the other
account cannot reach it while another account is active.

## Sign-out

Sign-out and a switch take turns (`SavedAccounts.signOut`), so a switch during a sign-out cannot end
the session of the other account. Sign-out ends only the active session and deletes only the waiting
messages and first-run data of that account. The sign-in screen lists the saved accounts under
"Continue as".

`SavedAccountsState.complete` is false when the saved accounts file cannot be read, and during a
switch. Then a sign-in deletes no waiting messages, and a sign-out deletes only those of its account.
