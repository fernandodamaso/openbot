import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/voice";

export const messages = {
  "error.voice.downloadFailed": "无法下载语音模型。请重试。",
  "error.voice.downloadUnreachable":
    "OpenBot 无法连接 huggingface.co 下载语音模型。请检查网络连接和代理设置，然后重试。",
  "error.voice.downloadDiskSpace": "磁盘可用空间不足，无法保存语音模型。请释放空间后重试。",
  "error.voice.downloadDamaged": "下载的语音模型已损坏，请重试。",
  "error.voice.downloadUnavailable": "huggingface.co 暂时无法发送语音模型，请稍后重试。",
  "error.voice.downloadStopped": "语音模型的下载已停止。",
  "error.voice.removeBusy": "请等语音转写结束后，再移除该模型。",
  "error.voice.removeFailed": "无法移除语音模型。请重试。",
  "error.voice.runtimeUnavailable": "此平台不支持本地语音转写。",
  "error.voice.modelUnavailable": "暂时无法使用语音模型。",
  "error.voice.transcriptionTimedOut": "语音转写等待超时。",
  "error.voice.prepareRequired": "暂时无法进行本地语音转写。请先运行 `bun run voice:prepare`，然后重启 OpenBot。",
  "error.voice.runtimeLoadFailed":
    "本地语音转写无法启动。请更新 OpenBot，或在“设置 → 语音”中选择云端听写模型或语音服务器。",
  "error.voice.transcriptionFailed": "OpenBot 没能转写这段录音。",
  "error.voice.notUnderstood": "OpenBot 没能听懂这段录音。请再说一次，或在“设置 → 语音”中检查语言和语音识别模型。",
  "error.voice.videoModelMissing": "尚未在“设置 → 语音”中设置用于录音的语音识别模型。",
  "error.voice.videoModelMissingServer":
    "此服务器上尚未设置语音识别模型。所有者或管理员可以在服务器设置的“语音识别”中设置模型。",
  "error.voice.cloud.keyRequired": "请在“设置 → 语音”中添加 {provider} API 密钥。",
  "error.voice.cloud.keyRejected": "{provider} 未接受该 API 密钥，请在“设置 → 语音”中检查。",
  "error.voice.cloud.quotaExceeded": "你的 {provider} 配额已用完。",
  "error.voice.cloud.rateLimited": "{provider} 正忙，请稍后重试。",
  "error.voice.cloud.termsRequired": "请在你的 ElevenLabs 账户中接受 ElevenLabs 条款，然后重试。",
  "error.voice.cloud.streamEnded": "听写流已结束。请重新录音。",
  "error.voice.cloud.tooLong": "录音太长。",
  "error.voice.cloud.keySaveFailed": "无法保存 {provider} API 密钥。",
  "error.voice.speech.runtimeUnavailable": "此平台不支持本地语音朗读。",
  "error.voice.speech.modelRequired": "请在“设置 → 语音”中下载语音朗读模型。",
  "error.voice.speech.timedOut": "朗读回复时超时。",
  "error.voice.speech.failed": "OpenBot 无法朗读这条回复。",
  "error.voice.speech.providerRefused": "{provider} 拒绝生成音频：{reason}",
  "error.voice.recordingNotKept": "OpenBot 无法保留这段语音录音。",
  "error.voice.live.timedOut": "Codex 实时语音未能及时启动。检查网络连接后重试，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.failed": "实时语音已停止：{reason}",
  "error.voice.live.disconnected": "实时语音已断开。",
  "error.voice.live.connectionLost": "实时语音连接已中断。取消麦克风静音以重新开始。",
  "error.voice.live.startFailed": "无法启动实时语音。请稍后重试，或在 设置 中关闭实时语音以用语音对话。原因：{reason}",
  "error.voice.live.startFailedNoReason": "无法启动实时语音。请稍后重试，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.hostFailed":
    "服务器无法启动实时语音。如果服务器使用的是旧版 OpenBot，请让所有者更新那台电脑上的 OpenBot，然后重试。或者在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.signIn": "请用 ChatGPT 账号登录 Codex 以使用实时语音。",
  "error.voice.live.chooseAccount": "OpenAI 拒绝了此 ChatGPT 账号。请选择其他账号或再次登录。",
  "error.voice.live.unavailable":
    "OpenAI 无法启动实时语音。原因可能是 ChatGPT 账号，也可能是 OpenAI 一方的问题。请稍后重试，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.refused": "OpenAI 拒绝启动实时语音。请稍后重试，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.signInRefused":
    "实时语音未接受 Codex 登录。请重新登录 Codex，并确认 ChatGPT 套餐包含语音，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.limited": "实时语音已达到限制。请稍后重试，或在 设置 中关闭实时语音以用语音对话。",
  "error.voice.live.off": "Codex 实时语音已关闭。请在 设置 → 语音 中打开。",
  "error.voice.layered.off": "快速语音已关闭。请在 设置 → 语音 中打开。",
  "error.voice.layered.noModel": "快速语音仅适用于 Claude、GPT 和 Gemini 智能体。请检查此智能体的提供商是否已连接。",
  "error.voice.geminiLive.off": "Gemini 实时语音已关闭。请在 设置 → 语音 中打开。",
  "error.voice.geminiLive.serverKeyRequired":
    "该服务器没有 Gemini API 密钥。服务器所有者或管理员可以在 服务器设置 → 助手默认值 中添加。",
  "error.voice.geminiLive.serverKeyRejected":
    "Google 未接受该服务器的 Gemini API 密钥。服务器所有者或管理员可以在 服务器设置 → 助手默认值 中更改。",
  "error.voice.geminiLive.unavailable": "该 Gemini API 密钥无法使用 Gemini 4 Live。",
  "error.voice.geminiLive.failed": "无法启动 Gemini 实时语音：{reason}",
  "error.voice.geminiLive.badAnswer": "Google 发送了 OpenBot 无法读取的回复。请重试。",
  "error.voice.geminiLive.connectionLost": "Gemini 实时语音连接已中断。取消麦克风静音以重新开始。",
  "error.voice.server.routeOff": "语音服务器尚未为此设置。请检查 设置 → 语音。",
  "error.voice.server.keyRefused": "{host} 拒绝了 API 密钥。",
  "error.voice.server.invalidAnswer": "{host} 没有返回兼容 OpenAI 的响应。",
  "error.voice.server.invalidAudio": "{host} 发送的音频 OpenBot 无法播放。请使用发送 WAV 的服务器。",
  "error.voice.server.tooLarge": "{host} 的响应太大。",
  "error.voice.server.modelUnsupported":
    "{host} 无法使用 {model} 转写。请在 设置 → 语音 中为语音服务器选择其他听写模型。",
  "error.voice.server.speechModelUnsupported":
    "{host} 无法使用 {model} 朗读回复。请在 设置 → 语音 中为语音服务器选择其他朗读回复模型。",
  "error.voice.server.noModels": "{host} 没有可用于听写或朗读回复的模型。请检查地址。",
  "error.voice.server.httpsRequired": "iOS 不允许通过 http:// 连接 {host}。请使用 https:// 地址。",
} as const satisfies PartialTranslation<typeof source>;
