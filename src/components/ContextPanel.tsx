import {
  ArrowUpRight,
  Check,
  ChevronDown,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  ListChecks,
  Loader2,
  X,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../lib/cn";

type Tab = "context" | "changes" | "plan";

const tabs: { id: Tab; label: string }[] = [
  { id: "context", label: "上下文" },
  { id: "changes", label: "变更" },
  { id: "plan", label: "计划" },
];

const tree = [
  {
    name: "src",
    open: true,
    children: [
      { name: "components", kind: "folder" as const },
      {
        name: "hooks",
        kind: "folder" as const,
        open: true,
        children: [{ name: "useAuthRedirect.ts", kind: "file" as const, status: "A" }],
      },
      {
        name: "pages",
        kind: "folder" as const,
        open: true,
        children: [
          { name: "login.tsx", kind: "file" as const, status: "M" },
          { name: "signup.tsx", kind: "file" as const, status: "M" },
        ],
      },
    ],
  },
  { name: "tests", kind: "folder" as const },
  { name: "playwright.config.ts", kind: "file" as const },
];

const changes = [
  { file: "src/hooks/useAuthRedirect.ts", status: "A", add: 64, del: 0 },
  { file: "src/pages/login.tsx", status: "M", add: 3, del: 18 },
  { file: "src/pages/signup.tsx", status: "M", add: 2, del: 16 },
  { file: "src/pages/oauth/callback.tsx", status: "M", add: 1, del: 7 },
  { file: "tests/auth-redirect.test.ts", status: "A", add: 42, del: 0 },
];

export function ContextPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("context");
  if (!open) return null;

  return (
    <aside className="relative z-20 flex h-full w-[292px] shrink-0 flex-col border-l border-white/[0.055] sidebar-glass">
      <div className="flex h-[52px] shrink-0 items-center gap-1 border-b border-white/[0.045] px-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              "rounded-[7px] px-2.5 py-1 text-[10.5px] font-medium transition",
              tab === item.id
                ? "bg-white/[0.08] text-white/80"
                : "text-white/32 hover:bg-white/[0.045] hover:text-white/60",
            )}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          onClick={onClose}
          className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-white/25 transition hover:bg-white/[0.06] hover:text-white/60"
        >
          <X size={13} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {tab === "context" && <ContextTab />}
        {tab === "changes" && <ChangesTab />}
        {tab === "plan" && <PlanTab />}
      </div>
    </aside>
  );
}

function ContextTab() {
  return (
    <div className="space-y-3">
      <div className="glass-card rounded-[11px] p-2.5">
        <div className="flex items-center gap-1.5 text-[10px] text-white/38">
          <GitBranch size={11} className="text-[#9db4ff]" />
          工作区
        </div>
        <div className="mt-1.5 font-mono text-[10.5px] text-white/62">~/Draft/Github/agentdeck</div>
        <div className="mt-1 flex items-center gap-1.5 text-[9.5px] text-white/25">
          <span className="rounded bg-white/[0.05] px-1">main</span>
          <span>2 commits ahead</span>
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[9px] text-white/25">
          <span>上下文窗口</span>
          <span className="text-white/45">38.2k / 200k</span>
        </div>
        <div className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full w-[19%] rounded-full bg-[#9db4ff]" />
        </div>
      </div>

      <div className="flex items-center justify-between px-1 text-[9.5px] uppercase tracking-[0.12em] text-white/25">
        <span>已引用文件</span>
        <span>3</span>
      </div>
      <div className="space-y-[2px]">
        <TreeRow name="useAuthRedirect.ts" depth={0} status="A" icon="file" />
        <TreeRow name="login.tsx" depth={0} status="M" icon="file" />
        <TreeRow name="auth-redirect.test.ts" depth={0} status="A" icon="file" />
      </div>

      <div className="mt-4 flex items-center justify-between px-1 text-[9.5px] uppercase tracking-[0.12em] text-white/25">
        <span>项目文件</span>
        <span>12</span>
      </div>
      <div className="space-y-[2px]">
        <div className="flex items-center gap-1.5 rounded px-1 py-1 text-[10.5px] text-white/40">
          <ChevronDown size={11} />
          <Folder size={11} className="text-white/30" />
          <span>src</span>
        </div>
        <div className="pl-5">
          <div className="flex items-center gap-1.5 rounded px-1 py-1 text-[10.5px] text-white/32">
            <ChevronDown size={11} />
            <Folder size={11} className="text-white/25" />
            <span>hooks</span>
          </div>
        </div>
        <div className="pl-10">
          <TreeRow name="useAuthRedirect.ts" depth={0} status="A" icon="file" />
        </div>
        <div className="pl-5">
          <div className="flex items-center gap-1.5 rounded px-1 py-1 text-[10.5px] text-white/32">
            <ChevronDown size={11} />
            <Folder size={11} className="text-white/25" />
            <span>pages</span>
          </div>
        </div>
        <div className="pl-10">
          <TreeRow name="login.tsx" depth={0} status="M" icon="file" />
          <TreeRow name="signup.tsx" depth={0} status="M" icon="file" />
          <TreeRow name="oauth" depth={0} status="" icon="folder" />
        </div>
      </div>
    </div>
  );
}

function TreeRow({
  name,
  status,
  icon,
}: {
  name: string;
  depth: number;
  status: string;
  icon: "file" | "folder";
}) {
  return (
    <div className="flex items-center gap-1.5 rounded px-1 py-[5px] text-[10.5px] text-white/45 transition hover:bg-white/[0.035]">
      {icon === "folder" ? (
        <Folder size={11} className="text-white/25" />
      ) : (
        <FileCode2 size={11} className="text-white/28" />
      )}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {status && (
        <span
          className={cn(
            "text-[8.5px] font-semibold",
            status === "A" ? "text-[#7fd4c1]" : "text-[#e8c48a]",
          )}
        >
          {status}
        </span>
      )}
    </div>
  );
}

function ChangesTab() {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-[9.5px] text-white/30">
        <span>未提交变更</span>
        <span>5 files</span>
      </div>
      {changes.map((change) => (
        <div
          key={change.file}
          className="glass-card rounded-[9px] px-2 py-[7px] transition hover:bg-white/[0.06]"
        >
          <div className="flex items-center gap-1.5">
            <FileCode2 size={11} className="shrink-0 text-white/28" />
            <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-white/55">
              {change.file}
            </span>
            <span
              className={cn(
                "text-[8.5px] font-semibold",
                change.status === "A" ? "text-[#7fd4c1]" : "text-[#e8c48a]",
              )}
            >
              {change.status}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 pl-[17px] text-[9px]">
            <span className="text-[#7fd4c1]">+{change.add}</span>
            <span className="text-[#f2a0a0]">−{change.del}</span>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-[9px] border border-white/[0.07] bg-white/[0.035] py-2 text-[10.5px] text-white/45 transition hover:bg-white/[0.06] hover:text-white/70"
      >
        查看完整 diff
        <ArrowUpRight size={11} />
      </button>
      <div className="mt-3 rounded-[9px] border border-[#8fa8ff]/15 bg-[#8fa8ff]/[0.06] px-2.5 py-2 text-[9.5px] leading-relaxed text-[#b9c8ff]/70">
        这个 worktree 由 AgentDeck 创建，切换执行器不会丢弃未提交变更。
      </div>
    </div>
  );
}

function PlanTab() {
  const items = [
    { text: "扫描 login / signup / oauth 回调的 redirect 逻辑", done: true },
    { text: "设计 useAuthRedirect 的入参与兜底规则", done: true },
    { text: "迁移三处调用并删除重复代码", done: false, active: true },
    { text: "补 Vitest 单测覆盖 open redirect 场景", done: false },
    { text: "补 Playwright OAuth 回跳用例", done: false },
  ];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 px-1 text-[10px] text-white/40">
        <ListChecks size={12} className="text-[#b48cff]" />
        当前执行计划
        <span className="ml-auto text-[9px] text-white/25">2 / 5</span>
      </div>
      {items.map((item) => (
        <div key={item.text} className="flex items-start gap-2 px-1 py-[5px]">
          {item.done ? (
            <span className="mt-[2px] flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full bg-[#7fd4c1]/15 text-[#7fd4c1]">
              <Check size={9} strokeWidth={3} />
            </span>
          ) : item.active ? (
            <Loader2 size={14} className="mt-[1px] shrink-0 animate-spin text-[#9db4ff]" />
          ) : (
            <span className="mt-[4px] ml-[3px] h-[7px] w-[7px] shrink-0 rounded-full border border-white/20" />
          )}
          <span
            className={cn(
              "text-[10.5px] leading-[1.5]",
              item.done ? "text-white/32 line-through" : item.active ? "text-white/78" : "text-white/36",
            )}
          >
            {item.text}
          </span>
        </div>
      ))}
      <div className="mt-2 border-t border-white/[0.06] pt-2">
        <div className="flex items-center gap-1.5 px-1 text-[9.5px] text-white/25">
          <FileText size={11} />
          会话摘要
        </div>
        <p className="mt-1 px-1 text-[10px] leading-[1.6] text-white/32">
          将 redirect 逻辑抽成 useAuthRedirect，迁移 login / signup / oauth
          三处调用，补单测与 e2e。
        </p>
      </div>
    </div>
  );
}
