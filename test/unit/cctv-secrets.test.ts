import { expect, it } from "vitest";
import {
  decryptSettingSecret,
  encryptSettingSecret,
  settingsEncryptionKey,
} from "#server/utils/cctv-secrets";
import { protectSettings, revealSettings, settingsInput } from "#server/utils/settings-data";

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

it("stores camera URLs and the Gemini key outside the readable settings alongside doorway metadata", () => {
  const counting = {
    storeTimezone: "Asia/Bangkok",
    clipDurationSec: 30,
    clipOverlapSec: 1.5,
    clipFps: 3,
    videoResolution: "low" as const,
    videoProcessing: "auto" as const,
    minEntryConfidence: 0.7,
  };
  const doorGeometry = {
    box: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
    arrow: { fromX: 0.3, fromY: 0.7, toX: 0.3, toY: 0.4 },
  };
  const cameraMetadata = {
    entrance: {
      viewSide: "outside" as const,
      doorNotes: "Main glass entrance",
      doorGeometry,
      referenceImage: "data:image/jpeg;base64,/9j/2Q==",
      tableZones: [],
      tableReferenceImage: null,
      counterArea: null,
      counterReferenceImage: null,
    },
  };
  const input = settingsInput.parse({
    cameras: { entrance: "rtsp://operator:example@camera.test:554/201" },
    geminiApiKey: "example-gemini-key",
    cameraMetadata,
    counting,
    tableDiary: { checkIntervalSec: 45 },
  });
  const key = settingsEncryptionKey("a".repeat(32));
  const record = protectSettings(input, key);
  expect(record.value).toEqual({
    cameraIds: ["entrance"],
    cameraMetadata,
    counting: { ...counting, storeCapacity: null },
    tableDiary: { checkIntervalSec: 45 },
  });
  expect(JSON.stringify(record)).not.toContain("example-gemini-key");
  expect(revealSettings(record, key)).toEqual(input);
});
