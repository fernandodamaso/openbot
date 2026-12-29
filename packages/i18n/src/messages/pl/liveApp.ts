import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Ta aplikacja ucięła sobie drzemkę",
  "liveApp.pause.body": "Używało jej tyle osób, że osiągnęła swój limit.",
  "liveApp.pause.opens": "Znów zadziała",
  "liveApp.pause.note":
    "Nadal możesz otwierać aplikację, ale do tego czasu nie zagrasz z innymi ani nie wyślesz odpowiedzi.",
  "liveApp.pause.close": "Dalej",
} as const satisfies PartialTranslation<typeof source>;
