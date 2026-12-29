import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/host";

export const messages = {
  "status.host.sessionRecovery":
    "OpenBot non riesce a leggere la sessione salvata. Il portachiavi originale potrebbe essere bloccato o mancante. Ripristina l’accesso e riavvia il server prima di accedere di nuovo o reimpostare la cassaforte.",
  "status.host.registered": "Questo OpenBot è stato registrato per l’accesso WebRTC.",
  "status.host.keyRotated": "Chiave del server cambiata. I dispositivi associati restano associati.",
  "status.host.identityUpdated": "L’identità del server è stata aggiornata.",
  "status.host.starting": "Avvio dell’host WebRTC…",
  "status.host.ready": "Questo OpenBot è pronto ad accettare connessioni WebRTC.",
  "status.host.readyEmailSubject": "Il tuo server OpenBot è pronto",
  "status.host.readyEmailTitle": "Il tuo server è pronto",
  "status.host.readyEmailInstructions":
    "Accedi a OpenBot con questo indirizzo email. Poi seleziona {name} dall’elenco dei tuoi server.",
  "status.host.readyEmailOpen": "Vai a OpenBot",
  "status.host.readyEmailHelp": "Ti serve aiuto? Rispondi a questa email.",
  "status.host.readyEmailFooter": "Hai ricevuto questa email perché hai ordinato un server personalizzato.",
  "status.host.computerLinkEmailSubject": "Configura OpenBot sul tuo computer",
  "status.host.computerLinkEmailIntro": "Apri questa email sul computer. Il tuo telefono lo sta aspettando.",
  "status.host.computerLinkEmailStepInstall": "Scarica e installa OpenBot.",
  "status.host.computerLinkEmailStepSignIn": "Accedi con questo indirizzo email.",
  "status.host.computerLinkEmailStepPhone": "Torna al telefono. Si collega da solo.",
  "status.host.computerLinkEmailDownload": "Scarica OpenBot",
  "status.host.computerLinkEmailFooter": "Ricevi questa email perché l'hai richiesta nell'app OpenBot sul telefono.",
  "status.host.signalLost": "Gli altri dispositivi non possono raggiungere questo OpenBot ora. Si ricollega.",
  "status.host.stopping": "Rendo privato questo OpenBot…",
  "status.host.private": "Questo OpenBot è riservato.",
  "status.host.removed": "Questo OpenBot è stato rimosso dal tuo account. Pubblicalo di nuovo per condividerlo.",
} as const satisfies PartialTranslation<typeof source>;
