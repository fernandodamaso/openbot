import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "この OpenBot ビルドにはドラッグするアプリケーションがありません。",
  "error.computerUse.helpWindowChanged": "ドラッグを開始する前に、権限のヘルプウィンドウが変わりました。",
  "error.computerUse.noAppToShow": "この OpenBot ビルドには表示するアプリケーションがありません。",
  "error.computerUse.screenModel":
    "Glide には、画像を読み取れる利用可能な Codex、Claude、または Gemini のモデルが必要です。",
  "error.computerUse.assistantFailed": "アシスタントはこの手順を完了できませんでした。もう一度お試しください。",
  "error.computerUse.noAnswer": "モデルから応答がありませんでした。もう一度お話しください。",
  "error.computerUse.signedOut": "AI アカウントがサインアウトしています。OpenBot でもう一度サインインしてください。",
  "error.computerUse.busy": "OpenBot は他の依頼を処理中です。しばらくしてからもう一度お試しください。",
  "error.computerUse.overloaded": "モデルが混み合っています。しばらくしてからもう一度お試しください。",
  "error.computerUse.offline": "モデルに接続できません。インターネット接続を確認してください。",
  "error.computerUse.permissionRequest":
    "システムの許可要求を確認してください。OpenBot は処理を停止し、キューを空にしました。",
  "error.computerUse.queueFull": "キューがいっぱいです。リクエストが完了するまでお待ちください。",
  "error.computerUse.enable":
    "アプリを操作するには、OpenBot でコンピューター操作を有効にし、画面へのアクセスを許可してください。",
  "error.computerUse.changed": "対象のウィンドウが変わりました。次の操作を指示してください。",
  "error.computerUse.promptInTheWay":
    "macOS のメッセージがその場所を隠しています。応答してから、もう一度指示してください。",
  "error.computerUse.backgroundDrag":
    "このウィンドウでドラッグするにはポインターを動かす必要があるため、操作を停止しました。",
  "error.computerUse.protectedApp":
    "OpenBot、パスワードマネージャー、ターミナル、システムの設定やツールは操作できません。この手順はご自身で行ってください。",
  "error.computerUse.limit": "タスクを一時停止しました。続行するには指示してください。",
  "error.computerUse.noDriver": "このコンピューターには Computer Use ドライバーがありません。",
  "error.computerUse.socketPathTooLong":
    "Computer Use のソケットパスは {length} 文字ですが、このシステムでは {limit} 文字までです。",
  "error.computerUse.socketDirectoryNotDirectory":
    "Computer Use のソケットディレクトリ {path} はディレクトリではありません。",
  "error.computerUse.socketDirectoryOtherOwner":
    "Computer Use のソケットディレクトリ {path} は別のユーザーが所有しています。",
  "error.computerUse.socketDirectoryShared":
    "Computer Use のソケットディレクトリ {path} は他のユーザーに公開されています。",
  "error.computerUse.socketNotReady": "{seconds} 秒以内に接続を受け付けませんでした。{reason}",
  "error.computerUse.stoppedByUser":
    "ユーザーがこのエージェントの Computer Use を停止しました。このターンでは Computer Use を再び使わないでください。",
  "error.computerUse.pressUnconfirmed":
    "{detail}。アプリはこの押下を確認しなかったため、すでに実行された可能性があります。もう一度押す前に、ウィンドウを読み取り、印刷キューなどの結果を確認してください。",
} as const satisfies PartialTranslation<typeof source>;
