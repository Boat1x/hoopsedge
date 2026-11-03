import { describe, expect, it } from "vitest";
import { easternDate, selectedDate, shiftDate, validDate } from "@/lib/slateDate";
import { chatDate } from "@/lib/assistant/date";
import { conversationContext } from "@/lib/assistant/conversation";
import { joinSchedule, scheduleMessage, type ScheduleDay } from "@/lib/schedule";
import type { Game } from "@/lib/types";
describe("Eastern calendar, independently of publication", () => {
  it.each([
    ["2026-11-03T04:59:59Z", "2026-11-02"], ["2026-11-03T05:00:00Z", "2026-11-03"],
    ["2026-03-08T06:59:59Z", "2026-03-08"], ["2026-03-08T07:00:00Z", "2026-03-08"],
    ["2026-11-01T05:59:59Z", "2026-11-01"], ["2026-11-01T06:00:00Z", "2026-11-01"],
    ["2026-07-03T03:59:59Z", "2026-07-02"], ["2026-07-03T04:00:00Z", "2026-07-03"],
  ])("%s is %s in Eastern", (instant, date) => expect(easternDate(Date.parse(instant))).toBe(date));
  it("validates actual dates and keeps explicit history fixed", () => {
    expect(validDate("2026-02-30")).toBe(false); expect(validDate("2028-02-29")).toBe(true);
    expect(selectedDate("bad", Date.parse("2026-11-03T02:00Z")).date).toBe("2026-11-02");
    expect(selectedDate("2026-11-02", Date.parse("2026-11-05T12:00Z"))).toMatchObject({ date: "2026-11-02", explicit: true });
    expect(shiftDate("2026-11-01", -1)).toBe("2026-10-31"); expect(shiftDate("2026-03-08", 1)).toBe("2026-03-09");
  });
  it("resolves tonight without silently borrowing the latest slate", () => {
    const now = Date.parse("2026-11-03T17:00Z");
    expect(chatDate("tonight", "2026-11-02", false, "2026-11-02", now)).toBe("2026-11-03");
    expect(chatDate("tonight", "2026-11-02", true, undefined, now)).toBe("2026-11-02");
    expect(chatDate("same team, three legs", null, false, "2026-11-02", now)).toBe("2026-11-02");
    expect(conversationContext([{ role: "user", content: "tonight, two legs", selectedDate: "2026-11-02" }, { role: "user", content: "make it three" }]).date).toBe("2026-11-02");
  });
});
const schedule: ScheduleDay = { sport: "nba", schedule_date: "2026-11-04", status: "verified", coverage: "complete", games: [], source: "fixture", source_at: null, received_at: null, source_hash: null };
describe("schedule evidence and partial analysis", () => {
  it("never calls failed, absent or partial coverage a no-games day", () => {
    expect(scheduleMessage(schedule)).toBe("No NBA games scheduled for 2026-11-04");
    expect(scheduleMessage({ ...schedule, status: "unavailable" })).toBe("Schedule unavailable");
    expect(scheduleMessage({ ...schedule, status: "not_synced" })).toBe("Schedule has not been synced");
    expect(scheduleMessage({ ...schedule, coverage: "partial" })).not.toContain("No NBA games");
  });
  it("joins exact canonical IDs and dates, retaining every scheduled game", () => {
    const game = (id: string) => ({ game_id: id, start_utc: "2026-11-05T00:00Z", home_abbr: "A", away_abbr: "B", home_name: "A", away_name: "B", status: "scheduled" });
    const s = { ...schedule, games: [game("1"), game("2")] };
    const rows = joinSchedule(s, [{ ...game("1"), slate_date: "2026-11-04" }, { ...game("2"), slate_date: "2026-11-02" }] as unknown as Game[]);
    expect(rows).toHaveLength(2); expect(rows[0].analysis).toBeDefined(); expect(rows[1].analysis).toBeUndefined();
    expect(joinSchedule(s, []).every(r => !r.analysis)).toBe(true);
  });
});
