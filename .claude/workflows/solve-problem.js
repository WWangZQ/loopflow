export const meta = {
  name: 'solve-problem',
  description: 'Investigate, plan, execute, and independently verify a confirmed problem brief with durable recovery checkpoints',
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
  maxAgentCalls: 64,
  maxRepeatedDiagnosis: 2,
})

const CHECKPOINT_VERSION = 1

const scoutSchema = {
  type: 'object', additionalProperties: false,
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
  type: 'object', additionalProperties: false,
  required: ['summary', 'rootCause', 'steps', 'scope', 'testStrategy', 'status'],
  properties: {
    summary: { type: 'string' }, rootCause: { type: 'string' },
    steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'action', 'completionStandard'], properties: { id: { type: 'string' }, action: { type: 'string' }, completionStandard: { type: 'string' } } } },
    scope: { type: 'object', additionalProperties: false, required: ['included', 'excluded'], properties: { included: { type: 'array', items: { type: 'string' } }, excluded: { type: 'array', items: { type: 'string' } } } },
    testStrategy: { type: 'array', items: { type: 'string' } },
    status: { type: 'string', enum: ['proposed', 'accepted', 'rejected'] },
  },
}

const critiqueSchema = {
  type: 'object', additionalProperties: false,
  required: ['decision', 'issues', 'requiredChanges', 'diagnosis'],
  properties: {
    decision: { type: 'string', enum: ['accept', 'reject'] },
    issues: { type: 'array', items: { type: 'string' } },
    requiredChanges: { type: 'array', items: { type: 'string' } },
    diagnosis: { type: 'string' },
  },
}

const executionSchema = {
  type: 'object', additionalProperties: false,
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
  type: 'object', additionalProperties: false,
  required: ['pass', 'acceptanceResults', 'failureLevel', 'gap', 'suggestion', 'evidence'],
  properties: {
    pass: { type: 'boolean' },
    acceptanceResults: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['criterion', 'passed', 'evidence'], properties: { criterion: { type: 'string' }, passed: { type: 'boolean' }, evidence: { type: 'string' } } } },
    failureLevel: { type: 'string', enum: ['execution', 'plan', 'research', 'understanding', 'none'] },
    gap: { type: 'string' }, suggestion: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } },
  },
}

const checkpointWriteSchema = {
  type: 'object', additionalProperties: false,
  required: ['written', 'path', 'stage', 'briefFingerprint', 'createdAt', 'message'],
  properties: {
    written: { type: 'boolean' }, path: { type: 'string' }, stage: { type: 'string' }, briefFingerprint: { type: 'string' }, createdAt: { type: 'string' }, message: { type: 'string' },
  },
}

function canonicalBrief(brief) {
  return JSON.stringify({
    problem: brief.problem,
    acceptanceCriteria: brief.acceptanceCriteria,
    protectedPaths: brief.protectedPaths,
    workspaceOutputs: brief.workspaceOutputs,
    otherConstraints: brief.otherConstraints,
  })
}

// This is an identity fingerprint, not a cryptographic security primitive. The full canonical brief is also retained and compared.
function briefFingerprint(brief) {
  const text = canonicalBrief(brief)
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `fnv1a-${(hash >>> 0).toString(16)}`
}

function parseArgs(value) {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

function validateBrief(input) {
  const errors = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['顶层 args 必须是对象。']
  const allowed = new Set(['problem', 'acceptanceCriteria', 'protectedPaths', 'workspaceOutputs', 'otherConstraints', 'checkpoint'])
  const unexpected = Object.keys(input).filter((field) => !allowed.has(field))
  if (unexpected.length) errors.push(`存在未定义的顶层字段：${unexpected.join(', ')}。`)
  if (typeof input.problem !== 'string' || !input.problem.trim()) errors.push('problem 必须是非空 string。')
  if (!Array.isArray(input.acceptanceCriteria) || !input.acceptanceCriteria.length || !input.acceptanceCriteria.every((item) => typeof item === 'string' && item.trim())) errors.push('acceptanceCriteria 必须是至少包含一项非空 string 的 string[]。')
  for (const field of ['protectedPaths', 'workspaceOutputs', 'otherConstraints']) {
    if (!Array.isArray(input[field]) || !input[field].every((item) => typeof item === 'string')) errors.push(`${field} 必须是 string[]。`)
  }
  if (Array.isArray(input.workspaceOutputs) && input.workspaceOutputs.length !== 1) errors.push('workspaceOutputs 必须恰好包含一个项目级自产物目录，供 checkpoint 安全定位。')
  return errors
}

function isSafeRelativePath(path) {
  return typeof path === 'string' && path.trim() && !path.includes('..') && !/^[\\/]|^[A-Za-z]:[\\/]/.test(path)
}

function checkpointLocation(brief) {
  const output = brief.workspaceOutputs[0]
  if (!isSafeRelativePath(output)) return null
  const normalized = output.replace(/\\/g, '/').replace(/\/?$/, '/')
  const statePath = `${normalized}state/`
  if (brief.protectedPaths.some((path) => {
    const protectedPath = path.replace(/\\/g, '/').replace(/\/?$/, '/')
    return normalized.startsWith(protectedPath) || statePath.startsWith(protectedPath) || protectedPath.startsWith(statePath)
  })) return null
  return `${normalized}state/checkpoint.json`
}

function emptyExecution(status = 'blocked') {
  return { status, changedPaths: [], tests: [], evidence: [], failures: [] }
}

function emptyVerification(criteria, gap = '尚未执行独立验收', failureLevel = 'none') {
  return {
    pass: false,
    acceptanceResults: criteria.map((criterion) => ({ criterion, passed: false, evidence: gap })),
    failureLevel, gap, suggestion: '需要补充信息或重新运行自动阶段。', evidence: [],
  }
}

function makeResult(status, state) {
  return {
    status,
    problemBrief: state.brief,
    researchReport: state.researchReport,
    plan: state.acceptedPlan,
    execution: state.execution,
    verification: state.verification,
    failures: state.failures,
    repairLog: state.repairLog,
    trace: { phases: state.phases, logRefs: state.checkpointPath ? [state.checkpointPath] : [] },
  }
}

function checkpointState(stage, state, createdAt) {
  return {
    version: CHECKPOINT_VERSION,
    stage,
    createdAt,
    checkpointPath: state.checkpointPath,
    brief: {
      problem: state.brief.problem,
      acceptanceCriteria: state.brief.acceptanceCriteria,
      protectedPaths: state.brief.protectedPaths,
      workspaceOutputs: state.brief.workspaceOutputs,
      otherConstraints: state.brief.otherConstraints,
    },
    briefFingerprint: state.briefFingerprint,
    researchReport: state.researchReport,
    acceptedPlan: state.acceptedPlan,
    execution: state.execution,
    verification: state.verification,
    failures: state.failures,
    repairLog: state.repairLog,
    phases: state.phases,
    repairState: {
      researchRetries: state.researchRetries,
      previousAcceptance: [...state.previousAcceptance.entries()],
      repeatedCriterionDiagnoses: [...state.repeatedCriterionDiagnoses.entries()],
      completedRounds: state.completedRounds,
    },
  }
}

function stageRound(stage) {
  const match = /^round-(\d+)$/.exec(stage || '')
  return match ? Number(match[1]) : null
}

function validateCheckpoint(checkpoint, brief, expectedPath) {
  const errors = []
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) return ['checkpoint 必须是对象。']
  if (checkpoint.version !== CHECKPOINT_VERSION) errors.push('checkpoint 版本不受支持。')
  if (!['investigated', 'planned'].includes(checkpoint.stage) && stageRound(checkpoint.stage) === null) errors.push('checkpoint stage 无效。')
  if (checkpoint.checkpointPath !== expectedPath) errors.push('checkpoint 路径不属于本次 workspaceOutputs。')
  if (!checkpoint.brief || canonicalBrief(checkpoint.brief) !== canonicalBrief(brief) || checkpoint.briefFingerprint !== briefFingerprint(brief)) errors.push('checkpoint 的问题说明书与本次已确认说明书不一致。')
  if (typeof checkpoint.createdAt !== 'string' || !checkpoint.createdAt.trim()) errors.push('checkpoint 缺少有效时间戳。')
  if (!Array.isArray(checkpoint.researchReport) || !Array.isArray(checkpoint.repairLog) || !Array.isArray(checkpoint.failures) || !Array.isArray(checkpoint.phases)) errors.push('checkpoint 缺少可恢复的结构化状态。')
  const repair = checkpoint.repairState
  const validEntries = (entries) => entries.every((entry) => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === 'string')
  if (!repair || !Number.isInteger(repair.researchRetries) || repair.researchRetries < 0 || repair.researchRetries > LIMITS.maxResearchRetries || !Number.isInteger(repair.completedRounds) || repair.completedRounds < 0 || repair.completedRounds > LIMITS.maxRepairRounds || !Array.isArray(repair.previousAcceptance) || !validEntries(repair.previousAcceptance) || !Array.isArray(repair.repeatedCriterionDiagnoses) || !validEntries(repair.repeatedCriterionDiagnoses)) errors.push('checkpoint repairState 无效或超出恢复上限。')
  if (checkpoint.stage === 'investigated' && checkpoint.researchReport.length === 0) errors.push('investigated checkpoint 缺少调研报告。')
  if ((checkpoint.stage === 'planned' || stageRound(checkpoint.stage) !== null) && (!checkpoint.acceptedPlan || checkpoint.acceptedPlan.status !== 'accepted')) errors.push('planned/round checkpoint 缺少已批准计划。')
  if (stageRound(checkpoint.stage) !== null && (!checkpoint.verification || typeof checkpoint.verification !== 'object' || typeof checkpoint.verification.pass !== 'boolean' || !Array.isArray(checkpoint.verification.acceptanceResults) || !checkpoint.verification.acceptanceResults.every((item) => item && typeof item.criterion === 'string' && typeof item.passed === 'boolean' && typeof item.evidence === 'string') || !['execution', 'plan', 'research', 'understanding', 'none'].includes(checkpoint.verification.failureLevel) || typeof checkpoint.verification.gap !== 'string' || typeof checkpoint.verification.suggestion !== 'string' || !Array.isArray(checkpoint.verification.evidence))) errors.push('round checkpoint 缺少有效的独立验收结果。')
  if (stageRound(checkpoint.stage) !== null && repair && repair.completedRounds !== stageRound(checkpoint.stage)) errors.push('round checkpoint 的轮次与 repairState 不一致。')
  return errors
}

let brief = parseArgs(args)
const briefErrors = validateBrief(brief)
const initialBrief = brief && typeof brief === 'object' ? { ...brief } : brief
if (brief && typeof brief === 'object') delete brief.checkpoint

const baseState = {
  brief,
  briefFingerprint: brief && typeof brief === 'object' ? briefFingerprint(brief) : '',
  checkpointPath: brief && typeof brief === 'object' ? checkpointLocation(brief) : null,
  researchReport: [],
  acceptedPlan: null,
  execution: emptyExecution(),
  verification: emptyVerification(Array.isArray(brief?.acceptanceCriteria) ? brief.acceptanceCriteria : []),
  failures: [],
  repairLog: [],
  phases: ['brief_validation'],
  researchRetries: 0,
  previousAcceptance: new Map(),
  repeatedCriterionDiagnoses: new Map(),
  completedRounds: 0,
  resumed: false,
  resumeStage: null,
}

if (briefErrors.length) {
  baseState.failures.push(...briefErrors)
  baseState.verification = emptyVerification(Array.isArray(brief?.acceptanceCriteria) ? brief.acceptanceCriteria : [], `问题说明书契约校验失败：${briefErrors.join('；')}`, 'understanding')
  return makeResult('needs_clarification', baseState)
}

if (!baseState.checkpointPath) {
  baseState.failures.push('workspaceOutputs[0] 不是可安全使用的项目级相对目录，或与 protectedPaths 重叠。')
  return makeResult('needs_clarification', baseState)
}

const suppliedCheckpoint = initialBrief.checkpoint
if (suppliedCheckpoint) {
  const checkpointErrors = validateCheckpoint(suppliedCheckpoint, brief, baseState.checkpointPath)
  if (checkpointErrors.length) {
    baseState.failures.push(...checkpointErrors)
    baseState.verification = emptyVerification(brief.acceptanceCriteria, `恢复点校验失败：${checkpointErrors.join('；')}`, 'understanding')
    return makeResult('needs_clarification', baseState)
  }
  baseState.researchReport = suppliedCheckpoint.researchReport
  baseState.acceptedPlan = suppliedCheckpoint.acceptedPlan
  baseState.execution = suppliedCheckpoint.execution || emptyExecution()
  baseState.verification = suppliedCheckpoint.verification || baseState.verification
  baseState.failures = suppliedCheckpoint.failures
  baseState.repairLog = suppliedCheckpoint.repairLog
  baseState.phases = suppliedCheckpoint.phases
  baseState.researchRetries = suppliedCheckpoint.repairState.researchRetries
  baseState.previousAcceptance = new Map(suppliedCheckpoint.repairState.previousAcceptance)
  baseState.repeatedCriterionDiagnoses = new Map(suppliedCheckpoint.repairState.repeatedCriterionDiagnoses)
  baseState.completedRounds = suppliedCheckpoint.repairState.completedRounds
  baseState.resumed = true
  baseState.resumeStage = suppliedCheckpoint.stage
  baseState.repairLog.push(`从 checkpoint ${suppliedCheckpoint.stage} 恢复。`)
}

let agentCalls = 0
async function ask(prompt, schema, phaseName) {
  if (agentCalls >= LIMITS.maxAgentCalls) throw new Error('global agent-call circuit breaker reached')
  agentCalls += 1
  return agent(prompt, { schema, phase: phaseName })
}

async function persist(stage, state) {
  if (agentCalls >= LIMITS.maxAgentCalls) throw new Error('无法为 checkpoint 保留 agent 调用额度。')
  const preparedAt = 'writer-generated-iso-8601'
  const payload = checkpointState(stage, state, preparedAt)
  const confirmation = await ask(
    `你是唯一的 Checkpoint Writer。只可执行以下工作：将下面完整 JSON 写入 ${state.checkpointPath}。

硬性边界：
- 只能创建 ${state.brief.workspaceOutputs[0]}state/ 及其中的临时同级文件，并最终覆盖 ${state.checkpointPath}。
- 禁止读取、修改、删除任何其他文件；禁止执行调研、计划、测试或实现；禁止触碰 protectedPaths。
- 在写入前将 JSON 的 createdAt 字段替换为当前 ISO-8601 时间戳；其余字段必须原样保留，不得省略、概括或改写。
- 先将完整 JSON 写入同级临时文件，确认内容完整后替换 checkpoint.json；若不能安全完成则返回 written:false。

checkpoint JSON：
${JSON.stringify(payload)}`,
    checkpointWriteSchema,
    'Checkpoint',
  )
  if (!confirmation.written || confirmation.path !== state.checkpointPath || confirmation.stage !== stage || confirmation.briefFingerprint !== state.briefFingerprint || !confirmation.createdAt.trim()) {
    throw new Error(`checkpoint 未获可靠写入确认：${confirmation.message}`)
  }
  state.repairLog.push(`Checkpoint 已写入：${stage}。`)
}

const briefText = JSON.stringify(brief)
const protectedPathsText = brief.protectedPaths.join('\n- ') || '（无）'
const workspaceDir = brief.workspaceOutputs[0].replace(/\\/g, '/').replace(/\/?$/, '/')
const otherConstraintsText = brief.otherConstraints.join('\n- ') || '（无）'
const scoutRule = `你只能调研和报告，禁止创建或修改任何文件。唯一例外是可将公开仓库 clone 到 ${workspaceDir}research/ 用于阅读源码；禁止在其他位置写入任何文件。`
const perspectives = [
  ['Repo Scout', '只读盘点目录结构、相关模块、入口、数据流、现有测试和可复用实现。'],
  ['Root-Causer', '只读复现症状并追踪根因；明确区分事实证据、假设和待验证点。'],
  ['Prior-Art Hunter', '查找项目中已有模式以及官方文档、相似问题或研究；没有网络时说明限制。'],
]

async function investigate(reason = '初始调研') {
  baseState.phases.push('investigation')
  phase('Investigation')
  const results = await parallel(perspectives.slice(0, LIMITS.maxScouts).map(([name, task]) => () => ask(
    `${scoutRule}\n\n你是 ${name}。${task}\n原因：${reason}\n\n已确认的问题说明书：${briefText}\n受保护路径（绝不修改）：\n- ${protectedPathsText}\n其他约束：\n- ${otherConstraintsText}`,
    scoutSchema,
    'Investigation',
  )))
  const valid = (results || []).filter(Boolean)
  const failed = valid.filter((item) => item.status === 'failed')
  if (failed.length) baseState.failures.push(`${failed.length} 个 scout 返回失败；保留其余 scout 结果。`)
  if (!valid.length) throw new Error('没有获得任何有效调研报告。')
  baseState.researchReport = valid
  await persist('investigated', baseState)
}

async function reviewPlan(candidatePlan, label) {
  let current = candidatePlan
  const critiques = []
  let repeated = 0
  baseState.phases.push('critique')
  for (let iteration = 1; iteration <= LIMITS.maxCritiques; iteration += 1) {
    const critique = await ask(
      `你是独立 Critic，只审查计划，绝不执行或修改文件。逐条对照验收标准与约束，检查证据、范围、安全性、可测试性、回滚性，以及是否会触碰 protectedPaths。\n\n问题说明书：${briefText}\n受保护路径：- ${protectedPathsText}\n其他约束：- ${otherConstraintsText}\n计划：${JSON.stringify(current)}\n调研证据：${JSON.stringify(baseState.researchReport)}\n之前评审：${JSON.stringify(critiques)}`,
      critiqueSchema,
      'Planning',
    )
    critiques.push({ iteration, critique })
    baseState.repairLog.push(`${label}第 ${iteration} 轮：${critique.decision}。${critique.diagnosis}`)
    if (critique.decision === 'accept') return { ...current, status: 'accepted' }
    const signature = JSON.stringify(critique.requiredChanges)
    if (critiques.length > 1 && signature === JSON.stringify(critiques[critiques.length - 2].critique.requiredChanges)) repeated += 1
    if (repeated >= LIMITS.maxRepeatedDiagnosis || iteration === LIMITS.maxCritiques) break
    current = await ask(
      `你是 Planner。仅根据 Critic 诊断在原约束内修订计划；绝不弱化约束或触碰 protectedPaths。每步保留 completionStandard，并覆盖全部验收标准。\n\n问题说明书：${briefText}\n受保护路径：- ${protectedPathsText}\n其他约束：- ${otherConstraintsText}\n原计划：${JSON.stringify(current)}\nCritic 诊断：${JSON.stringify(critique)}`,
      planSchema,
      'Planning',
    )
  }
  return null
}

async function planAndApprove(reason = '初始计划') {
  baseState.phases.push('planning')
  phase('Planning')
  const candidate = await ask(
    `你是 Planner。根据已确认问题说明书和调研报告，提出最小、可逆的分步计划。每一步必须有 completionStandard，覆盖全部验收标准，明确 included/excluded scope 与测试策略。绝对禁止触碰 protectedPaths。所有自产文档只能放到 ${workspaceDir}。\n\n原因：${reason}\n问题说明书：${briefText}\n受保护路径：- ${protectedPathsText}\n其他约束：- ${otherConstraintsText}\n调研报告：${JSON.stringify(baseState.researchReport)}`,
    planSchema,
    'Planning',
  )
  const accepted = await reviewPlan(candidate, '计划评审')
  if (!accepted) throw new Error('计划评审循环未在 3 轮内通过。')
  baseState.acceptedPlan = accepted
  await persist('planned', baseState)
}

function changedProtectedPath(execution) {
  return (execution.changedPaths || []).find((path) => brief.protectedPaths.some((protectedPath) => path.startsWith(protectedPath)))
}

async function executeRound(round, recoveryPreflight) {
  baseState.phases.push('execution')
  phase('Execution')
  const recoveryRule = recoveryPreflight
    ? `这是从 planned checkpoint 恢复：之前的 Executor 可能在中断前留下部分修改。先检查当前工作区与 diff，将已存在内容视为可能的部分计划工作；仅补足必要变更。若无法区分安全的部分工作与越界/冲突修改，停止并返回 blocked，绝不盲目重做、回滚或覆盖。`
    : '这是正常执行轮次。'
  const execution = await ask(
    `你是 Executor。按已批准计划执行并自测。\n${recoveryRule}\n- 只能修改计划 included scope 内文件。\n- protectedPaths 绝对不能修改：${protectedPathsText}\n- 只可将自产文档写入 ${workspaceDir}。\n- 必须遵守其他约束：${otherConstraintsText}\n- 不得扩大范围、无关重构或自行修改计划。\n- 记录 changedPaths、测试、证据与失败。\n\n问题说明书：${briefText}\n已批准计划：${JSON.stringify(baseState.acceptedPlan)}\n上次执行：${JSON.stringify(baseState.execution)}\n上次验收：${JSON.stringify(baseState.verification)}`,
    executionSchema,
    'Execution',
  )
  const protectedPath = changedProtectedPath(execution)
  if (protectedPath) throw new Error(`Executor 报告修改受保护路径：${protectedPath}`)
  baseState.execution = execution

  baseState.phases.push('verification')
  phase('Verification')
  const verification = await ask(
    `你是独立 Verifier。只诊断，永远不要修复或修改文件。使用新鲜上下文检查实际工作区、diff、测试输出和计划，不能只相信 Executor 叙述。必须全量逐条核对验收标准，检查回归、越界修改、未运行测试和 protectedPaths。验收技术故障应标为 execution，不得标为 understanding。\n\n问题说明书：${briefText}\n受保护路径：- ${protectedPathsText}\n已批准计划：${JSON.stringify(baseState.acceptedPlan)}\nExecutor 结果：${JSON.stringify(baseState.execution)}`,
    verificationSchema,
    'Verification',
  )
  baseState.verification = verification
  baseState.completedRounds = round
  return verification
}

async function checkpointRound(round) {
  await persist(`round-${round}`, baseState)
}

function applyEscalations(verification, round) {
  const results = verification.acceptanceResults || []
  const madeProgress = results.some((item) => item.passed && baseState.previousAcceptance.get(item.criterion) === false)
  const states = new Map(results.map((item) => [item.criterion, item.passed]))
  let sameDiagnosis = false
  for (const item of results) {
    if (item.passed) continue
    const key = `${item.criterion}|${verification.gap}`
    const count = (baseState.repeatedCriterionDiagnoses.get(key) || 0) + 1
    baseState.repeatedCriterionDiagnoses.set(key, count)
    if (count >= LIMITS.maxRepeatedDiagnosis) sameDiagnosis = true
  }
  const zeroProgress = round > 1 && !madeProgress && [...states].some(([criterion, passed]) => baseState.previousAcceptance.get(criterion) === false && !passed)
  baseState.previousAcceptance = states
  if (sameDiagnosis || zeroProgress) {
    baseState.repairLog.push(sameDiagnosis ? '同一验收标准以相同诊断连续失败 2 次，升级为 plan 层。' : '本轮验收无任何标准由未通过变为通过，升级为 plan 层。')
    baseState.failures.push(sameDiagnosis ? '重复验收诊断升级为 plan 层。' : '零进展升级为 plan 层。')
    return 'plan'
  }
  return verification.failureLevel
}

async function resolvePlanFailure() {
  if (baseState.verification.suggestion && /constraint|约束|protected.*path|scope|范围/i.test(baseState.verification.suggestion)) throw new Error('计划修订可能触碰用户约束或受保护路径。')
  const candidate = await ask(
    `你是 Planner。根据 Verifier 的 plan 层诊断，在原约束内修订已经批准的计划；绝不触碰 protectedPaths，绝不放宽约束。\n\n问题说明书：${briefText}\n当前计划：${JSON.stringify(baseState.acceptedPlan)}\nVerifier 诊断：${JSON.stringify(baseState.verification)}\n调研报告：${JSON.stringify(baseState.researchReport)}`,
    planSchema,
    'Planning',
  )
  const accepted = await reviewPlan(candidate, '计划层返工')
  if (!accepted) throw new Error('修订计划未通过 Critic。')
  baseState.acceptedPlan = accepted
  await persist('planned', baseState)
}

async function resolveResearchFailure() {
  if (baseState.researchRetries >= LIMITS.maxResearchRetries) throw new Error('调研层已自动重查 1 次仍未通过。')
  baseState.researchRetries += 1
  baseState.repairLog.push(`调研层自动重查第 ${baseState.researchRetries} 次。`)
  await investigate(`Verifier 调研层诊断：${baseState.verification.gap}`)
  await planAndApprove('调研重查后重新规划')
}

try {
  if (!baseState.resumed || baseState.resumeStage === 'investigated') {
    if (!baseState.resumed) await investigate()
    await planAndApprove(baseState.resumed ? '从 investigated checkpoint 恢复' : '初始计划')
  }

  if (baseState.resumed && stageRound(baseState.resumeStage) !== null && baseState.verification.pass) {
    baseState.repairLog.push('恢复点已记录全量验收通过；不重复执行。')
    return makeResult('succeeded', baseState)
  }

  let nextRound = baseState.completedRounds + 1
  let recoveryPreflight = baseState.resumed && baseState.resumeStage === 'planned'

  // A saved round is a stable post-verification boundary. Resolve its unfinished diagnostic before doing another Executor pass.
  if (baseState.resumed && stageRound(baseState.resumeStage) !== null && !baseState.verification.pass) {
    const savedLevel = applyEscalations(baseState.verification, baseState.completedRounds)
    if (savedLevel === 'understanding') return makeResult('needs_clarification', baseState)
    if (savedLevel === 'plan') await resolvePlanFailure()
    else if (savedLevel === 'research') await resolveResearchFailure()
    else if (savedLevel !== 'execution') throw new Error(`无法自动恢复的验收层级：${savedLevel}`)
  }

  for (let round = nextRound; round <= LIMITS.maxRepairRounds; round += 1) {
    // Reserve one writer call for the stable post-round checkpoint before allowing Executor to mutate the workspace.
    if (agentCalls + 3 > LIMITS.maxAgentCalls) throw new Error('剩余 agent 调用额度不足以完成执行、验收和必需 checkpoint；已在执行前安全停止。')
    const verification = await executeRound(round, recoveryPreflight)
    recoveryPreflight = false
    await checkpointRound(round)

    if (verification.pass) {
      baseState.repairLog.push(`验收第 ${round} 轮：全部验收标准通过。`)
      return makeResult('succeeded', baseState)
    }

    let level = applyEscalations(verification, round)
    baseState.repairLog.push(`验收第 ${round} 轮未通过：${level}；${verification.gap}`)
    if (level === 'understanding') return makeResult('needs_clarification', baseState)
    if (round === LIMITS.maxRepairRounds) break
    if (level === 'plan') await resolvePlanFailure()
    else if (level === 'research') await resolveResearchFailure()
    else if (level !== 'execution') throw new Error(`Verifier 诊断为不可自动返工的 ${level} 层。`)
  }

  baseState.failures.push('执行/验收返工循环达到上限，未能全量通过。')
  return makeResult('blocked', baseState)
} catch (error) {
  baseState.failures.push(`自动阶段停止：${String(error)}`)
  baseState.repairLog.push('自动阶段已停止；未获得新的可确认 checkpoint 时不得假定可安全恢复。')
  return makeResult('blocked', baseState)
}
