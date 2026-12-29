import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailAccounts";

export const messages = {
  "mobile.emailAccounts.signIn.waiting": "ブラウザーの Microsoft ページでサインインを完了してください。",
  "mobile.emailAccounts.signIn.pasteRequired":
    "最後の Microsoft ページは読み込まれませんが、問題ありません。完全なアドレスをコピーしてここに貼り付けてください。",
  "mobile.emailAccounts.signIn.failed": "Microsoft のサインインに失敗しました。もう一度お試しください。",
  "mobile.emailAccounts.signIn.ended":
    "Microsoft がこのメールボックスのサインインを終了しました。新しいメールを受信するには、もう一度サインインしてください。",
  "mobile.emailAccounts.signIn.onPage": "Microsoft のページで入力します",
  "mobile.emailAccounts.signIn.again": "再度サインイン",
} as const satisfies PartialTranslation<typeof source>;
