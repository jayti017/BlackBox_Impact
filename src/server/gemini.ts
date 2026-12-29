import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env['GEMINI_API_KEY'],
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export const ALLOWED_MODELS = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
export type AllowedModel = (typeof ALLOWED_MODELS)[number];

export const ALLOWED_THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;
export type ThinkingLevel = (typeof ALLOWED_THINKING_LEVELS)[number];

export function sanitizeModel(model?: string): AllowedModel {
  if (model && (ALLOWED_MODELS as readonly string[]).includes(model)) {
    return model as AllowedModel;
  }
  return 'gemini-helium';
}

export function sanitizeThinkingLevel(level?: string): ThinkingLevel {
  if (level && (ALLOWED_THINKING_LEVELS as readonly string[]).includes(level)) {
    return level as ThinkingLevel;
  }
  return 'low';
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

function getApiErrorMessage(error: unknown): string {
  const err = error as { message?: string; status?: number };
  const msg = err?.message || 'Model request failed.';
  if (msg.includes('API_KEY_INVALID') || err?.status === 400 || err?.status === 403) {
    return 'Gemini API key error. Please check your key in Settings > Secrets.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || err?.status === 429) {
    return 'Rate limit reached for the free-tier Gemini model. Please wait a moment and retry.';
  }
  return msg;
}

export async function generateText(params: {
  model: AllowedModel;
  systemInstruction?: string;
  input: string;
  thinkingLevel?: ThinkingLevel;
}): Promise<{ text: string; durationMs: number; tokensIn: number; tokensOut: number }> {
  const started = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: params.model,
      input: params.input,
      store: false,
      stream: false,
      ...(params.systemInstruction?.trim()
        ? { system_instruction: params.systemInstruction.trim() }
        : {}),
      ...(params.thinkingLevel
        ? { generation_config: { thinking_level: params.thinkingLevel } }
        : {}),
    });

    const text = interaction.output_text?.trim() ?? '';
    const durationMs = Math.max(1, Date.now() - started);
    return {
      text,
      durationMs,
      tokensIn: estimateTokens((params.systemInstruction ?? '') + params.input),
      tokensOut: estimateTokens(text),
    };
  } catch (error) {
    console.error('Gemini generateText error:', error);
    throw new Error(getApiErrorMessage(error), { cause: error });
  }
}

export async function generateJson<T>(params: {
  model: AllowedModel;
  systemInstruction?: string;
  input: string;
  schema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevel;
}): Promise<{ data: T; rawText: string; durationMs: number; tokensIn: number; tokensOut: number }> {
  const started = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: params.model,
      input: params.input,
      store: false,
      stream: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: params.schema,
      },
      ...(params.systemInstruction?.trim()
        ? { system_instruction: params.systemInstruction.trim() }
        : {}),
      ...(params.thinkingLevel
        ? { generation_config: { thinking_level: params.thinkingLevel } }
        : {}),
    });
    const rawText = interaction.output_text?.trim() || '{}';
    const data = JSON.parse(rawText) as T;
    const durationMs = Math.max(1, Date.now() - started);
    return {
      data,
      rawText,
      durationMs,
      tokensIn: estimateTokens((params.systemInstruction ?? '') + params.input),
      tokensOut: estimateTokens(rawText),
    };
  } catch (error) {
    console.error('Gemini generateJson error:', error);
    throw new Error(getApiErrorMessage(error), { cause: error });
  }
}
