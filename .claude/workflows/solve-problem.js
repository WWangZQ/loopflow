export const meta = {
  name: 'solve-problem',
  description: 'Investigate, plan, execute, and independently verify a confirmed problem brief',
  phases: [
    { title: 'Investigation', detail: 'Run independent repository, root-cause, and prior-art scouts' },
    { title: 'Planning', detail: 'Draft and adversarially review a bounded plan' },
    { title: 'Execution', detail: 'Apply the accepted plan within the confirmed scope' },
    { title: 'Verification', detail: 'Independently check every acceptance criterion' },
  ],
}

const LIMITS = Object.freeze({
  maxScouts: 3,
  maxCritiques: 3,
  maxRepairRounds: 3,
  maxResearchRetries: 1,
  maxAgentCalls: 32,
  maxRepeatedDiagnosis: 2,
})

const scoutSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['perspective', 'findings', 'evidence', 'unknowns', 'status'],
  properties: {
    perspective: { type: 'string' },
    findings: { type: 'array', items: { type: 'string' } },
    evidence: { type: 'array', items: { type: 'string' } },
    unknowns: { type: 'array', items: { type: 'string' } },
    status: { type: 'string', enum: ['complete', 'failed'] },
  },
}

const planSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'rootCause', 'steps', 'scope', 'testStrategy', 'status'],
  properties: {
    summary: { type: 'string' },
    rootCause: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'action', 'completionStandard'],
        properties: {
          id: { type: 'string' },
          action: { type: 'string' },
          completionStandard: { type: 'string' },
        },
      },
    },
    scope: {
      type: 'object',
      additionalProperties: false,
      required: ['included', 'excluded'],
      properties: {
        included: { type: 'array', items: { type: 'string' } },
        excluded: { type: 'array', items: { type: 'string' } },
      },
    },
    testStrategy: { type: 'array', items: { type: 'string' } },
    status: { type: 'string', enum: ['proposed', 'accepted', 'rejected'] },
  },
}

const critiqueSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['decision', 'issues', 'requiredChanges', 'diagnosis'],
  properties: {
    decision: { type: 'string', enum: ['accept', 'reject'] },
    issues: { type: 'array', items: { type: 'string' } },
    requiredChanges: { type: 'array', items: { type: 'string' } },
    diagnosis: { type: 'string' },
  },
}

const executionSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'changedPaths', 'tests', 'evidence', 'failures'],
  properties: {
    status: { type: 'string', enum: ['complete', 'failed', 'blocked', 'no_op'] },
    changedPaths: { type: 'array', items: { type: 'string' } },
    tests: { type: 'array', items: { type: 'string' } },
    evidence: { type: 'array', items: { type: 'string' } },
    failures: { type: 'array', items: { type: 'string' } },
  },
}

const verificationSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['pass', 'acceptanceResults', 'failureLevel', 'gap', 'suggestion', 'evidence'],
  properties: {
    pass: { type: 'boolean' },
    acceptanceResults: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['criterion', 'passed', 'evidence'],
        properties: {
          criterion: { type: 'string' },
          passed: { type: 'boolean' },
          evidence: { type: 'string' },
        },
      },
    },
    failureLevel: { type: 'string', enum: ['execution', 'plan', 'research', 'understanding', 'none'] },
    gap: { type: 'string' },
    suggestion: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
  },
}

function briefIsUsable(input) {
  return Boolean(
    input &&
      typeof input.problem === 'string' && input.problem.trim() &&
      Array.isArray(input.acceptanceCriteria) && input.acceptanceCriteria.length > 0 &&
      input.acceptanceCriteria.every((item) => typeof item === 'string' && item.trim()) &&
      Array.isArray(input.constraints) &&
      input.constraints.every((item) => typeof item === 'string'),
  )
}

function emptyExecution(status = 'blocked') {
  return { status, changedPaths: [], tests: [], evidence: [], failures: [] }
}

function emptyVerification(criteria, gap = '尚未执行独立验收') {
  return {
    pass: false,
    acceptanceResults: criteria.map((criterion) => ({ criterion, passed: false, evidence: gap })),
    failureLevel: 'understanding',
    gap,
    suggestion: '需要补充信息或重新运行自动阶段。',
    evidence: [],
  }
}

function result(status, brief, researchReport, plan, execution, verification, failures, repairLog, phases) {
  return {
    status,
    problemBrief: brief,
    researchReport,
    plan,
    execution,
    verification,
    failures,
    repairLog,
    trace: { correlationId: brief?.correlationId || 'unspecified', phases, logRefs: [] },
  }
}

const brief = args
const phases = ['brief_validation']
const repairLog = []
const failures = []
let agentCalls = 0

if (!briefIsUsable(brief)) {
  return result(
    'needs_clarification',
    brief || null,
    [],
    null,
    emptyExecution(),
    emptyVerification(Array.isArray(brief?.acceptanceCriteria) ? brief.acceptanceCriteria : [], '问题说明书缺少问题描述、验收标准或约束。'),
    ['输入不是已确认且可核对的问题说明书。'],
    [],
    phases,
  )
}

async function ask(prompt, schema) {
  if (agentCalls >= LIMITS.maxAgentCalls) throw new Error('global agent-call circuit breaker reached')
  agentCalls += 1
  return agent(prompt, { schema })
}

const briefText = JSON.stringify(brief)
phases.push('investigation')
const perspectives = [
  ['Repo Scout', '只读盘点目录、相关模块、入口、数据流、现有测试和可复用实现。'],
  ['Root-Causer', '只读复现症状并追踪根因；明确区分事实证据、假设和待验证点。'],
  ['Prior-Art Hunter', '搜索项目中已有模式以及官方文档、相似 issue/PR 或研究；没有网络时说明限制。'],
]

let scoutResults
try {
  scoutResults = await parallel(
    perspectives.slice(0, LIMITS.maxScouts).map(([name, task]) => () =>
      ask(
        `你是 ${name}。${task}\n\n已确认的问题说明书：\n${briefText}\n\n你只能调研和报告，禁止修改文件。返回证据、未知项和状态。`,
        scoutSchema,
      ),
    ),
  )
} catch (error) {
  failures.push(`Investigator 调度失败：${String(error)}`)
  scoutResults = []
}

const researchReport = (scoutResults || []).filter(Boolean)
if (researchReport.length === 0) {
  failures.push('没有获得任何有效调研报告。')
  return result('failed', brief, researchReport, null, emptyExecution(), emptyVerification(brief.acceptanceCriteria, '调研阶段没有返回有效报告。'), failures, repairLog, phases)
}

phases.push('planning')
let plan
try {
  plan = await ask(
    `你是 Planner。根据已确认问题说明书和以下独立调研报告，提出最小、可逆、可执行的分步计划。每一步必须有 completionStandard；必须覆盖每条验收标准，明确 included/excluded scope、测试策略，不得修改 constraints。\n\n问题说明书：${briefText}\n调研报告：${JSON.stringify(researchReport)}`,
    planSchema,
  )
} catch (error) {
  failures.push(`Planner 失败：${String(error)}`)
  return result('failed', brief, researchReport, null, emptyExecution('failed'), emptyVerification(brief.acceptanceCriteria, 'Planner 没有返回有效计划。'), failures, repairLog, phases)
}

phases.push('critique')
let acceptedPlan = null
const critiques = []
let repeatedDiagnosis = 0
for (let iteration = 1; iteration <= LIMITS.maxCritiques; iteration += 1) {
  let critique
  try {
    critique = await ask(
      `你是独立 Critic，只审查计划，绝不执行或修改文件。逐条对照验收标准和 constraints，检查证据、范围、安全性、测试可证伪性和回滚性。\n\n问题说明书：${briefText}\n计划：${JSON.stringify(plan)}\n调研证据：${JSON.stringify(researchReport)}\n之前的评审：${JSON.stringify(critiques)}`,
      critiqueSchema,
    )
  } catch (error) {
    failures.push(`Critic 第 ${iteration} 轮失败：${String(error)}`)
    break
  }
  critiques.push({ iteration, critique })
  repairLog.push(`计划评审第 ${iteration} 轮：${critique.decision}。${critique.diagnosis}`)
  if (critique.decision === 'accept') {
    acceptedPlan = { ...plan, status: 'accepted' }
    break
  }
  const signature = JSON.stringify(critique.requiredChanges)
  if (iteration > 1 && signature === JSON.stringify(critiques[critiques.length - 2].critique.requiredChanges)) repeatedDiagnosis += 1
  if (repeatedDiagnosis >= LIMITS.maxRepeatedDiagnosis) {
    failures.push('同一计划诊断重复失败，触发升级。')
    break
  }
  if (iteration < LIMITS.maxCritiques) {
    try {
      plan = await ask(
        `你是 Planner。仅根据 Critic 的诊断在原约束内修订计划；不得弱化或删除用户约束。每步保留 completionStandard，并覆盖全部验收标准。\n\n问题说明书：${briefText}\n原计划：${JSON.stringify(plan)}\nCritic 诊断：${JSON.stringify(critique)}`,
        planSchema,
      )
    } catch (error) {
      failures.push(`Planner 修订失败：${String(error)}`)
      break
    }
  }
}

if (!acceptedPlan) {
  failures.push('计划评审循环未在 3 轮内通过。')
  return result('blocked', brief, researchReport, plan, emptyExecution(), emptyVerification(brief.acceptanceCriteria, '计划没有通过独立评审。'), failures, repairLog, phases)
}

phases.push('execution')
let execution = emptyExecution()
let verification = emptyVerification(brief.acceptanceCriteria)
for (let repairRound = 1; repairRound <= LIMITS.maxRepairRounds; repairRound += 1) {
  let currentExecution
  try {
    currentExecution = await ask(
      `你是 Executor。按已批准计划执行并自测。只修改计划 included scope，遵守所有 constraints 和 allowedActions；不得扩大范围、做无关重构或自行修订计划。记录实际 changedPaths、测试、证据和失败。第 ${repairRound} 次执行。\n\n问题说明书：${briefText}\n已批准计划：${JSON.stringify(acceptedPlan)}\n上次执行：${JSON.stringify(execution)}\n上次验收诊断：${JSON.stringify(verification)}`,
      executionSchema,
    )
    execution = currentExecution
  } catch (error) {
    failures.push(`Executor 第 ${repairRound} 轮失败：${String(error)}`)
    execution = emptyExecution('failed')
  }

  phases.push('verification')
  try {
    verification = await ask(
      `你是独立 Verifier。只诊断，永远不要修复或修改文件。使用新鲜上下文检查实际工作区、diff、测试输出和计划，不要只相信 Executor 的叙述。必须全量逐条核对所有验收标准，并判断是否有回归、越界修改或未运行的测试。\n\n问题说明书：${briefText}\n已批准计划：${JSON.stringify(acceptedPlan)}\nExecutor 结果：${JSON.stringify(execution)}\n请返回 pass、acceptanceResults、failureLevel、gap、suggestion、evidence。`,
      verificationSchema,
    )
  } catch (error) {
    failures.push(`Verifier 第 ${repairRound} 轮失败：${String(error)}`)
    verification = emptyVerification(brief.acceptanceCriteria, 'Verifier 没有返回有效诊断。')
  }

  if (verification.pass) {
    repairLog.push(`验收第 ${repairRound} 轮：全部验收标准通过。`)
    return result('succeeded', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }

  const level = verification.failureLevel
  repairLog.push(`验收第 ${repairRound} 轮未通过：${level}；${verification.gap}`)
  if (level === 'understanding') {
    failures.push('Verifier 判定问题理解层失败，必须回到 Clarifier。')
    return result('needs_clarification', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }
  if (level === 'plan' || level === 'research') {
    failures.push(`Verifier 判定 ${level} 层失败；不能直接重跑 Executor。`)
    return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }
  if (level !== 'execution') {
    failures.push(`Verifier 诊断为不可自动返工的 ${level} 层失败。`)
    return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }
}

failures.push('执行/验收返工循环达到上限，未能全量通过。')
return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
