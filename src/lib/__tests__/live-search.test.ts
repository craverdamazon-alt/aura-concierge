import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildLiveSearchPrompt,
  parseRssItems,
  runGeminiLiveSearch,
} from "@/lib/agent/live-search";

const generateTextMock = vi.fn();
const getGeminiGroundedSearchModelMock = vi.fn();
const getGeminiSearchCandidateModelsMock = vi.fn();

vi.mock("ai", () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
}));

vi.mock("@/lib/agent/provider", () => ({
  getGeminiGroundedSearchModel: (...args: unknown[]) =>
    getGeminiGroundedSearchModelMock(...args),
  getGeminiSearchCandidateModels: () => getGeminiSearchCandidateModelsMock(),
}));

describe("live-search", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("formats concise voice prompt when conciseForVoice is enabled", () => {
    const prompt = buildLiveSearchPrompt("What is the weather in NYC?", {
      conciseForVoice: true,
      nowIso: "2026-12-05T22:00:00Z",
    });
    expect(prompt).toContain("2026-12-05T22:00:00Z");
    expect(prompt).toContain("plain spoken sentences");
    expect(prompt).toContain("Question: What is the weather in NYC?");
  });

  it("returns unconfigured error when no Gemini API key is set", async () => {
    getGeminiGroundedSearchModelMock.mockReturnValue(null);

    const res = await runGeminiLiveSearch("Latest news");
    expect(res.ok).toBe(false);
    expect(res.configured).toBe(false);
    expect(res.error).toContain("not configured");
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it("extracts grounded sources and falls over to next model on 429 quota error", async () => {
    getGeminiSearchCandidateModelsMock.mockReturnValue([
      "gemini-2.5-flash",
      "gemini-3-flash-preview",
    ]);
    getGeminiGroundedSearchModelMock.mockImplementation((name?: string) => ({
      model: { id: name || "gemini-2.5-flash" },
      modelName: name || "gemini-2.5-flash",
    }));

    generateTextMock
      .mockRejectedValueOnce(new Error("429 RESOURCE_EXHAUSTED quota exceeded"))
      .mockResolvedValueOnce({
        text: "It is 48 degrees and clear in New York City.",
        sources: [{ url: "https://weather.gov/nyc", title: "NWS NYC" }],
        providerMetadata: {
          google: {
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: "https://weather.gov/nyc", title: "NWS NYC" } },
                {
                  web: {
                    uri: "https://weather.com/nyc",
                    title: "Weather Channel",
                  },
                },
              ],
            },
          },
        },
      });

    const res = await runGeminiLiveSearch("Weather in NYC", {
      conciseForVoice: true,
    });

    expect(res.ok).toBe(true);
    expect(res.modelName).toBe("gemini-3-flash-preview");
    expect(res.answer).toBe("It is 48 degrees and clear in New York City.");
    expect(res.sources).toEqual([
      { title: "NWS NYC", url: "https://weather.gov/nyc" },
      { title: "Weather Channel", url: "https://weather.com/nyc" },
    ]);
  });

  it("parses RSS search items with title, link, description, and pubDate", () => {
    const sampleXml = `
      <rss version="2.0"><channel>
        <item>
          <title>NYC Weather &amp; Forecast</title>
          <link>https://weather.gov/nyc</link>
          <description><![CDATA[Currently <b>48F</b> and mostly clear in Manhattan.]]></description>
          <pubDate>Sat, 05 Dec 2026 22:00:00 GMT</pubDate>
        </item>
      </channel></rss>
    `;
    const parsed = parseRssItems(sampleXml);
    expect(parsed).toEqual([
      {
        title: "NYC Weather & Forecast",
        url: "https://weather.gov/nyc",
        snippet: "Currently 48F and mostly clear in Manhattan.",
        pubDate: "Sat, 05 Dec 2026 22:00:00 GMT",
      },
    ]);
  });
});
