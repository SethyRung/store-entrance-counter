import { expect, it } from "vitest";
import {
  decryptSettingSecret,
  encryptSettingSecret,
  settingsEncryptionKey,
} from "../../server/utils/cctv-secrets";
import { protectSettings, revealSettings, settingsInput } from "../../server/utils/settings-data";

it("seals camera URLs and rejects another camera, key, or changed ciphertext", () => {
  const url = "rtsp://operator:example@camera.test/Streaming/Channels/201";
  const key = Buffer.alloc(32, 1);
  const saved = encryptSettingSecret(url, "entrance", key);

  expect(saved).not.toContain(url);
  expect(encryptSettingSecret(url, "entrance", key)).not.toBe(saved);
  expect(decryptSettingSecret(saved, "entrance", key)).toBe(url);
  expect(() => decryptSettingSecret(saved, "checkout", key)).toThrow();
  expect(() => decryptSettingSecret(saved, "entrance", Buffer.alloc(32, 2))).toThrow();
  const parts = saved.split(".");
  const ciphertext = Buffer.from(parts[3]!, "base64");
  ciphertext[0] = ciphertext[0]! ^ 1;
  parts[3] = ciphertext.toString("base64");
  expect(() => decryptSettingSecret(parts.join("."), "entrance", key)).toThrow();
});

it("stores camera URLs and the Gemini key outside the readable settings", () => {
  const input = settingsInput.parse({
    cameras: { entrance: "rtsp://operator:example@camera.test:554/201" },
    geminiMode: "live",
    geminiApiKey: "example-gemini-key",
  });
  const key = settingsEncryptionKey("a".repeat(32));
  const record = protectSettings(input, key);
  expect(record.value).toEqual({ cameraIds: ["entrance"], geminiMode: "live" });
  expect(JSON.stringify(record)).not.toContain("example-gemini-key");
  expect(revealSettings(record, key)).toEqual(input);
});
