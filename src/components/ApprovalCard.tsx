import { ShieldAlert } from "lucide-react";

import type { PermissionRequest } from "../lib/daemon";

type Props = {
  requests: PermissionRequest[];
  onAnswer: (id: number, optionId: string | null) => void;
};

/**
 * ACP agents can stop mid-turn and ask. Until now the answer was a global
 * switch; this card is the per-request decision, and the turn stays parked
 * until one of these buttons is pressed.
 */
export function ApprovalCard({ requests, onAnswer }: Props) {
  if (requests.length === 0) return null;

  return (
    <div className="mx-7 mb-2 space-y-2">
      {requests.map((request) => {
        const allow = request.options.filter((option) => option.kind.startsWith("allow"));
        const refuse = request.options.filter((option) => !option.kind.startsWith("allow"));
        return (
          <div
            key={request.id}
            className="rounded-[12px] border border-[#e6c07b]/25 bg-[#e6c07b]/[0.06] px-3.5 py-2.5 backdrop-blur"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert size={13} className="shrink-0 text-[#e6c07b]" />
              <span className="text-[11.5px] font-medium text-[#f0d49b]">{request.title}</span>
              {request.kind && (
                <span className="rounded-[5px] border border-white/10 px-1.5 py-[1px] text-[9px] text-white/40">
                  {request.kind}
                </span>
              )}
              <span className="ml-auto text-[9.5px] text-white/35">这一轮等你决定</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {allow.map((option) => (
                <button
                  key={option.optionId}
                  type="button"
                  onClick={() => onAnswer(request.id, option.optionId)}
                  className="rounded-[7px] bg-[#7fd4c1] px-2.5 py-1 text-[10.5px] font-medium text-[#10261f] transition hover:bg-[#93e2d0]"
                >
                  {option.name}
                </button>
              ))}
              {refuse.map((option) => (
                <button
                  key={option.optionId}
                  type="button"
                  onClick={() => onAnswer(request.id, option.optionId)}
                  className="rounded-[7px] border border-white/[0.12] px-2.5 py-1 text-[10.5px] text-white/65 transition hover:border-white/25 hover:text-white/85"
                >
                  {option.name}
                </button>
              ))}
              {refuse.length === 0 && (
                <button
                  type="button"
                  onClick={() => onAnswer(request.id, null)}
                  className="rounded-[7px] border border-white/[0.12] px-2.5 py-1 text-[10.5px] text-white/65 transition hover:border-white/25 hover:text-white/85"
                >
                  拒绝
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
