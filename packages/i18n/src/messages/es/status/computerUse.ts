import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "El controlador de uso del equipo no se inició. {reason}",
  "status.computerUse.driverStoppedBeforeAnswer":
    "El controlador de uso del equipo se detuvo antes de poder responder.",
  "status.computerUse.driverNoAnswer": "El controlador de uso del equipo no respondió. {reason}",
  "status.computerUse.driverStopped": "El controlador de uso del equipo se detuvo.",
  "status.computerUse.unsupported": "El uso del equipo está disponible en macOS, Windows y Linux.",
  "status.computerUse.driverMissing": "Esta versión de OpenBot no incluye un controlador de uso del equipo.",
  "status.computerUse.restartServer":
    "macOS bloquea los clics y la escritura aunque los dos permisos están activados. En OpenBot, en este Mac, haz clic derecho en este servidor y selecciona «Reiniciar servidor». Si vuelve a pasar, quita OpenBot de «Accesibilidad» («Anulación de las protecciones del sistema y las apps» en macOS 27), añádelo de nuevo y reinicia el servidor.",
  "status.computerUse.restartApp":
    "macOS bloquea los clics y la escritura aunque los dos permisos están activados. En OpenBot, en este Mac, abre Ajustes > Uso del equipo y selecciona «Reiniciar OpenBot». Si vuelve a pasar, quita OpenBot de «Accesibilidad» («Anulación de las protecciones del sistema y las apps» en macOS 27), añádelo de nuevo y reinicia OpenBot.",
  "status.computerUse.inputRefused":
    "En este escritorio, OpenBot no puede escribir ni hacer clic en otras apps. Para tareas en sitios web, pide al agente que use el navegador de OpenBot.",
  "status.computerUse.progressActing": "Usando una aplicación de este equipo…",
  "status.computerUse.progressDeciding": "Decidiendo el siguiente paso en la aplicación…",
} as const satisfies PartialTranslation<typeof source>;
