import crypto from 'node:crypto';
import type {
  ArtifactDiffLine,
  ArtifactRevision,
  PlanDiffChange,
  PlanRevision,
  PlanStep,
  PlanStepSnapshot,
  StructuredGoal,
} from '../src/types/aegis.ts';

export function snapshotSteps(steps: PlanStep[]): PlanStepSnapshot[] {
  return steps.map((s) => ({
    id: s.id,
    order: s.order,
    title: s.title,
    toolName: s.toolName,
    status: s.status,
    approvalStatus: s.approvalStatus,
    totalScore: s.priorityBreakdown.totalScore,
    toolArgs: JSON.parse(JSON.stringify(s.toolArgs ?? {})) as Record<string, unknown>,
    adaptedFromStepId: s.adaptedFromStepId,
  }));
}

export function buildPlanRevision(
  goal: StructuredGoal,
  beforeSnapshot: PlanStepSnapshot[],
  beforePriorityScore: number,
  trigger: string,
  summary: string
): PlanRevision {
  const afterSnapshot = snapshotSteps(goal.steps);
  const beforeMap = new Map(beforeSnapshot.map((s) => [s.id, s]));
  const afterMap = new Map(afterSnapshot.map((s) => [s.id, s]));

  const changes: PlanDiffChange[] = [];

  for (const after of afterSnapshot) {
    const before = beforeMap.get(after.id);
    if (!before) {
      changes.push({
        kind: 'added',
        stepId: after.id,
        stepTitle: after.title,
        toolName: after.toolName,
        afterStatus: after.status,
        afterScore: after.totalScore,
        afterArgs: after.toolArgs,
        note: after.adaptedFromStepId
          ? 'Added recovery step after dynamic replanning'
          : 'Added new execution step',
      });
      continue;
    }

    const argsChanged = JSON.stringify(before.toolArgs) !== JSON.stringify(after.toolArgs);
    const statusChanged = before.status !== after.status;
    const approvalChanged = before.approvalStatus !== after.approvalStatus;
    const scoreChanged = Math.abs(before.totalScore - after.totalScore) >= 0.1;

    if (argsChanged || statusChanged || approvalChanged || scoreChanged) {
      const notes: string[] = [];
      if (statusChanged) notes.push(`Status: ${before.status} -> ${after.status}`);
      if (approvalChanged) notes.push(`Approval: ${before.approvalStatus} -> ${after.approvalStatus}`);
      if (argsChanged) notes.push('Tool parameters modified');
      if (scoreChanged) {
        notes.push(`Score: ${before.totalScore.toFixed(1)} -> ${after.totalScore.toFixed(1)}`);
      }

      changes.push({
        kind: 'modified',
        stepId: after.id,
        stepTitle: after.title,
        toolName: after.toolName,
        beforeStatus: before.status,
        afterStatus: after.status,
        beforeScore: before.totalScore,
        afterScore: after.totalScore,
        beforeArgs: argsChanged ? before.toolArgs : undefined,
        afterArgs: argsChanged ? after.toolArgs : undefined,
        note: notes.join(' · '),
      });
    }
  }

  for (const before of beforeSnapshot) {
    if (!afterMap.has(before.id)) {
      changes.push({
        kind: 'removed',
        stepId: before.id,
        stepTitle: before.title,
        toolName: before.toolName,
        beforeStatus: before.status,
        beforeScore: before.totalScore,
        note: 'Removed from plan',
      });
    }
  }

  const nextRevisionNum = (goal.revisions?.length ?? 0) + 1;

  return {
    id: `rev-${crypto.randomUUID().slice(0, 8)}`,
    revisionNumber: nextRevisionNum,
    timestamp: new Date().toISOString(),
    trigger,
    summary,
    priorityScoreBefore: beforePriorityScore,
    priorityScoreAfter: goal.priorityScore,
    changes,
    stepsSnapshot: afterSnapshot,
  };
}

export function computeLineDiff(beforeText: string, afterText: string): ArtifactDiffLine[] {
  const beforeLines = beforeText === '' ? [] : beforeText.split('\n');
  const afterLines = afterText === '' ? [] : afterText.split('\n');

  const n = beforeLines.length;
  const m = afterLines.length;

  // Classic LCS DP matrix (bounded to reasonable file sizes)
  if (n * m > 40000) {
    const quick: ArtifactDiffLine[] = [
      ...beforeLines.map((line) => ({ type: 'removed' as const, line })),
      ...afterLines.map((line) => ({ type: 'added' as const, line })),
    ];
    return quick;
  }

  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: ArtifactDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (beforeLines[i] === afterLines[j]) {
      result.push({ type: 'unchanged', line: beforeLines[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'removed', line: beforeLines[i] });
      i++;
    } else {
      result.push({ type: 'added', line: afterLines[j] });
      j++;
    }
  }
  while (i < n) {
    result.push({ type: 'removed', line: beforeLines[i] });
    i++;
  }
  while (j < m) {
    result.push({ type: 'added', line: afterLines[j] });
    j++;
  }

  return result;
}

export function buildArtifactRevision(
  filename: string,
  beforeContent: string,
  afterContent: string
): ArtifactRevision {
  const diffLines = computeLineDiff(beforeContent, afterContent);
  const addedCount = diffLines.filter((l) => l.type === 'added').length;
  const removedCount = diffLines.filter((l) => l.type === 'removed').length;
  const isNew = beforeContent === '';
  return {
    id: `artdiff-${crypto.randomUUID().slice(0, 8)}`,
    filename,
    timestamp: new Date().toISOString(),
    summary: isNew
      ? `Created ${filename} (+${addedCount} lines)`
      : `Updated ${filename} (+${addedCount} / -${removedCount} lines)`,
    addedCount,
    removedCount,
    diffLines,
  };
}
