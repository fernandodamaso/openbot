import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "此版本的 OpenBot 没有可拖动的应用。",
  "error.computerUse.helpWindowChanged": "在开始拖动之前，权限帮助窗口已发生变化。",
  "error.computerUse.noAppToShow": "此版本的 OpenBot 没有可显示的应用。",
  "error.computerUse.screenModel": "Glide 需要可读取图像且可用的 Codex、Claude 或 Gemini 模型。",
  "error.computerUse.assistantFailed": "助手无法完成此步骤。请重试。",
  "error.computerUse.noAnswer": "模型没有回答。请再说一遍。",
  "error.computerUse.signedOut": "AI 账户已退出登录。请在 OpenBot 中重新登录。",
  "error.computerUse.busy": "OpenBot 正在处理其他请求。请稍后再试。",
  "error.computerUse.overloaded": "模型当前繁忙。请稍后再试。",
  "error.computerUse.offline": "无法连接到模型。请检查网络连接。",
  "error.computerUse.permissionRequest": "请查看系统权限请求。OpenBot 已停止任务并清空队列。",
  "error.computerUse.queueFull": "队列已满。请等待一个请求完成。",
  "error.computerUse.enable": "要控制应用，请在 OpenBot 中启用电脑操作并允许访问屏幕。",
  "error.computerUse.changed": "目标窗口已更改。请告诉我下一步做什么。",
  "error.computerUse.promptInTheWay": "macOS 提示挡住了该位置。请先处理提示，然后再告诉我。",
  "error.computerUse.backgroundDrag": "在此窗口中拖动需要移动你的鼠标指针。我已停止操作。",
  "error.computerUse.protectedApp": "我无法控制 OpenBot、密码管理器、终端或系统设置和工具。请自行完成此步骤。",
  "error.computerUse.limit": "任务已暂停。请告诉我是否继续。",
  "error.computerUse.noDriver": "这台电脑没有 Computer Use 驱动程序。",
  "error.computerUse.socketPathTooLong": "Computer Use 套接字路径有 {length} 个字符，而该系统最多允许 {limit} 个。",
  "error.computerUse.socketDirectoryNotDirectory": "Computer Use 套接字路径 {path} 不是一个目录。",
  "error.computerUse.socketDirectoryOtherOwner": "Computer Use 套接字目录 {path} 归其他用户所有。",
  "error.computerUse.socketDirectoryShared": "Computer Use 套接字目录 {path} 向其他用户开放了访问权限。",
  "error.computerUse.socketNotReady": "{seconds} 秒内未接受连接。{reason}",
  "error.computerUse.stoppedByUser": "用户已停止此助手的 Computer Use。本轮中不要再使用 Computer Use。",
  "error.computerUse.pressUnconfirmed":
    "{detail}。应用没有确认这次按下，所以它可能已经生效。再次按下前，先读取窗口并检查结果，例如打印队列。",
} as const satisfies PartialTranslation<typeof source>;
