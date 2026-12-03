import { agents } from "../data";
import { cn } from "../lib/cn";

export function AgentBadge({
  agentId,
  size = 20,
  className,
}: {
  agentId: string;
  size?: number;
  className?: string;
}) {
  const agent = agents.find((item) => item.id === agentId) ?? agents[0];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[6px] border font-semibold tracking-[-0.02em]",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(8, Math.round(size * 0.38)),
        color: agent.color,
        background: agent.color + "1f",
        borderColor: agent.color + "38",
      }}
      title={agent.name}
    >
      {agent.short}
    </span>
  );
}
