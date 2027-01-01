import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Questa build di OpenBot non ha alcuna applicazione da trascinare.",
  "error.computerUse.helpWindowChanged":
    "La finestra della guida ai permessi è cambiata prima dell’inizio del trascinamento.",
  "error.computerUse.noAppToShow": "Questa build di OpenBot non ha alcuna applicazione da mostrare.",
  "error.computerUse.screenModel":
    "Glide richiede un modello Codex, Claude o Gemini disponibile in grado di leggere immagini.",
  "error.computerUse.assistantFailed": "L’assistente non ha potuto completare questo passaggio. Riprova.",
  "error.computerUse.noAnswer": "Il modello non ha risposto. Ripeti, per favore.",
  "error.computerUse.signedOut": "L'account IA è disconnesso. Accedi di nuovo in OpenBot.",
  "error.computerUse.busy": "OpenBot sta gestendo altre richieste. Riprova tra poco.",
  "error.computerUse.overloaded": "Il modello è occupato in questo momento. Riprova tra poco.",
  "error.computerUse.offline": "Non riesco a raggiungere il modello. Controlla la connessione a internet.",
  "error.computerUse.permissionRequest":
    "Controlla la richiesta di autorizzazione del sistema. OpenBot si è fermato e ha svuotato la coda.",
  "error.computerUse.queueFull": "La coda è piena. Attendi il completamento di una richiesta.",
  "error.computerUse.enable":
    "Attiva il controllo del computer in OpenBot e consenti l’accesso allo schermo per controllare le app.",
  "error.computerUse.changed": "La finestra di destinazione è cambiata. Dimmi cosa fare ora.",
  "error.computerUse.promptInTheWay":
    "Un messaggio di macOS copre quel punto. Rispondi al messaggio, poi chiedimelo di nuovo.",
  "error.computerUse.backgroundDrag":
    "Non posso trascinare in questa finestra senza spostare il puntatore. Ho interrotto l’azione.",
  "error.computerUse.protectedApp":
    "Non posso controllare OpenBot, i gestori di password, i terminali o le impostazioni e gli strumenti di sistema. Esegui questo passaggio in autonomia.",
  "error.computerUse.limit": "Ho sospeso l’attività. Chiedimi di continuare.",
  "error.computerUse.noDriver": "Questo computer non ha un driver per il Controllo del computer.",
  "error.computerUse.socketPathTooLong":
    "Il percorso del socket del Controllo del computer è di {length} caratteri e questo sistema ne consente {limit}.",
  "error.computerUse.socketDirectoryNotDirectory":
    "La directory del socket del Controllo del computer {path} non è una directory.",
  "error.computerUse.socketDirectoryOtherOwner":
    "La directory del socket del Controllo del computer {path} appartiene a un altro utente.",
  "error.computerUse.socketDirectoryShared":
    "La cartella del socket del Controllo del computer {path} è aperta ad altri utenti.",
  "error.computerUse.socketNotReady": "Non ha accettato una connessione in {seconds} secondi. {reason}",
  "error.computerUse.stoppedByUser":
    "L’utente ha fermato il Controllo del computer per questo agente. Non usare di nuovo il Controllo del computer in questo turno.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. L’app non ha confermato questa pressione, quindi potrebbe avere già avuto effetto. Prima di premere di nuovo, leggi la finestra e controlla il risultato, per esempio la coda di stampa.",
} as const satisfies PartialTranslation<typeof source>;
