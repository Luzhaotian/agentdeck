// 提交信息格式：<type>(<scope>): <中文描述>
// 类型沿用 Conventional Commits 的英文单词，描述一律写中文，方便在 git log
// 和 GitHub 上直接读懂改了什么；纯英文描述会被 subject-chinese 拦下。
const TYPES = [
  "feat", // 新功能
  "fix", // 修 bug
  "docs", // 只改文档
  "style", // 格式化、空白，不改逻辑
  "refactor", // 重构，不改外部行为
  "perf", // 性能
  "test", // 测试
  "build", // 构建系统、依赖
  "ci", // CI 配置
  "chore", // 杂项（发版、脚手架）
  "revert", // 回滚
];

const HAN = /[\u4e00-\u9fff]/;
const VERSION_ONLY = /^v?\d+\.\d+\.\d+$/;

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "subject-chinese": ({ subject }) => {
          const text = (subject ?? "").trim();
          if (!text) return [false, "描述不能为空"];
          if (HAN.test(text) || VERSION_ONLY.test(text)) return [true];
          return [false, "描述请用中文写（发版号如 v0.2.3 例外），例如：修复会话切换后模型不更新"];
        },
      },
    },
  ],
  rules: {
    "type-enum": [2, "always", TYPES],
    "type-case": [2, "always", "lower-case"],
    "type-empty": [2, "never"],
    "scope-empty": [0],
    "scope-case": [2, "always", "lower-case"],
    "subject-empty": [2, "never"],
    "subject-full-stop": [2, "never", "。"],
    "subject-chinese": [2, "always"],
    "subject-case": [0],
    "header-max-length": [2, "always", 100],
    "body-leading-blank": [2, "always"],
    "body-max-line-length": [0],
    "footer-leading-blank": [2, "always"],
    "footer-max-line-length": [0],
  },
};
