import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { z } from "zod";

export const READ_IMAGE_MAX_FILE_BYTES = 100 * 1024 * 1024;

export const readImageToolShape = {
  path: z.string().min(1).max(INPUT_LIMITS.path).describe("An absolute path, or a path in your workspace."),
};

export const readImageToolSchema = z.strictObject(readImageToolShape);

interface FittedImage {
  dataUrl: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
}

export type ImageFitResult = FittedImage | "unsupported" | "damaged" | "tooLarge";

export type ImageFitter = (bytes: Uint8Array, unchangedUpToBytes?: number) => ImageFitResult;

export const DAMAGED_PICTURE_FAILURE =
  "The image file is damaged or incomplete, so OpenBot cannot open it. Tell the user, and ask for a new copy.";

export function damagedPictureNote(path: string): string {
  return `The attached picture ${JSON.stringify(path)} is not included: its file is damaged or incomplete, so you cannot see it. Do not open it with your file reading tool. Say in your answer that you could not see this picture because its file is incomplete, also when the chat shows it, and ask for a new copy, such as a screenshot of it.`;
}
