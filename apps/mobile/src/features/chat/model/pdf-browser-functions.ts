function withResolvers<T>() {
  let resolve: (value: T | PromiseLike<T>) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function transferToFixedLength(this: ArrayBuffer, newLength: number = this.byteLength): ArrayBuffer {
  const copy = new ArrayBuffer(newLength);
  new Uint8Array(copy).set(new Uint8Array(this, 0, Math.min(newLength, this.byteLength)));
  return copy;
}

function addWhenMissing(target: PromiseConstructor | ArrayBuffer, name: string, value: unknown) {
  if (name in target) return;
  Object.defineProperty(target, name, { value, configurable: true, writable: true });
}

export function addMissingPdfBrowserFunctions() {
  addWhenMissing(Promise, "withResolvers", withResolvers);
  addWhenMissing(ArrayBuffer.prototype, "transferToFixedLength", transferToFixedLength);
}

addMissingPdfBrowserFunctions();
