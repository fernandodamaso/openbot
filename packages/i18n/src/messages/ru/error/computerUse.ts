import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "В этой сборке OpenBot нет приложения, которое можно перетащить.",
  "error.computerUse.helpWindowChanged": "Окно справки по разрешениям изменилось до начала перетаскивания.",
  "error.computerUse.noAppToShow": "В этой сборке OpenBot нет приложения, которое можно показать.",
  "error.computerUse.screenModel":
    "Для Glide нужна доступная модель Codex, Claude или Gemini, которая может распознавать изображения.",
  "error.computerUse.assistantFailed": "Ассистенту не удалось выполнить этот шаг. Повторите попытку.",
  "error.computerUse.noAnswer": "Модель не ответила. Повторите, пожалуйста.",
  "error.computerUse.signedOut": "Выполнен выход из учётной записи ИИ. Войдите снова в OpenBot.",
  "error.computerUse.busy": "OpenBot занят другими запросами. Повторите попытку чуть позже.",
  "error.computerUse.overloaded": "Модель сейчас перегружена. Повторите попытку чуть позже.",
  "error.computerUse.offline": "Нет связи с моделью. Проверьте подключение к интернету.",
  "error.computerUse.permissionRequest":
    "Проверьте системный запрос разрешений. OpenBot остановил задачу и очистил очередь.",
  "error.computerUse.queueFull": "Очередь заполнена. Дождитесь завершения одного из запросов.",
  "error.computerUse.enable":
    "Включите управление компьютером в OpenBot и разрешите доступ к экрану, чтобы управлять приложениями.",
  "error.computerUse.changed": "Целевое окно изменилось. Скажите, что делать дальше.",
  "error.computerUse.promptInTheWay": "Сообщение macOS закрывает это место. Ответьте на него и попросите меня снова.",
  "error.computerUse.backgroundDrag":
    "Чтобы перетащить объект в этом окне, нужно переместить ваш указатель. Я остановил действие.",
  "error.computerUse.protectedApp":
    "Я не могу управлять OpenBot, менеджерами паролей, терминалами, а также системными настройками и инструментами. Выполните этот шаг самостоятельно.",
  "error.computerUse.limit": "Задача приостановлена. Попросите меня продолжить.",
  "error.computerUse.noDriver": "Драйвера управления компьютером на этом компьютере нет.",
  "error.computerUse.socketPathTooLong":
    "Путь к сокету управления компьютером содержит {length} символов, а эта система допускает {limit}.",
  "error.computerUse.socketDirectoryNotDirectory": "Путь {path} к сокету управления компьютером ведёт не в каталог.",
  "error.computerUse.socketDirectoryOtherOwner":
    "Каталог сокета управления компьютером {path} принадлежит другой учётной записи.",
  "error.computerUse.socketDirectoryShared":
    "Каталог сокета управления компьютером {path} доступен другим пользователям.",
  "error.computerUse.socketNotReady": "Подключение не принято за {seconds} с. {reason}",
  "error.computerUse.stoppedByUser":
    "Пользователь остановил управление компьютером для этого агента. Не используйте управление компьютером снова в этом ходе.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. Приложение не подтвердило это нажатие, поэтому оно могло уже сработать. Прежде чем нажать снова, прочитайте окно и проверьте результат, например очередь печати.",
} as const satisfies PartialTranslation<typeof source>;
