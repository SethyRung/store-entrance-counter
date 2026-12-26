import type { OrderCount } from "#server/utils/count-orders";

/** How far back people who ordered are compared with walk-ins. */
const COMPARE_MS = 30 * 60_000;
/** One extra person is often a guest ordering again. */
const MIN_MISSED_WALK_INS = 2;
const NO_ORDERS_WALK_INS = 10;
/** Order checks must cover most of the period before "no orders" means anything. */
const NO_ORDERS_COVERAGE_MS = 25 * 60_000;

export interface EntranceCheck {
  startMs: number;
  endMs: number;
  /** Null when unknown. */
  entries: number | null;
  exits: number | null;
  /** Still being scored. */
  pending: boolean;
}

export interface OrderCheck extends OrderCount {
  startMs: number;
  endMs: number;
}

export interface DailyTraffic {
  exits: number | null;
  estimatedOccupancy: number | null;
  orders: OrderCount;
  /** People who ordered but were never counted at the door. Included in the estimate. */
  missedWalkIns: number;
  /** Many recent walk-ins but nobody ordered, so the entrance may be overcounting. */
  noRecentOrders: boolean;
}

interface PeopleAt {
  at: number;
  people: number;
}

/** Both lists are in capture order. */
export function summarizeTraffic(
  entrance: readonly EntranceCheck[],
  orderChecks: readonly OrderCheck[],
): DailyTraffic {
  const day: Pick<DailyTraffic, "exits" | "estimatedOccupancy"> = {
    exits: null,
    estimatedOccupancy: null,
  };
  let missedWalkIns = 0;
  const orders: OrderCount = { orders: 0, people: 0 };

  // Within COMPARE_MS, oldest first. Each order uses up an earlier walk-in.
  const walkIns: PeopleAt[] = [];
  const unmatched: PeopleAt[] = [];

  const updateDay = (check: EntranceCheck) => {
    if (check.exits !== null) day.exits = (day.exits ?? 0) + check.exits;
    if (check.entries === null || check.exits === null) return;
    day.estimatedOccupancy = Math.max(
      0,
      (day.estimatedOccupancy ?? 0) + check.entries - check.exits,
    );
  };

  let next = 0;
  let nextForDay = 0;
  // A clip can stay unscored if saving its result failed, so it only blocks what it could affect.
  let pendingUntilMs = 0;
  for (const check of orderChecks) {
    // Windows can be out of step, so include every entrance window this check overlaps.
    while (next < entrance.length && entrance[next]!.startMs < check.endMs) {
      const { endMs, entries, pending } = entrance[next++]!;
      if (pending) pendingUntilMs = endMs + COMPARE_MS;
      if (entries) walkIns.push({ at: endMs, people: entries });
    }
    // Later walk-outs must not be floored at zero before missed people are added.
    while (nextForDay < next && entrance[nextForDay]!.endMs <= check.endMs) {
      updateDay(entrance[nextForDay++]!);
    }
    orders.orders += check.orders;
    orders.people += check.people;
    dropBefore(walkIns, check.endMs - COMPARE_MS);
    dropBefore(unmatched, check.endMs - COMPARE_MS);
    // Without a running entrance camera nobody would be counted, so nobody was missed.
    const entranceWasWatched = next > 0 && entrance[next - 1]!.endMs >= check.endMs;
    if (!entranceWasWatched) continue;

    const people = check.people - takePeople(walkIns, check.people);
    if (people) unmatched.push({ at: check.endMs, people });
    if (check.endMs < pendingUntilMs || day.estimatedOccupancy === null) continue;
    const missed = unmatched.reduce((sum, group) => sum + group.people, 0);
    if (missed < MIN_MISSED_WALK_INS) continue;
    missedWalkIns += missed;
    day.estimatedOccupancy += missed;
    unmatched.length = 0;
  }
  while (nextForDay < entrance.length) updateDay(entrance[nextForDay++]!);

  return {
    ...day,
    orders,
    missedWalkIns,
    noRecentOrders: hasNoRecentOrders(entrance, orderChecks),
  };
}

function dropBefore(groups: PeopleAt[], at: number) {
  while (groups.length && groups[0]!.at <= at) groups.shift();
}

/** Removes up to `wanted` people, oldest first, and returns how many there were. */
function takePeople(groups: PeopleAt[], wanted: number): number {
  let taken = 0;
  while (groups.length && taken < wanted) {
    const group = groups[0]!;
    const people = Math.min(group.people, wanted - taken);
    taken += people;
    group.people -= people;
    if (!group.people) groups.shift();
  }
  return taken;
}

function hasNoRecentOrders(
  entrance: readonly EntranceCheck[],
  orderChecks: readonly OrderCheck[],
): boolean {
  const until = orderChecks.at(-1)?.endMs ?? 0;
  const isRecent = ({ endMs }: { endMs: number }) => endMs > until - COMPARE_MS && endMs <= until;
  const recentOrders = orderChecks.filter(isRecent);
  const watchedMs = recentOrders.reduce((sum, check) => sum + check.endMs - check.startMs, 0);
  if (watchedMs < NO_ORDERS_COVERAGE_MS || recentOrders.some((check) => check.orders)) return false;
  const walkIns = entrance.filter(isRecent).reduce((sum, check) => sum + (check.entries ?? 0), 0);
  return walkIns >= NO_ORDERS_WALK_INS;
}
