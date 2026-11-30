import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'node:crypto';
import type {
  AgentConstraints,
  ExecutionLogEntry,
  MemoryEntry,
  PlanStep,
  RiskLevel,
  StructuredGoal,
  ToolExecutionResult,
  VerificationOutcome,
  WorkspaceArtifact,
} from '../src/types/aegis.ts';
import {
  doesStepRequireApproval,
  getToolDefinition,
  TOOL_REGISTRY,
} from './toolRegistry.ts';
import { scorePlanStep } from './decisionEngine.ts';
import { recallRelevantMemories } from './memoryStore.ts';

const MODEL_ID = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets or your local .env file.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withGeminiRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('429') ||
        msg.includes('high demand') ||
        msg.includes('ECONNRESET');

      if (!isTransient || attempt === maxAttempts) {
        break;
      }
      const delayMs = 700 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  const rawMsg = lastError instanceof Error ? lastError.message : String(lastError);
  try {
    const parsed = JSON.parse(rawMsg);
    if (parsed?.error?.message) {
      throw new Error(`Gemini API (${parsed.error.code ?? 'Error'}): ${parsed.error.message}`);
    }
  } catch (parseErr) {
    if (parseErr instanceof Error && parseErr.message.startsWith('Gemini API (')) {
      throw parseErr;
    }
  }
  throw new Error(rawMsg);
}

function formatToolCatalog(): string {
  return TOOL_REGISTRY.map((t) => {
    const params = Object.entries(t.parametersSchema)
      .map(([k, v]) => `${k} (${v.type}${v.required ? ', required' : ''}): ${v.description}`)
      .join('; ');
    return `- ${t.name} [${t.permissionTier}]: ${t.description} Params: { ${params || 'none'} }`;
  }).join('\n');
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

interface RawPlannedStep {
  title: string;
  description: string;
  toolName: string;
  toolArgsJson: string;
  estimatedMinutes: number;
  dependsOnStepIndex: number | null;
  whySelected: string;
  alternativesConsidered: Array<{ option: string; rejectedBecause: string }>;
  expectedOutcome: string;
  verificationCriteria: string;
  riskLevel: RiskLevel;
  riskJustification: string;
  confidence: number;
}

interface RawGoalPlanResponse {
  title: string;
  objective: string;
  domain: string;
  deadlineHours: number | null;
  deadlineLabel: string;
  urgency: number;
  importance: number;
  constraints: string[];
  successCriteria: string[];
  decisionSummary: string;
  steps: RawPlannedStep[];
}

export async function extractGoalAndCreatePlan(
  rawCommand: string,
  constraints: AgentConstraints,
  memories: MemoryEntry[],
  artifacts: WorkspaceArtifact[]
): Promise<{ goal: StructuredGoal; agentSummary: string }> {
  const ai = getGeminiClient();
  const relevantMemories = recallRelevantMemories(memories, rawCommand, 6);
  const memoryBlock =
    relevantMemories.length > 0
      ? relevantMemories
          .map((m) => `- [${m.kind}] ${m.title}: ${m.content}`)
          .join('\n')
      : '- None yet.';
  const artifactNames =
    artifacts.length > 0 ? artifacts.map((a) => `${a.name} (${a.sizeBytes}B)`).join(', ') : 'None';

  const systemInstruction = [
    'You are AEGIS (Autonomous AI Decision & Execution System), a disciplined engineering & operations agent.',
    'Given a user goal, extract structured requirements, constraints, urgency, importance, and build an actionable 3 to 5 step execution plan.',
    'STRICT RULES:',
    '1. Every step MUST use an exact toolName from the Available Tools list.',
    '2. toolArgsJson MUST be a valid JSON object string matching that tool parametersSchema.',
    '3. Keep workspace writes inside simple filenames (no path traversal) and external HTTP probes strictly to real public https:// URLs.',
    '4. Respect operator constraints: if allowExternalNetwork is false, do not plan web_http_probe or webhook_dispatch; if allowWorkspaceWrite is false, avoid workspace_write_artifact.',
    '5. Provide honest, specific explainability for why each tool was chosen over alternatives, and concrete verificationCriteria that can be checked after execution.',
    '6. Keep response concise and grounded.',
  ].join('\n');

  const prompt = [
    `USER GOAL COMMAND:\n"${rawCommand}"`,
    `\nOPERATOR CONSTRAINTS:\n- Available Time Budget: ${constraints.availableHours} hours\n- Max Actions Per Run: ${constraints.maxActionsPerRun}\n- Autonomy Mode: ${constraints.autonomyMode}\n- Allow External Network: ${constraints.allowExternalNetwork}\n- Allow Workspace Write: ${constraints.allowWorkspaceWrite}`,
    `\nEXISTING WORKSPACE ARTIFACTS:\n${artifactNames}`,
    `\nRECALLED PERSISTENT MEMORY:\n${memoryBlock}`,
    `\nAVAILABLE TOOLS:\n${formatToolCatalog()}`,
  ].join('\n');

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: MODEL_ID,
      contents: prompt,
      config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Concise 4-8 word goal title' },
          objective: { type: Type.STRING, description: 'Clear operational objective statement' },
          domain: { type: Type.STRING, description: 'Domain category e.g. Operations, Engineering, Security, Research' },
          deadlineHours: { type: Type.NUMBER, nullable: true, description: 'Estimated hours until deadline, or null if unspecified' },
          deadlineLabel: { type: Type.STRING, description: 'Human-readable deadline label e.g. Due in 4h or Flexible' },
          urgency: { type: Type.INTEGER, description: 'Urgency score 0-100' },
          importance: { type: Type.INTEGER, description: 'Importance score 0-100' },
          constraints: { type: Type.ARRAY, items: { type: Type.STRING } },
          successCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
          decisionSummary: { type: Type.STRING, description: '1-2 sentence explanation of how AEGIS prioritized and scoped the plan' },
          steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                toolName: { type: Type.STRING },
                toolArgsJson: { type: Type.STRING, description: 'JSON object string of arguments for toolName' },
                estimatedMinutes: { type: Type.INTEGER },
                dependsOnStepIndex: { type: Type.INTEGER, nullable: true },
                whySelected: { type: Type.STRING },
                alternativesConsidered: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      option: { type: Type.STRING },
                      rejectedBecause: { type: Type.STRING },
                    },
                    required: ['option', 'rejectedBecause'],
                  },
                },
                expectedOutcome: { type: Type.STRING },
                verificationCriteria: { type: Type.STRING },
                riskLevel: { type: Type.STRING, description: 'low, medium, or high' },
                riskJustification: { type: Type.STRING },
                confidence: { type: Type.NUMBER, description: '0.0 to 1.0' },
              },
              required: [
                'title',
                'description',
                'toolName',
                'toolArgsJson',
                'estimatedMinutes',
                'whySelected',
                'alternativesConsidered',
                'expectedOutcome',
                'verificationCriteria',
                'riskLevel',
                'riskJustification',
                'confidence',
              ],
            },
          },
        },
        required: [
          'title',
          'objective',
          'domain',
          'deadlineLabel',
          'urgency',
          'importance',
          'constraints',
          'successCriteria',
          'decisionSummary',
          'steps',
        ],
      },
    },
  })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as RawGoalPlanResponse;
  const now = new Date();
  const isoNow = now.toISOString();
  const goalId = `goal-${crypto.randomUUID().slice(0, 8)}`;

  const deadlineIso =
    typeof parsed.deadlineHours === 'number' && parsed.deadlineHours > 0
      ? new Date(now.getTime() + parsed.deadlineHours * 3_600_000).toISOString()
      : null;

  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps.slice(0, 6) : [];
  const stepIds = rawSteps.map((_, idx) => `step-${goalId.slice(5)}-${idx + 1}`);

  const partialGoal: StructuredGoal = {
    id: goalId,
    rawCommand,
    title: parsed.title || 'Structured Autonomous Goal',
    objective: parsed.objective || rawCommand,
    domain: parsed.domain || 'Operations',
    deadlineIso,
    deadlineLabel: parsed.deadlineLabel || (deadlineIso ? `Due in ${parsed.deadlineHours}h` : 'Flexible'),
    urgency: Math.min(100, Math.max(10, Number(parsed.urgency ?? 70))),
    importance: Math.min(100, Math.max(10, Number(parsed.importance ?? 75))),
    estimatedTotalMinutes: 0,
    constraints: Array.isArray(parsed.constraints) ? parsed.constraints : [],
    successCriteria: Array.isArray(parsed.successCriteria) ? parsed.successCriteria : [],
    status: 'active',
    priorityScore: 0,
    decisionSummary: parsed.decisionSummary || 'Plan generated from user command.',
    replanCount: 0,
    createdAt: isoNow,
    updatedAt: isoNow,
    steps: [],
  };

  const builtSteps: PlanStep[] = rawSteps.map((raw, idx) => {
    const validTool = getToolDefinition(raw.toolName) ?? getToolDefinition('memory_recall')!;
    const requiresApproval = doesStepRequireApproval(validTool.permissionTier, constraints);
    const deps: string[] = [];
    if (
      typeof raw.dependsOnStepIndex === 'number' &&
      raw.dependsOnStepIndex >= 0 &&
      raw.dependsOnStepIndex < idx
    ) {
      deps.push(stepIds[raw.dependsOnStepIndex]);
    } else if (idx > 0 && raw.dependsOnStepIndex !== null) {
      deps.push(stepIds[idx - 1]);
    }

    const riskLevel: RiskLevel =
      raw.riskLevel === 'high' || raw.riskLevel === 'medium' ? raw.riskLevel : 'low';

    const step: PlanStep = {
      id: stepIds[idx],
      goalId,
      order: idx + 1,
      title: raw.title,
      description: raw.description,
      toolName: validTool.name,
      toolArgs: safeParseJsonObject(raw.toolArgsJson || '{}'),
      permissionTier: validTool.permissionTier,
      requiresApproval,
      approvalStatus: requiresApproval ? 'pending' : 'approved',
      status: requiresApproval && deps.length === 0 ? 'awaiting_approval' : 'pending',
      estimatedMinutes: Math.max(1, Math.min(240, Number(raw.estimatedMinutes ?? 10))),
      dependencies: deps,
      priorityBreakdown: {
        urgency: partialGoal.urgency,
        deadlineProximity: 50,
        importance: partialGoal.importance,
        resourceFit: 80,
        dependencyReadiness: deps.length === 0 ? 100 : 20,
        totalScore: 0,
        formulaSummary: '',
      },
      explainability: {
        whySelected: raw.whySelected,
        alternativesConsidered: Array.isArray(raw.alternativesConsidered)
          ? raw.alternativesConsidered
          : [],
        expectedOutcome: raw.expectedOutcome,
        verificationCriteria: raw.verificationCriteria,
        riskLevel,
        riskJustification: raw.riskJustification,
        confidence: Math.min(1, Math.max(0.1, Number(raw.confidence ?? 0.85))),
      },
      retryCount: 0,
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    const scored = scorePlanStep(partialGoal, step, constraints);
    step.priorityBreakdown = scored.breakdown;
    return step;
  });

  partialGoal.steps = builtSteps;
  partialGoal.estimatedTotalMinutes = builtSteps.reduce((sum, s) => sum + s.estimatedMinutes, 0);

  const gatedCount = builtSteps.filter((s) => s.requiresApproval).length;
  const agentSummary = `Structured goal "${partialGoal.title}" with ${builtSteps.length} step(s) (${gatedCount} gated for operator approval). ${partialGoal.decisionSummary}`;

  return { goal: partialGoal, agentSummary };
}

export async function verifyStepExecution(
  goal: StructuredGoal,
  step: PlanStep,
  result: ToolExecutionResult
): Promise<VerificationOutcome> {
  const checkedAt = new Date().toISOString();

  // Fast deterministic check if the tool execution itself failed
  if (!result.ok) {
    return {
      verified: false,
      confidence: 0.98,
      summary: `Verification failed: ${result.errorMessage || result.summary}`,
      evidence: JSON.stringify(result.output ?? { errorCode: result.errorCode, errorMessage: result.errorMessage }),
      discrepancy: result.errorMessage || 'Tool execution returned non-ok result.',
      recommendedAction: step.retryCount < 1 && result.errorCode === 'HTTP_503' ? 'retry' : 'replan',
      checkedAt,
    };
  }

  const ai = getGeminiClient();
  const prompt = [
    `GOAL: ${goal.title} — ${goal.objective}`,
    `STEP: ${step.title} (Tool: ${step.toolName})`,
    `EXPECTED OUTCOME: ${step.explainability.expectedOutcome}`,
    `VERIFICATION CRITERIA: ${step.explainability.verificationCriteria}`,
    `ACTUAL EXECUTION RESULT:\n${JSON.stringify(result, null, 2)}`,
    'Evaluate strictly whether the actual execution result satisfies the verification criteria.',
  ].join('\n\n');

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: MODEL_ID,
      contents: prompt,
      config: {
      systemInstruction:
        'You are the AEGIS Verification Auditor. Compare actual tool output against verificationCriteria. Flag discrepancies honestly.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          verified: { type: Type.BOOLEAN },
          confidence: { type: Type.NUMBER },
          summary: { type: Type.STRING },
          evidence: { type: Type.STRING },
          discrepancy: { type: Type.STRING, nullable: true },
          recommendedAction: { type: Type.STRING, description: 'proceed, retry, replan, or escalate' },
        },
        required: ['verified', 'confidence', 'summary', 'evidence', 'recommendedAction'],
      },
    },
  })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    verified: boolean;
    confidence: number;
    summary: string;
    evidence: string;
    discrepancy?: string | null;
    recommendedAction: string;
  };

  const action = (['proceed', 'retry', 'replan', 'escalate'].includes(parsed.recommendedAction)
    ? parsed.recommendedAction
    : parsed.verified
      ? 'proceed'
      : 'replan') as VerificationOutcome['recommendedAction'];

  return {
    verified: Boolean(parsed.verified),
    confidence: Math.min(1, Math.max(0, Number(parsed.confidence ?? 0.9))),
    summary: parsed.summary || 'Verification completed.',
    evidence: parsed.evidence || result.summary,
    discrepancy: parsed.discrepancy ?? null,
    recommendedAction: action,
    checkedAt,
  };
}

interface RawReplanResponse {
  diagnosis: string;
  adaptationStrategy: string;
  learnedMemory: {
    title: string;
    content: string;
    tags: string[];
  };
  recoverySteps: Array<{
    title: string;
    description: string;
    toolName: string;
    toolArgsJson: string;
    estimatedMinutes: number;
    whySelected: string;
    alternativesConsidered: Array<{ option: string; rejectedBecause: string }>;
    expectedOutcome: string;
    verificationCriteria: string;
    riskLevel: RiskLevel;
    riskJustification: string;
    confidence: number;
  }>;
}

export async function replanAfterFailure(
  goal: StructuredGoal,
  failedStep: PlanStep,
  failureReason: string,
  constraints: AgentConstraints,
  memories: MemoryEntry[]
): Promise<{
  diagnosis: string;
  adaptationStrategy: string;
  recoverySteps: PlanStep[];
  learnedMemory: MemoryEntry;
}> {
  const ai = getGeminiClient();
  const relevantMemories = recallRelevantMemories(memories, `${goal.title} ${failureReason}`, 4);

  const prompt = [
    `GOAL: ${goal.title}\nOBJECTIVE: ${goal.objective}`,
    `FAILED / REJECTED STEP (Order ${failedStep.order}): ${failedStep.title}\nTool: ${failedStep.toolName}\nArgs: ${JSON.stringify(failedStep.toolArgs)}\nFAILURE REASON: ${failureReason}`,
    `CURRENT CONSTRAINTS:\n- Available Hours: ${constraints.availableHours}\n- Autonomy Mode: ${constraints.autonomyMode}\n- External Network Allowed: ${constraints.allowExternalNetwork}\n- Workspace Write Allowed: ${constraints.allowWorkspaceWrite}`,
    `RECALLED MEMORIES:\n${relevantMemories.map((m) => `- [${m.kind}] ${m.title}: ${m.content}`).join('\n')}`,
    `AVAILABLE TOOLS:\n${formatToolCatalog()}`,
    'Design 1 to 2 safe, realistic recovery steps that adapt around this failure without repeating the exact same failing action.',
  ].join('\n\n');

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: MODEL_ID,
      contents: prompt,
      config: {
      systemInstruction:
        'You are the AEGIS Dynamic Replanning Engine. Diagnose why a step failed or was rejected, formulate a pragmatic recovery plan using valid tools, and distill a reusable failure lesson for persistent memory.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          diagnosis: { type: Type.STRING },
          adaptationStrategy: { type: Type.STRING },
          learnedMemory: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              content: { type: Type.STRING },
              tags: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'content', 'tags'],
          },
          recoverySteps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                toolName: { type: Type.STRING },
                toolArgsJson: { type: Type.STRING },
                estimatedMinutes: { type: Type.INTEGER },
                whySelected: { type: Type.STRING },
                alternativesConsidered: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      option: { type: Type.STRING },
                      rejectedBecause: { type: Type.STRING },
                    },
                    required: ['option', 'rejectedBecause'],
                  },
                },
                expectedOutcome: { type: Type.STRING },
                verificationCriteria: { type: Type.STRING },
                riskLevel: { type: Type.STRING },
                riskJustification: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
              },
              required: [
                'title',
                'description',
                'toolName',
                'toolArgsJson',
                'estimatedMinutes',
                'whySelected',
                'alternativesConsidered',
                'expectedOutcome',
                'verificationCriteria',
                'riskLevel',
                'riskJustification',
                'confidence',
              ],
            },
          },
        },
        required: ['diagnosis', 'adaptationStrategy', 'learnedMemory', 'recoverySteps'],
      },
    },
  })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as RawReplanResponse;
  const isoNow = new Date().toISOString();
  const baseOrder = failedStep.order;

  const recoverySteps: PlanStep[] = (parsed.recoverySteps || []).slice(0, 2).map((raw, idx) => {
    const validTool = getToolDefinition(raw.toolName) ?? getToolDefinition('system_health_check')!;
    const requiresApproval = doesStepRequireApproval(validTool.permissionTier, constraints);
    const id = `step-rec-${crypto.randomUUID().slice(0, 8)}`;
    const riskLevel: RiskLevel =
      raw.riskLevel === 'high' || raw.riskLevel === 'medium' ? raw.riskLevel : 'low';

    const step: PlanStep = {
      id,
      goalId: goal.id,
      order: baseOrder + idx + 1,
      title: raw.title,
      description: raw.description,
      toolName: validTool.name,
      toolArgs: safeParseJsonObject(raw.toolArgsJson || '{}'),
      permissionTier: validTool.permissionTier,
      requiresApproval,
      approvalStatus: requiresApproval ? 'pending' : 'approved',
      status: requiresApproval ? 'awaiting_approval' : 'pending',
      estimatedMinutes: Math.max(1, Math.min(120, Number(raw.estimatedMinutes ?? 8))),
      dependencies: idx === 0 ? [...failedStep.dependencies] : [],
      priorityBreakdown: {
        urgency: goal.urgency,
        deadlineProximity: 75,
        importance: goal.importance,
        resourceFit: 85,
        dependencyReadiness: 100,
        totalScore: 82,
        formulaSummary: '',
      },
      explainability: {
        whySelected: raw.whySelected,
        alternativesConsidered: Array.isArray(raw.alternativesConsidered)
          ? raw.alternativesConsidered
          : [],
        expectedOutcome: raw.expectedOutcome,
        verificationCriteria: raw.verificationCriteria,
        riskLevel,
        riskJustification: raw.riskJustification,
        confidence: Math.min(1, Math.max(0.1, Number(raw.confidence ?? 0.84))),
      },
      retryCount: 0,
      adaptedFromStepId: failedStep.id,
      createdAt: isoNow,
      updatedAt: isoNow,
    };

    if (idx > 0) {
      // Chain second recovery step after first recovery step
      step.dependencies = [recoverySteps[idx - 1]?.id].filter(Boolean) as string[];
    }
    return step;
  });

  const learnedMemory: MemoryEntry = {
    id: `mem-${crypto.randomUUID().slice(0, 8)}`,
    kind: 'failure_lesson',
    title: parsed.learnedMemory?.title || `Recovery from ${failedStep.toolName} failure`,
    content: parsed.learnedMemory?.content || parsed.adaptationStrategy,
    tags: Array.isArray(parsed.learnedMemory?.tags)
      ? parsed.learnedMemory.tags
      : ['recovery', failedStep.toolName],
    importance: 90,
    sourceGoalId: goal.id,
    createdAt: isoNow,
    referenceCount: 0,
  };

  return {
    diagnosis: parsed.diagnosis || failureReason,
    adaptationStrategy: parsed.adaptationStrategy || 'Generated recovery plan.',
    recoverySteps,
    learnedMemory,
  };
}

export async function interpretConversationalCommand(
  message: string,
  context: {
    constraints: AgentConstraints;
    goals: StructuredGoal[];
    memories: MemoryEntry[];
    recentLogs: ExecutionLogEntry[];
  }
): Promise<{
  intent: 'create_goal' | 'update_constraints' | 'reprioritize' | 'status_answer';
  reply: string;
  goalPrompt?: string;
  updatedAvailableHours?: number;
  updatedAutonomyMode?: AgentConstraints['autonomyMode'];
}> {
  const ai = getGeminiClient();

  const stateSnapshot = {
    constraints: context.constraints,
    activeGoals: context.goals.map((g) => ({
      id: g.id,
      title: g.title,
      status: g.status,
      priorityScore: g.priorityScore,
      deadlineLabel: g.deadlineLabel,
      completedSteps: g.steps.filter((s) => s.status === 'completed').length,
      totalSteps: g.steps.length,
      pendingApprovals: g.steps.filter((s) => s.status === 'awaiting_approval').length,
      failedSteps: g.steps.filter((s) => s.status === 'failed').length,
    })),
    memories: context.memories.slice(0, 8).map((m) => ({ kind: m.kind, title: m.title, content: m.content })),
    recentLogs: context.recentLogs.slice(0, 8).map((l) => `${l.phase}: ${l.message}`),
  };

  const response = await withGeminiRetry(() =>
    ai.models.generateContent({
      model: MODEL_ID,
      contents: `OPERATOR MESSAGE:\n"${message}"\n\nCURRENT SYSTEM STATE:\n${JSON.stringify(stateSnapshot, null, 2)}`,
      config: {
      systemInstruction: [
        'You are AEGIS, an autonomous decision & execution agent.',
        'Classify the operator message into one intent:',
        '- create_goal: The user is giving a new task, objective, audit, research, or deliverable to plan and execute.',
        '- update_constraints: The user is explicitly changing time budget (availableHours) or autonomy mode (supervised/balanced/autonomous_safe).',
        '- reprioritize: The user is asking to recalculate/reorder priorities across active goals.',
        '- status_answer: The user is asking a question about current goals, logs, explainability, memory, or next steps.',
        'If intent is create_goal, set goalPrompt to the clean goal directive. Answer concisely and accurately using only real state data.',
      ].join('\n'),
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          intent: {
            type: Type.STRING,
            description: 'create_goal, update_constraints, reprioritize, or status_answer',
          },
          reply: { type: Type.STRING },
          goalPrompt: { type: Type.STRING, nullable: true },
          updatedAvailableHours: { type: Type.NUMBER, nullable: true },
          updatedAutonomyMode: { type: Type.STRING, nullable: true },
        },
        required: ['intent', 'reply'],
      },
    },
  })
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    intent: string;
    reply: string;
    goalPrompt?: string | null;
    updatedAvailableHours?: number | null;
    updatedAutonomyMode?: string | null;
  };

  const validIntent = (
    ['create_goal', 'update_constraints', 'reprioritize', 'status_answer'].includes(parsed.intent)
      ? parsed.intent
      : 'status_answer'
  ) as 'create_goal' | 'update_constraints' | 'reprioritize' | 'status_answer';

  const mode =
    parsed.updatedAutonomyMode === 'supervised' ||
    parsed.updatedAutonomyMode === 'balanced' ||
    parsed.updatedAutonomyMode === 'autonomous_safe'
      ? parsed.updatedAutonomyMode
      : undefined;

  return {
    intent: validIntent,
    reply: parsed.reply,
    goalPrompt: parsed.goalPrompt ?? undefined,
    updatedAvailableHours:
      typeof parsed.updatedAvailableHours === 'number' && parsed.updatedAvailableHours > 0
        ? parsed.updatedAvailableHours
        : undefined,
    updatedAutonomyMode: mode,
  };
}
