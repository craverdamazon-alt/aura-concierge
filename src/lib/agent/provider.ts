import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import type { LanguageModelV1 } from "ai";
import { readConfigEnv } from "@/lib/config";

export type SupportedProvider = "gemini" | "siliconflow" | "openai" | "anthropic";

export interface ProviderStatus {
  activeProvider: SupportedProvider | null;
  activeModel: string | null;
  configuredProviders: SupportedProvider[];
  isConfigured: boolean;
  setupHint: string | null;
  hybrid: {
    geminiLiveSearchReady: boolean;
    siliconFlowReasonerReady: boolean;
    hybridModeActive: boolean;
    reasonerModel: string;
    geminiSearchModel: string;
  };
}

const DEFAULT_MODELS: Record<SupportedProvider, string> = {
  gemini: "gemini-2.5-flash",
  siliconflow: "deepseek-ai/DeepSeek-V3.2",
  openai: "gpt-4o",
  anthropic: "claude-3-7-sonnet-latest",
};

function hasKey(provider: SupportedProvider): boolean {
  switch (provider) {
    case "gemini":
      return Boolean(readConfigEnv("GOOGLE_GENERATIVE_AI_API_KEY"));
    case "siliconflow":
      return Boolean(readConfigEnv("SILICONFLOW_API_KEY"));
    case "openai":
      return Boolean(readConfigEnv("OPENAI_API_KEY"));
    case "anthropic":
      return Boolean(readConfigEnv("ANTHROPIC_API_KEY"));
  }
}

export function getProviderStatus(): ProviderStatus {
  const configuredProviders: SupportedProvider[] = (
    ["gemini", "siliconflow", "openai", "anthropic"] as SupportedProvider[]
  ).filter(hasKey);

  const requested = (
    readConfigEnv("CONCIERGE_LLM_PROVIDER") || "gemini"
  ).toLowerCase() as SupportedProvider;

  let activeProvider: SupportedProvider | null = null;
  if (configuredProviders.includes(requested)) {
    activeProvider = requested;
  } else if (configuredProviders.length > 0) {
    activeProvider = configuredProviders[0];
  }

  const geminiLiveSearchReady = hasKey("gemini");
  const siliconFlowReasonerReady = hasKey("siliconflow");
  const reasonerModel =
    readConfigEnv("CONCIERGE_REASONER_MODEL") || "deepseek-ai/DeepSeek-R1";
  const geminiSearchModel =
    readConfigEnv("CONCIERGE_GEMINI_SEARCH_MODEL") || "gemini-2.5-flash";

  const hybrid = {
    geminiLiveSearchReady,
    siliconFlowReasonerReady,
    hybridModeActive: geminiLiveSearchReady && siliconFlowReasonerReady,
    reasonerModel,
    geminiSearchModel,
  };

  if (!activeProvider) {
    return {
      activeProvider: null,
      activeModel: null,
      configuredProviders: [],
      isConfigured: false,
      setupHint:
        "Add SILICONFLOW_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY to .env.local and restart the dev server.",
      hybrid,
    };
  }

  const activeModel =
    readConfigEnv("CONCIERGE_LLM_MODEL") || DEFAULT_MODELS[activeProvider];

  return {
    activeProvider,
    activeModel,
    configuredProviders,
    isConfigured: true,
    setupHint: null,
    hybrid,
  };
}

export function getGeminiGroundedSearchModel(overrideModel?: string): {
  model: LanguageModelV1;
  modelName: string;
} | null {
  const apiKey = readConfigEnv("GOOGLE_GENERATIVE_AI_API_KEY");
  if (!apiKey) return null;
  const modelName =
    overrideModel?.trim() ||
    readConfigEnv("CONCIERGE_GEMINI_SEARCH_MODEL") ||
    "gemini-2.5-flash";
  const google = createGoogleGenerativeAI({ apiKey });
  return {
    model: google(modelName, { useSearchGrounding: true }),
    modelName,
  };
}

export function getGeminiSearchCandidateModels(): string[] {
  const primary =
    readConfigEnv("CONCIERGE_GEMINI_SEARCH_MODEL") || "gemini-2.5-flash";
  return Array.from(
    new Set([
      primary,
      "gemini-3.5-flash-lite",
      "gemini-3.1-flash-lite",
      "gemini-3-flash-preview",
      "gemini-2.5-flash",
    ])
  );
}

export function getSiliconFlowReasonerModel(): {
  model: LanguageModelV1;
  modelName: string;
} | null {
  const apiKey = readConfigEnv("SILICONFLOW_API_KEY");
  if (!apiKey) return null;
  const baseURL =
    readConfigEnv("SILICONFLOW_BASE_URL") || "https://api.siliconflow.com/v1";
  const modelName =
    readConfigEnv("CONCIERGE_REASONER_MODEL") || "deepseek-ai/DeepSeek-R1";
  const siliconflow = createOpenAI({
    apiKey,
    baseURL,
    compatibility: "compatible",
  });
  return {
    model: siliconflow.chat(modelName),
    modelName,
  };
}

export function getLanguageModel(): {
  model: LanguageModelV1;
  provider: SupportedProvider;
  modelName: string;
} {
  const status = getProviderStatus();
  if (!status.isConfigured || !status.activeProvider || !status.activeModel) {
    throw new Error(
      status.setupHint ||
        "No LLM provider API key configured. Please update .env.local."
    );
  }

  const { activeProvider, activeModel } = status;

  if (activeProvider === "gemini") {
    const google = createGoogleGenerativeAI({
      apiKey: readConfigEnv("GOOGLE_GENERATIVE_AI_API_KEY"),
    });
    return {
      model: google(activeModel),
      provider: activeProvider,
      modelName: activeModel,
    };
  }

  if (activeProvider === "siliconflow") {
    const baseURL =
      readConfigEnv("SILICONFLOW_BASE_URL") ||
      "https://api.siliconflow.com/v1";
    const siliconflow = createOpenAI({
      apiKey: readConfigEnv("SILICONFLOW_API_KEY"),
      baseURL,
      compatibility: "compatible",
    });
    return {
      model: siliconflow.chat(activeModel),
      provider: activeProvider,
      modelName: activeModel,
    };
  }

  if (activeProvider === "openai") {
    const openai = createOpenAI({
      apiKey: readConfigEnv("OPENAI_API_KEY"),
    });
    return {
      model: openai(activeModel),
      provider: activeProvider,
      modelName: activeModel,
    };
  }

  const anthropic = createAnthropic({
    apiKey: readConfigEnv("ANTHROPIC_API_KEY"),
  });
  return {
    model: anthropic(activeModel),
    provider: activeProvider,
    modelName: activeModel,
  };
}

export function getVisionLanguageModel(): {
  model: LanguageModelV1;
  provider: SupportedProvider;
  modelName: string;
} | null {
  const geminiKey = readConfigEnv("GOOGLE_GENERATIVE_AI_API_KEY");
  if (geminiKey) {
    const modelName =
      readConfigEnv("CONCIERGE_VISION_MODEL") || "gemini-2.5-flash";
    const google = createGoogleGenerativeAI({ apiKey: geminiKey });
    return { model: google(modelName), provider: "gemini", modelName };
  }

  const openaiKey = readConfigEnv("OPENAI_API_KEY");
  if (openaiKey) {
    const modelName = readConfigEnv("CONCIERGE_VISION_MODEL") || "gpt-4o";
    const openai = createOpenAI({ apiKey: openaiKey });
    return { model: openai(modelName), provider: "openai", modelName };
  }

  const anthropicKey = readConfigEnv("ANTHROPIC_API_KEY");
  if (anthropicKey) {
    const modelName =
      readConfigEnv("CONCIERGE_VISION_MODEL") || "claude-3-7-sonnet-latest";
    const anthropic = createAnthropic({ apiKey: anthropicKey });
    return { model: anthropic(modelName), provider: "anthropic", modelName };
  }

  return null;
}
