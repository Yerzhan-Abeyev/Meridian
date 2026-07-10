import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Kysely } from "kysely";
import type { Trip } from "@meridian/shared";
import type { Database } from "../db/types.js";
import { planTrip } from "../services/tripPlanningService.js";
import { enqueuePlan, isPlanning, whenSettled, _resetForTests } from "./planJob.js";

// DB-free: planTrip is the mocked black box; the db handle is only forwarded.
vi.mock("../services/tripPlanningService.js", () => ({ planTrip: vi.fn() }));
const mockedPlanTrip = vi.mocked(planTrip);

const fakeDb = {} as unknown as Kysely<Database>;
const doneTrip = {} as Trip; // the runner ignores planTrip's resolved value

function deferred() {
  let resolve!: (t: Trip) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<Trip>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Let queued microtasks/macrotasks run so a scheduled job has started (or not).
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  _resetForTests();
  mockedPlanTrip.mockReset();
});

describe("enqueuePlan", () => {
  it("returns synchronously and is non-blocking: isPlanning true while pending, cleared after settle", async () => {
    const d = deferred();
    mockedPlanTrip.mockReturnValue(d.promise);

    const job = enqueuePlan(fakeDb, "trip-1"); // returns without awaiting the pipeline
    expect(isPlanning("trip-1")).toBe(true); // true the instant enqueue returns

    await flush();
    expect(mockedPlanTrip).toHaveBeenCalledWith(fakeDb, "trip-1");
    expect(isPlanning("trip-1")).toBe(true); // still running

    d.resolve(doneTrip);
    await whenSettled();
    expect(isPlanning("trip-1")).toBe(false);
    await job; // the per-job promise settles too
  });

  it("is idempotent: a second enqueue for an in-flight trip does not run planTrip twice", async () => {
    const d = deferred();
    mockedPlanTrip.mockReturnValue(d.promise);

    void enqueuePlan(fakeDb, "trip-1");
    void enqueuePlan(fakeDb, "trip-1"); // no-op: already queued/running

    d.resolve(doneTrip);
    await whenSettled();
    expect(mockedPlanTrip).toHaveBeenCalledTimes(1);
  });

  it("runs serially (concurrency 1): the second job starts only after the first finishes", async () => {
    const d1 = deferred();
    const d2 = deferred();
    const order: string[] = [];
    mockedPlanTrip.mockImplementation(async (_db, id) => {
      order.push(`start:${id}`);
      const t = await (id === "trip-1" ? d1.promise : d2.promise);
      order.push(`end:${id}`);
      return t;
    });

    void enqueuePlan(fakeDb, "trip-1");
    void enqueuePlan(fakeDb, "trip-2");
    expect(isPlanning("trip-1")).toBe(true);
    expect(isPlanning("trip-2")).toBe(true); // queued counts as planning

    await flush();
    expect(order).toEqual(["start:trip-1"]); // trip-2 has NOT started

    d1.resolve(doneTrip);
    await flush();
    expect(order).toEqual(["start:trip-1", "end:trip-1", "start:trip-2"]);
    expect(isPlanning("trip-1")).toBe(false);
    expect(isPlanning("trip-2")).toBe(true);

    d2.resolve(doneTrip);
    await whenSettled();
    expect(order).toEqual(["start:trip-1", "end:trip-1", "start:trip-2", "end:trip-2"]);
  });

  it("swallows an unexpected planTrip rejection: queue settles, state clears, later jobs run", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedPlanTrip.mockRejectedValueOnce(new Error("unexpected boom"));

    void enqueuePlan(fakeDb, "trip-1");
    await whenSettled(); // resolves despite the rejection — never rejects

    expect(isPlanning("trip-1")).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("trip-1"),
      expect.any(Error),
    );

    mockedPlanTrip.mockResolvedValueOnce(doneTrip);
    void enqueuePlan(fakeDb, "trip-1"); // the queue is not poisoned
    await whenSettled();
    expect(mockedPlanTrip).toHaveBeenCalledTimes(2);

    consoleError.mockRestore();
  });
});
