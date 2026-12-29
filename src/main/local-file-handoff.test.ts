import { describe, expect, it } from "vitest";
import {
  isValidLocalFileHandoffRequest,
  LOCAL_FILE_HANDOFF_HEADER,
  localFileHandoffToken,
  registerLocalFileHandoff,
  takeLocalFileHandoff,
} from "./team-api/local-file-handoff";

function fakeRequest(remoteAddress: string | undefined, token: string | undefined) {
  return {
    socket: { remoteAddress },
    headers: token === undefined ? {} : { [LOCAL_FILE_HANDOFF_HEADER]: token },
  };
}

describe("local-file-handoff", () => {
  it("accepts only loopback requests with the current process token", () => {
    const token = localFileHandoffToken();
    expect(isValidLocalFileHandoffRequest(fakeRequest("127.0.0.1", token))).toBe(true);
    expect(isValidLocalFileHandoffRequest(fakeRequest("::1", token))).toBe(true);
    expect(isValidLocalFileHandoffRequest(fakeRequest("::ffff:127.0.0.1", token))).toBe(true);
    expect(isValidLocalFileHandoffRequest(fakeRequest("10.0.0.5", token))).toBe(false);
    expect(isValidLocalFileHandoffRequest(fakeRequest("127.0.0.1", "wrong-token"))).toBe(false);
    expect(isValidLocalFileHandoffRequest(fakeRequest("127.0.0.1", undefined))).toBe(false);
  });

  it("consumes registered handoffs once", () => {
    const id = registerLocalFileHandoff({
      path: "/tmp/example.bin",
      start: 0,
      size: 1024,
      mtimeMs: 123,
      fullFile: true,
      sha256: "a".repeat(64),
    });
    const taken = takeLocalFileHandoff(id);
    expect(taken).toEqual({
      path: "/tmp/example.bin",
      start: 0,
      size: 1024,
      mtimeMs: 123,
      fullFile: true,
      sha256: "a".repeat(64),
    });
    expect(takeLocalFileHandoff(id)).toBeNull();
  });
});
