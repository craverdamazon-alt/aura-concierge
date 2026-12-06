import { describe, expect, it } from "vitest";
import {
  getTtsProvidersStatus,
  stripMarkdownForSpeech,
} from "@/lib/audio/tts";

describe("audio tts", () => {
  it("strips markdown, emojis, headers, bullets, links, and code blocks cleanly for speech", () => {
    const raw =
      "## 1. Summary & Highlights 🚀\n- Visit [Aura](https://example.com) 😊 or https://foo.bar now.\n```js\nconsole.log(1);\n```\n**Done!** ✅";
    const cleaned = stripMarkdownForSpeech(raw);
    expect(cleaned).not.toContain("Summary");
    expect(cleaned).not.toContain("🚀");
    expect(cleaned).not.toContain("😊");
    expect(cleaned).not.toContain("✅");
    expect(cleaned).toContain("Visit Aura or now.");
    expect(cleaned).toContain("Done!");
    expect(cleaned).not.toContain("https://");
    expect(cleaned).not.toContain("**");
  });

  it("reports free browser provider plus pro TTS suites", () => {
    const providers = getTtsProvidersStatus();
    expect(providers.map((p) => p.id)).toEqual([
      "browser",
      "deepgram",
      "openai",
      "elevenlabs",
    ]);
    const browser = providers.find((p) => p.id === "browser")!;
    expect(browser.tier).toBe("free");
    expect(browser.configured).toBe(true);

    const deepgram = providers.find((p) => p.id === "deepgram")!;
    expect(deepgram.envKey).toBe("DEEPGRAM_API_KEY");
    expect(deepgram.voices.length).toBeGreaterThan(0);
  });
});
