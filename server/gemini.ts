import { maskPii } from "./security.ts";

export type GeminiPart =
  | { text: string }
  | { inline_data: { mime_type: string; data: string } };

export type GenerateJsonParams = {
  model?: string;
  thinking: "low" | "medium";
  parts: GeminiPart[];
  schema: Record<string, unknown>;
  timeoutMs?: number;
};

type GeminiResponse = {
  candidates?: {
    content?: {
      parts?: { text?: string; thought?: boolean }[];
    };
  }[];
  usageMetadata?: {
    totalTokenCount?: number;
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
};

const RETRYABLE_STATUSES = new Set([429, 500, 503]);
const MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTimeoutOrNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === "TimeoutError" || err.name === "AbortError" || err.name === "TypeError";
}

export async function generateJson<T>(params: GenerateJsonParams): Promise<{ data: T; tokens: number }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }

  const model = params.model ?? process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
  const timeoutMs = params.timeoutMs ?? 120_000;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const body = JSON.stringify({
    contents: [{ role: "user", parts: params.parts }],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: params.schema,
      thinkingConfig: { thinkingLevel: params.thinking },
      maxOutputTokens: 32000,
    },
  });

  let lastError: unknown;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await sleep(1000 * 2 ** (attempt - 1));
    }

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errBody = maskPii((await res.text().catch(() => "")).slice(0, 300));
        const err = new Error(`Gemini HTTP ${res.status}: ${errBody}`);
        if (RETRYABLE_STATUSES.has(res.status) && attempt < MAX_ATTEMPTS - 1) {
          lastError = err;
          continue;
        }
        throw err;
      }

      const json = (await res.json()) as GeminiResponse;
      const responseParts = json.candidates?.[0]?.content?.parts ?? [];
      const text = responseParts
        .filter((p) => !p.thought && typeof p.text === "string")
        .map((p) => p.text ?? "")
        .join("")
        .trim();

      if (!text) {
        throw new Error("Gemini returned an empty response");
      }

      const data = JSON.parse(text) as T;
      const usage = json.usageMetadata;
      const tokens =
        usage?.totalTokenCount ??
        (usage?.promptTokenCount ?? 0) + (usage?.candidatesTokenCount ?? 0);

      return { data, tokens };
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS - 1 && isTimeoutOrNetworkError(err)) {
        continue;
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Gemini request failed");
}
