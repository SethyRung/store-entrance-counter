import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

export function settingsEncryptionKey(appSecret: string) {
  if (appSecret.length < 32)
    throw new Error("Set a persistent NUXT_APP_SECRET of at least 32 characters.");
  return Buffer.from(
    // Keeps the old project name: changing it would make saved settings unreadable.
    hkdfSync("sha256", appSecret, "nuxt", "store-entrance-counter:cctv-settings:v1", 32),
  );
}

export function encryptSettingSecret(value: string, name: string, key: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(`cctv-settings:v1:${name}`));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    "v1",
    ...[nonce, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64")),
  ].join(".");
}

export function decryptSettingSecret(value: string, name: string, key: Buffer) {
  const [version, iv, tag, ciphertext, extra] = value.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext || extra !== undefined) {
    throw new Error("Invalid settings credential.");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from(`cctv-settings:v1:${name}`));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
