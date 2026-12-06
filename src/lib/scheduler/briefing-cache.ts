import fs from "node:fs";
import path from "node:path";
import { parseRssItems } from "@/lib/agent/live-search";

export interface RegionWeatherSnapshot {
  region: string;
  city: string;
  tempC: number;
  tempF: number;
  highC: number | null;
  lowC: number | null;
  condition: string;
  windMph: number;
}

export interface NewsHeadlineSnapshot {
  title: string;
  url: string;
  pubDate?: string;
}

export interface ScheduledBriefingSnapshot {
  updatedAt: string;
  slot: "morning" | "midday" | "evening" | "manual";
  ukWeather: RegionWeatherSnapshot[];
  ukNews: NewsHeadlineSnapshot[];
  worldNews: NewsHeadlineSnapshot[];
}

const UK_REGIONS: Array<{
  region: string;
  city: string;
  lat: number;
  lon: number;
}> = [
  { region: "London & South East", city: "London", lat: 51.5072, lon: -0.1276 },
  { region: "South West", city: "Bristol", lat: 51.4545, lon: -2.5879 },
  { region: "Midlands", city: "Birmingham", lat: 52.4862, lon: -1.8904 },
  { region: "North West", city: "Manchester", lat: 53.4808, lon: -2.2426 },
  { region: "Yorkshire & North East", city: "Leeds", lat: 53.8008, lon: -1.5491 },
  { region: "Scotland", city: "Edinburgh", lat: 55.9533, lon: -3.1883 },
  { region: "Wales", city: "Cardiff", lat: 51.4816, lon: -3.1791 },
  { region: "Northern Ireland", city: "Belfast", lat: 54.5973, lon: -5.9301 },
];

const WEATHER_CODES: Record<number, string> = {
  0: "clear skies",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "foggy",
  48: "freezing fog",
  51: "light drizzle",
  53: "moderate drizzle",
  55: "dense drizzle",
  61: "light rain",
  63: "moderate rain",
  65: "heavy rain",
  71: "light snow",
  73: "moderate snow",
  75: "heavy snow",
  80: "light rain showers",
  81: "rain showers",
  82: "heavy showers",
  95: "thunderstorms",
};

// Default 3x/day local schedule: Early Morning (07:00), Midday (12:30), Early Evening (18:00)
export const BRIEFING_SCHEDULE_SLOTS: Array<{
  slot: "morning" | "midday" | "evening";
  hour: number;
  minute: number;
}> = [
  { slot: "morning", hour: 7, minute: 0 },
  { slot: "midday", hour: 12, minute: 30 },
  { slot: "evening", hour: 18, minute: 0 },
];

declare global {
  var __auraBriefingTimer: ReturnType<typeof setInterval> | undefined;
  var __auraBriefingRefreshing: Promise<ScheduledBriefingSnapshot> | null | undefined;
  var __auraBriefingLastSlotKey: string | undefined;
}

function resolveBriefingPath(): string {
  return path.resolve(process.cwd(), ".concierge-data", "latest-briefing.json");
}

export function readCachedBriefing(
  filePath = resolveBriefingPath()
): ScheduledBriefingSnapshot | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(
      fs.readFileSync(filePath, "utf8")
    ) as ScheduledBriefingSnapshot;
    if (!parsed || typeof parsed.updatedAt !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedBriefing(
  snapshot: ScheduledBriefingSnapshot,
  filePath = resolveBriefingPath()
): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(snapshot, null, 2), "utf8");
}

async function fetchUkRegionWeather(entry: {
  region: string;
  city: string;
  lat: number;
  lon: number;
}): Promise<RegionWeatherSnapshot | null> {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${entry.lat}&longitude=${entry.lon}&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&temperature_unit=celsius&wind_speed_unit=mph&timezone=Europe%2FLondon&forecast_days=1`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      current?: {
        temperature_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
      };
    };
    if (!data.current || typeof data.current.temperature_2m !== "number") {
      return null;
    }
    const tempC = Math.round(data.current.temperature_2m);
    const tempF = Math.round((data.current.temperature_2m * 9) / 5 + 32);
    const hi = data.daily?.temperature_2m_max?.[0];
    const lo = data.daily?.temperature_2m_min?.[0];
    return {
      region: entry.region,
      city: entry.city,
      tempC,
      tempF,
      highC: typeof hi === "number" ? Math.round(hi) : null,
      lowC: typeof lo === "number" ? Math.round(lo) : null,
      condition: WEATHER_CODES[data.current.weather_code ?? -1] ?? "mixed conditions",
      windMph: Math.round(data.current.wind_speed_10m ?? 0),
    };
  } catch {
    return null;
  }
}

async function fetchRssHeadlines(
  url: string,
  limit: number
): Promise<NewsHeadlineSnapshot[]> {
  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "AuraConcierge/1.0 (+http://localhost:3001)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseRssItems(xml, limit).map((item) => ({
      title: item.title,
      url: item.url,
      ...(item.pubDate ? { pubDate: item.pubDate } : {}),
    }));
  } catch {
    return [];
  }
}

export async function refreshScheduledBriefing(
  slot: "morning" | "midday" | "evening" | "manual" = "manual",
  filePath = resolveBriefingPath()
): Promise<ScheduledBriefingSnapshot> {
  if (globalThis.__auraBriefingRefreshing) {
    return globalThis.__auraBriefingRefreshing;
  }

  const run = (async () => {
    const [weatherRaw, ukNews, worldNews] = await Promise.all([
      Promise.all(UK_REGIONS.map((r) => fetchUkRegionWeather(r))),
      fetchRssHeadlines(
        "https://news.google.com/rss?hl=en-GB&gl=GB&ceid=GB:en",
        8
      ),
      fetchRssHeadlines(
        "https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-GB&gl=GB&ceid=GB:en",
        8
      ),
    ]);

    const snapshot: ScheduledBriefingSnapshot = {
      updatedAt: new Date().toISOString(),
      slot,
      ukWeather: weatherRaw.filter(
        (w): w is RegionWeatherSnapshot => w !== null
      ),
      ukNews,
      worldNews,
    };

    writeCachedBriefing(snapshot, filePath);
    return snapshot;
  })();

  globalThis.__auraBriefingRefreshing = run;
  try {
    return await run;
  } finally {
    globalThis.__auraBriefingRefreshing = null;
  }
}

export function formatBriefingForPrompt(
  snapshot: ScheduledBriefingSnapshot | null = readCachedBriefing()
): string {
  if (!snapshot) return "";

  const weatherLines = snapshot.ukWeather.map((w) => {
    const range =
      w.highC !== null && w.lowC !== null
        ? ` (H ${w.highC}°C / L ${w.lowC}°C)`
        : "";
    return `- ${w.region} (${w.city}): ${w.tempC}°C / ${w.tempF}°F, ${w.condition}, wind ${w.windMph} mph${range}`;
  });

  const ukNewsLines = snapshot.ukNews.map((n) => `- ${n.title}`);
  const worldNewsLines = snapshot.worldNews.map((n) => `- ${n.title}`);

  return [
    `## Cached Scheduled News & UK Weather Briefing (Updated: ${snapshot.updatedAt}, slot: ${snapshot.slot})`,
    "Use this pre-fetched briefing directly to answer UK weather, regional UK weather, UK news, and major world news questions INSTANTLY without calling live search tools — unless the user explicitly asks to refresh/search live or asks about a topic not covered below.",
    "",
    "### UK Regional Weather",
    ...(weatherLines.length > 0 ? weatherLines : ["- (unavailable)"]),
    "",
    "### Top UK News Headlines",
    ...(ukNewsLines.length > 0 ? ukNewsLines : ["- (unavailable)"]),
    "",
    "### Top World News Headlines",
    ...(worldNewsLines.length > 0 ? worldNewsLines : ["- (unavailable)"]),
  ].join("\n");
}

function getDueScheduleSlot(now: Date): {
  slot: "morning" | "midday" | "evening";
  slotKey: string;
} | null {
  const dayKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  for (const s of BRIEFING_SCHEDULE_SLOTS) {
    const targetMinutes = s.hour * 60 + s.minute;
    // Trigger within a 5-minute window of each scheduled time
    if (nowMinutes >= targetMinutes && nowMinutes < targetMinutes + 5) {
      return { slot: s.slot, slotKey: `${dayKey}:${s.slot}` };
    }
  }
  return null;
}

export function ensureBriefingScheduler(): void {
  if (globalThis.__auraBriefingTimer) return;

  // Auto-seed on boot if missing or older than 6 hours
  const existing = readCachedBriefing();
  const ageMs = existing
    ? Date.now() - new Date(existing.updatedAt).getTime()
    : Infinity;
  if (!existing || !Number.isFinite(ageMs) || ageMs > 6 * 60 * 60 * 1000) {
    void refreshScheduledBriefing("manual").catch((err) => {
      console.error("[briefing-cache] initial seed error:", err);
    });
  }

  // Check every 60 seconds for 07:00 (morning), 12:30 (midday), 18:00 (evening)
  globalThis.__auraBriefingTimer = setInterval(() => {
    const due = getDueScheduleSlot(new Date());
    if (!due) return;
    if (globalThis.__auraBriefingLastSlotKey === due.slotKey) return;
    globalThis.__auraBriefingLastSlotKey = due.slotKey;
    void refreshScheduledBriefing(due.slot).catch((err) => {
      console.error(`[briefing-cache] scheduled ${due.slot} error:`, err);
    });
  }, 60_000);
}
