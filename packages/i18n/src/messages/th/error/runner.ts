import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/runner";

export const messages = {
  "error.runner.computerBusy": "ขณะนี้มีเอเจนต์ทำงานอยู่บน {name} รอให้เสร็จหรือหยุดก่อน แล้วจึงนำคอมพิวเตอร์ออก",
  "error.runner.fileTooLarge": "{path} มีขนาดเกิน 100 MB จึงยังอยู่บน {name} OpenBot ไม่ได้คัดลอกไปยังคอมพิวเตอร์เครื่องนี้",
} as const satisfies PartialTranslation<typeof source>;
