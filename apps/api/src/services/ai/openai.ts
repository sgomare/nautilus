import { env, features } from '../../config/env';
import { ApiError } from '../../utils/errors';
import { nowIso } from '../../utils/asyncHandler';
import type { AiUsage } from '@nautilus/shared';
import type { AiResult, DiagramInput, GenerateStructuredOptions } from './gemini';

// ==============================================================================
// OpenAI-compatible chat-completions client (REST, server-side only).
// ------------------------------------------------------------------------------
// Works with any /v1/chat/completions endpoint: a local LLM server (vLLM,
// Ollama's OpenAI shim, LM Studio, LocalAI, ...) or a hosted OpenAI-compatible
// provider. Selected with AI_PROVIDER=openai + AI_BASE_URL.
//
// - Structured JSON output via response_format json_schema (strict); if the
//   endpoint rejects it (HTTP 400) we fall back to json_object for the rest of
//   the process - zod validation plus the feedback-retry loop keep conformance.
// - Diagrams are sent as image_url data URIs (endpoints with vision support).
// - Reasoning models that return a separate `reasoning_content` field are
//   handled: only `content` is parsed.
// - Retries with exponential backoff on 429/5xx/network errors; timeout via
//   AbortController (AI_TIMEOUT_MS, generous by default for local models).
// - When AI_MOCK=true (dev only), deterministic fixtures are returned instead.
// ==============================================================================

interface OpenAiResponse {
  choices?: {
    message?: { content?: string | null; reasoning_content?: string };
    finish_reason?: string;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/**
 * Convert the Gemini-style response schema (uppercase types, propertyOrdering)
 * into strict JSON Schema for OpenAI-compatible endpoints: lowercase type
 * names, additionalProperties:false on every object, and every property key
 * listed in `required` (strict mode forbids optional properties).
 */
export function toStrictJsonSchema(schema: unknown): unknown {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  // Gemini-style `nullable: true` becomes a JSON Schema type union with null;
  // strict mode forbids unknown keywords like `nullable`.
  const nullable = src.nullable === true;
  for (const [key, value] of Object.entries(src)) {
    if (key === 'propertyOrdering' || key === 'nullable') continue;
    if (key === 'type' && typeof value === 'string') {
      out.type = nullable ? [value.toLowerCase(), 'null'] : value.toLowerCase();
      continue;
    }
    if (key === 'items') {
      out.items = toStrictJsonSchema(value);
      continue;
    }
    if (key === 'properties' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const props: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        props[propName] = toStrictJsonSchema(propSchema);
      }
      out.properties = props;
      continue;
    }
    out[key] = value;
  }
  if (out.type === 'object') {
    out.additionalProperties = false;
    const propertyKeys = Object.keys((out.properties as Record<string, unknown>) ?? {});
    const required = new Set<string>(Array.isArray(out.required) ? (out.required as string[]) : []);
    for (const key of propertyKeys) required.add(key);
    out.required = [...required];
  }
  return out;
}

function baseUrl(): string {
  return env.AI_BASE_URL.replace(/\/+$/, '');
}

// Model id: explicit AI_MODEL wins; otherwise detect once from GET /models.
// A failed detection resets the cache so a transient outage does not poison
// every subsequent request.
let detectedModel: Promise<string> | null = null;

async function resolveModel(signal: AbortSignal): Promise<string> {
  if (env.AI_MODEL) return env.AI_MODEL;
  if (!detectedModel) {
    detectedModel = (async () => {
      const res = await fetch(`${baseUrl()}/models`, { signal });
      if (!res.ok) {
        throw ApiError.badGateway(`AI endpoint /models returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as { data?: { id?: string }[] };
      const id = json.data?.[0]?.id;
      if (!id) throw ApiError.badGateway('AI endpoint returned no models');
      return id;
    })().catch((err: unknown) => {
      detectedModel = null;
      throw err;
    });
  }
  return detectedModel;
}

function backoffDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** attempt + Math.random() * 500);
}

// Set once an endpoint rejects json_schema; subsequent requests use json_object.
let strictSchemaUnsupported = false;

function buildMessages(opts: GenerateStructuredOptions<unknown>, userPrompt: string): unknown[] {
  const userContent = opts.diagram
    ? [
        { type: 'text', text: userPrompt },
        {
          type: 'image_url',
          image_url: { url: `data:${opts.diagram.mimeType};base64,${opts.diagram.base64}` },
        },
      ]
    : userPrompt;
  return [
    { role: 'system', content: opts.systemPrompt },
    { role: 'user', content: userContent },
  ];
}

class SchemaValidationError extends Error {}

export async function generateStructured<T>(
  opts: GenerateStructuredOptions<T>
): Promise<AiResult<T>> {
  if (features.aiMock) {
    // Deterministic development fixture - no network, no endpoint required.
    const data = opts.mock();
    return {
      data,
      raw: JSON.stringify(data),
      usage: { model: 'mock', totalTokenCount: 0, generatedAt: nowIso() },
    };
  }

  if (!env.AI_BASE_URL) {
    throw ApiError.unavailable(
      'AI analysis is not configured. Set AI_PROVIDER=openai with AI_BASE_URL (or GEMINI_API_KEY, or AI_MOCK=true for local development).'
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
    const timer = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
    try {
      const model = await resolveModel(controller.signal);
      const useJsonSchema = !strictSchemaUnsupported;
      const body = {
        model,
        messages: buildMessages(opts, userPrompt),
        temperature: 0.2,
        max_tokens: 32_768,
        response_format: useJsonSchema
          ? {
              type: 'json_schema',
              json_schema: {
                name: 'nautilus_ai_output',
                strict: true,
                schema: toStrictJsonSchema(opts.responseSchema),
              },
            }
          : { type: 'json_object' },
      };

      const res = await fetch(`${baseUrl()}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.AI_API_KEY ? { Authorization: `Bearer ${env.AI_API_KEY}` } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        if (res.status === 400 && useJsonSchema) {
          // The endpoint does not accept json_schema - degrade to json_object
          // and retry immediately (the prompt + zod feedback loop keep output
          // conformant).
          // eslint-disable-next-line no-console
          console.warn('[ai] Endpoint rejected json_schema (HTTP 400); falling back to json_object.');
          strictSchemaUnsupported = true;
          lastError = new Error(`Endpoint rejected json_schema: ${bodyText.slice(0, 300)}`);
          if (attempt < maxRetries) continue;
        }
        const transient = res.status === 429 || res.status >= 500;
        lastError = new Error(`AI endpoint HTTP ${res.status}: ${bodyText.slice(0, 300)}`);
        if (transient && attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, backoffDelay(attempt)));
          continue;
        }
        throw ApiError.badGateway(`AI provider error (HTTP ${res.status})`);
      }

      const json = (await res.json()) as OpenAiResponse;
      const choice = json.choices?.[0];
      if (!choice?.message?.content) {
        throw ApiError.badGateway(
          choice?.finish_reason === 'length'
            ? 'AI response was truncated (max tokens reached)'
            : 'AI provider returned an empty response'
        );
      }
      const raw = choice.message.content
        .trim()
        // Tolerate accidental code fences despite JSON response format.
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '')
        .trim();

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
        model,
        promptTokenCount: json.usage?.prompt_tokens,
        candidatesTokenCount: json.usage?.completion_tokens,
        totalTokenCount: json.usage?.total_tokens,
        generatedAt: nowIso(),
      };
      return { data: validated, raw, usage };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      lastError = err;
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort) {
        lastError = new Error(`AI request timed out after ${env.AI_TIMEOUT_MS}ms`);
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