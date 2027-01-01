import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Diese Version von OpenBot hat keine Anwendung zum Ziehen.",
  "error.computerUse.helpWindowChanged": "Das Hilfefenster für Berechtigungen wurde geändert, bevor das Ziehen begann.",
  "error.computerUse.noAppToShow": "Diese Version von OpenBot hat keine Anwendung zum Anzeigen.",
  "error.computerUse.screenModel":
    "Glide braucht ein verfügbares Codex-, Claude- oder Gemini-Modell, das Bilder lesen kann.",
  "error.computerUse.assistantFailed": "Der Assistent konnte diesen Schritt nicht abschließen. Versuche es erneut.",
  "error.computerUse.noAnswer": "Das Modell hat nicht geantwortet. Sag es bitte noch einmal.",
  "error.computerUse.signedOut": "Das KI-Konto ist abgemeldet. Melde dich in OpenBot erneut an.",
  "error.computerUse.busy": "OpenBot bearbeitet gerade andere Anfragen. Versuche es gleich noch einmal.",
  "error.computerUse.overloaded": "Das Modell ist gerade ausgelastet. Versuche es gleich noch einmal.",
  "error.computerUse.offline": "Das Modell ist nicht erreichbar. Prüfe die Internetverbindung.",
  "error.computerUse.permissionRequest":
    "Prüfe die Berechtigungsanfrage des Systems. OpenBot hat angehalten und die Warteschlange geleert.",
  "error.computerUse.queueFull": "Die Warteschlange ist voll. Warte, bis eine Anfrage abgeschlossen ist.",
  "error.computerUse.enable":
    "Aktiviere die Computersteuerung in OpenBot und erlaube den Bildschirmzugriff, um Apps zu steuern.",
  "error.computerUse.changed": "Das Zielfenster hat sich geändert. Sag mir, was ich als Nächstes tun soll.",
  "error.computerUse.promptInTheWay":
    "Eine macOS-Meldung verdeckt diese Stelle. Beantworte sie und frag mich dann noch einmal.",
  "error.computerUse.backgroundDrag":
    "Ich kann in diesem Fenster nur mit deinem Mauszeiger ziehen. Ich habe angehalten.",
  "error.computerUse.protectedApp":
    "Ich kann OpenBot, Passwortmanager, Terminals sowie Systemeinstellungen und -werkzeuge nicht steuern. Bitte führe diesen Schritt selbst aus.",
  "error.computerUse.limit": "Ich habe die Aufgabe angehalten. Bitte mich, fortzufahren.",
  "error.computerUse.noDriver": "Dieser Computer hat keinen Treiber für die Computersteuerung.",
  "error.computerUse.socketPathTooLong":
    "Der Socket-Pfad der Computersteuerung hat {length} Zeichen. Dieses System erlaubt {limit}.",
  "error.computerUse.socketDirectoryNotDirectory":
    "Das Socket-Verzeichnis der Computersteuerung {path} ist kein Verzeichnis.",
  "error.computerUse.socketDirectoryOtherOwner":
    "Das Socket-Verzeichnis der Computersteuerung {path} gehört einem anderen Benutzer.",
  "error.computerUse.socketDirectoryShared":
    "Das Socket-Verzeichnis der Computersteuerung {path} ist für andere Benutzer zugänglich.",
  "error.computerUse.socketNotReady": "Innerhalb von {seconds} Sekunden wurde keine Verbindung angenommen. {reason}",
  "error.computerUse.stoppedByUser":
    "Der Nutzer hat die Computersteuerung für diesen Agenten gestoppt. Verwende die Computersteuerung in diesem Durchgang nicht mehr.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Die App hat diesen Klick nicht bestätigt, er kann also schon gewirkt haben. Lies vor einem erneuten Klick das Fenster und prüfe das Ergebnis, zum Beispiel die Druckwarteschlange.",
} as const satisfies PartialTranslation<typeof source>;
