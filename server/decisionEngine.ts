import type {
  AgentConstraints,
  DecisionRecommendation,
  PlanStep,
  PriorityBreakdown,
  StructuredGoal,
} from '../src/types/aegis.ts';

export function computeDeadlineProximity(deadlineIso: string | null): number {
  if (!deadlineIso) return 45;
  const targetMs = Date.parse(deadlineIso);
  if (Number.isNaN(targetMs)) return 45;

  const hoursRemaining = (targetMs - Date.now()) / 3_600_000;
  if (hoursRemaining <= 0) return 100;
  if (hoursRemaining <= 2) return 96;
  if (hoursRemaining <= 6) return 86;
  if (hoursRemaining <= 24) return 72;
  if (hoursRemaining <= 72) return 55;
  return 35;
}

export function computeResourceFit(
  estimatedMinutes: number,
  constraints: AgentConstraints
): number {
  const availableMinutes = Math.max(15, constraints.availableHours * 60);
  const ratio = estimatedMinutes / availableMinutes;
  if (ratio <= 0.15) return 96;
  if (ratio <= 0.35) return 85;
  if (ratio <= 0.65) return 70;
  if (ratio <= 1.0) return 52;
  return 22;
}

export function evaluateStepDependencies(
  step: PlanStep,
  allSteps: PlanStep[]
): { readiness: number; blockedReason: string | null } {
  if (!step.dependencies || step.dependencies.length === 0) {
    return { readiness: 100, blockedReason: null };
  }

  const byId = new Map(allSteps.map((s) => [s.id, s]));
  for (const depId of step.dependencies) {
    const dep = byId.get(depId);
    if (!dep) continue;
    if (dep.status === 'failed' || dep.status === 'rejected') {
      return {
        readiness: 0,
        blockedReason: `Upstream dependency "${dep.title}" ${dep.status}. Replan required.`,
      };
    }
    if (dep.status !== 'completed') {
      return {
        readiness: 18,
        blockedReason: `Waiting on Step ${dep.order}: ${dep.title}`,
      };
    }
  }
  return { readiness: 100, blockedReason: null };
}

export function scorePlanStep(
  goal: StructuredGoal,
  step: PlanStep,
  constraints: AgentConstraints
): { breakdown: PriorityBreakdown; blockedReason: string | null } {
  const urgency = Math.min(100, Math.max(0, Math.round(goal.urgency)));
  const deadlineProximity = computeDeadlineProximity(goal.deadlineIso);
  const importance = Math.min(100, Math.max(0, Math.round(goal.importance)));
  const resourceFit = computeResourceFit(step.estimatedMinutes, constraints);
  const { readiness: dependencyReadiness, blockedReason } = evaluateStepDependencies(
    step,
    goal.steps
  );

  const rawTotal =
    urgency * 0.25 +
    deadlineProximity * 0.25 +
    importance * 0.25 +
    resourceFit * 0.15 +
    dependencyReadiness * 0.1;

  const totalScore = Math.round(rawTotal * 10) / 10;

  return {
    breakdown: {
      urgency,
      deadlineProximity,
      importance,
      resourceFit,
      dependencyReadiness,
      totalScore,
      formulaSummary: '0.25*Urgency + 0.25*Deadline + 0.25*Importance + 0.15*ResourceFit + 0.10*DepReady',
    },
    blockedReason,
  };
}

export function recalculateGoalsAndDecisionQueue(
  goals: StructuredGoal[],
  constraints: AgentConstraints
): { goals: StructuredGoal[]; decisionQueue: DecisionRecommendation[] } {
  const recommendations: DecisionRecommendation[] = [];

  const updatedGoals = goals.map((goal) => {
    const updatedSteps = goal.steps.map((step) => {
      const { breakdown, blockedReason } = scorePlanStep(goal, step, constraints);
      const nextStep: PlanStep = {
        ...step,
        priorityBreakdown: breakdown,
      };

      if (
        goal.status === 'active' &&
        (step.status === 'pending' ||
          step.status === 'awaiting_approval' ||
          step.status === 'failed')
      ) {
        let rationale = step.explainability.whySelected;
        if (blockedReason) {
          rationale = blockedReason;
        } else if (step.status === 'awaiting_approval') {
          rationale = `Ready for execution pending operator approval (${step.permissionTier}).`;
        } else if (step.status === 'failed') {
          rationale = 'Action failed verification; requires recovery replanning.';
        }

        recommendations.push({
          goalId: goal.id,
          stepId: step.id,
          rank: 0,
          goalTitle: goal.title,
          stepTitle: step.title,
          toolName: step.toolName,
          permissionTier: step.permissionTier,
          requiresApproval: step.requiresApproval,
          approvalStatus: step.approvalStatus,
          status: step.status,
          totalScore: breakdown.totalScore,
          urgency: breakdown.urgency,
          deadlineProximity: breakdown.deadlineProximity,
          importance: breakdown.importance,
          resourceFit: breakdown.resourceFit,
          dependencyReadiness: breakdown.dependencyReadiness,
          estimatedMinutes: step.estimatedMinutes,
          blockedReason,
          rationale,
        });
      }

      return nextStep;
    });

    const activeScores = updatedSteps
      .filter((s) => s.status !== 'completed' && s.status !== 'skipped')
      .map((s) => s.priorityBreakdown.totalScore);
    const goalScore =
      activeScores.length > 0
        ? Math.round((Math.max(...activeScores) * 10)) / 10
        : Math.round(
            (goal.urgency * 0.4 + goal.importance * 0.4 + computeDeadlineProximity(goal.deadlineIso) * 0.2) *
              10
          ) / 10;

    const allCompleted =
      updatedSteps.length > 0 &&
      updatedSteps.every((s) => s.status === 'completed' || s.status === 'skipped');
    const hasFailed = updatedSteps.some((s) => s.status === 'failed');

    let nextStatus = goal.status;
    if (allCompleted) {
      nextStatus = 'completed';
    } else if (hasFailed && goal.status !== 'paused') {
      nextStatus = 'blocked';
    } else if (goal.status === 'blocked' && !hasFailed) {
      nextStatus = 'active';
    }

    return {
      ...goal,
      status: nextStatus,
      priorityScore: goalScore,
      steps: updatedSteps,
    };
  });

  recommendations.sort((a, b) => {
    const aBlocked = a.blockedReason ? 1 : 0;
    const bBlocked = b.blockedReason ? 1 : 0;
    if (aBlocked !== bBlocked) return aBlocked - bBlocked;
    return b.totalScore - a.totalScore;
  });

  const ranked = recommendations.map((rec, idx) => ({
    ...rec,
    rank: idx + 1,
  }));

  return { goals: updatedGoals, decisionQueue: ranked };
}
