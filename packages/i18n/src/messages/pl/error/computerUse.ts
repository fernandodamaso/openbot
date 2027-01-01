import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Ta kompilacja OpenBot nie ma aplikacji do przeciągnięcia.",
  "error.computerUse.helpWindowChanged": "Okno pomocy uprawnień zmieniło się przed rozpoczęciem przeciągania.",
  "error.computerUse.noAppToShow": "Ta kompilacja OpenBot nie ma aplikacji do pokazania.",
  "error.computerUse.screenModel": "Glide wymaga dostępnego modelu Codex, Claude lub Gemini, który odczytuje obrazy.",
  "error.computerUse.assistantFailed": "Asystent nie mógł wykonać tego kroku. Spróbuj ponownie.",
  "error.computerUse.noAnswer": "Model nie odpowiedział. Powiedz to jeszcze raz.",
  "error.computerUse.signedOut": "Konto AI jest wylogowane. Zaloguj się ponownie w OpenBot.",
  "error.computerUse.busy": "OpenBot obsługuje teraz inne prośby. Spróbuj ponownie za chwilę.",
  "error.computerUse.overloaded": "Model jest teraz zajęty. Spróbuj ponownie za chwilę.",
  "error.computerUse.offline": "Nie mogę połączyć się z modelem. Sprawdź połączenie z internetem.",
  "error.computerUse.permissionRequest":
    "Sprawdź prośbę systemu o uprawnienia. OpenBot zatrzymał zadanie i wyczyścił kolejkę.",
  "error.computerUse.queueFull": "Kolejka jest pełna. Poczekaj na zakończenie jednego z poleceń.",
  "error.computerUse.enable":
    "Włącz Sterowanie komputerem w OpenBot i zezwól na dostęp do ekranu, aby sterować aplikacjami.",
  "error.computerUse.changed": "Okno docelowe się zmieniło. Powiedz mi, co zrobić dalej.",
  "error.computerUse.promptInTheWay": "Komunikat macOS zasłania to miejsce. Odpowiedz na niego i poproś mnie ponownie.",
  "error.computerUse.backgroundDrag": "Przeciąganie w tym oknie wymaga przesunięcia kursora. Zatrzymuję działanie.",
  "error.computerUse.protectedApp":
    "Nie mogę sterować OpenBot, menedżerami haseł, terminalami ani ustawieniami i narzędziami systemowymi. Wykonaj ten krok samodzielnie.",
  "error.computerUse.limit": "Zadanie zostało wstrzymane. Poproś mnie o kontynuację.",
  "error.computerUse.noDriver": "Ten komputer nie ma sterownika Sterowania komputerem.",
  "error.computerUse.socketPathTooLong":
    "Ścieżka gniazda Sterowania komputerem ma {length} znaków, a ten system dopuszcza {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "Katalog gniazda Sterowania komputerem {path} nie jest katalogiem.",
  "error.computerUse.socketDirectoryOtherOwner":
    "Katalog gniazda Sterowania komputerem {path} należy do innego użytkownika.",
  "error.computerUse.socketDirectoryShared":
    "Katalog gniazda Sterowania komputerem {path} jest dostępny dla innych użytkowników.",
  "error.computerUse.socketNotReady": "Nie przyjął połączenia w ciągu {seconds} s. {reason}",
  "error.computerUse.stoppedByUser":
    "Użytkownik zatrzymał Sterowanie komputerem dla tego agenta. Nie używaj Sterowania komputerem ponownie w tej turze.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Aplikacja nie potwierdziła tego naciśnięcia, więc mogło już zadziałać. Zanim naciśniesz ponownie, odczytaj okno i sprawdź wynik, na przykład kolejkę drukowania.",
} as const satisfies PartialTranslation<typeof source>;
