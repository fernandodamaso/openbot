export const HOST_STREAM_DEFAULTS = { bitrate: 10_000, fps: 60, width: 1_920, height: 1_080 };
const H264_FORMAT_BIT = 1;
const H264_PROFILE = "profile-level-id=42e01f";
const MODULE_SCRIPT = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"[^>]*><\/script>\s*/gu;
const STYLESHEET = /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>\s*/gu;
const VIEWER_ENTRY = "stream.js";
const PHONE_NETWORK_FILE = "openbot-phone-network";

export const VIEWER_PAGE_POLICY =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; worker-src 'self' blob:";

interface ViewerPageOptions {
  streamPage: string;
  sessionId: string;
  hostScript: string;
  entry: { streamPath: string } | null;
}

export function remoteViewerPage({ streamPage, sessionId, hostScript, entry }: ViewerPageOptions): string {
  const scripts = [...streamPage.matchAll(MODULE_SCRIPT)].map((match) => match[1] ?? "");
  const styles = [...streamPage.matchAll(STYLESHEET)].map((match) => match[1] ?? "");
  const orderedScripts = [
    ...scripts.filter((path) => path === VIEWER_ENTRY),
    ...scripts.filter((path) => path !== VIEWER_ENTRY),
  ];
  const page = streamPage.replace(MODULE_SCRIPT, "").replace(STYLESHEET, "");
  const head = `<meta name="color-scheme" content="dark"><style>html{background:#090b0c}</style>${
    entry ? `<script>${takeGrantScript(entry.streamPath)}</script>` : ""
  }<script type="module">${inlineScript(`${hostScript}
${startScript(sessionId, orderedScripts, styles, entry !== null)}`)}</script>`;
  return page.replace("<head>", () => `<head>${head}`);
}

function takeGrantScript(streamPath: string): string {
  return `window.openbotViewerGrant=location.hash.slice(1);history.replaceState(null,"",${JSON.stringify(streamPath)});`;
}

function startScript(sessionId: string, scripts: string[], styles: string[], authorizes: boolean): string {
  const refusal = { source: "openbot-moonlight", type: "viewer-state", sessionId, state: "error" };
  return `{
const add = (tag, properties) => document.head.append(Object.assign(document.createElement(tag), properties));
const streamSettings = () => {
  try {
    const saved = JSON.parse(localStorage.getItem("mlSettings") || "{}");
    if ((saved.videoCodec ?? "h264") !== "h264" || (saved.videoSize ?? "custom") !== "custom" || saved.hdr) return null;
    const plays = RTCRtpReceiver.getCapabilities("video").codecs.some((codec) => codec.mimeType === "video/H264" && codec.sdpFmtpLine?.includes(${JSON.stringify(H264_PROFILE)}));
    if (!plays) return null;
    const size = saved.videoSizeCustom ?? {};
    return { bitrate_kbps: saved.bitrate ?? ${HOST_STREAM_DEFAULTS.bitrate}, fps: saved.fps ?? ${HOST_STREAM_DEFAULTS.fps}, width: size.width ?? ${HOST_STREAM_DEFAULTS.width}, height: size.height ?? ${HOST_STREAM_DEFAULTS.height}, play_audio_local: false, supported_codecs: ${H264_FORMAT_BIT}, hdr: false };
  } catch {
    return null;
  }
};
const reportMissingWebRtc = () => {
  if (!("__openbotRemote" in window) || window.RTCPeerConnection) return;
  void fetch(${JSON.stringify(PHONE_NETWORK_FILE)}, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: Date.now(), peer: 0, seq: 1, state: "unavailable" }) }).catch(() => {});
};
const authorize = async () => {
  reportMissingWebRtc();
  const grant = window.openbotViewerGrant;
  delete window.openbotViewerGrant;
  const stream = streamSettings();
  const response = await fetch("../authorize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ grant, ...(stream ? { stream } : {}) }) }).catch(() => null);
  if (response?.ok) return true;
  document.body.textContent = "Remote access expired";
  const refused = () => parent.postMessage(${JSON.stringify(refusal)}, "*");
  if (document.readyState === "complete") refused();
  else addEventListener("load", refused);
  return false;
};
if (${authorizes ? "await authorize()" : "true"}) {
  const socket = new WebSocket(new URL("../stream", location.href.replace(/^http/, "ws")));
  const events = [];
  const keep = (event) => events.push(event);
  const kinds = ["open", "message", "close", "error"];
  for (const kind of kinds) socket.addEventListener(kind, keep);
  const role = fetch("api/role", { credentials: "include" }).then((response) => (response.ok ? response.json() : Promise.reject(new Error("The viewer role is not available."))));
  role.catch(() => {});
  window.openbotViewerStart = {
    socket,
    role,
    takeEvents() {
      for (const kind of kinds) socket.removeEventListener(kind, keep);
      return events.splice(0);
    },
  };
  add("link", { rel: "modulepreload", href: "config.js" });
  for (const src of ${JSON.stringify(scripts)}) add("script", { type: "module", async: false, src });
  for (const href of ${JSON.stringify(styles)}) add("link", { rel: "stylesheet", href, id: "style" });
}
}`;
}

function inlineScript(source: string): string {
  return source.replace(/<\/(script)/giu, "<\\/$1").replaceAll("<!--", "<\\!--");
}
