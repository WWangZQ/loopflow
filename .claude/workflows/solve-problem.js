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

/* ── helpers ─────────────────────────────────────────────────── */

function validateBrief(input) {
  const errors = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['顶层 args 必须是对象。']
  }
  const allowedFields = new Set([
    'problem',
    'acceptanceCriteria',
    'protectedPaths',
    'workspaceOutputs',
    'otherConstraints',
  ])
  const unexpectedFields = Object.keys(input).filter((field) => !allowedFields.has(field))
  if (unexpectedFields.length > 0) {
    errors.push(`存在未定义的顶层字段：${unexpectedFields.join(', ')}。只允许 problem、acceptanceCriteria、protectedPaths、workspaceOutputs、otherConstraints。`)
  }
  if (typeof input.problem !== 'string' || !input.problem.trim()) {
    errors.push('problem 缺失或类型错误：必须是非空 string。')
  }
  if (!Array.isArray(input.acceptanceCriteria) || input.acceptanceCriteria.length === 0 || !input.acceptanceCriteria.every((item) => typeof item === 'string' && item.trim())) {
    errors.push('acceptanceCriteria 缺失或类型错误：必须是至少包含一项非空 string 的 string[]。')
  }
  if (!Array.isArray(input.protectedPaths) || !input.protectedPaths.every((item) => typeof item === 'string')) {
    errors.push('protectedPaths 缺失或类型错误：必须是 string[]。')
  }
  if (!Array.isArray(input.workspaceOutputs) || !input.workspaceOutputs.every((item) => typeof item === 'string')) {
    errors.push('workspaceOutputs 缺失或类型错误：必须是 string[]。')
  }
  if (!Array.isArray(input.otherConstraints) || !input.otherConstraints.every((item) => typeof item === 'string')) {
    errors.push('otherConstraints 缺失或类型错误：必须是 string[]。')
  }
  return errors
}

function emptyExecution(status = 'blocked') {
  return { status, changedPaths: [], tests: [], evidence: [], failures: [] }
}

function emptyVerification(criteria, gap = '尚未执行独立验收', failureLevel = 'none') {
  return {
    pass: false,
    acceptanceResults: criteria.map((criterion) => ({ criterion, passed: false, evidence: gap })),
    failureLevel,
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
    trace: { phases, logRefs: [] },
  }
}

function pathRole(path) {
  const p = brief.protectedPaths
  const w = brief.workspaceOutputs
  if (p.some((prefix) => path.startsWith(prefix))) return 'protected'
  if (w.some((prefix) => path.startsWith(prefix))) return 'workspace'
  return 'unknown'
}

/* ── main ─────────────────────────────────────────────────────── */

let brief = args
if (typeof brief === 'string') {
  try {
    brief = JSON.parse(brief)
  } catch {
    // Keep the original string so validateBrief can report the contract error.
  }
}
const briefErrors = validateBrief(brief)
const phases = ['brief_validation']
const repairLog = []
const failures = []
let agentCalls = 0

if (briefErrors.length > 0) {
  return result(
    'needs_clarification',
    brief || null,
    [],
    null,
    emptyExecution(),
    emptyVerification(
      Array.isArray(brief?.acceptanceCriteria) ? brief.acceptanceCriteria : [],
      `问题说明书契约校验失败：${briefErrors.join('；')}`,
      'understanding',
    ),
    briefErrors,
    [],
    phases,
  )
}

async function ask(prompt, schema, phaseName) {
  if (agentCalls >= LIMITS.maxAgentCalls) throw new Error('global agent-call circuit breaker reached')
  agentCalls += 1
  return agent(prompt, { schema, phase: phaseName })
}

const briefText = JSON.stringify(brief)
const protectedPathsText = brief.protectedPaths.join('\n- ')
const workspaceDir = brief.workspaceOutputs.length > 0
  ? brief.workspaceOutputs[0]
  : 'artifacts/'
const otherConstraintsText = brief.otherConstraints.length > 0
  ? brief.otherConstraints.join('\n- ')
  : '（无）'

// ── Investigation ────────────────────────────────────────────────
phases.push('investigation')
phase('Investigation')

const SCOPED_CLONE_DIR = `${workspaceDir}research/`
const SCOPED_CLONE_RULE = `你只能在 ${SCOPED_CLONE_DIR} 下 clone 公开仓库用于调研，禁止向该目录外的任何位置写入文件。`

const scoutRule = `▶ 硬性规则：你只能调研和报告，禁止创建或修改任何文件，禁止写入磁盘，禁止 produce artifact。
你的全部发现必须通过输出的 JSON schema 字段（findings、evidence、unknowns）返回给后续阶段。
唯一的例外：可以将公开 GitHub 仓库 clone 到 ${SCOPED_CLONE_DIR}，用于阅读源码。
不要创建 .md、.txt、.json 等任何文件来保存调研结果——那会与 Executor 的文档产物冲突。`

const perspectives = [
  ['Repo Scout', '只读盘点目录结构、相关模块、入口、数据流、现有测试和可复用实现。不得创建文件。'],
  ['Root-Causer', '只读复现症状并追踪根因；明确区分事实证据、假设和待验证点。不得创建文件。'],
  ['Prior-Art Hunter', '查找项目中已有模式以及官方文档、相似问题或研究；没有网络时说明限制。不得创建文件。'],
]

let scoutResults
try {
  scoutResults = await parallel(
    perspectives.slice(0, LIMITS.maxScouts).map(([name, task]) => () =>
      ask(
        `${scoutRule}\n${SCOPED_CLONE_RULE}\n\n你是 ${name}。${task}\n\n已确认的问题说明书：\n${briefText}\n\n受保护路径（任何阶段不得修改）：\n- ${protectedPathsText}\n其他约束（任何阶段必须遵守）：\n- ${otherConstraintsText}\n工作区产出目录（Executor 所有，调研阶段不得在其中创建文件）：${workspaceDir}`,
        scoutSchema,
        'Investigation',
      ),
    ),
  )
} catch (error) {
  failures.push(`Investigator 调度失败：${String(error)}`)
  scoutResults = []
}

const researchReport = (scoutResults || []).filter(Boolean)
const scoutFailures = (scoutResults || []).filter((scout) => scout?.status === 'failed')
if (scoutFailures.length > 0) {
  failures.push(`${scoutFailures.length} 个 scout 返回失败；保留其余 scout 的有效结果。`)
}
if (researchReport.length === 0) {
  failures.push('没有获得任何有效调研报告。')
  return result(
    'failed', brief, researchReport, null, emptyExecution(),
    emptyVerification(brief.acceptanceCriteria, '调研阶段没有返回有效报告。'),
    failures, repairLog, phases,
  )
}

/* ── Planning + Critique ────────────────────────────────────────── */
phases.push('planning', 'critique')

async function reviewPlan(candidatePlan, report, label) {
  let currentPlan = candidatePlan
  const localCritiques = []
  let repeated = 0
  for (let iteration = 1; iteration <= LIMITS.maxCritiques; iteration += 1) {
    const critique = await ask(
      `你是独立 Critic，只审查计划，绝不执行或修改文件。逐条对照验收标准和 protectedPaths/workspaceOutputs 约束，检查证据、范围、安全性、测试可证伪性和回滚性。特别检查计划是否越界触碰 protectedPaths。\n\n问题说明书：${briefText}\n受保护路径（禁止修改）：- ${protectedPathsText}\n其他约束（必须遵守）：- ${otherConstraintsText}\n计划：${JSON.stringify(currentPlan)}\n调研证据：${JSON.stringify(report)}\n之前的评审：${JSON.stringify(localCritiques)}`,
      critiqueSchema,
      'Planning',
    )
    localCritiques.push({ iteration, critique })
    repairLog.push(`${label}第 ${iteration} 轮：${critique.decision}。${critique.diagnosis}`)
    if (critique.decision === 'accept') return { plan: { ...currentPlan, status: 'accepted' }, critiques: localCritiques }
    const signature = JSON.stringify(critique.requiredChanges)
    if (localCritiques.length > 1 && signature === JSON.stringify(localCritiques[localCritiques.length - 2].critique.requiredChanges)) repeated += 1
    if (repeated >= LIMITS.maxRepeatedDiagnosis) break
    if (iteration < LIMITS.maxCritiques) {
      currentPlan = await ask(
        `你是 Planner。仅根据 Critic 诊断在原约束内修订计划；不得弱化约束、不得触碰 protectedPaths。每步保留 completionStandard，并覆盖全部验收标准。\n\n问题说明书：${briefText}\n受保护路径（禁止修改）：- ${protectedPathsText}\n工作区产出目录：${workspaceDir}\n其他约束（必须遵守）：- ${otherConstraintsText}\n原计划：${JSON.stringify(currentPlan)}\nCritic 诊断：${JSON.stringify(critique)}`,
        planSchema,
        'Planning',
      )
    }
  }
  return { plan: currentPlan, critiques: localCritiques }
}

async function makePlan(report, label) {
  const proposed = await ask(
    `你是 Planner。根据已确认问题说明书和调研报告，提出最小、可逆的分步计划。每一步必须有 completionStandard；必须覆盖每条验收标准，明确 included/excluded scope、测试策略。绝对禁止触碰 protectedPaths。所有文档产物（报告、合并文件等）放入 ${workspaceDir}，该目录内允许创建/合并/覆盖。\n\n问题说明书：${briefText}\n受保护路径（禁止修改）：- ${protectedPathsText}\n工作区产出目录：${workspaceDir}\n其他约束（必须遵守）：- ${otherConstraintsText}\n调研报告：${JSON.stringify(report)}`,
    planSchema,
    'Planning',
  )
  return reviewPlan(proposed, report, label)
}

phase('Planning')
let acceptedPlan = null
let plan
try {
  const planned = await makePlan(researchReport, '计划评审')
  plan = planned.plan
  acceptedPlan = plan.status === 'accepted' ? plan : null
} catch (error) {
  failures.push(`Planner/Critic 失败：${String(error)}`)
}

if (!acceptedPlan) {
  failures.push('计划评审循环未在 3 轮内通过。')
  return result(
    'blocked', brief, researchReport, plan, emptyExecution(),
    emptyVerification(brief.acceptanceCriteria, '计划没有通过独立评审。', 'plan'),
    failures, repairLog, phases,
  )
}

/* ── Execution + Verification 循环 ──────────────────────────────── */
phases.push('execution')
let execution = emptyExecution()
let verification = emptyVerification(brief.acceptanceCriteria)
let researchRetries = 0
let previousAcceptance = new Map()
let repeatedCriterionDiagnoses = new Map()

for (let repairRound = 1; repairRound <= LIMITS.maxRepairRounds; repairRound += 1) {
  // --- Executor ---
  phase('Execution')
  let currentExecution
  try {
    currentExecution = await ask(
      `你是 Executor。按已批准计划执行并自测。规则：
- 只能修改计划 included scope 内的文件。
- protectedPaths（受保护路径）绝对不能修改：${protectedPathsText}
- workspaceOutputs（允许自产文档）：${workspaceDir}
- otherConstraints（其他约束）必须全部遵守：${otherConstraintsText}
- 所有自产文档/合并产物放入 ${workspaceDir}，该目录内允许创建、合并与覆盖自己的产物。
- 不得扩大范围、做无关重构或自行修订计划。
- 记录实际 changedPaths、测试、证据和失败。
- 第 ${repairRound} 次执行。

问题说明书：${briefText}
已批准计划：${JSON.stringify(acceptedPlan)}
上次执行：${JSON.stringify(execution)}
上次验收诊断：${JSON.stringify(verification)}`,
      executionSchema,
      'Execution',
    )
    execution = currentExecution
  } catch (error) {
    failures.push(`Executor 第 ${repairRound} 轮失败：${String(error)}`)
    execution = emptyExecution('failed')
  }

  // --- Verifier ---
  phase('Verification')
  try {
    verification = await ask(
      `你是独立 Verifier。只诊断，永远不要修复或修改文件。规则：
- 使用新鲜上下文检查实际工作区、diff、测试输出和计划，不要只相信 Executor 的叙述。
- 全量逐条核对所有验收标准。
- 判断是否有回归、越界修改（特别是是否触碰了 protectedPaths）或未运行的测试。
- 若验收环节自身遇到技术故障（无法读取文件、无法运行测试等），请将 failureLevel 设为 execution，并在 gap 中说明是验收技术故障，不要设为 understanding。
- 返回 pass、acceptanceResults、failureLevel、gap、suggestion、evidence。

问题说明书：${briefText}
受保护路径（禁止修改）：- ${protectedPathsText}
工作区产出目录：${workspaceDir}
其他约束（必须遵守）：- ${otherConstraintsText}
已批准计划：${JSON.stringify(acceptedPlan)}
Executor 结果：${JSON.stringify(execution)}`,
      verificationSchema,
      'Verification',
    )
  } catch (error) {
    const message = `Verifier 第 ${repairRound} 轮技术性失败：${String(error)}`
    failures.push(message)
    repairLog.push('验收环节故障：停止自动返工并返回 blocked。')
    return result(
      'blocked', brief, researchReport, acceptedPlan, execution,
      emptyVerification(brief.acceptanceCriteria, '验收环节自身发生技术故障，未能完成独立验收。', 'execution'),
      failures, repairLog, phases,
    )
  }

  if (verification.pass) {
    repairLog.push(`验收第 ${repairRound} 轮：全部验收标准通过。`)
    return result('succeeded', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }

  let level = verification.failureLevel
  repairLog.push(`验收第 ${repairRound} 轮未通过：${level}；${verification.gap}`)

  if (level === 'understanding') {
    failures.push('Verifier 判定问题理解层失败，必须回到 Clarifier。')
    return result('needs_clarification', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }

  // ── 升级规则：重复诊断 & 零进展 ────────────────────────────────
  const results = verification.acceptanceResults || []
  const madeProgress = results.some(
    (item) => item.passed && previousAcceptance.get(item.criterion) === false,
  )
  const currentStates = new Map(results.map((item) => [item.criterion, item.passed]))
  let sameDiagnosis = false
  for (const item of results) {
    if (item.passed) continue
    const diagnosisKey = `${item.criterion}|${verification.gap}`
    const count = (repeatedCriterionDiagnoses.get(diagnosisKey) || 0) + 1
    repeatedCriterionDiagnoses.set(diagnosisKey, count)
    if (count >= LIMITS.maxRepeatedDiagnosis) sameDiagnosis = true
  }
  const zeroProgress =
    repairRound > 1 && !madeProgress &&
    [...currentStates].some(
      ([criterion, passed]) => previousAcceptance.get(criterion) === false && !passed,
    )
  previousAcceptance = currentStates

  if (sameDiagnosis || zeroProgress) {
    repairLog.push(
      sameDiagnosis
        ? '同一验收标准以相同诊断连续失败 2 次，升级为 plan 层。'
        : '本轮验收没有任何标准从未通过变为通过，触发零进展升级。',
    )
    failures.push(sameDiagnosis ? '重复验收诊断升级为 plan 层。' : '零进展升级为 plan 层。')
    level = 'plan'
  }

  // ── plan 层返工 ────────────────────────────────────────────────
  if (level === 'plan') {
    if (verification.suggestion && /constraint|约束|protected.*path|scope|范围/i.test(verification.suggestion)) {
      failures.push('计划修订可能触碰 protectedPaths 或 otherConstraints，按红线规则停止。')
      return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
    }
    if (repairRound >= LIMITS.maxRepairRounds) {
      failures.push('计划层返工达到总轮数上限。')
      return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
    }
    try {
      const replanned = await reviewPlan(
        await ask(
          `你是 Planner。根据 Verifier 的 plan 层诊断在原约束内修订计划；不得触碰 protectedPaths。\n\n问题说明书：${briefText}\n受保护路径（禁止修改）：- ${protectedPathsText}\n其他约束（必须遵守）：- ${otherConstraintsText}\n当前计划：${JSON.stringify(acceptedPlan)}\nVerifier 诊断：${JSON.stringify(verification)}\n调研报告：${JSON.stringify(researchReport)}`,
          planSchema,
          'Planning',
        ),
        researchReport,
        `计划层返工第 ${repairRound} 轮`,
      )
      if (replanned.plan.status !== 'accepted') {
        failures.push('修订后的计划未通过 Critic。')
        return result('blocked', brief, researchReport, replanned.plan, execution, verification, failures, repairLog, phases)
      }
      acceptedPlan = replanned.plan
      continue
    } catch (error) {
      failures.push(`计划层返工失败：${String(error)}`)
      return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
    }
  }

  // ── research 层返工 ─────────────────────────────────────────────
  if (level === 'research') {
    if (researchRetries >= LIMITS.maxResearchRetries) {
      failures.push('调研层已自动重查 1 次但仍未通过。')
      return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
    }
    researchRetries += 1
    repairLog.push(`调研层自动重查第 ${researchRetries} 次。`)
    try {
      phase('Investigation')
      const retryReports = await parallel(
        perspectives.slice(0, LIMITS.maxScouts).map(([name, task]) => () =>
          ask(
            `你是 ${name}，这是调研层重查。${scoutRule}\n${SCOPED_CLONE_RULE}\n\n问题说明书：${briefText}\n上次验收诊断：${JSON.stringify(verification)}\n只读调研，禁止修改文件。`,
            scoutSchema,
            'Investigation',
          ),
        ),
      )
      const retryValid = (retryReports || []).filter(Boolean)
      if (retryValid.length === 0) throw new Error('重查没有有效报告')
      researchReport.splice(0, researchReport.length, ...retryValid)
      phase('Planning')
      const replanned = await makePlan(researchReport, `调研重查后的计划评审第 ${repairRound} 轮`)
      if (replanned.plan.status !== 'accepted') throw new Error('重查后的计划未通过 Critic')
      acceptedPlan = replanned.plan
      continue
    } catch (error) {
      failures.push(`调研层重查失败：${String(error)}`)
      if (researchRetries >= LIMITS.maxResearchRetries) {
        return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
      }
    }
  }

  // ── execution 层或未识别层 ─────────────────────────────────────
  if (level !== 'execution') {
    failures.push(`Verifier 诊断为不可自动返工的 ${level} 层失败。`)
    return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
  }
}

failures.push('执行/验收返工循环达到上限，未能全量通过。')
return result('blocked', brief, researchReport, acceptedPlan, execution, verification, failures, repairLog, phases)
