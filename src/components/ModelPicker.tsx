import { Check, ChevronDown, Settings2 } from "lucide-react";
import { useState } from "react";
import { agents } from "../data";
import { cn } from "../lib/cn";
import { AgentBadge } from "./AgentBadge";

type Props = {
  agentId: string;
  model: string;
  onChange: (agentId: string, model: string) => void;
  className?: string;
};

export function ModelPicker({ agentId, model, onChange, className }: Props) {
  const [open, setOpen] = useState(false);
  const current = agents.find((item) => item.id === agentId) ?? agents[0];

  return (
    <div className={cn("relative no-drag", className)}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="group flex h-8 items-center gap-2 rounded-[10px] border border-white/[0.08] bg-white/[0.055] pl-1.5 pr-2.5 text-[12px] text-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-white/[0.14] hover:bg-white/[0.085]"
      >
        <AgentBadge agentId={agentId} size={20} />
        <span className="max-w-[150px] truncate font-medium tracking-[-0.01em]">{model}</span>
        <span className="hidden text-[10px] text-white/30 sm:inline">{current.name}</span>
        <ChevronDown
          size={13}
          className={cn("text-white/35 transition", open && "rotate-180")}
        />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="关闭模型选择"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[302px] overflow-hidden rounded-[16px] glass p-1.5">
            <div className="flex items-center justify-between px-2 pb-1.5 pt-1">
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-white/35">
                执行器与模型
              </span>
              <span className="text-[10px] text-white/25">下一轮生效</span>
            </div>
            <div className="max-h-[380px] overflow-y-auto pr-0.5">
              {agents.map((agent) => (
                <div key={agent.id} className="mb-1">
                  <div className="flex items-center gap-1.5 px-2 py-1">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: agent.color }}
                    />
                    <span className="text-[10.5px] font-medium tracking-[0.02em] text-white/40">
                      {agent.name}
                    </span>
                  </div>
                  {agent.models.map((item) => {
                    const selected = agent.id === agentId && item === model;
                    return (
                      <button
                        key={agent.id + item}
                        type="button"
                        onClick={() => {
                          onChange(agent.id, item);
                          setOpen(false);
                        }}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-[9px] px-2 py-[7px] text-left text-[12px] transition",
                          selected
                            ? "bg-white/[0.09] text-white"
                            : "text-white/65 hover:bg-white/[0.05] hover:text-white/90",
                        )}
                      >
                        <span className="flex-1 truncate">{item}</span>
                        {selected && <Check size={13} className="text-[#9db4ff]" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-1 border-t border-white/[0.07] pt-1">
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-[9px] px-2 py-2 text-[11.5px] text-white/45 transition hover:bg-white/[0.05] hover:text-white/75"
              >
                <Settings2 size={13} />
                管理提供商与 API Key…
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
