export interface HostKey {
  readonly pem: string;
  readonly privateKey: CryptoKey;
}

export async function hostKey(): Promise<HostKey> {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const base64 = Buffer.from(await crypto.subtle.exportKey("spki", pair.publicKey)).toString("base64");
  const lines = base64.match(/.{1,64}/gu) ?? [base64];
  return {
    pem: `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`,
    privateKey: pair.privateKey,
  };
}

export async function sign(key: CryptoKey, message: Uint8Array<ArrayBuffer>): Promise<string> {
  return Buffer.from(await crypto.subtle.sign({ name: "Ed25519" }, key, message)).toString("base64url");
}
