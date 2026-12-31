import { contextBridge } from "electron";

const PAGE_PROMPT_REFUSED_MARKER = "openbot:page-prompt-refused";

interface OpenFilePickerOptions {
  multiple?: boolean;
  types?: { accept?: Record<string, string | string[]> }[];
}

type PasskeyOptions = CredentialRequestOptions & CredentialCreationOptions;
type PasskeyAnswer<Options> = (target: typeof globalThis, options: Options | undefined) => Promise<never> | null;

function matchChromePageValues(
  hostArch: string,
  chromeVersion: string,
  systemVersion: string,
  promptRefusedMarker: string,
  inSignInWindow: boolean,
): void {
  const nativesRequest = "matchChromePageValues:natives";
  const onWindows = navigator.userAgent.includes("Windows");
  const onMac = navigator.userAgent.includes("Macintosh");
  const onLinux = navigator.userAgent.includes("Linux");
  const frameWidth = onWindows ? 16 : 0;
  const toolbarHeight = onWindows ? 87 : 85;
  const promptRefusalsPerInput = 3;
  const electronPromptError = "prompt() is not supported.";

  const isGlobal = (value: Window | null): value is Window & typeof globalThis => {
    try {
      return value !== null && "Function" in value && typeof value.Function === "function";
    } catch {
      return false;
    }
  };

  const sharedNatives = (): WeakMap<object, string> => {
    let shared: WeakMap<object, string> | undefined;
    let frame: Window = window;
    try {
      while (frame.parent !== frame) {
        frame = frame.parent;
        if (!isGlobal(frame)) continue;
        const request: { [nativesRequest]: WeakMap<object, string> | undefined } = { [nativesRequest]: undefined };
        try {
          frame.Function.prototype.toString.call(request);
        } catch {}
        shared = request[nativesRequest] ?? shared;
      }
    } catch {}
    return shared ?? new WeakMap<object, string>();
  };
  const natives = sharedNatives();

  const browserBrands = (full: boolean): { brand: string; version: string }[] => {
    const majorVersion = Number.parseInt(chromeVersion, 10);
    const greaseCharacters = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"] as const;
    const greaseVersions = ["8", "99", "24"] as const;
    const greaseVersion = greaseVersions[majorVersion % greaseVersions.length] ?? "8";
    const greaseCharacter = greaseCharacters[majorVersion % greaseCharacters.length] ?? " ";
    const nextGreaseCharacter = greaseCharacters[(majorVersion + 1) % greaseCharacters.length] ?? "(";
    const grease = {
      brand: `Not${greaseCharacter}A${nextGreaseCharacter}Brand`,
      version: full ? `${greaseVersion}.0.0.0` : greaseVersion,
    };
    const chromium = { brand: "Chromium", version: full ? chromeVersion : `${majorVersion}` };
    return majorVersion % 2 === 0 ? [grease, chromium] : [chromium, grease];
  };

  const installUserAgentData = (target: typeof globalThis): void => {
    const prototype = target.Navigator.prototype;
    if ("userAgentData" in prototype) return;
    if (!target.isSecureContext) return;
    const platform = onMac ? "macOS" : onWindows ? "Windows" : "Linux";
    const numbers = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?/u.exec(systemVersion);
    const platformVersion =
      onLinux || onWindows || !numbers ? "" : `${numbers[1]}.${numbers[2] ?? 0}.${numbers[3] ?? 0}`;
    const highEntropy = {
      architecture: hostArch === "arm64" ? "arm" : hostArch === "x64" ? "x86" : "",
      bitness: hostArch === "arm64" || hostArch === "x64" ? "64" : "",
      model: "",
      platformVersion,
      uaFullVersion: chromeVersion,
      fullVersionList: browserBrands(true),
      wow64: false,
      formFactors: ["Desktop"],
    };
    type UserAgentDataValues = {
      brands: { brand: string; version: string }[];
      mobile: boolean;
      platform: string;
      architecture?: string;
      bitness?: string;
      model?: string;
      platformVersion?: string;
      uaFullVersion?: string;
      fullVersionList?: { brand: string; version: string }[];
      wow64?: boolean;
      formFactors?: string[];
    };
    const lowEntropy = (): UserAgentDataValues => ({ brands: browserBrands(false), mobile: false, platform });
    const getHighEntropyValues = nativeProxy(
      target,
      (hints: string[] = []) => {
        const values = lowEntropy();
        for (const hint of hints) {
          if (hint === "architecture") values.architecture = highEntropy.architecture;
          if (hint === "bitness") values.bitness = highEntropy.bitness;
          if (hint === "model") values.model = highEntropy.model;
          if (hint === "platformVersion") values.platformVersion = highEntropy.platformVersion;
          if (hint === "uaFullVersion") values.uaFullVersion = highEntropy.uaFullVersion;
          if (hint === "fullVersionList") values.fullVersionList = highEntropy.fullVersionList;
          if (hint === "wow64") values.wow64 = highEntropy.wow64;
          if (hint === "formFactors") values.formFactors = highEntropy.formFactors;
        }
        return target.Promise.resolve(values);
      },
      (method, self: unknown, args: [string[]?]) => method.apply(self, args),
    );
    const toJSON = nativeProxy(target, lowEntropy, (method, self: unknown) => method.call(self));
    natives.set(getHighEntropyValues, "getHighEntropyValues");
    natives.set(toJSON, "toJSON");
    const userAgentDataPrototype = {};
    Object.defineProperties(userAgentDataPrototype, {
      getHighEntropyValues: { value: getHighEntropyValues, configurable: true },
      toJSON: { value: toJSON, configurable: true },
      [Symbol.toStringTag]: { value: "NavigatorUAData" },
    });
    const userAgentData = Object.create(userAgentDataPrototype);
    Object.defineProperties(userAgentData, {
      brands: { value: browserBrands(false), enumerable: true },
      mobile: { value: false, enumerable: true },
      platform: { value: platform, enumerable: true },
    });
    const getter = nativeProxy(
      target,
      () => userAgentData,
      (method, self: unknown) => method.call(self),
    );
    natives.set(getter, "get userAgentData");
    Object.defineProperty(prototype, "userAgentData", { configurable: true, enumerable: true, get: getter });
  };

  const removeTrapFrame = (error: unknown): void => {
    try {
      if (typeof error === "object" && error !== null && "stack" in error && typeof error.stack === "string") {
        const lines = error.stack.split("\n");
        const trap = lines.findIndex(
          (line, index) => index > 0 && /^\s+at Object\.(?:apply|setPrototypeOf) \(<anonymous>:\d+:\d+\)$/.test(line),
        );
        if (trap > 0) {
          lines.splice(trap, 1);
          error.stack = lines.join("\n");
        }
      }
    } catch {}
  };

  const nativeProxy = <Method extends (...args: never[]) => unknown>(
    realm: typeof globalThis,
    method: Method,
    apply: NonNullable<ProxyHandler<Method>["apply"]>,
  ): Method => {
    const proxy: Method = new Proxy(method, {
      apply,
      setPrototypeOf: (inner, prototype: object | null) => {
        for (let next = prototype, depth = 0; next !== null && depth < 10_000; depth += 1) {
          if (next === proxy || next === inner) {
            const error = new realm.TypeError("Cyclic __proto__ value");
            removeTrapFrame(error);
            throw error;
          }
          next = Object.getPrototypeOf(next);
        }
        return Reflect.setPrototypeOf(inner, prototype);
      },
    });
    return proxy;
  };

  const wrapGetter = <
    Owner extends typeof globalThis | HTMLIFrameElement | PermissionStatus,
    Key extends keyof Owner & string,
  >(
    realm: typeof globalThis,
    owner: Owner,
    key: Key,
    fix: (value: Owner[Key], self: unknown) => Owner[Key],
  ): void => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    const get = descriptor?.get;
    if (!descriptor || !get) return;
    const wrapped = nativeProxy(realm, get, (method, self: unknown) => {
      let value: Owner[Key];
      try {
        value = method.call(self);
      } catch (error) {
        removeTrapFrame(error);
        throw error;
      }
      return fix(value, self);
    });
    natives.set(wrapped, `get ${key}`);
    Object.defineProperty(owner, key, { ...descriptor, get: wrapped });
  };

  const passkeyWaitLimitMs = 30_000;
  const passkeyRefusal =
    "The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.";
  const securityKeyTransports = new Set(["usb", "nfc", "ble", "smart-card"]);
  const onlySecurityKeyCanAnswer = (publicKey: PublicKeyCredentialRequestOptions): boolean => {
    const hints: unknown[] = "hints" in publicKey && Array.isArray(publicKey.hints) ? publicKey.hints : [];
    if (hints.includes("security-key") && !hints.includes("client-device") && !hints.includes("hybrid")) return true;
    const credentials = Array.from(publicKey.allowCredentials ?? []);
    return (
      credentials.length > 0 &&
      credentials.every((credential) => {
        const transports = Array.from(credential.transports ?? []);
        return transports.length > 0 && transports.every((transport) => securityKeyTransports.has(transport));
      })
    );
  };
  const opensPasskeyDialog = (options: CredentialRequestOptions | undefined): boolean => {
    try {
      const publicKey = options?.publicKey;
      if (!publicKey || options.mediation === "conditional" || options.signal?.aborted) return false;
      return !onlySecurityKeyCanAnswer(publicKey);
    } catch {
      return false;
    }
  };

  const refusePasskeyRequest = (target: typeof globalThis): Promise<never> =>
    target.Promise.reject(new target.DOMException(passkeyRefusal, "NotAllowedError"));

  const refusePasskeyDialog: PasskeyAnswer<CredentialRequestOptions> = (target, options) =>
    opensPasskeyDialog(options) ? refusePasskeyRequest(target) : null;

  const refuseBackgroundPasskeyCreation: PasskeyAnswer<CredentialCreationOptions> = (target, options) => {
    try {
      if (!options?.publicKey || options.signal?.aborted) return null;
      return "mediation" in options && options.mediation === "conditional" ? refusePasskeyRequest(target) : null;
    } catch {
      return null;
    }
  };

  const holdPasskeyAutofill: PasskeyAnswer<CredentialRequestOptions> = (target, options) => {
    try {
      if (!options?.publicKey || options.mediation !== "conditional" || options.signal?.aborted) return null;
      const { signal } = options;
      return new target.Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    } catch {
      return null;
    }
  };

  const passkeyWaitLimiter = (target: typeof globalThis) => {
    const { AbortController, AbortSignal, DOMException } = target;
    const startTimer = target.setTimeout.bind(target);
    const stopTimer = target.clearTimeout.bind(target);
    return (options: PasskeyOptions | undefined): { options: PasskeyOptions; stop: () => void } | null => {
      try {
        if (!options?.publicKey || options.mediation === "conditional") return null;
        const pageSignal = options.signal;
        const limit = new AbortController();
        const signal = pageSignal === undefined ? limit.signal : AbortSignal.any([pageSignal, limit.signal]);
        const limited = new Proxy<PasskeyOptions>(
          {},
          { get: (_empty, key: keyof PasskeyOptions) => (key === "signal" ? signal : options[key]) },
        );
        const timer = startTimer(
          () => limit.abort(new DOMException(passkeyRefusal, "NotAllowedError")),
          passkeyWaitLimitMs,
        );
        return { options: limited, stop: () => stopTimer(timer) };
      } catch {
        return null;
      }
    };
  };

  const answerPasskeyRequests = (
    target: typeof globalThis,
    name: "get" | "create",
    answer: PasskeyAnswer<PasskeyOptions>,
  ): void => {
    if (!("CredentialsContainer" in target)) return;
    const prototype = target.CredentialsContainer.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
    if (!descriptor || typeof descriptor.value !== "function") return;
    const native: (options?: PasskeyOptions) => Promise<Credential | null> = descriptor.value;
    const limitWait = passkeyWaitLimiter(target);
    const answering = nativeProxy(target, native, (method, self: unknown, args: [PasskeyOptions?]) => {
      const onContainer = self instanceof target.CredentialsContainer;
      const answered = onContainer ? answer(target, args[0]) : null;
      if (answered) return answered;
      const limited = onContainer && !onWindows ? limitWait(args[0]) : null;
      try {
        return limited ? method.call(self, limited.options).finally(limited.stop) : method.apply(self, args);
      } catch (error) {
        removeTrapFrame(error);
        throw error;
      }
    });
    natives.set(answering, name);
    Object.defineProperty(prototype, name, { ...descriptor, value: answering });
  };

  const refusePrintDialogs = (target: typeof globalThis): void => {
    const descriptor = Object.getOwnPropertyDescriptor(target, "print");
    if (!descriptor || typeof descriptor.value !== "function") return;
    const print = nativeProxy(target, descriptor.value, () => undefined);
    natives.set(print, "print");
    Object.defineProperty(target, "print", { ...descriptor, value: print });
  };

  const silenceAppBadge = (target: typeof globalThis): void => {
    const prototype = target.Navigator.prototype;
    for (const name of ["setAppBadge", "clearAppBadge"] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (!descriptor || typeof descriptor.value !== "function") continue;
      const silenced = nativeProxy(target, descriptor.value, () => target.Promise.resolve());
      natives.set(silenced, name);
      Object.defineProperty(prototype, name, { ...descriptor, value: silenced });
    }
  };

  const mayAskForLocation = (target: typeof globalThis): boolean => {
    const document: Document & { featurePolicy?: { allowsFeature(feature: string): boolean } } = target.document;
    return target.isSecureContext && document.featurePolicy?.allowsFeature("geolocation") === true;
  };

  const reportUnansweredLocation = (target: typeof globalThis): void => {
    if (!("PermissionStatus" in target) || !("Geolocation" in target)) return;
    const permissionRefused = 1;
    let refused = false;
    const geolocation = target.Geolocation.prototype;
    for (const name of ["getCurrentPosition", "watchPosition"] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(geolocation, name);
      if (!descriptor || typeof descriptor.value !== "function") continue;
      const request = nativeProxy(
        target,
        descriptor.value,
        (method, self: unknown, args: Parameters<Geolocation["getCurrentPosition"]>) => {
          const [, onError] = args;
          const watched: typeof args = [...args];
          if (args.length > 0 && (onError === undefined || onError === null || typeof onError === "function")) {
            watched[1] = (error) => {
              if (error.code === permissionRefused) refused = true;
              onError?.(error);
            };
          }
          try {
            return method.apply(self, watched);
          } catch (error) {
            removeTrapFrame(error);
            throw error;
          }
        },
      );
      natives.set(request, name);
      Object.defineProperty(geolocation, name, { ...descriptor, value: request });
    }
    wrapGetter(target, target.PermissionStatus.prototype, "state", (state, self) =>
      state === "denied" &&
      !refused &&
      self instanceof target.PermissionStatus &&
      self.name === "geolocation" &&
      mayAskForLocation(target)
        ? "prompt"
        : state,
    );
  };

  const refusePromptDialogs = (target: typeof globalThis): void => {
    const descriptor = Object.getOwnPropertyDescriptor(target, "prompt");
    if (!descriptor || typeof descriptor.value !== "function") return;
    const warn = target.console.warn.bind(target.console);
    const functionSource = target.Function.prototype.toString;
    let refusalsLeft = 0;
    const allowRefusalsAfterInput = (event: Event): void => {
      if (event.isTrusted) refusalsLeft = promptRefusalsPerInput;
    };
    target.addEventListener("pointerdown", allowRefusalsAfterInput, { capture: true });
    target.addEventListener("keydown", allowRefusalsAfterInput, { capture: true });
    const prompt = nativeProxy(target, descriptor.value, () => {
      if (refusalsLeft > 0) {
        refusalsLeft -= 1;
        warn(promptRefusedMarker);
        return null;
      }
      const error = new target.Error(electronPromptError);
      removeTrapFrame(error);
      throw error;
    });
    natives.set(prompt, "prompt");
    Object.defineProperty(target, "prompt", { ...descriptor, value: prompt });
    const restoreAfterFrameSetup = (): void => {
      const current = Object.getOwnPropertyDescriptor(target, "prompt");
      if (!current || current.value === prompt || typeof current.value !== "function") return;
      if (functionSource.call(current.value) !== "function prompt() { [native code] }") return;
      Object.defineProperty(target, "prompt", { ...current, value: prompt });
    };
    target.addEventListener("DOMContentLoaded", restoreAfterFrameSetup, { capture: true, once: true });
  };

  const readsTopDocument = (target: typeof globalThis): boolean => {
    try {
      return Boolean(target.top?.document);
    } catch {
      return false;
    }
  };

  const acceptedFileTypes = (options: OpenFilePickerOptions | null | undefined): string =>
    (options?.types ?? [])
      .flatMap((type) => Object.entries(type.accept ?? {}).flat(2))
      .filter((type) => type !== "*/*")
      .join(",");

  const pickedFileHandle = (target: typeof globalThis, file: File): FileSystemFileHandle => {
    const refuseWrite = () =>
      target.Promise.reject(
        new target.DOMException(
          "The request is not allowed by the user agent or the platform in the current context.",
          "NotAllowedError",
        ),
      );
    const permission = (descriptor?: { mode?: string }) =>
      target.Promise.resolve(descriptor?.mode === "readwrite" ? "denied" : "granted");
    const handle: FileSystemFileHandle = Object.create(target.FileSystemFileHandle.prototype);
    const methods = {
      getFile: () => target.Promise.resolve(file),
      createWritable: refuseWrite,
      isSameEntry: (other: unknown) => target.Promise.resolve(other === handle),
      queryPermission: permission,
      requestPermission: permission,
    };
    for (const [name, method] of Object.entries(methods)) natives.set(method, name);
    for (const [key, value] of Object.entries({ kind: "file", name: file.name, ...methods })) {
      Object.defineProperty(handle, key, { value, enumerable: true, configurable: true });
    }
    return handle;
  };

  const openFileInputs = new Set<HTMLInputElement>();
  const pickFilesWithFileInput = (target: typeof globalThis): void => {
    const descriptor = Object.getOwnPropertyDescriptor(target, "showOpenFilePicker");
    if (!descriptor || typeof descriptor.value !== "function") return;
    const native: (options?: OpenFilePickerOptions | null) => Promise<FileSystemFileHandle[]> = descriptor.value;
    const fileInput = (options: OpenFilePickerOptions | null | undefined): HTMLInputElement | null => {
      try {
        const input = target.document.createElement("input");
        input.type = "file";
        input.multiple = Boolean(options?.multiple);
        input.accept = acceptedFileTypes(options);
        return input;
      } catch {
        return null;
      }
    };
    const picker = nativeProxy(target, native, (method, self: unknown, args: [OpenFilePickerOptions?]) => {
      const permitted = target.navigator.userActivation.isActive && readsTopDocument(target);
      const input = permitted && (self === undefined || self === target) ? fileInput(args[0]) : null;
      if (!input) {
        try {
          return method.apply(self, args);
        } catch (error) {
          removeTrapFrame(error);
          throw error;
        }
      }
      return new target.Promise<FileSystemFileHandle[]>((resolve, reject) => {
        openFileInputs.add(input);
        input.addEventListener("change", () => {
          openFileInputs.delete(input);
          resolve(Array.from(input.files ?? [], (file) => pickedFileHandle(target, file)));
        });
        input.addEventListener("cancel", () => {
          openFileInputs.delete(input);
          reject(
            new target.DOMException(
              "Failed to execute 'showOpenFilePicker' on 'Window': The user aborted a request.",
              "AbortError",
            ),
          );
        });
        input.click();
      });
    });
    natives.set(picker, "showOpenFilePicker");
    Object.defineProperty(target, "showOpenFilePicker", { ...descriptor, value: picker });
  };

  const unmaskedVendorWebgl = 0x9245;
  const unmaskedRendererWebgl = 0x9246;
  const laptopGpu = {
    [unmaskedVendorWebgl]: "Google Inc. (Intel)",
    [unmaskedRendererWebgl]: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
  };
  const armBoardGpu = {
    [unmaskedVendorWebgl]: "Google Inc. (Broadcom)",
    [unmaskedRendererWebgl]: "ANGLE (Broadcom, V3D 4.2, OpenGL ES 3.1)",
  };
  const hostGpu = hostArch === "arm64" ? armBoardGpu : laptopGpu;
  const replaceSoftwareGpuName = (target: typeof globalThis): void => {
    for (const context of [target.WebGLRenderingContext, target.WebGL2RenderingContext]) {
      const prototype = context?.prototype;
      const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "getParameter");
      if (!descriptor || typeof descriptor.value !== "function") continue;
      const getParameter = nativeProxy(target, prototype.getParameter, (method, self: unknown, args: [number]) => {
        let value: unknown;
        try {
          value = method.apply(self, args);
        } catch (error) {
          removeTrapFrame(error);
          throw error;
        }
        const name = args[0];
        if (typeof value !== "string" || (name !== unmaskedVendorWebgl && name !== unmaskedRendererWebgl)) return value;
        const renderer = name === unmaskedRendererWebgl ? value : method.call(self, unmaskedRendererWebgl);
        return typeof renderer === "string" && /SwiftShader/i.test(renderer) ? hostGpu[name] : value;
      });
      natives.set(getParameter, "getParameter");
      Object.defineProperty(prototype, "getParameter", { ...descriptor, value: getParameter });
    }
  };

  const chromeValues = (target: typeof globalThis) => {
    const performance = target.performance;
    const navigation = (): PerformanceNavigationTiming | undefined => {
      const entry = performance.getEntriesByType("navigation")[0];
      return entry instanceof target.PerformanceNavigationTiming ? entry : undefined;
    };
    const seconds = (offset: number | undefined) => (offset ? (performance.timeOrigin + offset) / 1000 : 0);
    const methods = {
      loadTimes() {
        const entry = navigation();
        const protocol = entry?.nextHopProtocol ?? "";
        const multiplexed = protocol === "h2" || protocol === "h3";
        const paint = performance.getEntriesByName("first-paint")[0];
        const navigationType =
          entry?.type === "reload" ? "Reload" : entry?.type === "back_forward" ? "BackForward" : "Other";
        return {
          requestTime: performance.timeOrigin / 1000,
          startLoadTime: performance.timeOrigin / 1000,
          commitLoadTime: seconds(entry?.responseStart),
          finishDocumentLoadTime: seconds(entry?.domContentLoadedEventEnd),
          finishLoadTime: seconds(entry?.loadEventEnd),
          firstPaintTime: seconds(paint?.startTime),
          firstPaintAfterLoadTime: 0,
          navigationType,
          wasFetchedViaSpdy: multiplexed,
          wasNpnNegotiated: multiplexed,
          npnNegotiatedProtocol: multiplexed ? protocol : "unknown",
          wasAlternateProtocolAvailable: false,
          connectionInfo: protocol || "http/1.1",
        };
      },
      csi() {
        const entry = navigation();
        return {
          startE: Math.round(performance.timeOrigin),
          onloadT: Math.round(performance.timeOrigin + (entry?.domContentLoadedEventEnd ?? 0)),
          pageT: performance.now(),
          tran: 15,
        };
      },
    };
    const app = {
      isInstalled: false,
      InstallState: { DISABLED: "disabled", INSTALLED: "installed", NOT_INSTALLED: "not_installed" },
      RunningState: { CANNOT_RUN: "cannot_run", READY_TO_RUN: "ready_to_run", RUNNING: "running" },
      getDetails() {
        return null;
      },
      getIsInstalled() {
        return false;
      },
      installState(callback?: unknown) {
        if (typeof callback === "function") callback("not_installed");
      },
      runningState() {
        return "cannot_run";
      },
    };
    for (const name of ["getDetails", "getIsInstalled", "installState", "runningState"] as const) {
      natives.set(app[name], name);
    }
    natives.set(methods.loadTimes, "loadTimes");
    natives.set(methods.csi, "csi");
    return { loadTimes: methods.loadTimes, csi: methods.csi, app };
  };

  const install = (target: typeof globalThis): void => {
    installUserAgentData(target);
    const existing = "chrome" in target && typeof target.chrome === "object" ? target.chrome : null;
    if (existing && "loadTimes" in existing && typeof existing.loadTimes === "function") return;

    const functionPrototype = target.Function.prototype;
    const maskedToString = nativeProxy(target, functionPrototype.toString, (method, self: unknown) => {
      if (typeof self === "object" && self !== null && nativesRequest in self) {
        Object.defineProperty(self, nativesRequest, { value: natives });
        return "";
      }
      const name = typeof self === "function" ? natives.get(self) : undefined;
      if (name !== undefined) return `function ${name}() { [native code] }`;
      try {
        return method.call(self);
      } catch (error) {
        removeTrapFrame(error);
        throw error;
      }
    });
    natives.set(maskedToString, "toString");
    Object.defineProperty(functionPrototype, "toString", { value: maskedToString });
    if (onMac || onLinux) answerPasskeyRequests(target, "get", refusePasskeyDialog);
    if (onWindows) answerPasskeyRequests(target, "get", holdPasskeyAutofill);
    answerPasskeyRequests(target, "create", refuseBackgroundPasskeyCreation);
    if (!inSignInWindow) refusePrintDialogs(target);
    silenceAppBadge(target);
    refusePromptDialogs(target);
    if (!inSignInWindow) reportUnansweredLocation(target);
    pickFilesWithFileInput(target);
    if (onLinux) replaceSoftwareGpuName(target);

    const chrome = existing ?? {};
    for (const [key, value] of Object.entries(chromeValues(target))) {
      Object.defineProperty(chrome, key, { value, writable: true, enumerable: true, configurable: true });
    }
    if (chrome !== existing) {
      Object.defineProperty(target, "chrome", { value: chrome, writable: true, enumerable: true, configurable: true });
    }

    const innerSize = (key: "innerWidth" | "innerHeight"): number => {
      try {
        return target.top?.[key] ?? target[key];
      } catch {
        return target[key];
      }
    };
    wrapGetter(target, target, "outerWidth", (value) =>
      value < innerSize("innerWidth") ? innerSize("innerWidth") + frameWidth : value,
    );
    wrapGetter(target, target, "outerHeight", (value) =>
      value <= innerSize("innerHeight") ? innerSize("innerHeight") + toolbarHeight : value,
    );
    for (const key of ["screenX", "screenY", "screenLeft", "screenTop"] as const) {
      wrapGetter(target, target, key, (value) => (value <= -10_000 ? 0 : value));
    }
    wrapGetter(target, target.HTMLIFrameElement.prototype, "contentWindow", (value) => {
      if (isGlobal(value)) {
        try {
          install(value);
        } catch {}
      }
      return value;
    });
    wrapGetter(target, target.HTMLIFrameElement.prototype, "contentDocument", (value) => {
      const view = value?.defaultView ?? null;
      if (isGlobal(view)) {
        try {
          install(view);
        } catch {}
      }
      return value;
    });
  };

  install(globalThis);
}

contextBridge.executeInMainWorld({
  func: matchChromePageValues,
  args: [
    process.arch,
    process.versions?.chrome ?? "0.0.0.0",
    typeof process.getSystemVersion === "function" ? process.getSystemVersion() : "",
    PAGE_PROMPT_REFUSED_MARKER,
    process.argv?.includes("--openbot-sign-in-window") ?? false,
  ],
});
