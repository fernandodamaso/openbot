import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Cette version d’OpenBot n’a aucune application à faire glisser.",
  "error.computerUse.helpWindowChanged":
    "La fenêtre d’aide sur les autorisations a changé avant le début du glissement.",
  "error.computerUse.noAppToShow": "Cette version d’OpenBot n’a aucune application à afficher.",
  "error.computerUse.screenModel":
    "Glide nécessite un modèle Codex, Claude ou Gemini disponible capable de lire les images.",
  "error.computerUse.assistantFailed": "L’assistant n’a pas pu terminer cette étape. Réessayez.",
  "error.computerUse.noAnswer": "Le modèle n’a pas répondu. Répétez, s’il vous plaît.",
  "error.computerUse.signedOut": "Le compte d’IA est déconnecté. Reconnectez-vous dans OpenBot.",
  "error.computerUse.busy": "OpenBot traite d’autres demandes. Réessayez dans un instant.",
  "error.computerUse.overloaded": "Le modèle est surchargé pour le moment. Réessayez dans un instant.",
  "error.computerUse.offline": "Impossible de joindre le modèle. Vérifiez la connexion internet.",
  "error.computerUse.permissionRequest":
    "Vérifiez la demande d’autorisation du système. OpenBot s’est arrêté et a vidé la file.",
  "error.computerUse.queueFull": "La file est pleine. Attendez la fin d’une demande.",
  "error.computerUse.enable":
    "Activez le contrôle de l’ordinateur dans OpenBot et autorisez l’accès à l’écran pour contrôler les applications.",
  "error.computerUse.changed": "La fenêtre cible a changé. Indiquez-moi la suite.",
  "error.computerUse.promptInTheWay": "Un message de macOS couvre cet endroit. Répondez-y, puis redemandez-moi.",
  "error.computerUse.backgroundDrag":
    "Je ne peux pas faire glisser un élément dans cette fenêtre sans déplacer votre pointeur. J’ai interrompu l’action.",
  "error.computerUse.protectedApp":
    "Je ne peux pas contrôler OpenBot, les gestionnaires de mots de passe, les terminaux, ni les réglages et outils système. Veuillez effectuer cette étape vous-même.",
  "error.computerUse.limit": "J’ai mis cette tâche en pause. Demandez-moi de continuer.",
  "error.computerUse.noDriver": "Cet ordinateur n’a pas de pilote Computer Use.",
  "error.computerUse.socketPathTooLong":
    "Le chemin du socket Computer Use fait {length} caractères, et ce système en autorise {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "Le dossier de socket Computer Use {path} n’est pas un dossier.",
  "error.computerUse.socketDirectoryOtherOwner":
    "Le dossier de socket Computer Use {path} appartient à un autre utilisateur.",
  "error.computerUse.socketDirectoryShared":
    "Le dossier de socket Computer Use {path} est accessible à d’autres utilisateurs.",
  "error.computerUse.socketNotReady": "Il n’a accepté aucune connexion en {seconds} secondes. {reason}",
  "error.computerUse.stoppedByUser":
    "L’utilisateur a arrêté Computer Use pour cet agent. N’utilisez plus Computer Use pendant ce tour.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. L’app n’a pas confirmé cet appui : il a peut-être déjà pris effet. Avant d’appuyer à nouveau, lisez la fenêtre et vérifiez le résultat, par exemple la file d’impression.",
} as const satisfies PartialTranslation<typeof source>;
