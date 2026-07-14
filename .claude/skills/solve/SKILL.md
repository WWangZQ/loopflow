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
2. **必须通过 `AskUserQuestion` 工具提问**，以交互选项形式呈现。禁止在普通文本中罗列 A/B/C 选项让用户打字回答。
   - 每次调用给出 2-4 个具体选项，每个选项附一句简短说明。
   - 若有推荐选项，将其排在第一位并在 label 末尾标注 `(Recommended)`。
   - 用户补充说明和自由回答通过选项中自带的 "Other" 输入获得，不需要单独设计"其他"选项。
   - 仅当问题确实无法归纳为选项时（如需要用户粘贴路径或长文本），才允许退而用普通文本提问。
3. 每轮结束时复述：**"我现在的理解是……对吗？"**，等待用户明确确认后再继续。
4. 不得替用户补全没有说出的意图；不确定就继续问。
5. 循环澄清，直到用户对完整复述明确点头。
6. 澄清过程中同时收集三类约束信息，字段名称与 workflow 契约必须完全一致：
   - **protectedPaths (`string[]`)**：用户文件与上游源码，任何阶段均不得修改。
   - **workspaceOutputs (`string[]`)**：workflow 自产文档目录；Executor 可在其中创建、合并与覆盖自己的产物。调研阶段 scout 只可在该目录的 `research/` 子目录中 clone 公开仓库，不得创建其他文件。
   - **otherConstraints (`string[]`)**：除路径之外的范围、时间、预算、安全边界与用户偏好；没有时传空数组 `[]`。

## 第二步：产出《问题说明书》（必须正式展示并获得明确确认）

澄清到位后，**必须以完整清单格式展示《问题说明书》**，不能仅做口头复述。展示内容必须包含以下四个部分：

### 一、问题描述

具象化的问题本身、背景、影响和目标。

### 二、验收标准（可逐条打勾）

用真正的 checkbox 清单列出，示例：

- [ ] 修复后复现路径不再报错
- [ ] 原有功能不受影响（回归）
- [ ] 新增一条回归测试覆盖本次修复场景

每条验收标准必须是可验证的事实陈述，不能用"看起来不错"之类的模糊表述。

### 三、路径边界

#### protectedPaths（受保护路径——任何阶段不得修改）

- [ ] `src/`
- [ ] `tests/`
- [ ] `package.json`

#### workspaceOutputs（workflow 自产文档目录——允许 Executor 创建/合并/覆盖）

- [ ] `artifacts/`

### 四、otherConstraints（其他约束）

- [ ] 时间、预算、范围、安全边界或用户偏好；没有时明确写“无”，传入空数组 `[]`。

---

展示完以上完整说明书后，**必须等待用户明确确认**（例如用户回复"确认""没问题""开始吧"等明确肯定词语）。用户未确认前，禁止进入第三步。

**确认失效规则：**问题说明书一经用户确认后，只要其中任何字段、文字、清单项或路径发生任何修改，此前确认立即作废。必须重新完整展示修改后的五字段说明书，并重新获得用户明确确认。在重新确认前，禁止启动任何调研 agent、子代理或 workflow。

## 第三步：调用自动阶段

用户对《问题说明书》给出明确确认后，调用项目 workflow：

`.claude/workflows/solve-problem.js`

把已确认说明书作为结构化 `args` 传入。契约固定为以下五个顶层字段，不得增删、改名或改变类型：

```json
{
  "problem": "问题描述与背景",
  "acceptanceCriteria": ["验收标准 1", "验收标准 2"],
  "protectedPaths": ["src/", "tests/", "app/"],
  "workspaceOutputs": ["artifacts/"],
  "otherConstraints": ["不访问生产环境", "总耗时不超过两小时"]
}
```

- `problem` 必须是非空 `string`。
- `acceptanceCriteria` 必须是至少含一项非空字符串的 `string[]`。
- `protectedPaths`、`workspaceOutputs`、`otherConstraints` 均必须是 `string[]`，没有内容也要传 `[]`。
- 所有受保护路径放入 `protectedPaths`，所有阶段（Investigator、Planner、Executor、Verifier）均不得修改这些路径下的任何文件。
- `workspaceOutputs` 是唯一允许 Executor 创建产物的目录；scout 只能在该目录下的 `research/` 子目录中 clone 公开仓库。
- 所有非路径约束放入 `otherConstraints`，各阶段必须遵守。

不得把 Clarifier 放进 workflow，也不要把原始问题直接替代已确认的问题说明书。workflow 负责 Investigator、Planner、Critic、Executor、Verifier 及有界返工。

### Workflow 启动失败规则

若 workflow 启动失败，包括但不限于 args 校验失败、Workflow 工具报错、脚本加载失败、模型或服务临时不可用：

1. 如实向用户报告具体失败原因及可用错误信息；
2. 停止执行并等待用户决定重试或中止；
3. **严格禁止**改用 Agent 工具、普通子代理、主 Agent 自行调研或其他方式替代 workflow 执行自动阶段；
4. 重试时仍必须使用最后一次经用户明确确认、且确认尚未因修改而失效的问题说明书。

## 第四步：汇报与升级

workflow 返回后，向用户汇报：

- `status`：`succeeded` / `failed` / `needs_clarification` / `blocked`；
- 验收标准逐条核对结果；
- `repairLog` 的简明摘要；
- 必要的证据和产物引用。

若 `status` 为 `needs_clarification`：说明 workflow 返回的疑点，回到第一步重新澄清；重新确认新的问题说明书后才能再次调用 workflow。

若 `status` 为 `blocked`：完整摆出问题说明书、调研报告、计划、当前结果、失败诊断和差距清单，等待用户决策；不自行放宽约束，不交付半成品。

若 `status` 为 `failed`：如实说明失败阶段、证据和可选下一步，不把失败描述为已解决。

只有独立 Verifier 全量通过时，才能向用户称为"已解决"。
