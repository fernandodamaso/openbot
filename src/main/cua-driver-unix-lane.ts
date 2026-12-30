import { createRequire } from "node:module";
import type { Socket } from "node:net";
import type * as Koffi from "koffi";

const requireModule = createRequire(import.meta.url);

const POLLIN = 0x0001;
const POLLOUT = 0x0004;
const POLLERR = 0x0008;
const POLLHUP = 0x0010;
const POLLNVAL = 0x0020;

const DARWIN_SOL_SOCKET = 0xffff;
const LINUX_SOL_SOCKET = 1;
const SCM_RIGHTS = 1;
const DARWIN_MSG_CTRUNC = 0x20;
const LINUX_MSG_CTRUNC = 0x08;
const LINUX_MSG_CMSG_CLOEXEC = 0x40000000;
const LINUX_MSG_NOSIGNAL = 0x4000;
const F_SETFD = 2;
const FD_CLOEXEC = 1;
const EINTR = 4;
const DARWIN_EAGAIN = 35;
const LINUX_EAGAIN = 11;
const RECV_CONTROL_BYTES = 64;

interface UnixLaneAbi {
  readonly solSocket: number;
  readonly msgCtrunc: number;
  readonly recvFlags: number;
  readonly sendFlags: number;
  readonly cmsgHeaderSize: number;
  readonly cmsgAlign: number;
  readonly cmsgLenBytes: 4 | 8;
  readonly eagain: number;
  readonly needsManualCloexec: boolean;
  sendmsg: (fd: number, msg: unknown, flags: number) => number;
  recvmsg: (fd: number, msg: unknown, flags: number) => number;
  pollAsync: (fds: Buffer, nfds: number, timeoutMs: number, cb: (err: unknown, result: number) => void) => void;
  fcntl: (fd: number, cmd: number, arg: number) => number;
  close: (fd: number) => number;
  errno: () => number;
}

let cachedAbi: UnixLaneAbi | null | undefined;

function alignUp(value: number, alignment: number): number {
  return (value + alignment - 1) & ~(alignment - 1);
}

function loadLibc(koffi: typeof Koffi, isDarwin: boolean) {
  if (isDarwin) return koffi.load("/usr/lib/libSystem.B.dylib");
  try {
    return koffi.load("libc.so.6");
  } catch {
    return koffi.load(null);
  }
}

function loadAbi(): UnixLaneAbi | null {
  if (cachedAbi !== undefined) return cachedAbi;
  if (process.platform !== "darwin" && process.platform !== "linux") {
    cachedAbi = null;
    return null;
  }
  try {
    const koffi: typeof Koffi = requireModule("koffi");
    const isDarwin = process.platform === "darwin";
    const library = loadLibc(koffi, isDarwin);
    const iovec = koffi.struct("OpenBotCuaUnixIovec", {
      iov_base: "void *",
      iov_len: "size_t",
    });
    koffi.struct(
      "OpenBotCuaUnixMsghdr",
      isDarwin
        ? {
            msg_name: "void *",
            msg_namelen: "uint32_t",
            msg_iov: koffi.pointer(iovec),
            msg_iovlen: "int",
            msg_control: "void *",
            msg_controllen: "uint32_t",
            msg_flags: "int",
          }
        : {
            msg_name: "void *",
            msg_namelen: "uint32_t",
            msg_iov: koffi.pointer(iovec),
            msg_iovlen: "size_t",
            msg_control: "void *",
            msg_controllen: "size_t",
            msg_flags: "int",
          },
    );
    const sendmsg = library.func("intptr_t sendmsg(int, const OpenBotCuaUnixMsghdr *, int)");
    const recvmsg = library.func("intptr_t recvmsg(int, _Inout_ OpenBotCuaUnixMsghdr *, int)");
    const pollFn = library.func("int poll(void *, uint32_t, int)");
    const fcntl = library.func("int fcntl(int, int, int)");
    const close = library.func("int close(int)");
    const pointerSize = koffi.sizeof("void *");
    cachedAbi = {
      solSocket: isDarwin ? DARWIN_SOL_SOCKET : LINUX_SOL_SOCKET,
      msgCtrunc: isDarwin ? DARWIN_MSG_CTRUNC : LINUX_MSG_CTRUNC,
      recvFlags: isDarwin ? 0 : LINUX_MSG_CMSG_CLOEXEC,
      sendFlags: isDarwin ? 0 : LINUX_MSG_NOSIGNAL,
      cmsgHeaderSize: isDarwin ? 12 : pointerSize + 8,
      cmsgAlign: isDarwin ? 4 : pointerSize,
      cmsgLenBytes: isDarwin ? 4 : pointerSize === 8 ? 8 : 4,
      eagain: isDarwin ? DARWIN_EAGAIN : LINUX_EAGAIN,
      needsManualCloexec: isDarwin,
      sendmsg: (fd, msg, flags) => Number(sendmsg(fd, msg, flags)),
      recvmsg: (fd, msg, flags) => Number(recvmsg(fd, msg, flags)),
      pollAsync: (fds, nfds, timeoutMs, cb) => pollFn.async(fds, nfds, timeoutMs, cb),
      fcntl: (fd, cmd, arg) => Number(fcntl(fd, cmd, arg)),
      close: (fd) => Number(close(fd)),
      errno: () => koffi.errno(),
    };
    return cachedAbi;
  } catch {
    cachedAbi = null;
    return null;
  }
}

function pollOnce(abi: UnixLaneAbi, fd: number, events: number, timeoutMs: number): Promise<number> {
  return new Promise((resolve) => {
    const pfd = Buffer.alloc(8);
    pfd.writeInt32LE(fd, 0);
    pfd.writeInt16LE(events, 4);
    abi.pollAsync(pfd, 1, Math.max(1, Math.trunc(timeoutMs)), (err, count) => {
      if (err || count <= 0) {
        resolve(err ? -1 : count);
        return;
      }
      const revents = pfd.readInt16LE(6);
      if ((revents & (POLLERR | POLLNVAL)) !== 0) {
        resolve(-1);
        return;
      }
      if ((revents & events) !== 0 || (revents & POLLHUP) !== 0) {
        resolve(1);
        return;
      }
      resolve(0);
    });
  });
}

function readCmsgLen(abi: UnixLaneAbi, control: Buffer, offset: number): number {
  return abi.cmsgLenBytes === 8 ? Number(control.readBigUInt64LE(offset)) : control.readUInt32LE(offset);
}

function writeCmsgLen(abi: UnixLaneAbi, control: Buffer, offset: number, value: number): void {
  if (abi.cmsgLenBytes === 8) control.writeBigUInt64LE(BigInt(value), offset);
  else control.writeUInt32LE(value, offset);
}

function extractRightsFds(abi: UnixLaneAbi, control: Buffer, controllen: number): number[] {
  const fds: number[] = [];
  const headerSize = alignUp(abi.cmsgHeaderSize, abi.cmsgAlign);
  let offset = 0;
  while (offset + abi.cmsgHeaderSize <= controllen) {
    const len = readCmsgLen(abi, control, offset);
    if (len < abi.cmsgHeaderSize || offset + len > controllen) break;
    const levelOffset = abi.cmsgLenBytes;
    const level = control.readInt32LE(offset + levelOffset);
    const type = control.readInt32LE(offset + levelOffset + 4);
    if (level === abi.solSocket && type === SCM_RIGHTS) {
      const dataStart = offset + headerSize;
      const dataEnd = offset + len;
      for (let pos = dataStart; pos + 4 <= dataEnd; pos += 4) fds.push(control.readInt32LE(pos));
    }
    const step = alignUp(len, abi.cmsgAlign);
    if (step <= 0) break;
    offset += step;
  }
  return fds;
}

export interface UnixHandleSocket extends Socket {
  readonly _handle?: { readonly fd?: number } | null;
}

export function socketUnixFd(socket: UnixHandleSocket): number | null {
  const fd = socket._handle?.fd;
  return typeof fd === "number" && Number.isInteger(fd) && fd >= 0 ? fd : null;
}

export function closeUnixFd(fd: number): void {
  const abi = loadAbi();
  if (!abi || fd < 0) return;
  abi.close(fd);
}

export interface ReceivedLaneByte {
  byte: number;
  receivedFd: number | null;
}

export async function receiveLeadingByteAndFd(
  fd: number,
  timeoutMs: number,
  isClosed: () => boolean,
): Promise<ReceivedLaneByte | null> {
  const abi = loadAbi();
  if (!abi || fd < 0) return null;
  const deadline = Date.now() + timeoutMs;
  while (!isClosed()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const ready = await pollOnce(abi, fd, POLLIN, remaining);
    if (isClosed()) return null;
    if (ready === 0) continue;
    if (ready < 0) return null;
    const byte = Buffer.alloc(1);
    const control = Buffer.alloc(RECV_CONTROL_BYTES);
    const msg = {
      msg_name: null,
      msg_namelen: 0,
      msg_iov: [{ iov_base: byte, iov_len: 1 }],
      msg_iovlen: 1,
      msg_control: control,
      msg_controllen: control.length,
      msg_flags: 0,
    };
    const received = abi.recvmsg(fd, msg, abi.recvFlags);
    if (received < 0) {
      const err = abi.errno();
      if (err === EINTR || err === abi.eagain) continue;
      return null;
    }
    if (received === 0) return null;
    const fds = extractRightsFds(abi, control, Math.min(Number(msg.msg_controllen), control.length));
    if ((msg.msg_flags & abi.msgCtrunc) !== 0 || fds.length > 1) {
      for (const extra of fds) abi.close(extra);
      return null;
    }
    const receivedFd = fds[0] ?? null;
    if (receivedFd !== null && abi.needsManualCloexec) {
      if (abi.fcntl(receivedFd, F_SETFD, FD_CLOEXEC) < 0) {
        abi.close(receivedFd);
        return null;
      }
    }
    return { byte: byte[0] ?? 0, receivedFd };
  }
  return null;
}

export async function sendPayloadWithFd(
  fd: number,
  payload: Buffer,
  fdToSend: number,
  timeoutMs: number,
  isClosed: () => boolean,
): Promise<boolean> {
  const abi = loadAbi();
  if (!abi || fd < 0 || fdToSend < 0 || payload.length === 0) return false;
  const headerSize = alignUp(abi.cmsgHeaderSize, abi.cmsgAlign);
  const cmsgLen = headerSize + 4;
  const cmsgSpace = alignUp(cmsgLen, abi.cmsgAlign);
  const control = Buffer.alloc(cmsgSpace);
  writeCmsgLen(abi, control, 0, cmsgLen);
  control.writeInt32LE(abi.solSocket, abi.cmsgLenBytes);
  control.writeInt32LE(SCM_RIGHTS, abi.cmsgLenBytes + 4);
  control.writeInt32LE(fdToSend, headerSize);

  const deadline = Date.now() + timeoutMs;
  let offset = 0;
  let sentRights = false;
  while (offset < payload.length && !isClosed()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    const ready = await pollOnce(abi, fd, POLLOUT, remaining);
    if (isClosed()) return false;
    if (ready === 0) continue;
    if (ready < 0) return false;
    const slice = offset === 0 ? payload : payload.subarray(offset);
    const msg = {
      msg_name: null,
      msg_namelen: 0,
      msg_iov: [{ iov_base: slice, iov_len: slice.length }],
      msg_iovlen: 1,
      msg_control: sentRights ? null : control,
      msg_controllen: sentRights ? 0 : cmsgSpace,
      msg_flags: 0,
    };
    const sent = abi.sendmsg(fd, msg, abi.sendFlags);
    if (sent < 0) {
      const err = abi.errno();
      if (err === EINTR || err === abi.eagain) continue;
      return false;
    }
    if (sent === 0) return false;
    sentRights = true;
    offset += sent;
  }
  return offset === payload.length;
}
