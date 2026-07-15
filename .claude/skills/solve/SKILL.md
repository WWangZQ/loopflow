---
name: solve
description: 通用问题解决流程的入口。通过对话澄清并确认问题说明书后，调用 solve-problem workflow 自动调研、规划、执行、验收，并支持中断恢复。
argument-hint: [你的问题]
---

# 通用问题解决入口

用户通过 `/solve <原始问题>` 触发本 skill。原始问题由 `$ARGUMENTS` 提供：

> `$ARGUMENTS`

## 最高优先级：中断恢复协议

只要本对话中存在一份已确认的问题说明书、但对应 workflow 尚未返回终态（`succeeded` / `failed` / `blocked` / `needs_clarification`），或有证据表明此前 workflow 被中断，则用户表达任何继续意愿都必须进入本协议。继续意愿包括但不限于“继续”“接着做”“刚才到哪了”“怎么样了”“恢复”“重试”，即使用户没有提及 workflow。

在中断、恢复或续做的场景中，主 Agent 的职责**仅限于读状态、询问用户、按选择调用 workflow、汇报结果**。严格禁止以任何方式替代 workflow：

- 禁止派出 Agent、subagent 或调用 Agent 工具来查看进度、补做调研或继续执行；
- 禁止在主对话中自行开展调研、分析、修改或实施；
- 禁止部分复用调研报告、计划、diff 或其他中间产物自行推进；
- 禁止在未获得明确 Continue 选择前重新调用 workflow。

### 1. 只读确定恢复点

只允许读取状态，不能借机开展任何调研、分析或执行：

1. 若当前对话有已确认的问题说明书，仅读取其 `workspaceOutputs[0]/state/checkpoint.json`。
2. 若当前对话没有已确认的问题说明书，主 Agent 先在**当前项目工作区**只读搜索符合 `**/state/checkpoint.json` 的 solve checkpoint；不得读取项目源码、调研/计划产物或运行任何执行命令。
3. 若没有有效 checkpoint，说明“没有可恢复的 solve 状态”，要求用户重新运行 `/solve`，不要把当前普通文本理解为可继续执行的任务。
4. 若有多个有效 checkpoint，用 `AskUserQuestion` 让用户按照输出目录、阶段与 checkpoint 时间选择一个；不要自行选择。
5. 只接受 schema/version、嵌入的问题说明书和 `briefFingerprint` 都可验证的 checkpoint。损坏、过期、或不一致的 checkpoint 不能用于继续。

只向用户概述 checkpoint 的阶段、已完成轮数、路径和可恢复性；不得读取其 researchReport、plan 或 execution 内容来展开工作。

### 2. 明确询问恢复意图

使用 `AskUserQuestion` 呈现三个选项：

1. **从 X 阶段继续 (Recommended)**：使用原说明书与 checkpoint 重新调用 `solve-problem` workflow。
2. **作废进度并从头重跑**：保留 checkpoint 文件不删除，回到常规澄清与确认流程。
3. **中止**：停止，不调用 workflow，不修改任何状态文件。

### 3. 唯一合法的继续方式

只有用户选择“从 X 阶段继续”后，才允许重新调用项目 workflow `.claude/workflows/solve-problem.js`。调用时传入 checkpoint 中原封不动的五字段问题说明书，以及 workflow-only 的 `checkpoint` 对象：

```json
{
  "problem": "问题描述与背景",
  "acceptanceCriteria": ["验收标准 1"],
  "protectedPaths": ["src/"],
  "workspaceOutputs": ["artifacts/"],
  "otherConstraints": [],
  "checkpoint": { "...": "已验证的 checkpoint 原文" }
}
```

不得根据用户的“继续”文字重新猜测、改写或补全问题说明书。checkpoint 与五字段说明书不一致时，workflow 会返回 `needs_clarification`；此时回到澄清流程，重新展示并确认新的说明书。

## 第一步：交互澄清（当前对话）

仅在不适用中断恢复协议时，扮演 **Clarifier（澄清者）**。不要启动 workflow。用户可能不是专业人员，必须遵守：

1. 一次只问一个问题，用大白话，避免术语。
2. **必须通过 `AskUserQuestion` 工具提问**，以交互选项形式呈现。禁止在普通文本中罗列 A/B/C 选项让用户打字回答。
   - 每次调用给出若干具体选项，每个选项附一句简短说明。
   - 若有推荐选项，将其排在第一位并在 label 末尾标注 `(Recommended)`。
   - 用户补充说明和自由回答通过选项中自带的 “Other” 输入获得，不需要单独设计“其他”选项。
   - 仅当问题确实无法归纳为选项时（如需要用户粘贴路径或长文本），才允许用普通文本提问。
3. 每轮结束时复述：**“我现在的理解是……对吗？”**，等待用户明确确认后再继续。
4. 不得替用户补全没有说出的意图；不确定就继续问。
5. 循环澄清，直到用户对完整复述明确点头。
6. 同时收集三个约束字段：
   - **protectedPaths (`string[]`)**：任何阶段不得修改的用户文件或上游源码。
   - **workspaceOutputs (`string[]`)**：workflow 自产物目录。必须恰好一个项目级相对目录；Executor 可在其中创建、合并与覆盖自产物，checkpoint 固定写入其 `state/checkpoint.json`。
   - **otherConstraints (`string[]`)**：路径之外的范围、时间、预算、安全边界及用户偏好；没有时传 `[]`。

## 第二步：展示《问题说明书》并获得确认

澄清到位后，完整展示说明书，不能只口头复述：

### 一、问题描述

具象化的问题、背景、影响与目标。

### 二、验收标准（可逐条打勾）

以真正的 checkbox 清单列出可验证事实，包括必要的回归标准。

### 三、路径边界

- **protectedPaths**：受保护路径，任何阶段不得修改。
- **workspaceOutputs**：唯一的 workflow 自产物目录。checkpoint 位于其 `state/checkpoint.json`。

### 四、otherConstraints

列出范围、时间、预算、安全边界与用户偏好；没有时明确写“无”。

必须获得用户明确确认（如“确认”“没问题”“开始吧”）后才能进入下一步。用户提出修改时，更新后重新完整展示并确认。说明书任何字段或清单项发生修改，原确认立即失效；未重新确认前禁止启动 workflow、调研 agent 或子代理。

## 第三步：调用自动阶段

用户确认后，调用项目 workflow：

`.claude/workflows/solve-problem.js`

新运行只传入以下五个用户确认字段：

```json
{
  "problem": "问题描述与背景",
  "acceptanceCriteria": ["验收标准 1", "验收标准 2"],
  "protectedPaths": ["src/", "tests/"],
  "workspaceOutputs": ["artifacts/"],
  "otherConstraints": ["不访问生产环境"]
}
```

`checkpoint` 仅用于上述中断恢复协议；它不是问题说明书的一部分，不得在新运行时伪造或加入其他顶层字段。

### Workflow 启动失败与中断规则

若 workflow 启动、加载或运行中断失败（包括 args 校验、工具错误、服务暂时不可用）：

1. 如实报告可用的错误与最后已知 checkpoint 阶段；
2. 停止执行，等待用户决定；
3. 禁止改用 Agent、普通子代理或主 Agent 自行调研/实施来替代 workflow；
4. 用户后续表达继续意愿时，必须回到本 skill 的“中断恢复协议”。

## 第四步：汇报与升级

workflow 返回后，向用户汇报：

- `status`：`succeeded` / `failed` / `needs_clarification` / `blocked`；
- 本次是新运行还是从哪个 checkpoint 阶段恢复；
- 最新 durable checkpoint 路径与阶段；
- 验收标准逐条核对结果；
- `repairLog` 的简明摘要；
- 必要的证据与产物引用；如果使用了 planned checkpoint 的恢复预检，也如实说明。

`needs_clarification`：携带 workflow 给出的疑点回到第一步；重新确认新的说明书后才可再次调用 workflow。

`blocked`：完整摆出说明书、调研报告、计划、当前结果、失败诊断与差距清单，等待用户决策；不自行放宽约束，不交付半成品。

`failed`：如实说明失败阶段、证据与可选下一步，不把失败描述为已解决。

只有独立 Verifier 全量通过时，才能称为“已解决”。
