import { config } from './config.js';
import { ApiError } from './core.js';

export function aiConfigured() {
  return Boolean(config.openai.apiKey);
}

export function requireAiKey() {
  if (!config.openai.apiKey) {
    throw new ApiError(
      503,
      'AI_NOT_CONFIGURED',
      'AI generation is not configured on this deployment. Add OPENAI_API_KEY in Settings → Environment variables to enable real AI generation.',
    );
  }
}

function aiErrorMessage(status, body) {
  const detail = body?.error?.message || '';
  if (status === 401) return 'The configured AI provider rejected its API key (401). Update OPENAI_API_KEY in Settings → Environment variables.';
  if (status === 402 || /insufficient_quota|billing|credit/i.test(detail)) {
    return 'The AI provider account has no remaining credits or billing is not enabled (429/402). Check provider billing to restore generation.';
  }
  if (status === 429) return 'The AI provider is rate limiting requests right now. Please retry in a moment.';
  if (status === 400 && /model/i.test(detail)) return `The configured AI model "${config.openai.model}" was rejected by the provider: ${detail}`;
  return detail ? `AI provider error (${status}): ${detail}` : `AI provider error (${status}).`;
}

async function providerFetch(path, payload, timeoutMs = 60000) {
  requireAiKey();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(`${config.openai.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.openai.apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    clearTimeout(timer);
    if (error?.name === 'AbortError') {
      throw new ApiError(504, 'AI_TIMEOUT', 'The AI provider took too long to respond. Please try again.');
    }
    throw new ApiError(502, 'AI_UNREACHABLE', 'Could not reach the AI provider. Check the deployment network and provider settings.');
  }
  clearTimeout(timer);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new ApiError(response.status === 429 ? 429 : 502, 'AI_PROVIDER_ERROR', aiErrorMessage(response.status, data));
  }
  return data;
}

function extractContent(data) {
  const message = data?.choices?.[0]?.message;
  let content = message?.content;
  if (Array.isArray(content)) {
    content = content.map((part) => (typeof part === 'string' ? part : part?.text || '')).join('');
  }
  return typeof content === 'string' ? content : '';
}

function parseJsonLoose(text) {
  if (!text) return null;
  const cleaned = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Real LLM chat completion. Returns { text, tokensIn, tokensOut, model }.
 */
export async function chatCompletion({ messages, temperature = 0.8, maxTokens = 1600, json = false }) {
  const payload = {
    model: config.openai.model,
    messages,
    temperature,
  };
  if (maxTokens) payload.max_tokens = maxTokens;
  if (json) payload.response_format = { type: 'json_object' };
  const data = await providerFetch('/chat/completions', payload);
  const text = extractContent(data);
  if (!text) throw new ApiError(502, 'AI_EMPTY_RESPONSE', 'The AI provider returned an empty response. Please try again.');
  return {
    text,
    tokensIn: data?.usage?.prompt_tokens || 0,
    tokensOut: data?.usage?.completion_tokens || 0,
    model: data?.model || config.openai.model,
  };
}

/**
 * Real structured JSON completion with one repair retry.
 */
export async function jsonCompletion({ messages, temperature = 0.7, maxTokens = 1600 }) {
  let result = await chatCompletion({ messages, temperature, maxTokens, json: true });
  let parsed = parseJsonLoose(result.text);
  if (!parsed) {
    result = await chatCompletion({
      messages: [
        ...messages,
        { role: 'assistant', content: result.text.slice(0, 2000) },
        { role: 'user', content: 'Return ONLY valid JSON that matches the requested structure. No markdown, no commentary.' },
      ],
      temperature: 0.2,
      maxTokens,
      json: true,
    });
    parsed = parseJsonLoose(result.text);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new ApiError(502, 'AI_INVALID_JSON', 'The AI provider returned an unreadable response. Please regenerate.');
  }
  return { ...result, json: parsed };
}

/**
 * Real image generation. Returns { dataUrl, model, revisedPrompt }.
 */
export async function generateImage({ prompt, size = '1024x1536', quality = config.openai.imageQuality }) {
  const payload = {
    model: config.openai.imageModel,
    prompt,
    n: 1,
    size,
  };
  if (/^gpt-image/i.test(config.openai.imageModel)) {
    payload.quality = quality;
  }
  const data = await providerFetch('/images/generations', payload, 120000);
  const item = data?.data?.[0];
  if (!item) throw new ApiError(502, 'AI_IMAGE_EMPTY', 'The image provider returned no image. Please try again.');
  let dataUrl = '';
  if (item.b64_json) {
    const type = item.output_format === 'jpeg' || item.output_format === 'jpg' ? 'image/jpeg' : 'image/png';
    dataUrl = `data:${type};base64,${item.b64_json}`;
  } else if (item.url) {
    // Fetch and inline the image so results persist independently of provider URLs.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    try {
      const res = await fetch(item.url, { signal: controller.signal });
      if (!res.ok) throw new Error('image download failed');
      const contentType = res.headers.get('content-type') || 'image/png';
      const buffer = Buffer.from(await res.arrayBuffer());
      dataUrl = `data:${contentType};base64,${buffer.toString('base64')}`;
    } catch {
      throw new ApiError(502, 'AI_IMAGE_DOWNLOAD_FAILED', 'Generated image could not be retrieved from the provider.');
    } finally {
      clearTimeout(timer);
    }
  }
  if (!dataUrl) throw new ApiError(502, 'AI_IMAGE_EMPTY', 'The image provider returned no image data.');
  return { dataUrl, model: config.openai.imageModel, revisedPrompt: item.revised_prompt || '' };
}
