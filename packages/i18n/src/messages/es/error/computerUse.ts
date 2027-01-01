import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Esta versión de OpenBot no tiene ninguna aplicación que se pueda arrastrar.",
  "error.computerUse.helpWindowChanged": "La ventana de ayuda de permisos cambió antes de iniciar el arrastre.",
  "error.computerUse.noAppToShow": "Esta versión de OpenBot no tiene ninguna aplicación que se pueda mostrar.",
  "error.computerUse.screenModel":
    "Glide necesita un modelo disponible de Codex, Claude o Gemini que pueda leer imágenes.",
  "error.computerUse.assistantFailed": "El asistente no pudo completar este paso. Inténtalo de nuevo.",
  "error.computerUse.noAnswer": "El modelo no respondió. Dilo otra vez, por favor.",
  "error.computerUse.signedOut": "La cuenta de IA cerró la sesión. Inicia sesión de nuevo en OpenBot.",
  "error.computerUse.busy": "OpenBot está ocupado con otras solicitudes. Inténtalo de nuevo en breve.",
  "error.computerUse.overloaded": "El modelo está ocupado en este momento. Inténtalo de nuevo en breve.",
  "error.computerUse.offline": "No puedo conectar con el modelo. Comprueba la conexión a internet.",
  "error.computerUse.permissionRequest":
    "Revisa la solicitud de permisos del sistema. OpenBot se detuvo y vació la cola.",
  "error.computerUse.queueFull": "La cola está llena. Espera a que termine una solicitud.",
  "error.computerUse.enable":
    "Activa el uso del ordenador en OpenBot y permite el acceso a la pantalla para controlar las aplicaciones.",
  "error.computerUse.changed": "La ventana de destino ha cambiado. Dime qué hago ahora.",
  "error.computerUse.promptInTheWay": "Un mensaje de macOS tapa ese punto. Respóndelo y pídemelo de nuevo.",
  "error.computerUse.backgroundDrag": "No puedo arrastrar en esta ventana sin mover tu puntero. Me he detenido.",
  "error.computerUse.protectedApp":
    "No puedo controlar OpenBot, gestores de contraseñas, terminales ni ajustes y herramientas del sistema. Haz este paso por tu cuenta.",
  "error.computerUse.limit": "He pausado esta tarea. Pídeme que continúe.",
  "error.computerUse.noDriver": "Este equipo no tiene un controlador de uso del equipo.",
  "error.computerUse.socketPathTooLong":
    "La ruta del socket de uso del equipo tiene {length} caracteres y este sistema permite {limit}.",
  "error.computerUse.socketDirectoryNotDirectory":
    "El directorio del socket de uso del equipo {path} no es un directorio.",
  "error.computerUse.socketDirectoryOtherOwner":
    "El directorio del socket de uso del equipo {path} pertenece a otro usuario.",
  "error.computerUse.socketDirectoryShared":
    "El directorio del socket de uso del equipo {path} está abierto a otros usuarios.",
  "error.computerUse.socketNotReady": "No aceptó una conexión en {seconds} segundos. {reason}",
  "error.computerUse.stoppedByUser":
    "El usuario detuvo el uso del equipo para este agente. No vuelvas a usar el equipo en este turno.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. La app no confirmó esta pulsación, así que puede que ya haya tenido efecto. Antes de pulsar otra vez, lee la ventana y comprueba el resultado, por ejemplo la cola de impresión.",
} as const satisfies PartialTranslation<typeof source>;
