import { env, features } from '../../config/env';
import { ApiError } from '../../utils/errors';
import { nowIso } from '../../utils/asyncHandler';
import type { AiUsage } from '@nautilus/shared';

// ==============================================================================
// Gemini multimodal client (REST, server-side only).
// ------------------------------------------------------------------------------
// - Structured JSON output via responseMimeType + responseSchema.
// - Retries with exponential backoff on 429/5xx/network errors.
// - Timeout via AbortController.
// - Token usage captured for cost tracking.
// - When AI_MOCK=true (dev only), deterministic fixtures are returned instead.
// ==============================================================================

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export interface DiagramInput {
  mimeType: string;
  base64: string;
  name?: string;
}

export interface GenerateStructuredOptions<T> {
  systemPrompt: string;
  userPrompt: string;
  diagram?: DiagramInput;
  /** Gemini responseSchema (OpenAPI subset). */
  responseSchema: Record<string, unknown>;
  /** Runtime validation of the parsed JSON. */
  validate: (value: unknown) => T;
  /** Dev-mode fixture factory (used when AI_MOCK=true). */
  mock: () => T;
  maxRetries?: number;
}

export interface AiResult<T> {
  data: T;
  raw: string;
  usage: AiUsage;
}

interface GeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: GeminiPart[]; role?: string };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
}

function buildRequestBody(opts: GenerateStructuredOptions<unknown>): Record<string, unknown> {
  const parts: GeminiPart[] = [];
  if (opts.diagram) {
    parts.push({
      inline_data: { mime_type: opts.diagram.mimeType, data: opts.diagram.base64 },
    });
  }
  parts.push({ text: opts.userPrompt });

  return {
    system_instruction: { parts: [{ text: opts.systemPrompt }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: opts.responseSchema,
      maxOutputTokens: 32_768,
    },
  };
}

function extractText(response: GeminiResponse): string {
  const candidate = response.candidates?.[0];
  if (!candidate) {
    const reason = response.promptFeedback?.blockReason;
    throw ApiError.badGateway(`AI provider returned no candidates${reason ? ` (${reason})` : ''}`);
  }
  const text = (candidate.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!text) throw ApiError.badGateway('AI provider returned an empty response');
  // Tolerate accidental code fences despite JSON mime type.
  return text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/,'').trim();
}

function backoffDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt + Math.random() * 500);
}

export async function generateStructured<T>(
  opts: GenerateStructuredOptions<T>
): Promise<AiResult<T>> {
  if (features.aiMock) {
    // Deterministic development fixture - no network, no API key required.
    const data = opts.mock();
    return {
      data,
      raw: JSON.stringify(data),
      usage: { model: 'mock', totalTokenCount: 0, generatedAt: nowIso() },
    };
  }

  if (!env.GEMINI_API_KEY) {
    throw ApiError.unavailable(
      'AI analysis is not configured. Set GEMINI_API_KEY (or AI_MOCK=true for local development).'
    );
  }

  const maxRetries = opts.maxRetries ?? 3;
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // On a validation failure we feed the schema errors back to the model once.
    let userPrompt = opts.userPrompt;
    if (attempt > 0 && lastError instanceof SchemaValidationError) {
      userPrompt = `${opts.userPrompt}\n\nIMPORTANT: Your previous JSON response failed validation:\n${lastError.message}\nReturn corrected JSON only.`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.GEMINI_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/${env.GEMINI_MODEL}:generateContent`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.GEMINI_API_KEY,
        },
        body: JSON.stringify(buildRequestBody({ ...opts, userPrompt })),
        signal: controller.signal,
      });

      if (!res.ok) {
        const transient = res.status === 429 || res.status >= 500;
        const body = await res.text().catch(() => '');
        lastError = new Error(`Gemini HTTP ${res.status}: ${body.slice(0, 300)}`);
        if (transient && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, backoffDelay(attempt)));
          continue;
        }
        throw ApiError.badGateway(`AI provider error (HTTP ${res.status})`);
      }

      const json = (await res.json()) as GeminiResponse;
      const raw = extractText(json);

      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        lastError = new Error('Response was not valid JSON');
        if (attempt < maxRetries) continue;
        throw ApiError.badGateway('AI provider returned malformed JSON');
      }

      let validated: T;
      try {
        validated = opts.validate(parsed);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        lastError = new SchemaValidationError(message);
        if (attempt < maxRetries) continue;
        throw ApiError.badGateway(`AI response failed schema validation: ${message.slice(0, 500)}`);
      }

      const usage: AiUsage = {
        model: env.GEMINI_MODEL,
        promptTokenCount: json.usageMetadata?.promptTokenCount,
        candidatesTokenCount: json.usageMetadata?.candidatesTokenCount,
        totalTokenCount: json.usageMetadata?.totalTokenCount,
        generatedAt: nowIso(),
      };
      return { data: validated, raw, usage };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      lastError = err;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        lastError = new Error(`Gemini request timed out after ${env.GEMINI_TIMEOUT_MS}ms`);
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, backoffDelay(attempt)));
        continue;
      }
      throw ApiError.badGateway(
        `AI analysis failed: ${lastError instanceof Error ? lastError.message : 'unknown error'}`
      );
    } finally {
      clearTimeout(timer);
    }
  }

  throw ApiError.badGateway('AI analysis failed after multiple attempts');
}

class SchemaValidationError extends Error {}