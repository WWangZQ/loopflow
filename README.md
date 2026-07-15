# LoopFlow

通用问题解决流程 — 基于 Claude Code Dynamic Workflow 的多智能体编排框架。

通过 `/solve` 命令触发，在对话中澄清问题、产出《问题说明书》，然后自动执行调研、规划、批评、执行与独立验收，全程支持中断恢复。

## 结构

```
.claude/
  skills/solve/SKILL.md       # /solve 入口 skill（澄清 → 确认 → 调用 workflow）
  workflows/solve-problem.js   # 核心 workflow（调研 → 规划 → 执行 → 验收）
```

## 工作流阶段

1. **Clarifier（阶段一）** — 在当前对话中与用户交互，把模糊问题具象化为《问题说明书》（问题描述 / 验收标准 / 约束）。
2. **Investigator（阶段二）** — 三个独立 scout 并行调研：Repo Scout、Root-Causer、Prior-Art Hunter。
3. **Planner** — 根据调研报告生成分步计划，每步附完成标准。
4. **Critic** — 独立审查计划，对照验收标准与约束；不通过则打回 Planner 修订（上限 3 轮）。
5. **Executor** — 按批准计划执行，记录变更路径与测试结果。
6. **Verifier** — 独立于 Executor，全量逐条核对验收标准。通过才返回 `succeeded`。

失败按层级自动路由：执行层重跑、计划层修订、调研层重查、理解层回到 Clarifier。

## 中断恢复

workflow 在关键阶段边界写入 checkpoint（`workspaceOutputs/state/checkpoint.json`）：

- 调研完成后
- 计划经 Critic 批准后
- 每轮 Executor + Verifier 结束后

中断后用户说"继续""接着做""刚才到哪了"等，skill 会：

1. 只读搜索项目工作区的 checkpoint
2. 通过 `AskUserQuestion` 让用户选择继续 / 重跑 / 中止
3. 只有明确选择继续后，才以原说明书 + checkpoint 重启 workflow

## 使用

```bash
/solve 你的问题
```

## 要求

- Claude Code v2.1.154+
- 需要 Dynamic Workflow 支持（Pro / Max / Team / Enterprise 计划）
