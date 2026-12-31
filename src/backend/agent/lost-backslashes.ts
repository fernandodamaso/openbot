export const LOST_BACKSLASHES_REASON =
  "the path lost its backslashes; write it with forward slashes, such as C:/Users/…";

export function lostBackslashes(path: string): boolean {
  return /^[a-z]:[^\\/]/iu.test(path) || /\p{Cc}/u.test(path);
}
