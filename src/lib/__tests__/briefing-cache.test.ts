import { describe, expect, it } from "vitest";
import {
  BRIEFING_SCHEDULE_SLOTS,
  formatBriefingForPrompt,
  type ScheduledBriefingSnapshot,
} from "@/lib/scheduler/briefing-cache";

describe("scheduled briefing cache", () => {
  it("defines 3 daily slots (morning, midday, evening)", () => {
    expect(BRIEFING_SCHEDULE_SLOTS.map((s) => s.slot)).toEqual([
      "morning",
      "midday",
      "evening",
    ]);
  });

  it("formats UK regional weather, UK news, and World news cleanly for prompt injection", () => {
    const sample: ScheduledBriefingSnapshot = {
      updatedAt: "2026-12-06T07:00:00.000Z",
      slot: "morning",
      ukWeather: [
        {
          region: "London & South East",
          city: "London",
          tempC: 9,
          tempF: 48,
          highC: 11,
          lowC: 5,
          condition: "partly cloudy",
          windMph: 10,
        },
      ],
      ukNews: [{ title: "UK Parliament debates energy bill", url: "https://example.com/uk" }],
      worldNews: [{ title: "Global climate summit opens", url: "https://example.com/world" }],
    };

    const block = formatBriefingForPrompt(sample);
    expect(block).toContain("Cached Scheduled News & UK Weather Briefing");
    expect(block).toContain("London & South East (London): 9°C / 48°F, partly cloudy");
    expect(block).toContain("UK Parliament debates energy bill");
    expect(block).toContain("Global climate summit opens");
  });
});
