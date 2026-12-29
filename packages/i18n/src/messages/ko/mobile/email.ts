import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/email";

export const messages = {
  "mobile.email.list.unsearchable":
    "{mailboxes}의 메일 서버는 메일을 검색할 수 없어요. 메일 서비스의 웹메일에서 검색하세요.",
  "mobile.email.filter.anyTag": "모든 태그",
  "mobile.email.sort.label": "정렬 기준",
  "mobile.email.sort.date": "날짜",
  "mobile.email.sort.tags": "태그",
  "mobile.email.thread.content": "메시지 내용",
  "mobile.email.thread.showPictures": "이미지 표시",
} as const satisfies PartialTranslation<typeof source>;
