import { generateText } from "ai";
import {
  getGeminiGroundedSearchModel,
  getGeminiSearchCandidateModels,
  getLanguageModel,
  getProviderStatus,
} from "./provider";

export interface LiveSearchSource {
  title: string;
  url: string;
}

export interface LiveSearchResult {
  ok: boolean;
  answer: string;
  modelName: string | null;
  searchEngine?: "gemini_live_search" | "web_search_fallback";
  sources: LiveSearchSource[];
  hitQuota: boolean;
  configured: boolean;
  error: string | null;
}

export interface LiveSearchOptions {
  conciseForVoice?: boolean;
  nowIso?: string;
}

export function buildLiveSearchPrompt(
  question: string,
  options: LiveSearchOptions = {}
): string {
  const trimmed = question.trim();
  if (!options.conciseForVoice) {
    return trimmed;
  }
  const nowIso = options.nowIso ?? new Date().toISOString();
  return [
    `Current date/time (UTC): ${nowIso}.`,
    "Answer the user's question using live Google Search results.",
    "Reply in 2 to 4 plain spoken sentences suitable for text-to-speech: no markdown, no bullet lists, no asterisks, and no raw URLs.",
    "Include concrete current figures, dates, or conditions when relevant.",
    "",
    `Question: ${trimmed}`,
  ].join("\n");
}

function extractSources(result: {
  sources?: Array<{ url: string; title?: string | null }>;
  providerMetadata?: Record<string, unknown>;
}): LiveSearchSource[] {
  const seen = new Set<string>();
  const collected: LiveSearchSource[] = [];

  const pushSource = (url?: string | null, title?: string | null) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    collected.push({
      title: (title && title.trim()) || url,
      url,
    });
  };

  for (const s of result.sources || []) {
    pushSource(s.url, s.title);
  }

  const googleMeta = result.providerMetadata?.google as
    | {
        groundingMetadata?: {
          groundingChunks?: Array<{
            web?: { uri?: string; title?: string } | null;
          }> | null;
        };
      }
    | undefined;

  for (const chunk of googleMeta?.groundingMetadata?.groundingChunks || []) {
    pushSource(chunk.web?.uri, chunk.web?.title);
  }

  return collected.slice(0, 12);
}

export async function runGeminiLiveSearch(
  question: string,
  options: LiveSearchOptions = {}
): Promise<LiveSearchResult> {
  const primaryCheck = getGeminiGroundedSearchModel();
  if (!primaryCheck) {
    return {
      ok: false,
      answer: "",
      modelName: null,
      sources: [],
      hitQuota: false,
      configured: false,
      error:
        "Gemini live search is not configured (set GOOGLE_GENERATIVE_AI_API_KEY in .env.local).",
    };
  }

  const candidateModels = getGeminiSearchCandidateModels();
  const prompt = buildLiveSearchPrompt(question, options);
  let lastError = "";
  let hitQuota = false;

  for (const candidateName of candidateModels) {
    const gemini = getGeminiGroundedSearchModel(candidateName);
    if (!gemini) continue;

    try {
      const res = await generateText({
        model: gemini.model,
        maxRetries: 0,
        prompt,
      });

      const answer = res.text.trim();
      const sources = extractSources({
        sources: res.sources,
        providerMetadata: res.providerMetadata as
          | Record<string, unknown>
          | undefined,
      });

      return {
        ok: true,
        answer,
        modelName: gemini.modelName,
        searchEngine: "gemini_live_search",
        sources,
        hitQuota: false,
        configured: true,
        error: null,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      lastError = `${candidateName}: ${msg}`;
      if (
        /429|quota|rate.?limit|resource_exhausted|too many requests/i.test(msg)
      ) {
        hitQuota = true;
      }
    }
  }

  return {
    ok: false,
    answer: "",
    modelName: null,
    sources: [],
    hitQuota,
    configured: true,
    error: lastError || "Gemini live search failed across candidate models.",
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

export interface WebSnippet {
  title: string;
  url: string;
  snippet: string;
  pubDate?: string;
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  if (!m) return "";
  const raw = m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1");
  return stripTags(raw);
}

export function parseRssItems(xml: string, limit = 6): WebSnippet[] {
  const items: WebSnippet[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml)) !== null && items.length < limit) {
    const block = m[1];
    const title = extractXmlTag(block, "title");
    const url = extractXmlTag(block, "link");
    const snippet = extractXmlTag(block, "description");
    const pubDate = extractXmlTag(block, "pubDate");
    if (title && url.startsWith("http")) {
      items.push({
        title,
        url,
        snippet,
        ...(pubDate ? { pubDate } : {}),
      });
    }
  }
  return items;
}

const WEATHER_CODES: Record<number, string> = {
  0: "clear sky",
  1: "mainly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "foggy",
  48: "depositing rime fog",
  51: "light drizzle",
  53: "moderate drizzle",
  55: "dense drizzle",
  61: "slight rain",
  63: "moderate rain",
  65: "heavy rain",
  71: "slight snow",
  73: "moderate snow",
  75: "heavy snow",
  80: "slight rain showers",
  81: "moderate rain showers",
  82: "violent rain showers",
  95: "thunderstorm",
};

function extractWeatherLocation(question: string): string | null {
  if (!/\b(weather|forecast|temperature|rain|snow|sunny)\b/i.test(question)) {
    return null;
  }
  const match = question.match(
    /\b(?:in|for|at)\s+([A-Za-z][A-Za-z\s,.-]{1,40}?)(?:\s+(?:today|tomorrow|now|right now|this week|currently)\b|\?|$)/i
  );
  return match ? match[1].trim().replace(/[,.]+$/, "") : null;
}

async function fetchOpenMeteoSnippet(
  question: string
): Promise<WebSnippet | null> {
  const location = extractWeatherLocation(question);
  if (!location) return null;

  try {
    const geoResp = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=en&format=json`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!geoResp.ok) return null;
    const geo = (await geoResp.json()) as {
      results?: Array<{
        name: string;
        admin1?: string;
        country?: string;
        latitude: number;
        longitude: number;
      }>;
    };
    const place = geo.results?.[0];
    if (!place) return null;

    const wxResp = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=auto&forecast_days=1`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!wxResp.ok) return null;
    const wx = (await wxResp.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
        time?: string;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
      };
    };
    if (!wx.current) return null;
    const cond =
      WEATHER_CODES[wx.current.weather_code ?? -1] ?? "current conditions";
    const placeLabel = [place.name, place.admin1, place.country]
      .filter(Boolean)
      .join(", ");
    const hi = wx.daily?.temperature_2m_max?.[0];
    const lo = wx.daily?.temperature_2m_min?.[0];
    const hiLo =
      hi !== undefined && lo !== undefined
        ? ` Today's high is ${Math.round(hi)}°F and low is ${Math.round(lo)}°F.`
        : "";
    return {
      title: `Live Weather for ${placeLabel} (Open-Meteo)`,
      url: "https://open-meteo.com/",
      snippet: `As of ${wx.current.time ?? "now"} local time in ${placeLabel}: ${Math.round(wx.current.temperature_2m ?? 0)}°F (feels like ${Math.round(wx.current.apparent_temperature ?? 0)}°F), ${cond}, humidity ${wx.current.relative_humidity_2m ?? 0}%, wind ${Math.round(wx.current.wind_speed_10m ?? 0)} mph.${hiLo}`,
    };
  } catch {
    return null;
  }
}

async function fetchRssFeed(url: string, limit: number): Promise<WebSnippet[]> {
  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "AuraConcierge/1.0 (+http://localhost:3001)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    return parseRssItems(xml, limit);
  } catch {
    return [];
  }
}

export async function runWebSearchFallback(
  question: string,
  options: LiveSearchOptions = {}
): Promise<LiveSearchResult> {
  const status = getProviderStatus();
  if (!status.isConfigured) {
    return {
      ok: false,
      answer: "",
      modelName: null,
      sources: [],
      hitQuota: false,
      configured: false,
      error: "No LLM provider configured for web search synthesis.",
    };
  }

  try {
    const q = encodeURIComponent(question.trim());
    const [weatherSnippet, bingItems, gnewsItems] = await Promise.all([
      fetchOpenMeteoSnippet(question),
      fetchRssFeed(`https://www.bing.com/search?q=${q}&format=rss`, 5),
      fetchRssFeed(
        `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`,
        4
      ),
    ]);

    const results: WebSnippet[] = [];
    if (weatherSnippet) results.push(weatherSnippet);
    for (const item of [...bingItems, ...gnewsItems]) {
      if (!results.some((r) => r.url === item.url)) {
        results.push(item);
      }
      if (results.length >= 7) break;
    }

    if (results.length === 0) {
      return {
        ok: false,
        answer: "",
        modelName: null,
        sources: [],
        hitQuota: false,
        configured: true,
        error: "Web search returned no snippets.",
      };
    }

    const nowIso = options.nowIso ?? new Date().toISOString();
    const contextBlock = results
      .map(
        (r, i) =>
          `[${i + 1}] ${r.title}${r.pubDate ? ` (${r.pubDate})` : ""}\nURL: ${r.url}\nSnippet: ${r.snippet || "(no snippet)"}`
      )
      .join("\n\n");

    const styleInstruction = options.conciseForVoice
      ? "Reply in 2 to 4 plain spoken sentences suitable for text-to-speech: no markdown, no lists, no asterisks, and no raw URLs."
      : "Reply concisely and directly with concrete current facts from the search results.";

    const { model, modelName } = getLanguageModel();
    const synth = await generateText({
      model,
      maxRetries: 1,
      system: `You are Aura answering a live-information question using fresh live data and web search results. Current UTC time: ${nowIso}. ${styleInstruction} If the snippets do not fully answer the question, state what is known clearly without inventing facts.`,
      prompt: `Question: ${question.trim()}\n\nLive Web Search Results:\n${contextBlock}`,
    });

    const answer = synth.text.trim();
    if (!answer) {
      return {
        ok: false,
        answer: "",
        modelName,
        sources: [],
        hitQuota: false,
        configured: true,
        error: "Web search synthesis returned empty text.",
      };
    }

    return {
      ok: true,
      answer,
      modelName,
      searchEngine: "web_search_fallback",
      sources: results.map((r) => ({ title: r.title, url: r.url })),
      hitQuota: false,
      configured: true,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      answer: "",
      modelName: null,
      sources: [],
      hitQuota: false,
      configured: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
