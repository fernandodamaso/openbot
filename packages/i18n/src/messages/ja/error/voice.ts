import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/voice";

export const messages = {
  "error.voice.downloadFailed": "音声モデルをダウンロードできませんでした。もう一度お試しください。",
  "error.voice.downloadUnreachable":
    "音声モデルをダウンロードするために huggingface.co に接続できませんでした。インターネット接続とプロキシ設定を確認して、もう一度お試しください。",
  "error.voice.downloadDiskSpace":
    "音声モデルに必要な空きディスク容量が足りません。空き容量を増やして、もう一度お試しください。",
  "error.voice.downloadDamaged": "ダウンロードした音声モデルが壊れています。もう一度お試しください。",
  "error.voice.downloadUnavailable":
    "huggingface.co は現在音声モデルを送信できません。しばらくしてからもう一度お試しください。",
  "error.voice.downloadStopped": "音声モデルのダウンロードを停止しました。",
  "error.voice.removeBusy": "音声文字起こしが終わってから、モデルを削除してください。",
  "error.voice.removeFailed": "音声モデルを削除できませんでした。もう一度お試しください。",
  "error.voice.runtimeUnavailable": "このプラットフォームではローカル音声文字起こしを使用できません。",
  "error.voice.modelUnavailable": "音声モデルを使用できません。",
  "error.voice.transcriptionTimedOut": "音声文字起こしがタイムアウトしました。",
  "error.voice.prepareRequired":
    "ローカル音声文字起こしを使用できません。`bun run voice:prepare` を実行し、OpenBot を再起動してください。",
  "error.voice.runtimeLoadFailed":
    "ローカル音声文字起こしを開始できませんでした。OpenBot を更新するか、設定 → 音声 でクラウドの音声入力モデルまたは音声サーバーを選択してください。",
  "error.voice.transcriptionFailed": "OpenBot はこの録音を文字起こしできませんでした。",
  "error.voice.notUnderstood":
    "OpenBot はこの録音を聞き取れませんでした。もう一度話すか、設定 → 音声 で言語と音声認識モデルを確認してください。",
  "error.voice.videoModelMissing": "設定 → 音声 で録音用の音声認識モデルが設定されていません。",
  "error.voice.videoModelMissingServer":
    "このサーバーには音声認識モデルが設定されていません。オーナーまたは管理者が、サーバーの設定の「音声認識」でモデルを設定できます。",
  "error.voice.cloud.keyRequired": "設定 → 音声 で {provider} の API キーを追加してください。",
  "error.voice.cloud.keyRejected":
    "{provider} が API キーを受け付けませんでした。設定 → 音声 でキーを確認してください。",
  "error.voice.cloud.quotaExceeded": "{provider} の利用枠を使い切りました。",
  "error.voice.cloud.rateLimited": "{provider} が混み合っています。しばらくしてからもう一度お試しください。",
  "error.voice.cloud.termsRequired": "ElevenLabs のアカウントで利用規約に同意してから、もう一度お試しください。",
  "error.voice.cloud.streamEnded": "音声入力の送信が終了しました。もう一度録音してください。",
  "error.voice.cloud.tooLong": "録音が長すぎます。",
  "error.voice.cloud.keySaveFailed": "{provider} の API キーを保存できませんでした。",
  "error.voice.speech.runtimeUnavailable": "このプラットフォームではローカル音声合成を利用できません。",
  "error.voice.speech.modelRequired": "設定 → 音声 で音声合成モデルをダウンロードしてください。",
  "error.voice.speech.timedOut": "返信の読み上げがタイムアウトしました。",
  "error.voice.speech.failed": "OpenBot は返信を読み上げられませんでした。",
  "error.voice.speech.providerRefused": "{provider} が音声の作成を拒否しました: {reason}",
  "error.voice.recordingNotKept": "OpenBot は音声録音を保存できませんでした。",
  "error.voice.live.timedOut":
    "Codex ライブ音声が時間内に開始しませんでした。インターネット接続を確認してもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.failed": "ライブ音声が停止しました: {reason}",
  "error.voice.live.disconnected": "ライブ音声の接続が切れました。",
  "error.voice.live.connectionLost": "ライブ音声の接続が切れました。マイクのミュートを解除すると再開します。",
  "error.voice.live.startFailed":
    "ライブ音声を開始できませんでした。しばらくしてからもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。理由: {reason}",
  "error.voice.live.startFailedNoReason":
    "ライブ音声を開始できませんでした。しばらくしてからもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.hostFailed":
    "サーバーがライブ音声を開始できませんでした。サーバーの OpenBot が古いバージョンの場合は、オーナーにそのコンピューターの OpenBot を更新するよう依頼してから、もう一度お試しください。または、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.signIn": "ライブ音声を使うには、ChatGPT アカウントで Codex にサインインしてください。",
  "error.voice.live.chooseAccount":
    "OpenAI がこの ChatGPT アカウントを拒否しました。別のアカウントを選ぶか、もう一度サインインしてください。",
  "error.voice.live.unavailable":
    "OpenAI がライブ音声を開始できませんでした。ChatGPT アカウントまたは OpenAI 側の問題が原因の可能性があります。しばらくしてからもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.refused":
    "OpenAI がライブ音声の開始を拒否しました。しばらくしてからもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.signInRefused":
    "ライブ音声で Codex のサインインが受け付けられませんでした。Codex にもう一度サインインし、ChatGPT のプランに音声が含まれているか確認するか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.limited":
    "ライブ音声が上限に達しました。しばらくしてからもう一度お試しいただくか、設定 でライブ音声をオフにして音声で話してください。",
  "error.voice.live.off": "Codex ライブ音声はオフです。設定 → 音声 でオンにしてください。",
  "error.voice.layered.off": "高速音声はオフです。設定 → 音声 でオンにしてください。",
  "error.voice.layered.noModel":
    "高速音声は Claude、GPT、Gemini のエージェントでのみ使えます。このエージェントのプロバイダーが接続されているか確認してください。",
  "error.voice.geminiLive.off": "Gemini ライブ音声はオフです。設定 → 音声 でオンにしてください。",
  "error.voice.geminiLive.serverKeyRequired":
    "このサーバーには Gemini API キーがありません。オーナーまたは管理者が、サーバーの設定 → エージェントのデフォルト で追加します。",
  "error.voice.geminiLive.serverKeyRejected":
    "Google はこのサーバーの Gemini API キーを受け付けませんでした。オーナーまたは管理者が、サーバーの設定 → エージェントのデフォルト で変更します。",
  "error.voice.geminiLive.unavailable": "この Gemini API キーでは Gemini 4 Live を使えません。",
  "error.voice.geminiLive.failed": "Gemini ライブ音声を開始できませんでした: {reason}",
  "error.voice.geminiLive.badAnswer": "Google から OpenBot が読み取れない応答が届きました。もう一度お試しください。",
  "error.voice.geminiLive.connectionLost":
    "Gemini ライブ音声の接続が切れました。マイクのミュートを解除すると再開します。",
  "error.voice.server.routeOff": "音声サーバーはこの用途に設定されていません。設定 → 音声 を確認してください。",
  "error.voice.server.keyRefused": "{host} が API キーを拒否しました。",
  "error.voice.server.invalidAnswer": "{host} は OpenAI 互換の応答を返しませんでした。",
  "error.voice.server.invalidAudio":
    "{host} が送った音声を OpenBot は再生できません。WAV を送るサーバーを使ってください。",
  "error.voice.server.tooLarge": "{host} の応答が大きすぎます。",
  "error.voice.server.modelUnsupported":
    "{host} は {model} で文字起こしできません。設定 → 音声 で、音声サーバーの別の音声入力モデルを選んでください。",
  "error.voice.server.speechModelUnsupported":
    "{host} は {model} で返信を読み上げられません。設定 → 音声 で、音声サーバーの別の読み上げモデルを選んでください。",
  "error.voice.server.noModels":
    "{host} には音声入力や読み上げに使えるモデルがありません。アドレスを確認してください。",
  "error.voice.server.httpsRequired":
    "iOS では {host} への http:// 接続が許可されていません。https:// のアドレスを使ってください。",
} as const satisfies PartialTranslation<typeof source>;
