import { describe, expect, it } from "vitest";
import { cases } from "../shared/calendar-guard.cases.json";
import { isWithheld } from "./calendarGuard";

describe("isWithheld", () => {
  it.each(cases)("$name", ({ title, mediaType, tmdbId, established, withheld }) => {
    expect(isWithheld(title, mediaType, tmdbId, established)).toBe(withheld);
  });
});
