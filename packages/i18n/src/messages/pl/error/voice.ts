import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/voice";

export const messages = {
  "error.voice.downloadFailed": "Nie udało się pobrać modelu głosowego. Spróbuj ponownie.",
  "error.voice.downloadUnreachable":
    "OpenBot nie może połączyć się z huggingface.co, aby pobrać model głosowy. Sprawdź połączenie z internetem i ustawienia proxy, a potem spróbuj ponownie.",
  "error.voice.downloadDiskSpace":
    "Za mało wolnego miejsca na dysku dla modelu głosowego. Zwolnij miejsce, a potem spróbuj ponownie.",
  "error.voice.downloadDamaged": "Pobrany model głosowy jest uszkodzony. Spróbuj ponownie.",
  "error.voice.downloadUnavailable": "huggingface.co nie może teraz wysłać modelu głosowego. Spróbuj ponownie później.",
  "error.voice.downloadStopped": "Pobieranie modelu głosowego zostało zatrzymane.",
  "error.voice.removeBusy": "Poczekaj na koniec transkrypcji głosu, a potem usuń model.",
  "error.voice.removeFailed": "Nie udało się usunąć modelu głosowego. Spróbuj ponownie.",
  "error.voice.runtimeUnavailable": "Lokalna transkrypcja głosu nie jest dostępna na tej platformie.",
  "error.voice.modelUnavailable": "Model głosowy jest niedostępny.",
  "error.voice.transcriptionTimedOut": "Przekroczono limit czasu transkrypcji głosu.",
  "error.voice.prepareRequired":
    "Lokalna transkrypcja głosu jest niedostępna. Uruchom `bun run voice:prepare` i uruchom ponownie OpenBot.",
  "error.voice.runtimeLoadFailed":
    "Nie udało się uruchomić lokalnej transkrypcji głosu. Zaktualizuj OpenBot albo wybierz model dyktowania w chmurze lub serwer głosowy w sekcji Ustawienia → Głos.",
  "error.voice.transcriptionFailed": "Nie udało się przetranskrybować tego nagrania.",
  "error.voice.notUnderstood":
    "Nie udało się zrozumieć tego nagrania. Powiedz to jeszcze raz albo sprawdź język i model rozpoznawania mowy w sekcji Ustawienia → Głos.",
  "error.voice.videoModelMissing":
    "W sekcji Ustawienia → Głos nie skonfigurowano modelu rozpoznawania mowy dla nagrań.",
  "error.voice.videoModelMissingServer":
    "Na tym serwerze nie skonfigurowano modelu rozpoznawania mowy. Właściciel lub administrator może skonfigurować model w ustawieniach serwera, w sekcji Rozpoznawanie mowy.",
  "error.voice.cloud.keyRequired": "Dodaj klucz API {provider} w sekcji Ustawienia → Głos.",
  "error.voice.cloud.keyRejected": "{provider} nie zaakceptował klucza API. Sprawdź klucz w sekcji Ustawienia → Głos.",
  "error.voice.cloud.quotaExceeded": "Limit {provider} został wyczerpany.",
  "error.voice.cloud.rateLimited": "{provider} jest zajęty. Spróbuj ponownie za chwilę.",
  "error.voice.cloud.termsRequired": "Zaakceptuj warunki ElevenLabs na swoim koncie ElevenLabs i spróbuj ponownie.",
  "error.voice.cloud.streamEnded": "Przesyłanie dyktowania zostało przerwane. Nagraj ponownie.",
  "error.voice.cloud.tooLong": "Nagranie jest za długie.",
  "error.voice.cloud.keySaveFailed": "Nie udało się zapisać klucza API {provider}.",
  "error.voice.speech.runtimeUnavailable": "Lokalna synteza mowy nie jest dostępna na tej platformie.",
  "error.voice.speech.modelRequired": "Pobierz model syntezy mowy w Ustawienia → Głos.",
  "error.voice.speech.timedOut": "Czytanie odpowiedzi na głos trwało zbyt długo.",
  "error.voice.speech.failed": "OpenBot nie mógł przeczytać odpowiedzi na głos.",
  "error.voice.speech.providerRefused": "{provider} odmówił utworzenia dźwięku: {reason}",
  "error.voice.recordingNotKept": "OpenBot nie mógł zachować nagrania głosowego.",
  "error.voice.live.timedOut":
    "Głos na żywo Codex nie uruchomił się na czas. Sprawdź połączenie z internetem i spróbuj ponownie albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.failed": "Głos na żywo zatrzymał się: {reason}",
  "error.voice.live.disconnected": "Głos na żywo został rozłączony.",
  "error.voice.live.connectionLost":
    "Głos na żywo utracił połączenie. Wyłącz wyciszenie mikrofonu, aby uruchomić go ponownie.",
  "error.voice.live.startFailed":
    "Nie udało się uruchomić głosu na żywo. Spróbuj ponownie później albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem. Powód: {reason}",
  "error.voice.live.startFailedNoReason":
    "Nie udało się uruchomić głosu na żywo. Spróbuj ponownie później albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.hostFailed":
    "Serwer nie mógł uruchomić głosu na żywo. Jeśli działa na starszej wersji OpenBot, poproś właściciela, aby zaktualizował OpenBot na tym komputerze, a potem spróbuj ponownie. Albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.signIn": "Zaloguj się do Codex kontem ChatGPT, aby używać głosu na żywo.",
  "error.voice.live.chooseAccount": "OpenAI odrzuciło to konto ChatGPT. Wybierz inne albo zaloguj się ponownie.",
  "error.voice.live.unavailable":
    "OpenAI nie mogło uruchomić głosu na żywo. Przyczyną może być konto ChatGPT albo problem po stronie OpenAI. Spróbuj ponownie później albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.refused":
    "OpenAI odmówiło uruchomienia głosu na żywo. Spróbuj ponownie później albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.signInRefused":
    "Głos na żywo nie przyjął logowania do Codex. Zaloguj się ponownie do Codex i sprawdź, czy plan ChatGPT obejmuje głos, albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.limited":
    "Głos na żywo osiągnął limit. Spróbuj ponownie później albo wyłącz głos na żywo w Ustawieniach, aby rozmawiać głosem.",
  "error.voice.live.off": "Głos na żywo Codex jest wyłączony. Włącz go w Ustawienia → Głos.",
  "error.voice.layered.off": "Szybki głos jest wyłączony. Włącz go w Ustawienia → Głos.",
  "error.voice.layered.noModel":
    "Szybki głos działa tylko z agentami Claude, GPT i Gemini. Sprawdź, czy dostawca tego agenta jest połączony.",
  "error.voice.geminiLive.off": "Głos na żywo Gemini jest wyłączony. Włącz go w Ustawienia → Głos.",
  "error.voice.geminiLive.serverKeyRequired":
    "Ten serwer nie ma klucza API Gemini. Właściciel lub administrator dodaje go w Ustawienia serwera → Ustawienia domyślne agentów.",
  "error.voice.geminiLive.serverKeyRejected":
    "Google nie zaakceptował klucza API Gemini tego serwera. Właściciel lub administrator zmienia go w Ustawienia serwera → Ustawienia domyślne agentów.",
  "error.voice.geminiLive.unavailable": "Ten klucz API Gemini nie może używać Gemini 4 Live.",
  "error.voice.geminiLive.failed": "Nie udało się uruchomić głosu na żywo Gemini: {reason}",
  "error.voice.geminiLive.badAnswer": "Google wysłał odpowiedź, której OpenBot nie może odczytać. Spróbuj ponownie.",
  "error.voice.geminiLive.connectionLost":
    "Głos na żywo Gemini utracił połączenie. Wyłącz wyciszenie mikrofonu, aby uruchomić go ponownie.",
  "error.voice.server.routeOff": "Serwer głosowy nie jest do tego skonfigurowany. Sprawdź Ustawienia → Głos.",
  "error.voice.server.keyRefused": "{host} odrzucił klucz API.",
  "error.voice.server.invalidAnswer": "{host} nie wysłał odpowiedzi zgodnej z OpenAI.",
  "error.voice.server.invalidAudio":
    "{host} wysłał dźwięk, którego OpenBot nie może odtworzyć. Użyj serwera, który wysyła WAV.",
  "error.voice.server.tooLarge": "Odpowiedź z {host} jest za duża.",
  "error.voice.server.modelUnsupported":
    "{host} nie może transkrybować za pomocą {model}. W Ustawienia → Głos wybierz inny model dyktowania dla serwera głosowego.",
  "error.voice.server.speechModelUnsupported":
    "{host} nie może czytać odpowiedzi na głos za pomocą {model}. W Ustawienia → Głos wybierz inny model odpowiedzi głosowych dla serwera głosowego.",
  "error.voice.server.noModels": "{host} nie ma modeli do dyktowania ani odpowiedzi głosowych. Sprawdź adres.",
  "error.voice.server.httpsRequired": "iOS nie zezwala na połączenia http:// z {host}. Użyj adresu https://.",
} as const satisfies PartialTranslation<typeof source>;
