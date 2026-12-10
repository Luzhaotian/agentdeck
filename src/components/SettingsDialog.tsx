import { Check, Eye, EyeOff, KeyRound, Plus, RefreshCw, Trash2, X, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { cn } from "../lib/cn";
import type { ProviderConfig, ProviderProtocol } from "../lib/daemon";
import { AgentBadge } from "./AgentBadge";

type Preset = {
  key: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  models: string[];
  color: string;
  /** Shown in the picker under the name. */
  note: string;
};

/**
 * One-click presets for the vendors people actually use, split by protocol.
 * The list is not exhaustive on purpose: 「自定义」 takes any OpenAI- or
 * Anthropic-compatible base URL, which covers everything else (and any
 * local server such as Ollama or vLLM).
 */
const PRESETS: Preset[] = [
  {
    key: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    color: "#8fa8ff",
    note: "国内 · OpenAI 兼容",
  },
  {
    key: "moonshot",
    name: "Moonshot Kimi",
    protocol: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k2-0905-preview", "moonshot-v1-128k"],
    color: "#c4a7ff",
    note: "国内 · OpenAI 兼容",
  },
  {
    key: "zhipu",
    name: "智谱 GLM",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4.6", "glm-4.5-air"],
    color: "#7fd4c1",
    note: "国内 · OpenAI 兼容",
  },
  {
    key: "qwen",
    name: "通义千问",
    protocol: "openai",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen3-max", "qwen3-coder-plus"],
    color: "#9db4ff",
    note: "国内 · OpenAI 兼容",
  },
  {
    key: "siliconflow",
    name: "SiliconFlow",
    protocol: "openai",
    baseUrl: "https://api.siliconflow.cn/v1",
    models: ["deepseek-ai/DeepSeek-V3.2"],
    color: "#b48cff",
    note: "国内 · 聚合平台",
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    models: ["anthropic/claude-sonnet-5", "openai/gpt-5"],
    color: "#f2b8b5",
    note: "海外 · 聚合平台",
  },
  {
    key: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-5", "gpt-5-mini"],
    color: "#7fd4c1",
    note: "海外",
  },
  {
    key: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    models: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"],
    color: "#d9a066",
    note: "海外 · Messages API",
  },
  {
    key: "ollama",
    name: "Ollama",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: ["qwen3-coder", "deepseek-coder-v2"],
    color: "#e6c07b",
    note: "本地 · 无需 Key",
  },
];

let seq = 0;

function newProvider(preset?: Preset): ProviderConfig {
  seq += 1;
  const stamp = Date.now().toString(36).slice(-4) + seq;
  if (!preset) {
    return {
      id: `p${stamp}`,
      name: "自定义供应商",
      protocol: "openai",
      baseUrl: "",
      apiKey: "",
      models: [],
      defaultModel: "",
      color: "#8fa8ff",
    };
  }
  return {
    id: `p${stamp}`,
    name: preset.name,
    protocol: preset.protocol,
    baseUrl: preset.baseUrl,
    apiKey: "",
    models: preset.models,
    defaultModel: preset.models[0] ?? "",
    color: preset.color,
  };
}

type Props = {
  open: boolean;
  providers: ProviderConfig[];
  /** Models discovered online, keyed by provider id. */
  discovered: Record<string, string[]>;
  busy: Record<string, boolean>;
  onClose: () => void;
  onSave: (providers: ProviderConfig[]) => void;
  onDiscover: (provider: ProviderConfig) => void;
};

export function SettingsDialog({
  open,
  providers,
  discovered,
  busy,
  onClose,
  onSave,
  onDiscover,
}: Props) {
  const [draft, setDraft] = useState<ProviderConfig[]>(providers);
  const [activeId, setActiveId] = useState<string>(providers[0]?.id ?? "");
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  const [modelInput, setModelInput] = useState("");

  useEffect(() => {
    if (!open) return;
    setDraft(providers);
    setActiveId(providers[0]?.id ?? "");
    setModelInput("");
  }, [open, providers]);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) onSave(draft);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose, onSave, draft]);

  const active = useMemo(
    () => draft.find((item) => item.id === activeId) ?? draft[0],
    [draft, activeId],
  );

  if (!open) return null;

  const patch = (id: string, next: Partial<ProviderConfig>) =>
    setDraft((prev) => prev.map((item) => (item.id === id ? { ...item, ...next } : item)));

  const add = (preset?: Preset) => {
    const provider = newProvider(preset);
    setDraft((prev) => [...prev, provider]);
    setActiveId(provider.id);
  };

  const remove = (id: string) => {
    setDraft((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (id === activeId) setActiveId(next[0]?.id ?? "");
      return next;
    });
  };

  const modelsFor = (provider: ProviderConfig) => {
    const merged = [...provider.models];
    for (const model of discovered[provider.id] ?? []) {
      if (!merged.includes(model)) merged.push(model);
    }
    return merged;
  };

  const addModel = () => {
    if (!active) return;
    const model = modelInput.trim();
    if (!model || active.models.includes(model)) {
      setModelInput("");
      return;
    }
    patch(active.id, {
      models: [...active.models, model],
      defaultModel: active.defaultModel || model,
    });
    setModelInput("");
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-6">
      <button
        type="button"
        aria-label="关闭"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/60 backdrop-blur-[6px]"
      />
      <div className="glass relative flex h-[min(640px,84vh)] w-full max-w-[880px] overflow-hidden rounded-[20px] shadow-[0_32px_90px_rgba(0,0,0,0.6)]">
        {/* Provider list */}
        <div className="flex w-[228px] shrink-0 flex-col border-r border-white/[0.07] bg-black/10">
          <div className="flex items-center gap-2 px-4 pb-2 pt-4">
            <KeyRound size={14} className="text-[#8fa8ff]" />
            <span className="text-[12px] font-semibold text-white/85">API Key 供应商</span>
          </div>
          <p className="px-4 pb-2 text-[9.5px] leading-relaxed text-white/30">
            不安装 CLI 也能用：在这里填 Key，直接调用厂商 API。
          </p>
          <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2">
            {draft.map((provider) => (
              <div
                key={provider.id}
                className={cn(
                  "flex w-full items-center gap-1 rounded-[9px] transition",
                  provider.id === activeId ? "bg-white/[0.09]" : "hover:bg-white/[0.05]",
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(provider.id)}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left transition",
                    provider.id === activeId ? "text-white/90" : "text-white/55",
                  )}
                >
                  <AgentBadge
                    agentId={`provider:${provider.id}`}
                    catalog={[
                      {
                        id: `provider:${provider.id}`,
                        name: provider.name,
                        short: (
                          provider.name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2) || "API"
                        ).toUpperCase(),
                        color: provider.color || "#8fa8ff",
                        kind: "api",
                        tagline: "",
                        models: provider.models,
                        defaultModel: provider.defaultModel,
                      },
                    ]}
                    size={18}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-medium">
                      {provider.name || "未命名"}
                    </span>
                    <span className="block truncate text-[8.5px] text-white/25">
                      {provider.protocol === "anthropic" ? "Anthropic 协议" : "OpenAI 兼容"}
                      {provider.apiKey || provider.hasKey ? " · 已有 Key" : " · 无 Key"}
                    </span>
                  </span>
                </button>
                {/* A real button, not a span nested in the row button: WebKit
                    does not hit-test interactive children inside a <button>,
                    so the old markup made 删除 silently unclickable. */}
                <button
                  type="button"
                  title="删除"
                  aria-label={`删除 ${provider.name || "供应商"}`}
                  onClick={() => remove(provider.id)}
                  className="mr-1 shrink-0 rounded p-1 text-white/20 transition hover:bg-white/10 hover:text-[#f2a0a0]"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))}
            {draft.length === 0 && (
              <div className="rounded-[9px] border border-white/[0.06] px-2.5 py-3 text-[9.5px] leading-relaxed text-white/25">
                还没有供应商。用下面的一键预设或「自定义」添加一个。
              </div>
            )}
          </div>

          <div className="max-h-[220px] shrink-0 overflow-y-auto border-t border-white/[0.06] p-2">
            <div className="px-1.5 pb-1 text-[8.5px] uppercase tracking-[0.12em] text-white/25">
              一键添加
            </div>
            <div className="flex flex-wrap gap-1">
              {PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  title={preset.note}
                  onClick={() => add(preset)}
                  className="rounded-[6px] border border-white/[0.07] bg-white/[0.03] px-1.5 py-1 text-[9.5px] text-white/50 transition hover:border-white/20 hover:text-white/80"
                >
                  {preset.name}
                </button>
              ))}
              <button
                type="button"
                onClick={() => add()}
                className="flex items-center gap-1 rounded-[6px] border border-[#8fa8ff]/30 bg-[#8fa8ff]/10 px-1.5 py-1 text-[9.5px] text-[#a3b7ff] transition hover:bg-[#8fa8ff]/18"
              >
                <Plus size={9} /> 自定义
              </button>
            </div>
          </div>
        </div>

        {/* Editor */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start gap-3 border-b border-white/[0.07] px-5 py-4">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-semibold text-white/90">设置</div>
              <p className="mt-0.5 text-[10.5px] leading-relaxed text-white/35">
                Key 存进系统钥匙串（macOS 是登录钥匙串，service{" "}
                <span className="font-mono text-white/45">AgentDeck</span>）， 其他平台退回{" "}
                <span className="font-mono text-white/45">agentdeck.db</span> 的 settings
                表；两者都不会随会话快照导出。 只监听 127.0.0.1 的 agentd 负责转发请求。
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-7 w-7 items-center justify-center rounded-md text-white/30 transition hover:bg-white/[0.07] hover:text-white/70"
            >
              <X size={14} />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {!active ? (
              <div className="flex h-full items-center justify-center text-[11px] text-white/30">
                在左侧添加一个供应商开始配置
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="名称">
                    <input
                      value={active.name}
                      onChange={(event) => patch(active.id, { name: event.target.value })}
                      placeholder="例如 DeepSeek"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="协议">
                    <div className="flex gap-1">
                      {(["openai", "anthropic"] as ProviderProtocol[]).map((protocol) => (
                        <button
                          key={protocol}
                          type="button"
                          onClick={() => patch(active.id, { protocol })}
                          className={cn(
                            "flex-1 rounded-[8px] border px-2 py-2 text-[10.5px] transition",
                            active.protocol === protocol
                              ? "border-[#8fa8ff]/45 bg-[#8fa8ff]/12 text-white/90"
                              : "border-white/[0.08] bg-white/[0.03] text-white/45 hover:bg-white/[0.06]",
                          )}
                        >
                          {protocol === "openai" ? "OpenAI 兼容" : "Anthropic Messages"}
                        </button>
                      ))}
                    </div>
                  </Field>
                </div>

                <Field
                  label="Base URL"
                  hint={
                    active.protocol === "anthropic"
                      ? "只填到域名；请求会发往 <base>/v1/messages"
                      : "只填到版本号；请求会发往 <base>/chat/completions"
                  }
                >
                  <input
                    value={active.baseUrl}
                    onChange={(event) => patch(active.id, { baseUrl: event.target.value })}
                    placeholder={
                      active.protocol === "anthropic"
                        ? "https://api.anthropic.com"
                        : "https://api.deepseek.com/v1"
                    }
                    spellCheck={false}
                    className={cn(inputClass, "font-mono text-[10.5px]")}
                  />
                </Field>

                <Field label="API Key" hint="本地模型（Ollama 等）可以留空">
                  <div className="flex gap-1.5">
                    <input
                      type={reveal[active.id] ? "text" : "password"}
                      value={active.apiKey}
                      onChange={(event) => patch(active.id, { apiKey: event.target.value })}
                      placeholder="sk-…"
                      spellCheck={false}
                      autoComplete="off"
                      className={cn(inputClass, "font-mono text-[10.5px]")}
                    />
                    <button
                      type="button"
                      title={reveal[active.id] ? "隐藏" : "显示"}
                      onClick={() =>
                        setReveal((prev) => ({ ...prev, [active.id]: !prev[active.id] }))
                      }
                      className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[8px] border border-white/[0.08] text-white/40 transition hover:bg-white/[0.06] hover:text-white/75"
                    >
                      {reveal[active.id] ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                    <button
                      type="button"
                      title="从供应商 API 拉取模型列表"
                      disabled={busy[active.id]}
                      onClick={() => onDiscover(active)}
                      className="flex h-[34px] shrink-0 items-center gap-1 rounded-[8px] border border-[#8fa8ff]/30 bg-[#8fa8ff]/10 px-2 text-[10px] text-[#a3b7ff] transition hover:bg-[#8fa8ff]/18 disabled:opacity-50"
                    >
                      <RefreshCw
                        size={11}
                        className={busy[active.id] ? "animate-spin" : undefined}
                      />
                      拉取模型
                    </button>
                  </div>
                </Field>

                <Field
                  label="模型"
                  hint="点击设为默认；也可以在下面手动填任意模型 id（或自定义模型的部署名）"
                >
                  <div className="flex flex-wrap gap-1">
                    {modelsFor(active).map((model) => {
                      const selected = active.defaultModel === model;
                      return (
                        <button
                          key={model}
                          type="button"
                          onClick={() => patch(active.id, { defaultModel: model })}
                          className={cn(
                            "flex items-center gap-1 rounded-[7px] border px-1.5 py-1 text-[10px] transition",
                            selected
                              ? "border-[#8fa8ff]/45 bg-[#8fa8ff]/12 text-white/90"
                              : "border-white/[0.07] bg-white/[0.03] text-white/50 hover:bg-white/[0.06]",
                          )}
                        >
                          {selected && <Check size={9} className="text-[#a3b7ff]" />}
                          <span className="font-mono">{model}</span>
                          {!active.models.includes(model) && (
                            <span className="text-[8px] text-[#7fd4c1]">线上</span>
                          )}
                        </button>
                      );
                    })}
                    {modelsFor(active).length === 0 && (
                      <span className="text-[9.5px] text-white/25">还没有模型，手动添加一个</span>
                    )}
                  </div>
                  <div className="mt-2 flex gap-1.5">
                    <input
                      value={modelInput}
                      onChange={(event) => setModelInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addModel();
                        }
                      }}
                      placeholder="手动添加模型 id，回车加入"
                      spellCheck={false}
                      className={cn(inputClass, "font-mono text-[10.5px]")}
                    />
                    <button
                      type="button"
                      onClick={addModel}
                      className="flex h-[34px] shrink-0 items-center gap-1 rounded-[8px] border border-white/[0.08] px-2.5 text-[10px] text-white/55 transition hover:bg-white/[0.06] hover:text-white/85"
                    >
                      <Plus size={11} /> 加入
                    </button>
                  </div>
                  {discovered[active.id]?.length > 0 && (
                    <div className="mt-2 max-h-[132px] overflow-y-auto rounded-[8px] border border-white/[0.06] p-1">
                      <div className="px-1 pb-1 text-[8.5px] uppercase tracking-[0.1em] text-white/22">
                        线上可用 · {discovered[active.id].length}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {discovered[active.id].map((model) => (
                          <button
                            key={model}
                            type="button"
                            onClick={() =>
                              patch(active.id, {
                                models: active.models.includes(model)
                                  ? active.models
                                  : [...active.models, model],
                                defaultModel: active.defaultModel || model,
                              })
                            }
                            className="rounded-[5px] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-white/40 transition hover:bg-white/[0.08] hover:text-white/75"
                          >
                            + {model}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </Field>

                <div className="flex items-center gap-2 rounded-[9px] border border-white/[0.055] bg-black/15 px-3 py-2">
                  <Zap size={12} className="shrink-0 text-[#e6c07b]" />
                  <span className="text-[9.5px] leading-relaxed text-white/30">
                    API
                    模式只做对话，不会读写本机文件、不会跑命令，也没有审批卡片；需要改代码时请用侧栏里的
                    CLI 执行器。
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-white/[0.07] px-5 py-3.5">
            <span className="text-[9.5px] text-white/25">保存后侧栏会多出对应分组 · ⌘↵ 保存</span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[9px] border border-white/[0.08] px-3 py-1.5 text-[11px] text-white/45 transition hover:bg-white/[0.05]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => onSave(draft)}
                className="rounded-[9px] bg-[#8fa8ff] px-3.5 py-1.5 text-[11px] font-medium text-[#101322] transition hover:bg-[#a3b7ff]"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-[8px] border border-white/[0.08] bg-black/20 px-2.5 py-[7px] text-[11px] text-white/85 outline-none transition placeholder:text-white/22 focus:border-[#8fa8ff]/45";

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2">
        <span className="text-[9.5px] uppercase tracking-[0.1em] text-white/30">{label}</span>
        {hint && <span className="truncate text-[9px] text-white/20">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
