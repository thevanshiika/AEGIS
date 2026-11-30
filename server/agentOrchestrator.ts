import crypto from 'node:crypto';
import type {
  AgentConstraints,
  AegisState,
  ArtifactRevision,
  ConversationMessage,
  ExecutionLogEntry,
  MemoryEntry,
  PlanStep,
  StructuredGoal,
} from '../src/types/aegis.ts';
import { buildPlanRevision, snapshotSteps } from './diffEngine.ts';
import {
  createLogEntry,
  listWorkspaceArtifacts,
  loadState,
  saveState,
  type PersistedAegisData,
} from './memoryStore.ts';
import {
  evaluateStepDependencies,
  recalculateGoalsAndDecisionQueue,
} from './decisionEngine.ts';
import {
  doesStepRequireApproval,
  executeToolStep,
  TOOL_REGISTRY,
} from './toolRegistry.ts';
import {
  extractGoalAndCreatePlan,
  interpretConversationalCommand,
  replanAfterFailure,
  verifyStepExecution,
} from './geminiEngine.ts';

export function buildFullStateResponse(persisted: PersistedAegisData): AegisState {
  const { goals, decisionQueue } = recalculateGoalsAndDecisionQueue(
    persisted.goals,
    persisted.constraints
  );

  // Keep awaiting_approval synced with readiness & policy
  const syncedGoals = goals.map((goal) => ({
    ...goal,
    steps: goal.steps.map((step) => {
      if (step.status === 'completed' || step.status === 'failed' || step.status === 'rejected' || step.status === 'skipped') {
        return step;
      }
      const { blockedReason } = evaluateStepDependencies(step, goal.steps);
      const needsApproval = doesStepRequireApproval(step.permissionTier, persisted.constraints);
      if (!blockedReason && needsApproval && step.approvalStatus === 'pending') {
        return { ...step, requiresApproval: true, status: 'awaiting_approval' as const };
      }
      if (!needsApproval && step.status === 'awaiting_approval') {
        return { ...step, requiresApproval: false, approvalStatus: 'approved' as const, status: 'pending' as const };
      }
      return { ...step, requiresApproval: needsApproval };
    }),
  }));

  const finalCalc = recalculateGoalsAndDecisionQueue(syncedGoals, persisted.constraints);

  return {
    constraints: persisted.constraints,
    goals: finalCalc.goals,
    logs: persisted.logs.slice(0, 120),
    memories: persisted.memories,
    conversation: persisted.conversation.slice(-60),
    decisionQueue: finalCalc.decisionQueue,
    toolRegistry: TOOL_REGISTRY,
    artifacts: listWorkspaceArtifacts(),
    artifactDiffs: persisted.artifactDiffs ?? [],
    lastUpdatedAt: persisted.lastUpdatedAt,
  };
}

function appendLogs(
  persisted: PersistedAegisData,
  ...entries: ExecutionLogEntry[]
): void {
  persisted.logs = [...entries, ...persisted.logs].slice(0, 150);
}

async function runSingleStepWithVerification(
  persisted: PersistedAegisData,
  goalId: string,
  stepId: string,
  options?: { simulateFailureReason?: string }
): Promise<{ ok: boolean; replanned: boolean; message: string }> {
  const goalIdx = persisted.goals.findIndex((g) => g.id === goalId);
  if (goalIdx === -1) throw new Error('Goal not found.');
  const goal = persisted.goals[goalIdx];
  const stepIdx = goal.steps.findIndex((s) => s.id === stepId);
  if (stepIdx === -1) throw new Error('Step not found.');

  const step = goal.steps[stepIdx];
  const nowIso = new Date().toISOString();

  const beforeSnapshot = snapshotSteps(goal.steps);
  const beforeScore = goal.priorityScore;

  step.status = 'running';
  step.updatedAt = nowIso;

  const execResult = await executeToolStep(
    step,
    {
      constraints: persisted.constraints,
      goals: persisted.goals,
      memories: persisted.memories,
      onMemoryAdded: (entry: MemoryEntry) => {
        persisted.memories = [entry, ...persisted.memories];
      },
      onMemoryReferenced: (ids: string[]) => {
        const refNow = new Date().toISOString();
        persisted.memories = persisted.memories.map((m) =>
          ids.includes(m.id)
            ? { ...m, referenceCount: m.referenceCount + 1, lastReferencedAt: refNow }
            : m
        );
      },
      onArtifactDiff: (diff: ArtifactRevision) => {
        persisted.artifactDiffs = [diff, ...(persisted.artifactDiffs ?? [])].slice(0, 30);
      },
    },
    options
  );

  step.executionResult = execResult;
  step.updatedAt = new Date().toISOString();

  appendLogs(
    persisted,
    createLogEntry({
      level: execResult.ok ? 'execution' : 'error',
      phase: 'Tool Execution',
      goalId: goal.id,
      stepId: step.id,
      message: execResult.summary,
      details: {
        toolName: step.toolName,
        durationMs: execResult.durationMs,
        errorCode: execResult.errorCode,
      },
    })
  );

  const verification = await verifyStepExecution(goal, step, execResult);
  step.verificationResult = verification;
  step.updatedAt = new Date().toISOString();

  appendLogs(
    persisted,
    createLogEntry({
      level: verification.verified ? 'verification' : 'error',
      phase: 'Verification',
      goalId: goal.id,
      stepId: step.id,
      message: verification.summary,
      details: {
        verified: verification.verified,
        confidence: verification.confidence,
        recommendedAction: verification.recommendedAction,
      },
    })
  );

  if (execResult.ok && verification.verified) {
    step.status = 'completed';
    goal.updatedAt = new Date().toISOString();
    const rev = buildPlanRevision(
      goal,
      beforeSnapshot,
      beforeScore,
      `Verified Step ${step.order}`,
      `Executed ${step.toolName} and verified outcome.`
    );
    goal.revisions = [...(goal.revisions ?? []), rev];
    return { ok: true, replanned: false, message: verification.summary };
  }

  // Failure or verification mismatch -> mark failed and invoke Gemini Replanning Engine
  step.status = 'failed';
  const failureReason =
    verification.discrepancy ||
    execResult.errorMessage ||
    'Execution outcome failed verification criteria.';

  const replan = await replanAfterFailure(
    goal,
    step,
    failureReason,
    persisted.constraints,
    persisted.memories
  );

  // Mark any downstream steps that depended strictly on the failed step as skipped so recovery steps take over cleanly
  const updatedSteps: PlanStep[] = [];
  for (let i = 0; i < goal.steps.length; i++) {
    const existing = goal.steps[i];
    if (existing.id === step.id) {
      updatedSteps.push(existing);
      updatedSteps.push(...replan.recoverySteps);
    } else if (existing.dependencies.includes(step.id) && existing.status === 'pending') {
      // Re-wire downstream step to depend on the final recovery step if recovery steps exist
      const lastRecovery = replan.recoverySteps[replan.recoverySteps.length - 1];
      updatedSteps.push({
        ...existing,
        dependencies: lastRecovery ? [lastRecovery.id] : [],
        updatedAt: new Date().toISOString(),
      });
    } else {
      updatedSteps.push(existing);
    }
  }

  // Re-number orders sequentially
  goal.steps = updatedSteps.map((s, idx) => ({ ...s, order: idx + 1 }));
  goal.replanCount += 1;
  goal.decisionSummary = `Adapted after failure on "${step.title}": ${replan.adaptationStrategy}`;
  goal.updatedAt = new Date().toISOString();

  persisted.memories = [replan.learnedMemory, ...persisted.memories];

  appendLogs(
    persisted,
    createLogEntry({
      level: 'recovery',
      phase: 'Dynamic Replan',
      goalId: goal.id,
      stepId: step.id,
      message: `Replanned after failure: ${replan.adaptationStrategy} Added ${replan.recoverySteps.length} recovery step(s) and stored lesson "${replan.learnedMemory.title}".`,
      details: {
        diagnosis: replan.diagnosis,
        addedSteps: replan.recoverySteps.map((s) => s.title),
      },
    })
  );

  const rev = buildPlanRevision(
    goal,
    beforeSnapshot,
    beforeScore,
    `Dynamic Replan #${goal.replanCount}`,
    replan.adaptationStrategy
  );
  goal.revisions = [...(goal.revisions ?? []), rev];

  return {
    ok: false,
    replanned: true,
    message: `${failureReason} — ${replan.adaptationStrategy}`,
  };
}

export async function runAutonomousSteps(
  persisted: PersistedAegisData,
  targetGoalId?: string
): Promise<{ executedCount: number; pausedForApproval: boolean; notes: string[] }> {
  let executedCount = 0;
  let pausedForApproval = false;
  const notes: string[] = [];
  const maxSteps = Math.max(1, Math.min(8, persisted.constraints.maxActionsPerRun));

  for (let i = 0; i < maxSteps; i++) {
    const { goals, decisionQueue } = recalculateGoalsAndDecisionQueue(
      persisted.goals,
      persisted.constraints
    );
    persisted.goals = goals;

    const candidate = decisionQueue.find((rec) => {
      if (targetGoalId && rec.goalId !== targetGoalId) return false;
      if (rec.blockedReason) return false;
      return rec.status === 'pending' || rec.status === 'awaiting_approval';
    });

    if (!candidate) {
      break;
    }

    const goal = persisted.goals.find((g) => g.id === candidate.goalId);
    const step = goal?.steps.find((s) => s.id === candidate.stepId);
    if (!goal || !step) break;

    const needsApproval = doesStepRequireApproval(step.permissionTier, persisted.constraints);
    step.requiresApproval = needsApproval;

    if (needsApproval && step.approvalStatus !== 'approved') {
      if (step.status !== 'awaiting_approval') {
        step.status = 'awaiting_approval';
        step.updatedAt = new Date().toISOString();
        appendLogs(
          persisted,
          createLogEntry({
            level: 'approval',
            phase: 'Permission Gate',
            goalId: goal.id,
            stepId: step.id,
            message: `Paused at approval gate for "${step.title}" (${step.toolName} · ${step.permissionTier}).`,
          })
        );
      }
      pausedForApproval = true;
      notes.push(`Awaiting operator approval for "${step.title}" (${step.toolName}).`);
      break;
    }

    const outcome = await runSingleStepWithVerification(persisted, goal.id, step.id);
    executedCount += 1;
    notes.push(outcome.message);
    if (!outcome.ok) {
      // Stop loop after replan so operator can inspect adaptation or newly gated recovery steps
      break;
    }
  }

  const finalCalc = recalculateGoalsAndDecisionQueue(persisted.goals, persisted.constraints);
  persisted.goals = finalCalc.goals;
  return { executedCount, pausedForApproval, notes };
}

export async function handleCreateGoal(
  rawCommand: string,
  autoRunSafeSteps = true
): Promise<{ state: AegisState; goal: StructuredGoal; summary: string }> {
  const persisted = loadState();
  const artifacts = listWorkspaceArtifacts();

  const { goal, agentSummary } = await extractGoalAndCreatePlan(
    rawCommand,
    persisted.constraints,
    persisted.memories,
    artifacts
  );

  const initialRev = buildPlanRevision(
    goal,
    [],
    0,
    'Initial Plan Extracted',
    `Extracted ${goal.steps.length}-step plan from user directive.`
  );
  goal.revisions = [initialRev];

  persisted.goals = [goal, ...persisted.goals];
  appendLogs(
    persisted,
    createLogEntry({
      level: 'decision',
      phase: 'Goal Extraction',
      goalId: goal.id,
      message: `Structured goal "${goal.title}" (${goal.steps.length} steps, urgency ${goal.urgency}, importance ${goal.importance}).`,
    })
  );

  let runNotes: string[] = [];
  if (autoRunSafeSteps) {
    const runResult = await runAutonomousSteps(persisted, goal.id);
    runNotes = runResult.notes;
  }

  const userMsg: ConversationMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'user',
    content: rawCommand,
    timestamp: new Date().toISOString(),
    relatedGoalId: goal.id,
  };

  const agentMsg: ConversationMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'agent',
    content: [agentSummary, ...runNotes].filter(Boolean).join(' '),
    timestamp: new Date().toISOString(),
    relatedGoalId: goal.id,
    actionsTaken: [
      `Extracted goal & ${goal.steps.length}-step plan`,
      ...runNotes.slice(0, 3),
    ],
  };

  persisted.conversation = [...persisted.conversation, userMsg, agentMsg];
  const saved = saveState(persisted);
  const fullState = buildFullStateResponse(saved);
  const updatedGoal = fullState.goals.find((g) => g.id === goal.id) ?? goal;

  return { state: fullState, goal: updatedGoal, summary: agentMsg.content };
}

export async function handleConversationalCommand(
  message: string
): Promise<{ state: AegisState; reply: string }> {
  const persisted = loadState();
  const interpreted = await interpretConversationalCommand(message, {
    constraints: persisted.constraints,
    goals: persisted.goals,
    memories: persisted.memories,
    recentLogs: persisted.logs,
  });

  if (interpreted.intent === 'create_goal') {
    const result = await handleCreateGoal(interpreted.goalPrompt || message, true);
    return { state: result.state, reply: result.summary };
  }

  const userMsg: ConversationMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'user',
    content: message,
    timestamp: new Date().toISOString(),
  };

  if (interpreted.intent === 'update_constraints') {
    const nextConstraints: AgentConstraints = {
      ...persisted.constraints,
      availableHours: interpreted.updatedAvailableHours ?? persisted.constraints.availableHours,
      autonomyMode: interpreted.updatedAutonomyMode ?? persisted.constraints.autonomyMode,
    };
    persisted.constraints = nextConstraints;
    const recalc = recalculateGoalsAndDecisionQueue(persisted.goals, nextConstraints);
    persisted.goals = recalc.goals;
    appendLogs(
      persisted,
      createLogEntry({
        level: 'decision',
        phase: 'Constraint Update',
        message: `Updated operator constraints: ${nextConstraints.availableHours}h budget, autonomy mode "${nextConstraints.autonomyMode}".`,
      })
    );
  } else if (interpreted.intent === 'reprioritize') {
    const recalc = recalculateGoalsAndDecisionQueue(persisted.goals, persisted.constraints);
    persisted.goals = recalc.goals;
    appendLogs(
      persisted,
      createLogEntry({
        level: 'decision',
        phase: 'Decision Matrix',
        message: `Recalculated priority rankings across ${recalc.decisionQueue.length} queued actions.`,
      })
    );
  }

  const agentMsg: ConversationMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'agent',
    content: interpreted.reply,
    timestamp: new Date().toISOString(),
    actionsTaken: [
      interpreted.intent === 'update_constraints'
        ? 'Updated constraints & reprioritized queue'
        : interpreted.intent === 'reprioritize'
          ? 'Recalculated global decision matrix'
          : 'Queried persistent memory & live state',
    ],
  };

  persisted.conversation = [...persisted.conversation, userMsg, agentMsg];
  const saved = saveState(persisted);
  return { state: buildFullStateResponse(saved), reply: interpreted.reply };
}

export async function handleApproveStep(
  goalId: string,
  stepId: string,
  updatedArgs?: Record<string, unknown>
): Promise<{ state: AegisState; message: string }> {
  const persisted = loadState();
  const goal = persisted.goals.find((g) => g.id === goalId);
  if (!goal) throw new Error('Goal not found.');
  const step = goal.steps.find((s) => s.id === stepId);
  if (!step) throw new Error('Step not found.');

  if (updatedArgs && typeof updatedArgs === 'object') {
    step.toolArgs = updatedArgs;
  }
  step.approvalStatus = 'approved';
  step.updatedAt = new Date().toISOString();

  appendLogs(
    persisted,
    createLogEntry({
      level: 'approval',
      phase: 'Operator Approval',
      goalId: goal.id,
      stepId: step.id,
      message: `Operator approved "${step.title}" (${step.toolName}).`,
    })
  );

  const stepOutcome = await runSingleStepWithVerification(persisted, goal.id, step.id);

  // After approved step finishes, automatically advance subsequent safe steps
  if (stepOutcome.ok) {
    await runAutonomousSteps(persisted, goal.id);
  }

  persisted.conversation = [
    ...persisted.conversation,
    {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'agent',
      content: stepOutcome.ok
        ? `Executed & verified "${step.title}". ${stepOutcome.message}`
        : `Step "${step.title}" encountered an issue and triggered dynamic replanning: ${stepOutcome.message}`,
      timestamp: new Date().toISOString(),
      relatedGoalId: goal.id,
      actionsTaken: [
        `Approved ${step.toolName}`,
        stepOutcome.ok ? 'Verified execution output' : 'Triggered Gemini recovery replanning',
      ],
    },
  ];

  const saved = saveState(persisted);
  return { state: buildFullStateResponse(saved), message: stepOutcome.message };
}

export async function handleRejectStep(
  goalId: string,
  stepId: string,
  reason: string
): Promise<{ state: AegisState; message: string }> {
  const persisted = loadState();
  const goal = persisted.goals.find((g) => g.id === goalId);
  if (!goal) throw new Error('Goal not found.');
  const step = goal.steps.find((s) => s.id === stepId);
  if (!step) throw new Error('Step not found.');

  const beforeSnapshot = snapshotSteps(goal.steps);
  const beforeScore = goal.priorityScore;

  step.approvalStatus = 'rejected';
  step.status = 'rejected';
  step.updatedAt = new Date().toISOString();

  appendLogs(
    persisted,
    createLogEntry({
      level: 'approval',
      phase: 'Operator Rejection',
      goalId: goal.id,
      stepId: step.id,
      message: `Operator rejected "${step.title}" (${step.toolName}): ${reason}`,
    })
  );

  const replan = await replanAfterFailure(
    goal,
    step,
    `Operator rejected action: ${reason}`,
    persisted.constraints,
    persisted.memories
  );

  const updatedSteps: PlanStep[] = [];
  for (const existing of goal.steps) {
    if (existing.id === step.id) {
      updatedSteps.push(existing);
      updatedSteps.push(...replan.recoverySteps);
    } else if (existing.dependencies.includes(step.id) && existing.status === 'pending') {
      const lastRec = replan.recoverySteps[replan.recoverySteps.length - 1];
      updatedSteps.push({
        ...existing,
        dependencies: lastRec ? [lastRec.id] : [],
        updatedAt: new Date().toISOString(),
      });
    } else {
      updatedSteps.push(existing);
    }
  }

  goal.steps = updatedSteps.map((s, idx) => ({ ...s, order: idx + 1 }));
  goal.replanCount += 1;
  goal.decisionSummary = `Adapted after operator rejection of "${step.title}": ${replan.adaptationStrategy}`;
  goal.updatedAt = new Date().toISOString();

  const rev = buildPlanRevision(
    goal,
    beforeSnapshot,
    beforeScore,
    `Operator Rejection Replan #${goal.replanCount}`,
    replan.adaptationStrategy
  );
  goal.revisions = [...(goal.revisions ?? []), rev];

  persisted.memories = [replan.learnedMemory, ...persisted.memories];

  appendLogs(
    persisted,
    createLogEntry({
      level: 'recovery',
      phase: 'Dynamic Replan',
      goalId: goal.id,
      stepId: step.id,
      message: `Adapted plan around rejected step: ${replan.adaptationStrategy}`,
    })
  );

  persisted.conversation = [
    ...persisted.conversation,
    {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'agent',
      content: `Understood — skipped "${step.title}" and adapted the plan: ${replan.adaptationStrategy}`,
      timestamp: new Date().toISOString(),
      relatedGoalId: goal.id,
      actionsTaken: [
        `Rejected ${step.toolName}`,
        `Generated ${replan.recoverySteps.length} alternative step(s)`,
        `Stored constraint in memory`,
      ],
    },
  ];

  const saved = saveState(persisted);
  return { state: buildFullStateResponse(saved), message: replan.adaptationStrategy };
}

export async function handleSimulateStepFailure(
  goalId: string,
  stepId: string,
  failureReason: string
): Promise<{ state: AegisState; message: string }> {
  const persisted = loadState();
  const goal = persisted.goals.find((g) => g.id === goalId);
  if (!goal) throw new Error('Goal not found.');
  const step = goal.steps.find((s) => s.id === stepId);
  if (!step) throw new Error('Step not found.');

  // Ensure permission gate doesn't block the explicit failure recovery test
  step.approvalStatus = 'approved';

  const outcome = await runSingleStepWithVerification(persisted, goal.id, step.id, {
    simulateFailureReason: failureReason,
  });

  persisted.conversation = [
    ...persisted.conversation,
    {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'agent',
      content: `Failure recovery executed on "${step.title}": ${outcome.message}`,
      timestamp: new Date().toISOString(),
      relatedGoalId: goal.id,
      actionsTaken: [
        'Detected execution failure',
        'Verified discrepancy',
        'Generated recovery plan via Gemini',
        'Saved failure lesson to persistent memory',
      ],
    },
  ];

  const saved = saveState(persisted);
  return { state: buildFullStateResponse(saved), message: outcome.message };
}

export async function handleRunAutonomousCycle(
  goalId?: string
): Promise<{ state: AegisState; summary: string }> {
  const persisted = loadState();
  const result = await runAutonomousSteps(persisted, goalId);
  const saved = saveState(persisted);
  const summary =
    result.executedCount > 0
      ? `Executed ${result.executedCount} step(s). ${result.notes.join(' ')}`
      : result.pausedForApproval
        ? result.notes.join(' ')
        : 'No auto-runnable steps ready; check pending approvals or dependencies.';
  return { state: buildFullStateResponse(saved), summary };
}
