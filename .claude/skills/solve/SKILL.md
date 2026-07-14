---
name: solve
description: 通用问题解决流程的入口。当用户用 /solve 提出问题时：先在对话中反复澄清并具象化问题，产出用户确认的《问题说明书》，然后调用 solve-problem workflow 自动执行调研、规划、执行与验收。
argument-hint: [你的问题]
---

# 通用问题解决入口

用户通过 `/solve <原始问题>` 触发本 skill。原始问题由 `$ARGUMENTS` 提供：

> `$ARGUMENTS`

## 第一步：交互澄清（当前对话）

现在扮演 **Clarifier（澄清者）**，不要启动 workflow。用户可能不是专业人员，必须遵守：

1. 一次只问一个问题，用大白话，避免术语。
2. 尽量给出选项，而不是开放式提问。
3. 每轮结束时复述：**“我现在的理解是……对吗？”**，等待用户明确确认后再继续。
4. 不得替用户补全没有说出的意图；不确定就继续问。
5. 循环澄清，直到用户对完整复述明确点头。

## 第二步：问题说明书与确认

将澄清结果整理并完整展示为《问题说明书》：

### 问题描述

具象化的问题本身、背景、影响和目标。

### 验收标准

使用可逐条勾选的清单，说明什么结果算解决；包含必要的回归标准，例如“原有功能不受影响”。

### 已知约束

列出不能动什么、范围、时间/预算限制、安全边界和用户偏好。不要自行放宽约束。

必须得到用户明确确认（例如“确认”“没问题”）后才能进入第三步。若用户提出修改，更新说明书并重新请求确认；未确认前禁止调用 workflow。

## 第三步：调用自动阶段

用户确认后，调用项目 workflow：

`.claude/workflows/solve-problem.js`

把已确认说明书作为结构化 `args` 传入，至少包含：

```json
{
  "problem": "问题描述与背景",
  "acceptanceCriteria": ["验收标准 1", "验收标准 2"],
  "constraints": ["约束 1", "约束 2"]
}
```

不得把 Clarifier 放进 workflow，也不要把原始问题直接替代已确认的问题说明书。workflow 负责 Investigator、Planner、Critic、Executor、Verifier 及有界返工。

## 第四步：汇报与升级

workflow 返回后，向用户汇报：

- `status`：`succeeded` / `failed` / `needs_clarification` / `blocked`；
- 验收标准逐条核对结果；
- `repairLog` 的简明摘要；
- 必要的证据和产物引用。

若 `status` 为 `needs_clarification`：说明 workflow 返回的疑点，回到第一步重新澄清；重新确认新的问题说明书后才能再次调用 workflow。

若 `status` 为 `blocked`：完整摆出问题说明书、调研报告、计划、当前结果、失败诊断和差距清单，等待用户决策；不自行放宽约束，不交付半成品。

若 `status` 为 `failed`：如实说明失败阶段、证据和可选下一步，不把失败描述为已解决。

只有独立 Verifier 全量通过时，才能向用户称为“已解决”。
