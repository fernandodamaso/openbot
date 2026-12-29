import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "브라우저의 Microsoft 페이지에서 로그인을 완료하세요.",
  "mobile.emailAccounts.signIn.pasteRequired":
    "마지막 Microsoft 페이지는 열리지 않지만 정상이에요. 전체 주소를 복사해 여기에 붙여넣으세요.",
  "mobile.emailAccounts.signIn.failed": "Microsoft 로그인에 실패했어요. 다시 시도하세요.",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft가 이 메일함의 로그인을 종료했어요. 새 메일을 받으려면 다시 로그인하세요.",
  "mobile.emailAccounts.signIn.onPage": "Microsoft 페이지에서 입력해요",
  "mobile.emailAccounts.signIn.again": "다시 로그인",
} as const satisfies PartialTranslation<typeof source>;
