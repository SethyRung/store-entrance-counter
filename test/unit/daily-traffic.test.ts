import { expect, it } from "vitest";
import { summarizeTraffic, type EntranceCheck, type OrderCheck } from "#server/utils/daily-traffic";

const MINUTE = 60_000;
const span = (minute: number) => ({ startMs: (minute - 1) * MINUTE, endMs: minute * MINUTE });
const door = (minute: number, entries = 0, exits = 0): EntranceCheck => ({
  ...span(minute),
  entries,
  exits,
  pending: false,
});
const order = (minute: number, people: number, orders = people): OrderCheck => ({
  ...span(minute),
  orders,
  people,
});

it("adds people who ordered but were missed at the door", () => {
  const entrance = [door(1, 3), door(2), door(3, 0, 1)];
  expect(summarizeTraffic(entrance, [order(2, 8, 5)])).toMatchObject({
    exits: 1,
    estimatedOccupancy: 7,
    missedWalkIns: 5,
    orders: { orders: 5, people: 8 },
  });
});

it("does not add the same missed people twice", () => {
  const entrance = [door(1), door(2), door(3), door(4)];
  const checks = [order(1, 4), order(2, 0), order(3, 0), order(4, 2)];
  expect(summarizeTraffic(entrance, checks)).toMatchObject({
    estimatedOccupancy: 6,
    missedWalkIns: 6,
  });
});

it("ignores one repeat order and walk-ins that did not order", () => {
  expect(summarizeTraffic([door(1, 3)], [order(1, 4)])).toMatchObject({
    estimatedOccupancy: 3,
    missedWalkIns: 0,
  });
  expect(summarizeTraffic([door(1, 10)], [order(1, 8)]).missedWalkIns).toBe(0);
});

it("compares only the last 30 minutes", () => {
  const entrance = [door(1, 5), door(40)];
  expect(summarizeTraffic(entrance, [order(40, 5)])).toMatchObject({
    estimatedOccupancy: 10,
    missedWalkIns: 5,
  });
});

it("waits for clips that are still being scored and needs a running entrance camera", () => {
  const pending = { ...door(2), entries: null, exits: null, pending: true };
  expect(summarizeTraffic([door(1), pending], [order(2, 5)]).missedWalkIns).toBe(0);
  expect(summarizeTraffic([door(1)], [order(5, 5)]).missedWalkIns).toBe(0);
  expect(summarizeTraffic([], [order(1, 5)])).toMatchObject({
    estimatedOccupancy: null,
    missedWalkIns: 0,
    orders: { orders: 5, people: 5 },
  });
  // A clip that failed was still supposed to count them.
  const failed = { ...pending, pending: false };
  expect(summarizeTraffic([door(1), failed], [order(2, 5)]).missedWalkIns).toBe(5);
});

it("reports many walk-ins without orders only after watching long enough", () => {
  const minutes = Array.from({ length: 30 }, (_, index) => index + 1);
  const entrance = minutes.map((minute) => door(minute, minute <= 10 ? 1 : 0));
  const quiet = minutes.map((minute) => order(minute, 0));
  expect(summarizeTraffic(entrance, quiet).noRecentOrders).toBe(true);
  expect(summarizeTraffic(entrance.slice(0, 20), quiet.slice(0, 20)).noRecentOrders).toBe(false);
  expect(summarizeTraffic(entrance, [...quiet.slice(0, 29), order(30, 1)]).noRecentOrders).toBe(
    false,
  );
});

it("does not count a matched group again once its walk-in is over 30 minutes old", () => {
  const minutes = Array.from({ length: 70 }, (_, index) => index + 1);
  const entrance = minutes.map((minute) => door(minute, minute === 1 ? 5 : 0));
  const checks = minutes.map((minute) => order(minute, minute === 2 ? 5 : 0));
  expect(summarizeTraffic(entrance, checks)).toMatchObject({
    estimatedOccupancy: 5,
    missedWalkIns: 0,
  });
  // People added earlier don't hide the next ones that are missed.
  const again = checks.map((check, index) => (index === 39 ? order(40, 3) : check));
  expect(summarizeTraffic(entrance, again).missedWalkIns).toBe(3);
});

it("matches walk-ins from an entrance window that ends after the order check", () => {
  const late = { ...door(2, 3), startMs: MINUTE, endMs: 2 * MINUTE };
  const check = { ...order(2, 3), startMs: MINUTE / 2, endMs: 1.5 * MINUTE };
  expect(summarizeTraffic([door(1), late], [check])).toMatchObject({
    estimatedOccupancy: 3,
    missedWalkIns: 0,
  });
  const pending = { ...late, entries: null, exits: null, pending: true };
  expect(summarizeTraffic([door(1), pending], [check]).missedWalkIns).toBe(0);
  // The overlapping window has not been saved yet.
  expect(summarizeTraffic([door(1)], [check]).missedWalkIns).toBe(0);
});

it("never uses orders from while the entrance was not watched", () => {
  const checks = [order(1, 0), order(5, 4), order(10, 0)];
  expect(summarizeTraffic([door(1), door(10)], checks)).toMatchObject({
    estimatedOccupancy: 0,
    missedWalkIns: 0,
    orders: { people: 4 },
  });
});

it("resumes comparing 30 minutes after a clip that never finished scoring", () => {
  const minutes = Array.from({ length: 40 }, (_, index) => index + 1);
  const entrance = minutes.map((minute) =>
    minute === 2 ? { ...door(2), entries: null, exits: null, pending: true } : door(minute),
  );
  expect(summarizeTraffic(entrance, [order(20, 5)]).missedWalkIns).toBe(0);
  expect(summarizeTraffic(entrance, [order(40, 5)]).missedWalkIns).toBe(5);
});

it("adds missed people before walk-outs from a later overlapping entrance window", () => {
  const check = { ...order(2, 4), startMs: MINUTE / 2, endMs: 1.5 * MINUTE };
  expect(summarizeTraffic([door(1), door(2, 0, 4)], [check])).toMatchObject({
    exits: 4,
    estimatedOccupancy: 0,
    missedWalkIns: 4,
  });
});
