import { expect } from "chai";
import { describe, it } from "mocha";
import { manilaDayBounds } from "../src/utils/manila-day.util";

/**
 * The Manila calendar day, stated in UTC.
 *
 * Every expectation below is an absolute instant, so these hold whatever zone the machine running
 * them is set to. That matters here: the development machines are themselves on Asia/Manila, so an
 * implementation that quietly used the server's own zone would pass a laxer test locally and only
 * fail once deployed to a UTC host.
 *
 * Manila is UTC+8 and has kept no daylight saving since 1978, so midnight there is 16:00 UTC on
 * the previous day.
 */
describe("manilaDayBounds", () => {
  const iso = (d: Date) => d.toISOString();

  it("runs from 16:00 UTC the previous day to 16:00 UTC the same day", () => {
    const { start, end } = manilaDayBounds(new Date("2026-12-23T01:00:00.000Z")); // 09:00 in Manila

    expect(iso(start)).to.equal("2026-12-22T16:00:00.000Z");
    expect(iso(end)).to.equal("2026-12-23T16:00:00.000Z");
  });

  it("puts an instant just before Manila midnight in the day that is ending", () => {
    // 23:59:59.999 on 23 December in Manila.
    const { start, end } = manilaDayBounds(new Date("2026-12-23T15:59:59.999Z"));

    expect(iso(start)).to.equal("2026-12-22T16:00:00.000Z");
    expect(iso(end)).to.equal("2026-12-23T16:00:00.000Z");
  });

  it("puts Manila midnight itself in the day that is beginning", () => {
    // 00:00:00.000 on 24 December in Manila.
    const { start, end } = manilaDayBounds(new Date("2026-12-23T16:00:00.000Z"));

    expect(iso(start)).to.equal("2026-12-23T16:00:00.000Z");
    expect(iso(end)).to.equal("2026-12-24T16:00:00.000Z");
  });

  it("is exactly 24 hours long and half-open", () => {
    const { start, end } = manilaDayBounds(new Date("2026-07-04T07:30:00.000Z"));

    expect(end.getTime() - start.getTime()).to.equal(24 * 60 * 60 * 1000);
    // The next day starts where this one stops, with no instant belonging to both.
    expect(iso(manilaDayBounds(end).start)).to.equal(iso(end));
  });

  it("rolls the date over at Manila midnight, not at UTC midnight", () => {
    // 08:00 on 1 January in Manila is still 31 December in UTC.
    const newYear = manilaDayBounds(new Date("2026-01-01T00:00:00.000Z"));

    expect(iso(newYear.start)).to.equal("2025-12-31T16:00:00.000Z");
    expect(iso(newYear.end)).to.equal("2026-01-01T16:00:00.000Z");
  });

  it("does not drift across a month or a year boundary", () => {
    const yearEnd = manilaDayBounds(new Date("2026-12-31T16:00:00.000Z")); // 1 Jan 2027, 00:00 Manila

    expect(iso(yearEnd.start)).to.equal("2026-12-31T16:00:00.000Z");
    expect(iso(yearEnd.end)).to.equal("2027-01-01T16:00:00.000Z");
  });
});
