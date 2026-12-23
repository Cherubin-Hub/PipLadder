import { describe, expect, it } from "vitest";
import type { NewsEvent } from "@/lib/engine/news";
import { PLANNED, withPlanned, zonedTime } from "@/lib/engine/newsDates";
import { explainResult, plainTitle } from "@/lib/engine/newsGuide";
import { parseSeries, resultJobs, resultKey, resultOf, resultPeriod, resultsDue, surprise, type Point } from "@/lib/engine/newsResults";

const at = (iso: string) => Date.parse(iso) / 1000;
const ev = (title: string, iso: string, over: Partial<NewsEvent> = {}): NewsEvent => ({ time: at(iso), currency: "USD", title, impact: "high", forecast: "", previous: "", ...over });
const pts = (o: Record<string, number>): Point[] => Object.entries(o).map(([date, value]) => ({ date, value }));

describe("actual results", () => {
  it("works out the figures the way they are published", () => {
    // Real figures as first published: August 2023 to February 2025.
    expect(resultOf(ev("Non-Farm Employment Change", "2025-02-07T13:30:00Z"), pts({ "2024-12-01": 158926, "2025-01-01": 159069 }))).toBe("143K");
    expect(resultOf(ev("Unemployment Rate", "2025-02-07T13:30:00Z"), pts({ "2025-01-01": 4 }))).toBe("4.0%");
    expect(resultOf(ev("CPI m/m", "2026-12-10T13:30:00Z"), pts({ "2026-10-01": 337.476, "2026-11-01": 337.196 }))).toBe("-0.1%");
    expect(resultOf(ev("CPI y/y", "2026-12-10T13:30:00Z"), pts({ "2025-11-01": 324.122, "2026-11-01": 336.04 }))).toBe("3.7%");
    expect(resultOf(ev("JOLTS Job Openings", "2026-12-08T15:00:00Z"), pts({ "2026-10-01": 7739 }))).toBe("7.74M");
    expect(resultOf(ev("Unemployment Claims", "2026-12-17T13:30:00Z"), pts({ "2026-12-05": 195000, "2026-12-12": 181000 }))).toBe("181K");
    expect(resultOf(ev("CPI y/y", "2026-12-16T07:00:00Z", { currency: "GBP" }), pts({ "2026-11-01": 3.6 }))).toBe("3.6%");
  });

  it("never writes minus zero", () => {
    expect(resultOf(ev("CPI m/m", "2026-12-10T13:30:00Z"), pts({ "2026-10-01": 100, "2026-11-01": 99.99 }))).toBe("0.0%");
  });

  it("gives nothing until the event's own period is published", () => {
    const old = pts({ "2026-10-01": 337.476, "2026-09-01": 336.298 });
    expect(resultOf(ev("CPI m/m", "2026-12-10T13:30:00Z"), old)).toBeNull();
    expect(resultOf(ev("BOJ Gov Ueda Speaks", "2026-12-10T13:30:00Z"), old)).toBeNull();
    // The month before is missing too: no change can be worked out.
    expect(resultOf(ev("CPI m/m", "2026-12-10T13:30:00Z"), pts({ "2026-11-01": 337 }))).toBeNull();
  });

  it("picks the right period", () => {
    expect(resultPeriod(ev("CPI m/m", "2027-01-13T13:30:00Z"))).toBe("2026-12-01");
    expect(resultPeriod(ev("Advance GDP q/q", "2027-01-28T13:30:00Z"))).toBe("2026-10-01");
    expect(resultPeriod(ev("Final GDP q/q", "2026-12-23T13:30:00Z"))).toBe("2026-07-01");
    // Claims come a day early before a holiday, still for the week that ended on Saturday.
    expect(resultPeriod(ev("Unemployment Claims", "2026-12-23T13:30:00Z"))).toBe("2026-12-19");
    // Job openings sometimes come at the end of the month instead of early in the next.
    expect(resultPeriod(ev("JOLTS Job Openings", "2023-08-29T14:00:00Z"))).toBe("2023-07-01");
    expect(resultPeriod(ev("JOLTS Job Openings", "2024-06-04T14:00:00Z"))).toBe("2024-04-01");
    // 00:30 UTC is still the evening before in New York.
    expect(resultPeriod(ev("CPI m/m", "2027-01-01T00:30:00Z"))).toBe("2026-11-01");
  });

  it("takes a rate only from the days after the decision", () => {
    const e = ev("Federal Funds Rate", "2024-12-18T19:00:00Z");
    expect(resultOf(e, pts({ "2024-12-17": 4.75, "2024-12-18": 4.75 }))).toBeNull();
    expect(resultOf(e, pts({ "2024-12-20": 4.5, "2024-12-18": 4.75, "2024-12-19": 4.5 }))).toBe("4.50%");
  });

  it("compares the result with the forecast", () => {
    const e = ev("Unemployment Rate", "2025-02-07T13:30:00Z", { forecast: "4.1%", actual: "4.0%" });
    expect(surprise(e)).toBe("lower");
    expect(explainResult(e)).toContain("lifts the US dollar and weighs on gold");
    expect(explainResult({ ...e, title: "Core CPI m/m", forecast: "0.3%", actual: "0.2%" })).toContain("weakens the US dollar and helps gold");
    expect(surprise({ actual: "0.3%", forecast: "0.3%" })).toBe("same");
    expect(surprise({ actual: "1.1M", forecast: "900K" })).toBeNull();
    expect(surprise({ actual: undefined, forecast: "0.3%" })).toBeNull();
    expect(surprise({ actual: "4%", forecast: "" })).toBeNull();
  });
});

describe("looking results up", () => {
  const cpi = ev("CPI m/m", "2026-12-10T13:30:00Z");
  const gdp = ev("Final GDP q/q", "2026-12-10T13:30:00Z");
  const ids = (now: number, done = {}, tried = {}) => resultJobs([cpi, gdp, ev("ISM Services PMI", "2026-12-10T13:30:00Z")], done, tried, now).map((j) => j.id);

  it("asks after the release, and later for a revised GDP", () => {
    expect(ids(cpi.time - 60)).toEqual([]);
    expect(ids(cpi.time + 120)).toEqual(["CPIAUCSL"]);
    expect(ids(cpi.time + 6 * 3600 + 120)).toEqual(["CPIAUCSL", "A191RL1Q225SBEA"]);
  });

  it("doesn't ask again too soon, for known results, or for ever", () => {
    expect(ids(cpi.time + 300, {}, { CPIAUCSL: cpi.time + 120 })).toEqual([]);
    expect(ids(cpi.time + 400, {}, { CPIAUCSL: cpi.time + 120 })).toEqual(["CPIAUCSL"]);
    expect(ids(cpi.time + 120, {}, { CPIAUCSL: cpi.time - 30 })).toEqual(["CPIAUCSL"]);
    expect(ids(cpi.time + 120, { [resultKey(cpi)]: "0.3%" })).toEqual([]);
    expect(ids(cpi.time + 6 * 86400)).toEqual([]);
  });

  it("says when the page should look again soon", () => {
    expect(resultsDue([cpi], {}, cpi.time - 1)).toBe(false);
    expect(resultsDue([cpi], {}, cpi.time + 60)).toBe(true);
    expect(resultsDue([cpi], { [resultKey(cpi)]: "0.3%" }, cpi.time + 60)).toBe(false);
    expect(resultsDue([gdp], {}, cpi.time + 60)).toBe(false);
  });

  it("reads each source and skips rows without a number", () => {
    expect(parseSeries("fred", "observation_date,UNRATE\n2025-10-01,\n2025-11-01,4.5\n2025-12-01,.\n")).toEqual([{ date: "2025-11-01", value: 4.5 }]);
    expect(parseSeries("boe", "DATE,IUDBEDR\r\n16 Dec 2026,4\r\n")).toEqual([{ date: "2026-12-16", value: 4 }]);
    expect(parseSeries("ons", JSON.stringify({ months: [{ date: "2026 NOV", value: "3.6" }, { date: "2026 Q4", value: "1" }] }))).toEqual([{ date: "2026-11-01", value: 3.6 }]);
    expect(() => parseSeries("fred", "<html>Not today</html>")).toThrow();
    expect(() => parseSeries("ons", "{}")).toThrow();
  });
});

describe("planned dates", () => {
  it("applies daylight saving on each date", () => {
    expect(zonedTime("2027-01-08", "08:30", "America/New_York")).toBe(at("2027-01-08T13:30:00Z"));
    expect(zonedTime("2027-07-02", "08:30", "America/New_York")).toBe(at("2027-07-02T12:30:00Z"));
    expect(zonedTime("2027-01-22", "12:00", "Asia/Tokyo")).toBe(at("2027-01-22T03:00:00Z"));
  });

  it("has every 2027 date on a weekday, with the expected number of each", () => {
    const n = (title: string) => PLANNED.filter((e) => e.title === title).length;
    expect([n("Non-Farm Employment Change"), n("Core CPI m/m"), n("Core PCE Price Index m/m"), n("Advance GDP q/q")]).toEqual([12, 12, 12, 4]);
    expect([n("Federal Funds Rate"), n("Main Refinancing Rate"), n("Official Bank Rate"), n("BOJ Policy Rate")]).toEqual([7, 8, 8, 8]);
    for (const e of PLANNED) expect([0, 6]).not.toContain(new Date(e.time * 1000).getUTCDay());
  });

  it("only fills the weeks the feed doesn't cover", () => {
    const real = ev("Non-Farm Employment Change", "2027-01-08T13:30:00Z", { forecast: "150K" });
    const all = withPlanned([real], at("2027-01-10T05:00:00Z"));
    expect(all.filter((e) => e.title === real.title && e.time === real.time)).toEqual([real]);
    expect(all[1]).toMatchObject({ title: "Core CPI m/m", planned: true });
  });

  it("uses plain names for the best-known releases", () => {
    expect(plainTitle("Non-Farm Employment Change")).toBe("Jobs report (NFP)");
    expect(plainTitle("Empire State Manufacturing Index")).toBe("Empire State Manufacturing Index");
  });
});
