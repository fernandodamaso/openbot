import { LIVE_ROOM_PARAMETER, liveRoomCode } from "@openbot/contracts/live-apps";
import { create as createQrCode } from "qrcode";

export function liveQrPicture(url: URL): Response | null {
  const code = liveRoomCode(url.searchParams.get("room"));
  if (!code) return null;
  const { modules } = createQrCode(`${url.origin}/?${LIVE_ROOM_PARAMETER}=${code}`, { errorCorrectionLevel: "M" });
  const quiet = 2;
  let path = "";
  for (let row = 0; row < modules.size; row++)
    for (let column = 0; column < modules.size; column++)
      if (modules.get(row, column)) path += `M${column + quiet} ${row + quiet}h1v1h-1z`;
  const size = modules.size + quiet * 2;
  const picture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`;
  return new Response(picture, {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" },
  });
}
