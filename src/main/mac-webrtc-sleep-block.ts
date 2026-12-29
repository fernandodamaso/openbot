import { createRequire } from "node:module";
import type * as Koffi from "koffi";

const requireModule = createRequire(import.meta.url);
const FRAMEWORKS = "/System/Library/Frameworks";
const UTF8 = 0x08000100;
const CF_NUMBER_INT32 = 3;
const LEVEL_OFF = 0;
const USER_INITIATED_ALLOWING_IDLE_SYSTEM_SLEEP = 0x00efffff;

export const WEBRTC_SLEEP_BLOCK_NAME = "WebRTC has active PeerConnections";
export const WEBRTC_SLEEP_BLOCK_TYPE = "NoIdleSleepAssertion";

export function macWebRtcSleepBlock() {
  const koffi: typeof Koffi = requireModule("koffi");
  const cf = koffi.load(`${FRAMEWORKS}/CoreFoundation.framework/CoreFoundation`);
  const power = koffi.load(`${FRAMEWORKS}/IOKit.framework/IOKit`);
  const copyAssertions = power.func("int32_t IOPMCopyAssertionsByProcess(_Out_ void **)");
  const setProperty = power.func("int32_t IOPMAssertionSetProperty(uint32_t, void *, void *)");
  const makeString = cf.func("void *CFStringCreateWithCString(void *, const char *, uint32_t)");
  const makeNumber = cf.func("void *CFNumberCreate(void *, long, const int32_t *)");
  const readNumber = cf.func("bool CFNumberGetValue(void *, long, _Out_ int32_t *)");
  const valueFor = cf.func("void *CFDictionaryGetValue(void *, void *)");
  const lengthOf = cf.func("long CFArrayGetCount(void *)");
  const itemAt = cf.func("void *CFArrayGetValueAtIndex(void *, long)");
  const equal = cf.func("bool CFEqual(void *, void *)");
  const typeOf = cf.func("unsigned long CFGetTypeID(void *)");
  const release = cf.func("void CFRelease(void *)");
  const dictionaryType = cf.func("unsigned long CFDictionaryGetTypeID()")();
  const arrayType = cf.func("unsigned long CFArrayGetTypeID()")();
  const numberType = cf.func("unsigned long CFNumberGetTypeID()")();
  const ownPid = makeNumber(null, CF_NUMBER_INT32, [process.pid]);
  const levelOff = makeNumber(null, CF_NUMBER_INT32, [LEVEL_OFF]);
  const [idKey, nameKey, typeKey, levelKey, blockName, blockType] = [
    "AssertionId",
    "AssertName",
    "AssertType",
    "AssertLevel",
    WEBRTC_SLEEP_BLOCK_NAME,
    WEBRTC_SLEEP_BLOCK_TYPE,
  ].map((text) => makeString(null, text, UTF8));

  const isType = (value: unknown, type: unknown) => Boolean(value) && typeOf(value) === type;
  const holds = (entry: unknown, key: unknown, expected: unknown) => {
    const value = valueFor(entry, key);
    return Boolean(value) && equal(value, expected);
  };

  function blockIds(assertions: unknown): number[] {
    const own = isType(assertions, dictionaryType) ? valueFor(assertions, ownPid) : null;
    if (!isType(own, arrayType)) return [];
    return Array.from({ length: Number(lengthOf(own)) }, (_, index) => itemAt(own, index)).flatMap((entry) => {
      if (!isType(entry, dictionaryType) || !holds(entry, nameKey, blockName) || !holds(entry, typeKey, blockType))
        return [];
      const id = valueFor(entry, idKey);
      const read = [0];
      if (!isType(id, numberType) || !readNumber(id, CF_NUMBER_INT32, read) || !read[0])
        throw new Error("The power assertion has no ID.");
      return [read[0] >>> 0];
    });
  }

  function activeBlockIds(): Promise<number[]> {
    return new Promise((resolve, reject) => {
      const output: [unknown] = [null];
      copyAssertions.async(output, (error: unknown, status: number) => {
        try {
          if (error) throw error;
          if (status !== 0) throw new Error(`Reading the power assertions failed with code ${status}.`);
          resolve(blockIds(output[0]));
        } catch (cause) {
          reject(cause);
        } finally {
          if (output[0]) release(output[0]);
        }
      });
    });
  }

  function turnOffBlock(id: number): Promise<number> {
    return new Promise((resolve, reject) => {
      setProperty.async(id, levelKey, levelOff, (error: unknown, status: number) => {
        if (error) reject(error);
        else resolve(status);
      });
    });
  }

  return {
    async turnOff() {
      let turnedOff = 0;
      for (const id of await activeBlockIds()) {
        const status = await turnOffBlock(id);
        if (status === 0) turnedOff += 1;
        else if ((await activeBlockIds()).includes(id))
          throw new Error(`Turning off the power assertion failed with code ${status}.`);
      }
      return turnedOff;
    },
  };
}

export function preventMacAppNap(reason: string): void {
  const koffi: typeof Koffi = requireModule("koffi");
  koffi.load(`${FRAMEWORKS}/Foundation.framework/Foundation`);
  const objc = koffi.load("/usr/lib/libobjc.A.dylib");
  const classNamed = objc.func("void *objc_getClass(const char *)");
  const selector = objc.func("void *sel_registerName(const char *)");
  const send = objc.func("objc_msgSend", "void *", ["void *", "void *"]);
  const sendText = objc.func("objc_msgSend", "void *", ["void *", "void *", "const char *"]);
  const beginActivity = objc.func("objc_msgSend", "void *", ["void *", "void *", "uint64_t", "void *"]);
  const activity = beginActivity(
    send(classNamed("NSProcessInfo"), selector("processInfo")),
    selector("beginActivityWithOptions:reason:"),
    USER_INITIATED_ALLOWING_IDLE_SYSTEM_SLEEP,
    sendText(classNamed("NSString"), selector("stringWithUTF8String:"), reason),
  );
  if (!activity) throw new Error("macOS did not start the activity.");
  send(activity, selector("retain"));
}
