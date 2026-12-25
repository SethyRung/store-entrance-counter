import type { TableCheck, TableDiaryStats, TableState, ZoneReading } from "#shared/types/tables";

/** Without a usable reading for this long, a state is unknown and its period is discarded. */
export const READING_GAP_MS = 5 * 60_000;

interface TableTrack {
  state: TableState | null;
  since: number;
  /** False when the state was already there at the first reading, so its start is unknown. */
  sinceExact: boolean;
  people: number | null;
  /** A different state seen once, waiting for a second matching check. */
  pending: { state: TableState; at: number } | null;
  readAt: number;
}

/**
 * Turns one store day's checks, in order, into table states and cleaning times.
 * Live updates and restarts apply the same checks, so both give the same result.
 */
export class TableTimeline {
  #tables = new Map<string, TableTrack>();
  #queue: { people: number; readAt: number } | null = null;
  #lastCheckAt: number | null = null;
  #cleanedCount = 0;
  #totalCleanMs = 0;
  #longestCleanMs = 0;
  #dirtyWhileQueuedMs = 0;

  constructor(checks: Iterable<TableCheck> = []) {
    for (const check of checks) this.apply(check);
  }

  get lastCheckAt() {
    return this.#lastCheckAt;
  }

  apply({ checkedAt, readings }: TableCheck) {
    this.#addQueuedTime(checkedAt);
    for (const reading of readings) {
      if (reading.kind === "table") this.#readTable(reading, checkedAt);
      else if (reading.people !== null) {
        this.#queue = { people: reading.people, readAt: checkedAt };
      }
    }
    this.#lastCheckAt = checkedAt;
  }

  table(zoneId: string, now: number) {
    const track = this.#tables.get(zoneId);
    if (!track?.state || now - track.readAt > READING_GAP_MS) return null;
    const { state, since, sinceExact, people } = track;
    return { state, since, sinceExact, people: state === "occupied" ? people : null };
  }

  queuePeople(now: number): number | null {
    return this.#queue && now - this.#queue.readAt <= READING_GAP_MS ? this.#queue.people : null;
  }

  stats(): TableDiaryStats {
    return {
      cleanedCount: this.#cleanedCount,
      averageCleanMs: this.#cleanedCount ? this.#totalCleanMs / this.#cleanedCount : null,
      longestCleanMs: this.#cleanedCount ? this.#longestCleanMs : null,
      dirtyWhileQueuedMs: this.#dirtyWhileQueuedMs,
    };
  }

  /** Credits the time since the last check when a table was dirty and people were queuing. */
  #addQueuedTime(now: number) {
    const from = this.#lastCheckAt;
    if (from === null || now <= from || now - from > READING_GAP_MS) return;
    if (!this.queuePeople(from)) return;
    for (const zoneId of this.#tables.keys()) {
      if (this.table(zoneId, from)?.state === "needs_cleaning") {
        this.#dirtyWhileQueuedMs += now - from;
        return;
      }
    }
  }

  #readTable({ zoneId, state, people }: Extract<ZoneReading, { kind: "table" }>, now: number) {
    if (!state) return;
    let track = this.#tables.get(zoneId);
    if (!track || now - track.readAt > READING_GAP_MS) {
      track = {
        state: null,
        since: 0,
        sinceExact: false,
        people: null,
        pending: null,
        readAt: now,
      };
      this.#tables.set(zoneId, track);
    }
    track.readAt = now;

    if (state === track.state) {
      track.pending = null;
    } else if (state !== track.pending?.state) {
      track.pending = { state, at: now };
    } else {
      const startedAt = track.pending.at;
      // Only a seen start and a clean end give a true cleaning time; a reseated table doesn't.
      if (track.state === "needs_cleaning" && track.sinceExact && state === "clean") {
        const cleanMs = startedAt - track.since;
        this.#cleanedCount++;
        this.#totalCleanMs += cleanMs;
        this.#longestCleanMs = Math.max(this.#longestCleanMs, cleanMs);
      }
      track.sinceExact = track.state !== null;
      track.state = state;
      track.since = startedAt;
      track.pending = null;
    }
    if (state === "occupied") track.people = people;
  }
}
