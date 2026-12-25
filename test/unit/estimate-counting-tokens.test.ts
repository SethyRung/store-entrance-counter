import { expect, it } from "vitest";
import { DEFAULT_COUNTING_CONFIG } from "#shared/utils/settings";
import {
  estimateCountingTokens,
  estimateTableTokens,
  formatEstimatedCountingCost,
} from "~/utils/estimate-counting-tokens";

it("estimates synchronized camera clips and reference images once per counting window", () => {
  const camera = { referenceImage: null };
  const calibratedCamera = { referenceImage: "data:image/jpeg;base64,AA==" };
  const estimate = estimateCountingTokens(DEFAULT_COUNTING_CONFIG, [camera, calibratedCamera]);

  expect(estimate).toEqual({ perWindow: 5560, perHour: 667200 });
  expect(
    estimateCountingTokens(
      { ...DEFAULT_COUNTING_CONFIG, clipOverlapSec: 0, clipFps: 5, videoResolution: "medium" },
      [camera, calibratedCamera],
    ),
  ).toEqual({ perWindow: 5280, perHour: 633600 });
});

it("uses the window duration as the request cadence and rejects invalid settings", () => {
  const camera = { referenceImage: null };
  expect(estimateCountingTokens(DEFAULT_COUNTING_CONFIG, [])).toEqual({ perWindow: 0, perHour: 0 });
  expect(
    estimateCountingTokens({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 15 }, [camera]),
  ).toEqual({ perWindow: 1890, perHour: 453600 });
  expect(
    estimateCountingTokens({ ...DEFAULT_COUNTING_CONFIG, clipDurationSec: 0 }, [camera]),
  ).toBeNull();
});

it("prices Decision 2 input tokens in USD and preserves sub-cent costs", () => {
  expect(formatEstimatedCountingCost(0)).toBe("$0.00");
  expect(formatEstimatedCountingCost(1_000_000)).toBe("$0.10");
  expect(formatEstimatedCountingCost(2740)).toBe("$0.000274");
  expect(formatEstimatedCountingCost(328800)).toBe("$0.03288");
});

it("estimates one table request per camera for each check", () => {
  const cameras = [
    {
      tableZones: [{ kind: "table" }, { kind: "queue" }],
      tableReferenceImage: "data:image/jpeg;base64,AA==",
    },
    { tableZones: [{ kind: "table" }], tableReferenceImage: null },
  ] as const;
  // 1120 + 560 + 300 + 400 for the first camera, 1120 + 300 + 250 for the second.
  expect(estimateTableTokens({ checkIntervalSec: 15 }, cameras)).toEqual({
    requestsPerHour: 480,
    perHour: 240 * (2380 + 1670),
  });
  expect(estimateTableTokens({ checkIntervalSec: 15 }, [])).toEqual({
    requestsPerHour: 0,
    perHour: 0,
  });
  expect(estimateTableTokens({ checkIntervalSec: 0 }, cameras)).toBeNull();
});
