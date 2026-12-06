import { afterAll, describe, expect, test } from "bun:test";
import {
  listModels,
  normalizeSettings,
  runAnthropicTurn,
  runOpenAiTurn,
  runProviderTurn,
  type ProviderConfig,
} from "../daemon/src/providers";

const base: ProviderConfig = {
  id: "p1",
  name: "P1",
  protocol: "openai",
  baseUrl: "http://127.0.0.1:1/v1",
  apiKey: "",
  models: ["m"],
  defaultModel: "m",
};

describe("normalizeSettings", () => {
  test("returns an empty list for anything that is not a settings blob", () => {
    expect(normalizeSettings(null)).toEqual({ providers: [] });
    expect(normalizeSettings({ providers: "nope" })).toEqual({ providers: [] });
    expect(normalizeSettings(42)).toEqual({ providers: [] });
  });

  test("drops entries without an id or base url", () => {
    const settings = normalizeSettings({
      providers: [
        { id: "", baseUrl: "http://x" },
        { id: "a", baseUrl: "" },
        { id: "b", baseUrl: "http://x" },
      ],
    });
    expect(settings.providers.map((p) => p.id)).toEqual(["b"]);
  });

  test("de-duplicates ids, keeping the first one", () => {
    const settings = normalizeSettings({
      providers: [
        { id: "dup", baseUrl: "http://one" },
        { id: "dup", baseUrl: "http://two" },
      ],
    });
    expect(settings.providers).toHaveLength(1);
    expect(settings.providers[0].baseUrl).toBe("http://one");
  });

  test("fills defaults and trims the base url", () => {
    const settings = normalizeSettings({
      providers: [{ id: "x", baseUrl: " https://api.example.com/v1// ", apiKey: " sk-1 " }],
    });
    expect(settings.providers[0]).toMatchObject({
      id: "x",
      name: "x",
      protocol: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-1",
      models: ["default"],
      defaultModel: "default",
      hasKey: false,
    });
  });

  test("keeps a valid colour, drops an invalid one, and stringifies headers", () => {
    const settings = normalizeSettings({
      providers: [
        { id: "ok", baseUrl: "http://x", color: "#AABBCC", headers: { "X-Title": 12 } },
        { id: "bad", baseUrl: "http://y", color: "red" },
      ],
    });
    expect(settings.providers[0].color).toBe("#AABBCC");
    expect(settings.providers[0].headers).toEqual({ "X-Title": "12" });
    expect(settings.providers[1].color).toBeUndefined();
  });

  test("only honours the anthropic protocol and a literal hasKey true", () => {
    const settings = normalizeSettings({
      providers: [
        { id: "a", baseUrl: "http://x", protocol: "anthropic", hasKey: true },
        { id: "b", baseUrl: "http://y", protocol: "grpc" },
        { id: "c", baseUrl: "http://z", hasKey: "yes" },
      ],
    });
    expect(settings.providers.map((p) => [p.protocol, p.hasKey])).toEqual([
      ["anthropic", true],
      ["openai", false],
      ["openai", false],
    ]);
  });
});

describe("provider HTTP protocol", () => {
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/openai/models") {
        expect(request.headers.get("authorization")).toBe("Bearer sk-test");
        return Response.json({ data: [{ id: "a" }, { id: " " }, { id: "b" }] });
      }
      if (url.pathname === "/anthropic/v1/models") {
        expect(request.headers.get("x-api-key")).toBe("sk-test");
        expect(request.headers.get("anthropic-version")).toBe("2023-06-01");
        return Response.json({ data: [{ id: "claude-x" }] });
      }
      if (url.pathname === "/openai/chat/completions") {
        const body = await request.json();
        expect(body.stream).toBe(true);
        expect(body.model).toBe("m1");
        const sse = [
          'data: {"model":"m1","choices":[{"delta":{"content":"你"}}]}',
          'data: {"choices":[{"delta":{"content":"好"}}]}',
          'data: {"choices":[{"delta":{}}]}',
          "data: [DONE]",
          "",
        ].join("\n\n");
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }
      if (url.pathname === "/anthropic/v1/messages") {
        const body = await request.json();
        expect(body.max_tokens).toBe(16000);
        const sse = [
          'data: {"type":"message_start","message":{"model":"claude-x"}}',
          'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}',
          'data: {"type":"ping"}',
          "",
        ].join("\n\n");
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      }
      if (url.pathname === "/bad/chat/completions") {
        return new Response("nope", { status: 500 });
      }
      return new Response("not found", { status: 404 });
    },
  });

  const root = "http://127.0.0.1:" + server.port;

  afterAll(() => server.stop(true));

  test("listModels reads the OpenAI model list", async () => {
    const models = await listModels({ ...base, baseUrl: root + "/openai", apiKey: "sk-test" });
    expect(models).toEqual(["a", "b"]);
  });

  test("listModels reads the Anthropic model list", async () => {
    const models = await listModels({
      ...base,
      baseUrl: root + "/anthropic",
      apiKey: "sk-test",
      protocol: "anthropic",
    });
    expect(models).toEqual(["claude-x"]);
  });

  test("runOpenAiTurn streams deltas and reports the model", async () => {
    const chunks: string[] = [];
    const models: string[] = [];
    await runOpenAiTurn(
      { provider: { ...base, baseUrl: root + "/openai" }, model: "m1", prompt: "hi" },
      { onText: (text) => chunks.push(text), onModel: (model) => models.push(model) },
    );
    expect(chunks.join("")).toBe("你好");
    expect(models).toEqual(["m1"]);
  });

  test("runAnthropicTurn streams text deltas", async () => {
    const chunks: string[] = [];
    const models: string[] = [];
    await runProviderTurn(
      {
        provider: { ...base, baseUrl: root + "/anthropic", protocol: "anthropic" },
        model: "claude-x",
        prompt: "hi",
      },
      { onText: (text) => chunks.push(text), onModel: (model) => models.push(model) },
    );
    expect(chunks.join("")).toBe("你好");
    expect(models).toEqual(["claude-x"]);
  });

  test("a non-2xx response becomes a readable error", async () => {
    await expect(
      runOpenAiTurn(
        { provider: { ...base, baseUrl: root + "/bad" }, model: "m", prompt: "hi" },
        { onText: () => {} },
      ),
    ).rejects.toThrow("HTTP 500");
  });
});
