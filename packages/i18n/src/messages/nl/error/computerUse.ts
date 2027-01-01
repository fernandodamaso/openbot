import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Deze build van OpenBot heeft geen app om te slepen.",
  "error.computerUse.helpWindowChanged": "Het hulpvenster voor toestemmingen is gewijzigd voordat het slepen begon.",
  "error.computerUse.noAppToShow": "Deze build van OpenBot heeft geen app om te tonen.",
  "error.computerUse.screenModel":
    "Glide heeft een beschikbaar Codex-, Claude- of Gemini-model nodig dat afbeeldingen kan lezen.",
  "error.computerUse.assistantFailed": "De assistent kon deze stap niet voltooien. Probeer het opnieuw.",
  "error.computerUse.noAnswer": "Het model gaf geen antwoord. Zeg het nog eens.",
  "error.computerUse.signedOut": "Het AI-account is afgemeld. Meld je opnieuw aan in OpenBot.",
  "error.computerUse.busy": "OpenBot is bezig met andere verzoeken. Probeer het zo opnieuw.",
  "error.computerUse.overloaded": "Het model is nu bezet. Probeer het zo opnieuw.",
  "error.computerUse.offline": "Ik kan het model niet bereiken. Controleer de internetverbinding.",
  "error.computerUse.permissionRequest":
    "Controleer het toestemmingsverzoek van het systeem. OpenBot is gestopt en heeft de wachtrij gewist.",
  "error.computerUse.queueFull": "De wachtrij is vol. Wacht tot een verzoek is voltooid.",
  "error.computerUse.enable":
    "Schakel computerbediening in OpenBot in en geef toegang tot het scherm om apps te bedienen.",
  "error.computerUse.changed": "Het doelvenster is veranderd. Zeg wat ik nu moet doen.",
  "error.computerUse.promptInTheWay":
    "Een melding van macOS bedekt die plek. Beantwoord de melding en vraag het me opnieuw.",
  "error.computerUse.backgroundDrag":
    "Ik kan in dit venster alleen slepen als ik je aanwijzer verplaats. Ik ben gestopt.",
  "error.computerUse.protectedApp":
    "Ik kan OpenBot, wachtwoordmanagers, terminals en systeeminstellingen en -hulpmiddelen niet bedienen. Voer deze stap zelf uit.",
  "error.computerUse.limit": "Ik heb de taak gepauzeerd. Vraag me om door te gaan.",
  "error.computerUse.noDriver": "Deze computer heeft geen driver voor Computerbesturing.",
  "error.computerUse.socketPathTooLong":
    "Het socketpad van Computerbesturing is {length} tekens lang, en dit systeem staat {limit} toe.",
  "error.computerUse.socketDirectoryNotDirectory": "De socketmap {path} van Computerbesturing is geen map.",
  "error.computerUse.socketDirectoryOtherOwner":
    "De socketmap {path} van Computerbesturing is van een andere gebruiker.",
  "error.computerUse.socketDirectoryShared":
    "De socketmap {path} van Computerbesturing is toegankelijk voor andere gebruikers.",
  "error.computerUse.socketNotReady": "Er is binnen {seconds} seconden geen verbinding geaccepteerd. {reason}",
  "error.computerUse.stoppedByUser":
    "De gebruiker heeft computerbesturing voor deze agent gestopt. Gebruik computerbesturing niet meer in deze beurt.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. De app heeft deze klik niet bevestigd, dus die kan al effect hebben gehad. Lees het venster en controleer het resultaat, bijvoorbeeld de afdrukwachtrij, voordat je opnieuw klikt.",
} as const satisfies PartialTranslation<typeof source>;
