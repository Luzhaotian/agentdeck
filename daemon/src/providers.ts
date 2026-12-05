// Direct API-key backends for people who do not have a coding CLI installed,
// or who want a model the local CLI does not route to. Two wire protocols
// cover essentially every vendor worth listing:
//
//   openai     POST <base>/chat/completions   DeepSeek, Moonshot, GLM, Qwen,
//                                             SiliconFlow, OpenRouter, vLLM,
//                                             Ollama, LM Studio, ...
//   anthropic  POST <base>/v1/messages        Anthropic and compatible gateways
//
// Both stream SSE. The parsers only read the fields that carry assistant text,
// so unknown event types are ignored instead of failing the whole turn.

export type ProviderProtocol = "openai" | "anthropic";

export type ProviderConfig = {
  /** Stable id; the UI addresses it as `provider:<id>` when sending a turn. */
  id: string;
  name: string;
  protocol: ProviderProtocol;
  /** Base URL without the endpoint path, e.g. https://api.deepseek.com/v1 */
  baseUrl: string;
  apiKey: string;
  models: string[];
  defaultModel: string;
  /** Badge colour, "#rrggbb". */
  color?: string;
  /** Extra headers some gateways require (HTTP-Referer, X-Title, ...). */
  headers?: Record<string, string>;
  /**
   * Set when the key lives in the keychain instead of this blob; the key is
   * then absent from the persisted JSON on purpose.
   */
  hasKey?: boolean;
};

export type Settings = { providers: ProviderConfig[] };

export function emptySettings(): Settings {
  return { providers: [] };
}

/** Normalises a settings blob from the window; never trusts its shape. */
export function normalizeSettings(raw: unknown): Settings {
  const value = (raw ?? {}) as { providers?: unknown };
  const list = Array.isArray(value.providers) ? value.providers : [];
  const seen = new Set<string>();
  const providers: ProviderConfig[] = [];
  for (const item of list) {
    const p = (item ?? {}) as Partial<ProviderConfig>;
    const id = String(p.id ?? "").trim();
    const baseUrl = String(p.baseUrl ?? "").trim().replace(/\/+$/, "");
    if (!id || !baseUrl || seen.has(id)) continue;
    seen.add(id);
    const models = (Array.isArray(p.models) ? p.models : [])
      .map((model) => String(model).trim())
      .filter(Boolean);
    providers.push({
      id,
      name: String(p.name ?? id).trim() || id,
      protocol: p.protocol === "anthropic" ? "anthropic" : "openai",
      baseUrl,
      apiKey: String(p.apiKey ?? "").trim(),
      models: models.length ? models : ["default"],
      defaultModel: String(p.defaultModel ?? models[0] ?? "default").trim() || "default",
      color: /^#[0-9a-f]{6}$/i.test(String(p.color ?? "")) ? String(p.color) : undefined,
      hasKey: p.hasKey === true,
      headers:
        p.headers && typeof p.headers === "object"
          ? Object.fromEntries(
              Object.entries(p.headers).map(([key, val]) => [key, String(val)]),
            )
          : undefined,
    });
  }
  return { providers };
}

/** "https://api.x.com/v1" + "chat/completions" -> "https://api.x.com/v1/chat/completions" */
function endpoint(baseUrl: string, path: string) {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

/**
 * Online model discovery, used by the settings dialog to fill the model list
 * instead of making the user type ids from memory. Endpoints that are not
 * implemented (some gateways) just return an empty list and the UI falls back
 * to manual entry.
 */
export async function listModels(provider: ProviderConfig): Promise<string[]> {
  const headers: Record<string, string> = { Accept: "application/json", ...provider.headers };
  let url: string;
  if (provider.protocol === "anthropic") {
    if (provider.apiKey) headers["x-api-key"] = provider.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    url = endpoint(provider.baseUrl, "v1/models");
  } else {
    if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;
    url = endpoint(provider.baseUrl, "models");
  }
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`.trim());
  }
  const payload = (await res.json()) as { data?: Array<{ id?: unknown }> };
  return (payload.data ?? [])
    .map((item) => String(item?.id ?? "").trim())
    .filter(Boolean)
    .slice(0, 500);
}

export type StreamHooks = {
  onText: (text: string) => void;
  /** Model id the server reports, when it reports one. */
  onModel?: (model: string) => void;
};

/** Handles one parsed SSE data payload; returns false on a protocol error. */
type SseHandler = (data: string) => void;

function parseSseStream(hooks: StreamHooks, handle: SseHandler) {
  return async (body: ReadableStream<Uint8Array>) => {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;
    try {
      for (;;) {
        const { value, done: ended } = await reader.read();
        if (ended) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "");
          buffer = buffer.slice(index + 1);
          index = buffer.indexOf("\n");
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
          if (data === "[DONE]") {
            done = true;
            break;
          }
          handle(data);
        }
        if (done) break;
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        /* stream already closed */
      }
    }
    return hooks;
  };
}

export type RunTurnOptions = {
  provider: ProviderConfig;
  model: string;
  /** Composed prompt (transcript + handoffs + current request). */
  prompt: string;
  system?: string;
  signal?: AbortSignal;
};

/**
 * Runs one turn against an OpenAI-compatible endpoint and streams the text
 * back through `onText`. Resolves when the stream ends; throws a readable
 * error for non-2xx responses.
 */
export async function runOpenAiTurn(options: RunTurnOptions, hooks: StreamHooks) {
  const { provider, model, prompt, signal } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    ...provider.headers,
  };
  if (provider.apiKey) headers.Authorization = `Bearer ${provider.apiKey}`;

  const res = await fetch(endpoint(provider.baseUrl, "chat/completions"), {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        ...(options.system ? [{ role: "system", content: options.system }] : []),
        { role: "user", content: prompt },
      ],
    }),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new Error(`${provider.name} 返回 HTTP ${res.status} ${body.slice(0, 300)}`.trim());
  }

  const stream = parseSseStream(hooks, (data) => {
    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event?.model && hooks.onModel) hooks.onModel(String(event.model));
    // Streaming chat chunks; some gateways (and non-streaming errors) put the
    // whole message under `choices[0].message.content`.
    const delta = event?.choices?.[0]?.delta;
    const text = delta?.content ?? event?.choices?.[0]?.message?.content ?? event?.choices?.[0]?.text;
    if (typeof text === "string" && text) hooks.onText(text);
    if (event?.error?.message) throw new Error(String(event.error.message));
  });
  await stream(res.body as ReadableStream<Uint8Array>);
}

/** Same contract as runOpenAiTurn, for the Anthropic Messages wire format. */
export async function runAnthropicTurn(options: RunTurnOptions, hooks: StreamHooks) {
  const { provider, model, prompt, signal } = options;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
    "anthropic-version": "2023-06-01",
    ...provider.headers,
  };
  if (provider.apiKey) headers["x-api-key"] = provider.apiKey;

  const res = await fetch(endpoint(provider.baseUrl, "v1/messages"), {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model,
      max_tokens: 16_000,
      stream: true,
      ...(options.system ? { system: options.system } : {}),
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    throw new Error(`${provider.name} 返回 HTTP ${res.status} ${body.slice(0, 300)}`.trim());
  }

  const stream = parseSseStream(hooks, (data) => {
    let event: any;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    if (event?.type === "message_start" && event.message?.model && hooks.onModel) {
      hooks.onModel(String(event.message.model));
    }
    if (event?.type === "content_block_delta" && event.delta?.type === "text_delta") {
      const text = event.delta.text;
      if (typeof text === "string" && text) hooks.onText(text);
    }
    if (event?.type === "error" && event.error?.message) {
      throw new Error(String(event.error.message));
    }
  });
  await stream(res.body as ReadableStream<Uint8Array>);
}

export async function runProviderTurn(options: RunTurnOptions, hooks: StreamHooks) {
  if (options.provider.protocol === "anthropic") return runAnthropicTurn(options, hooks);
  return runOpenAiTurn(options, hooks);
}