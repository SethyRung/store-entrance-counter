import { expect, it } from "vitest";
import { getOccupancyStatus } from "~/utils/occupancy-status";

it("changes status at the utilization thresholds and above capacity", () => {
  expect(
    [0, 49, 50, 79, 80, 99, 100, 101].map((occupancy) => getOccupancyStatus(occupancy, 100).label),
  ).toEqual([
    "Quiet",
    "Quiet",
    "Moderate",
    "Moderate",
    "Busy",
    "Busy",
    "At capacity",
    "Over capacity",
  ]);
});
