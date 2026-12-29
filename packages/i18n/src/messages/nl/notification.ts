import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/notification";

export const messages = {
  "notification.needsInput": "Heeft je input nodig.",
  "notification.needsApproval": "Heeft je goedkeuring nodig.",
  "notification.needsBrowserStep": "Je moet een stap in de browser afronden.",
  "notification.waitsForSignIn": "Wacht op aanmelding bij {provider}.",
  "notification.requestReminder.one": "Wacht nog op je: {request}",
  "notification.requestReminder.many": {
    one: "{count} verzoek wacht nog op je.",
    other: "{count} verzoeken wachten nog op je.",
  },
  "notification.requestReminder.agents": {
    one: "{count} agent wacht op je",
    other: "{count} agents wachten op je",
  },
  "notification.needsApprovalFor": "Heeft je goedkeuring nodig: {action}",
  "notification.finished": "Klaar met werken.",
  "notification.workflowApproval": "Een stap wacht op je goedkeuring.",
  "notification.workflowOutput": "Een workflow heeft een nieuw resultaat.",
  "notification.workflowFailed": "De workflow is mislukt. Open de workflow om te zien waarom.",
  "notification.failed": "Gestopt met een fout.",
  "notification.workStopped": "Het werk is gestopt voordat het klaar was. Ga verder of wijs het opnieuw toe.",
  "notification.subagentFailed": "Een subagent is gestopt met een fout.",
  "notification.subagentFailedFor": "Een subagent is gestopt met een fout: {task}",
  "notification.channelTitle": "{agent} in {channel}",
  "notification.channelMessage": "Heeft een bericht gestuurd.",
  "notification.usageLimit.title": "Account van {provider} heeft de limiet bereikt",
  "notification.usageLimit.body": {
    one: "{count} agent wacht. OpenBot probeert het later opnieuw.",
    other: "{count} agents wachten. OpenBot probeert het later opnieuw.",
  },
  "notification.usageLimit.bodyResets": {
    one: "{count} agent wacht. Reset op {reset}.",
    other: "{count} agents wachten. Reset op {reset}.",
  },
  "notification.machineAlert.disk": "{server}: schijf {percent} vol",
  "notification.machineAlert.memory": "{server}: geheugen {percent} gebruikt",
  "notification.machineAlert.cpu": "{server}: CPU {percent} bezet",
  "notification.machineAlert.body": "Het alarmniveau van {level} is overschreden. Zie Serverinstellingen > Opslag.",
  "notification.test": "Meldingen werken.",
  "notification.welcome": "OpenBot laat je hier weten wanneer een agent je nodig heeft.",
  "notification.toast.region": "Meldingen",
  "notification.toast.close": "Melding sluiten",
} as const satisfies PartialTranslation<typeof source>;
