import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AgentConstraints,
  ArtifactRevision,
  ConversationMessage,
  ExecutionLogEntry,
  MemoryEntry,
  PlanRevision,
  StructuredGoal,
  WorkspaceArtifact,
} from '../src/types/aegis.ts';
import { buildArtifactRevision, snapshotSteps } from './diffEngine.ts';

const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, 'data');
const STATE_FILE = path.resolve(DATA_DIR, 'aegis-state.json');
export const WORKSPACE_DIR = path.resolve(ROOT_DIR, 'workspace');

export interface PersistedAegisData {
  constraints: AgentConstraints;
  goals: StructuredGoal[];
  logs: ExecutionLogEntry[];
  memories: MemoryEntry[];
  conversation: ConversationMessage[];
  artifactDiffs: ArtifactRevision[];
  lastUpdatedAt: string;
}

function ensureDirectories(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(WORKSPACE_DIR)) {
    fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  }
}

export function resolveSafeWorkspacePath(requestedName: string): string {
  ensureDirectories();
  const trimmed = requestedName.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('Invalid artifact filename.');
  }
  const normalizedName = trimmed.replace(/[^a-zA-Z0-9._/-]/g, '_');
  const resolved = path.resolve(WORKSPACE_DIR, normalizedName);
  const boundary = WORKSPACE_DIR.endsWith(path.sep)
    ? WORKSPACE_DIR
    : WORKSPACE_DIR + path.sep;
  if (!resolved.startsWith(boundary)) {
    throw new Error('Path traversal blocked: artifact must remain inside workspace/.');
  }
  const parentDir = path.dirname(resolved);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  return resolved;
}

export function listWorkspaceArtifacts(): WorkspaceArtifact[] {
  ensureDirectories();
  const entries = fs.readdirSync(WORKSPACE_DIR, { withFileTypes: true });
  const artifacts: WorkspaceArtifact[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = path.resolve(WORKSPACE_DIR, entry.name);
    const stat = fs.statSync(filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    artifacts.push({
      name: entry.name,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
      content,
    });
  }

  return artifacts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createInitialData(): PersistedAegisData {
  const now = new Date();
  const isoNow = now.toISOString();
  const minus8m = new Date(now.getTime() - 8 * 60_000).toISOString();
  const minus6m = new Date(now.getTime() - 6 * 60_000).toISOString();
  const minus4m = new Date(now.getTime() - 4 * 60_000).toISOString();
  const deadlineIso = new Date(now.getTime() + 4 * 3600_000).toISOString();

  // Seed an initial workspace runbook file so read/list tools have real local state
  const runbookPath = resolveSafeWorkspacePath('service-sla-baseline.md');
  if (!fs.existsSync(runbookPath)) {
    fs.writeFileSync(
      runbookPath,
      [
        '# Service SLA Baseline',
        '',
        '- Target Availability: 99.95%',
        '- Max Acceptable Probe Latency: 1200ms',
        '- Primary Verification Endpoint: https://api.github.com/zen',
        '- Escalation Policy: Document degraded endpoints in workspace/incident-readiness-brief.md before external alerts.',
        '',
      ].join('\n'),
      'utf8'
    );
  }

  const goalId = 'goal-initial-sla';
  const step1Id = 'step-sla-1';
  const step2Id = 'step-sla-2';
  const step3Id = 'step-sla-3';
  const step4Id = 'step-sla-4';

  const goals: StructuredGoal[] = [
    {
      id: goalId,
      rawCommand:
        'Audit our service SLA baseline, verify the public reference endpoint, and prepare an incident readiness brief within 4 hours.',
      title: 'Audit SLA Baseline & Verify Endpoint Readiness',
      objective:
        'Read the local SLA baseline specification, verify live reachability of the public reference endpoint, and generate an actionable readiness brief.',
      domain: 'Operations & Reliability',
      deadlineIso,
      deadlineLabel: 'Due in 4h',
      urgency: 82,
      importance: 88,
      estimatedTotalMinutes: 28,
      constraints: [
        'External HTTP probes require explicit operator approval',
        'Workspace artifact writes require operator approval',
        'Max acceptable endpoint latency: 1200ms',
      ],
      successCriteria: [
        'Baseline SLA thresholds extracted from workspace/service-sla-baseline.md',
        'External reference endpoint returns HTTP 200 within latency threshold',
        'Readiness brief persisted to workspace/incident-readiness-brief.md',
      ],
      status: 'active',
      priorityScore: 86.4,
      decisionSummary:
        'Prioritized due to tight 4h deadline and high operational importance; external probe paused at approval gate.',
      replanCount: 0,
      createdAt: minus8m,
      updatedAt: minus4m,
      steps: [
        {
          id: step1Id,
          goalId,
          order: 1,
          title: 'Recall reliability heuristics from persistent memory',
          description:
            'Query stored operational constraints and prior failure lessons before selecting verification endpoints.',
          toolName: 'memory_recall',
          toolArgs: { query: 'endpoint latency SLA verification' },
          permissionTier: 'safe_read',
          requiresApproval: false,
          approvalStatus: 'approved',
          status: 'completed',
          estimatedMinutes: 3,
          dependencies: [],
          priorityBreakdown: {
            urgency: 82,
            deadlineProximity: 85,
            importance: 88,
            resourceFit: 96,
            dependencyReadiness: 100,
            totalScore: 89.2,
            formulaSummary: '0.25*U + 0.25*D + 0.25*I + 0.15*R + 0.10*Dep',
          },
          explainability: {
            whySelected:
              'Grounding the plan in prior operational lessons prevents repeating known timeout or DNS failure modes.',
            alternativesConsidered: [
              {
                option: 'Jump directly to external HTTP probe',
                rejectedBecause:
                  'Skips known timeout thresholds and baseline constraints stored in memory.',
              },
            ],
            expectedOutcome: 'Retrieve relevant SLA and retry heuristics.',
            verificationCriteria: 'Memory query returns at least one matching operational constraint.',
            riskLevel: 'low',
            riskJustification: 'Read-only memory lookup with zero side effects.',
            confidence: 0.96,
          },
          executionResult: {
            ok: true,
            toolName: 'memory_recall',
            executedAt: minus8m,
            durationMs: 4,
            summary: 'Recalled 2 operational heuristics matching endpoint SLA verification.',
            output: {
              matches: [
                'External probes must validate HTTPS only and enforce 5s timeout.',
                'Always inspect local SLA baseline before flagging latency degradation.',
              ],
            },
          },
          verificationResult: {
            verified: true,
            confidence: 0.98,
            summary: 'Verification passed: relevant memory constraints retrieved.',
            evidence: '2 matching operational records returned in 4ms.',
            discrepancy: null,
            recommendedAction: 'proceed',
            checkedAt: minus8m,
          },
          retryCount: 0,
          createdAt: minus8m,
          updatedAt: minus8m,
        },
        {
          id: step2Id,
          goalId,
          order: 2,
          title: 'Read local SLA baseline specification',
          description:
            'Inspect workspace/service-sla-baseline.md to extract target availability, latency ceiling, and verification URL.',
          toolName: 'workspace_read_artifact',
          toolArgs: { filename: 'service-sla-baseline.md' },
          permissionTier: 'safe_read',
          requiresApproval: false,
          approvalStatus: 'approved',
          status: 'completed',
          estimatedMinutes: 5,
          dependencies: [step1Id],
          priorityBreakdown: {
            urgency: 82,
            deadlineProximity: 85,
            importance: 88,
            resourceFit: 95,
            dependencyReadiness: 100,
            totalScore: 89.0,
            formulaSummary: '0.25*U + 0.25*D + 0.25*I + 0.15*R + 0.10*Dep',
          },
          explainability: {
            whySelected:
              'Target endpoint URL and latency ceiling are defined in the local runbook and needed before probing.',
            alternativesConsidered: [
              {
                option: 'Assume default 500ms SLA threshold',
                rejectedBecause: 'Could produce false failure flags against actual 1200ms policy.',
              },
            ],
            expectedOutcome: 'Extract exact endpoint URL and 1200ms threshold.',
            verificationCriteria: 'Artifact content contains Target Availability and Verification Endpoint.',
            riskLevel: 'low',
            riskJustification: 'Read-only workspace inspection confined to ./workspace.',
            confidence: 0.97,
          },
          executionResult: {
            ok: true,
            toolName: 'workspace_read_artifact',
            executedAt: minus6m,
            durationMs: 6,
            summary: 'Read service-sla-baseline.md (241 bytes).',
            output: {
              filename: 'service-sla-baseline.md',
              targetUrl: 'https://api.github.com/zen',
              maxLatencyMs: 1200,
            },
          },
          verificationResult: {
            verified: true,
            confidence: 0.99,
            summary: 'Verification passed: baseline endpoint and 1200ms ceiling confirmed.',
            evidence: 'Extracted https://api.github.com/zen and 99.95% SLA target.',
            discrepancy: null,
            recommendedAction: 'proceed',
            checkedAt: minus6m,
          },
          retryCount: 0,
          createdAt: minus8m,
          updatedAt: minus6m,
        },
        {
          id: step3Id,
          goalId,
          order: 3,
          title: 'Probe public reference endpoint health',
          description:
            'Execute an external HTTPS GET probe to https://api.github.com/zen and measure status code and response latency.',
          toolName: 'web_http_probe',
          toolArgs: { url: 'https://api.github.com/zen', method: 'GET', timeoutMs: 5000 },
          permissionTier: 'restricted_external',
          requiresApproval: true,
          approvalStatus: 'pending',
          status: 'awaiting_approval',
          estimatedMinutes: 8,
          dependencies: [step2Id],
          priorityBreakdown: {
            urgency: 82,
            deadlineProximity: 85,
            importance: 88,
            resourceFit: 90,
            dependencyReadiness: 100,
            totalScore: 87.3,
            formulaSummary: '0.25*U + 0.25*D + 0.25*I + 0.15*R + 0.10*Dep',
          },
          explainability: {
            whySelected:
              'Live HTTP verification is required to confirm real external availability and measure latency against the 1200ms baseline.',
            alternativesConsidered: [
              {
                option: 'Run local process health check only',
                rejectedBecause:
                  'Local diagnostics cannot verify external DNS resolution, TLS handshake, or upstream HTTP status.',
              },
              {
                option: 'Dispatch webhook alert prematurely',
                rejectedBecause: 'Violates escalation policy prior to probe verification.',
              },
            ],
            expectedOutcome: 'HTTP 200 response with measured latency under 1200ms.',
            verificationCriteria: 'Response status is 200 and durationMs <= 1200.',
            riskLevel: 'medium',
            riskJustification:
              'Performs outbound network I/O to an external host; gated behind operator approval.',
            confidence: 0.89,
          },
          retryCount: 0,
          createdAt: minus8m,
          updatedAt: minus4m,
        },
        {
          id: step4Id,
          goalId,
          order: 4,
          title: 'Write incident readiness brief to workspace',
          description:
            'Synthesize SLA baseline, live probe telemetry, and recovery checklist into workspace/incident-readiness-brief.md.',
          toolName: 'workspace_write_artifact',
          toolArgs: {
            filename: 'incident-readiness-brief.md',
            content:
              '# Incident Readiness Brief\n\n- Baseline SLA: 99.95% (<1200ms)\n- Reference Endpoint: https://api.github.com/zen\n- Verification Status: Pending live probe execution\n',
          },
          permissionTier: 'elevated_write',
          requiresApproval: true,
          approvalStatus: 'pending',
          status: 'pending',
          estimatedMinutes: 12,
          dependencies: [step3Id],
          priorityBreakdown: {
            urgency: 80,
            deadlineProximity: 85,
            importance: 88,
            resourceFit: 86,
            dependencyReadiness: 20,
            totalScore: 78.2,
            formulaSummary: '0.25*U + 0.25*D + 0.25*I + 0.15*R + 0.10*Dep',
          },
          explainability: {
            whySelected:
              'Persists auditable readiness documentation in the workspace once live probe verification completes.',
            alternativesConsidered: [
              {
                option: 'Output summary solely in chat transcript',
                rejectedBecause:
                  'Does not satisfy the success criterion requiring a persistent brief in workspace/.',
              },
            ],
            expectedOutcome: 'Artifact saved in workspace/incident-readiness-brief.md.',
            verificationCriteria: 'File exists on disk with non-zero byte count and probe evidence.',
            riskLevel: 'medium',
            riskJustification:
              'Mutates workspace filesystem; requires operator confirmation before writing.',
            confidence: 0.92,
          },
          retryCount: 0,
          createdAt: minus8m,
          updatedAt: minus8m,
        },
      ],
    },
  ];

  // Seed initial plan revisions so Diff View immediately shows real progression
  const rev1Steps = snapshotSteps(goals[0].steps).map((s) => ({
    ...s,
    status: (s.order === 1 ? 'pending' : s.order === 3 ? 'awaiting_approval' : 'pending') as typeof s.status,
  }));
  const rev2Steps = snapshotSteps(goals[0].steps);
  const initialRevisions: PlanRevision[] = [
    {
      id: 'rev-init-1',
      revisionNumber: 1,
      timestamp: minus8m,
      trigger: 'Initial Plan Extracted',
      summary: 'Extracted 4-step SLA verification plan from operator goal.',
      priorityScoreBefore: 0,
      priorityScoreAfter: 86.4,
      changes: rev1Steps.map((s) => ({
        kind: 'added' as const,
        stepId: s.id,
        stepTitle: s.title,
        toolName: s.toolName,
        afterStatus: s.status,
        afterScore: s.totalScore,
        note: 'Added during initial Gemini goal extraction',
      })),
      stepsSnapshot: rev1Steps,
    },
    {
      id: 'rev-init-2',
      revisionNumber: 2,
      timestamp: minus4m,
      trigger: 'Safe Steps Verified',
      summary: 'Completed & verified Steps 1–2; paused Step 3 at permission gate.',
      priorityScoreBefore: 86.4,
      priorityScoreAfter: 86.4,
      changes: [
        {
          kind: 'modified',
          stepId: step1Id,
          stepTitle: goals[0].steps[0].title,
          toolName: goals[0].steps[0].toolName,
          beforeStatus: 'pending',
          afterStatus: 'completed',
          note: 'Status: pending -> completed',
        },
        {
          kind: 'modified',
          stepId: step2Id,
          stepTitle: goals[0].steps[1].title,
          toolName: goals[0].steps[1].toolName,
          beforeStatus: 'pending',
          afterStatus: 'completed',
          note: 'Status: pending -> completed',
        },
      ],
      stepsSnapshot: rev2Steps,
    },
  ];
  goals[0].revisions = initialRevisions;

  const initialArtifactDiffs: ArtifactRevision[] = [
    buildArtifactRevision(
      'service-sla-baseline.md',
      '',
      fs.readFileSync(runbookPath, 'utf8')
    ),
  ];

  const memories: MemoryEntry[] = [
    {
      id: 'mem-1',
      kind: 'constraint',
      title: 'Outbound HTTP Probe Guardrail',
      content:
        'External HTTP probes must restrict to public http/https URLs, enforce <=5000ms timeouts, and await operator approval before execution.',
      tags: ['network', 'security', 'endpoint', 'sla'],
      importance: 95,
      createdAt: minus8m,
      lastReferencedAt: minus8m,
      referenceCount: 1,
    },
    {
      id: 'mem-2',
      kind: 'semantic',
      title: 'SLA Baseline Verification Order',
      content:
        'Always read local SLA runbooks before probing external endpoints so latency thresholds and escalation rules are accurate.',
      tags: ['sla', 'verification', 'runbook'],
      importance: 84,
      createdAt: minus8m,
      lastReferencedAt: minus6m,
      referenceCount: 1,
    },
    {
      id: 'mem-3',
      kind: 'failure_lesson',
      title: 'Fallback on External Endpoint Timeout',
      content:
        'When a public probe times out or returns 5xx, do not retry blindly beyond 1 attempt; pivot to system_health_check and record an incident warning artifact.',
      tags: ['recovery', 'timeout', 'replan', 'http'],
      importance: 90,
      createdAt: minus8m,
      referenceCount: 0,
    },
  ];

  const logs: ExecutionLogEntry[] = [
    {
      id: 'log-1',
      timestamp: minus8m,
      level: 'decision',
      phase: 'Goal Extraction',
      goalId,
      message: 'Extracted structured goal "Audit SLA Baseline & Verify Endpoint Readiness" with 4 ordered steps.',
    },
    {
      id: 'log-2',
      timestamp: minus8m,
      level: 'execution',
      phase: 'Tool Execution',
      goalId,
      stepId: step1Id,
      message: 'Executed memory_recall (safe_read): recalled 2 relevant operational heuristics.',
    },
    {
      id: 'log-3',
      timestamp: minus6m,
      level: 'verification',
      phase: 'Verification',
      goalId,
      stepId: step2Id,
      message: 'Verified workspace_read_artifact output: extracted https://api.github.com/zen and 1200ms threshold.',
    },
    {
      id: 'log-4',
      timestamp: minus4m,
      level: 'approval',
      phase: 'Permission Gate',
      goalId,
      stepId: step3Id,
      message: 'Paused at approval gate for web_http_probe (restricted_external). Awaiting operator approval.',
    },
  ];

  const conversation: ConversationMessage[] = [
    {
      id: 'msg-1',
      role: 'user',
      content:
        'Audit our service SLA baseline, verify the public reference endpoint, and prepare an incident readiness brief within 4 hours.',
      timestamp: minus8m,
      relatedGoalId: goalId,
    },
    {
      id: 'msg-2',
      role: 'agent',
      content:
        'Goal structured and prioritized (Score 86.4). I completed the read-only memory recall and inspected workspace/service-sla-baseline.md (target: https://api.github.com/zen, threshold: 1200ms). Step 3 (web_http_probe) is a restricted external action and is paused at the approval gate for your authorization.',
      timestamp: minus4m,
      relatedGoalId: goalId,
      actionsTaken: [
        'Extracted 3 constraints & 3 success criteria',
        'Executed memory_recall (verified)',
        'Executed workspace_read_artifact (verified)',
        'Queued web_http_probe for operator approval',
      ],
    },
  ];

  return {
    constraints: {
      availableHours: 6,
      maxActionsPerRun: 5,
      autonomyMode: 'balanced',
      allowExternalNetwork: true,
      allowWorkspaceWrite: true,
    },
    goals,
    logs,
    memories,
    conversation,
    artifactDiffs: initialArtifactDiffs,
    lastUpdatedAt: isoNow,
  };
}

export function loadState(): PersistedAegisData {
  ensureDirectories();
  if (!fs.existsSync(STATE_FILE)) {
    const initial = createInitialData();
    saveState(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as PersistedAegisData;
    if (!Array.isArray(parsed.artifactDiffs)) {
      parsed.artifactDiffs = [];
    }
    return parsed;
  } catch {
    const fallback = createInitialData();
    saveState(fallback);
    return fallback;
  }
}

export function saveState(data: PersistedAegisData): PersistedAegisData {
  ensureDirectories();
  const next: PersistedAegisData = {
    ...data,
    lastUpdatedAt: new Date().toISOString(),
  };
  const tmpFile = `${STATE_FILE}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmpFile, STATE_FILE);
  return next;
}

export function resetStateToDefault(): PersistedAegisData {
  ensureDirectories();
  const initial = createInitialData();
  return saveState(initial);
}

export function createLogEntry(
  entry: Omit<ExecutionLogEntry, 'id' | 'timestamp'>
): ExecutionLogEntry {
  return {
    id: `log-${crypto.randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
}

export function recallRelevantMemories(
  memories: MemoryEntry[],
  query: string,
  limit = 5
): MemoryEntry[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);

  if (terms.length === 0) {
    return [...memories].sort((a, b) => b.importance - a.importance).slice(0, limit);
  }

  const scored = memories.map((m) => {
    const haystack = `${m.title} ${m.content} ${m.tags.join(' ')}`.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (haystack.includes(term)) hits += 1;
    }
    const score = hits * 25 + m.importance * 0.5;
    return { memory: m, score, hits };
  });

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.memory);
}
