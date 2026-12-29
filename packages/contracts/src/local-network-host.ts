const LOCAL_NAME_SUFFIXES = [".localhost", ".local", ".lan", ".home.arpa", ".internal"];

export function isPrivateIpv4(hostname: string): boolean {
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false;
  const [first = 0, second = 0] = octets;
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127)
  );
}

function isLocalIpv4(host: string): boolean {
  return host.startsWith("127.") || host.startsWith("169.254.") || isPrivateIpv4(host);
}

function isLocalIpv6(address: string): boolean {
  if (address === "::1") return true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(address);
  if (mapped) {
    const high = Number.parseInt(mapped[1] ?? "", 16);
    const low = Number.parseInt(mapped[2] ?? "", 16);
    return isLocalIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
  }
  const first = address.startsWith("::") ? 0 : Number.parseInt(address.split(":")[0] ?? "", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

export function isLocalNetworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/u, "");
  if (!host) return false;
  if (host.startsWith("[") && host.endsWith("]")) return isLocalIpv6(host.slice(1, -1));
  if (/^[\d.]+$/u.test(host)) return isLocalIpv4(host);
  return host === "localhost" || !host.includes(".") || LOCAL_NAME_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export function isHttpSignInOrigin(url: URL): boolean {
  return url.protocol === "https:" || (url.protocol === "http:" && isLocalNetworkHost(url.hostname));
}
