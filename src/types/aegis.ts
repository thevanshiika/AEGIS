export type PermissionTier = 'safe_read' | 'elevated_write' | 'restricted_external';

export type RiskLevel = 'low' | 'medium' | 'high';

export type GoalStatus = 'active' | 'blocked' | 'completed' | 'paused';

export type StepStatus =
  | 'pending'
  | 'awaiting_approval'
  | 'running'
  | 'completed'
  | 'failed'
  | 'rejected'
  | 'skipped';

export type ApprovalDecision = 'pending' | 'approved' | 'rejected';

export interface AgentConstraints {
  availableHours: number;
  maxActionsPerRun: number;
  autonomyMode: 'supervised' | 'balanced' | 'autonomous_safe';
  allowExternalNetwork: boolean;
  allowWorkspaceWrite: boolean;
}

export interface PriorityBreakdown {
  urgency: number;
  deadlineProximity: number;
  importance: number;
  resourceFit: number;
  dependencyReadiness: number;
  totalScore: number;
  formulaSummary: string;
}

export interface RejectedAlternative {
  option: string;
  rejectedBecause: string;
}

export interface ExplainabilityRecord {
  whySelected: string;
  alternativesConsidered: RejectedAlternative[];
  expectedOutcome: string;
  verificationCriteria: string;
  riskLevel: RiskLevel;
  riskJustification: string;
  confidence: number;
}

export interface ToolExecutionResult {
  ok: boolean;
  toolName: string;
  executedAt: string;
  durationMs: number;
  summary: string;
  output?: unknown;
  errorCode?: string;
  errorMessage?: string;
}

export interface VerificationOutcome {
  verified: boolean;
  confidence: number;
  summary: string;
  evidence: string;
  discrepancy: string | null;
  recommendedAction: 'proceed' | 'retry' | 'replan' | 'escalate';
  checkedAt: string;
}

export interface PlanStep {
  id: string;
  goalId: string;
  order: number;
  title: string;
  description: string;
  toolName: string;
  toolArgs: Record<string, unknown>;
  permissionTier: PermissionTier;
  requiresApproval: boolean;
  approvalStatus: ApprovalDecision;
  status: StepStatus;
  estimatedMinutes: number;
  dependencies: string[];
  priorityBreakdown: PriorityBreakdown;
  explainability: ExplainabilityRecord;
  executionResult?: ToolExecutionResult;
  verificationResult?: VerificationOutcome;
  retryCount: number;
  adaptedFromStepId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlanStepSnapshot {
  id: string;
  order: number;
  title: string;
  toolName: string;
  status: StepStatus;
  approvalStatus: ApprovalDecision;
  totalScore: number;
  toolArgs: Record<string, unknown>;
  adaptedFromStepId?: string;
}

export interface PlanDiffChange {
  kind: 'added' | 'removed' | 'modified';
  stepId: string;
  stepTitle: string;
  toolName: string;
  beforeStatus?: string;
  afterStatus?: string;
  beforeScore?: number;
  afterScore?: number;
  beforeArgs?: Record<string, unknown>;
  afterArgs?: Record<string, unknown>;
  note: string;
}

export interface PlanRevision {
  id: string;
  revisionNumber: number;
  timestamp: string;
  trigger: string;
  summary: string;
  priorityScoreBefore: number;
  priorityScoreAfter: number;
  changes: PlanDiffChange[];
  stepsSnapshot: PlanStepSnapshot[];
}

export interface ArtifactDiffLine {
  type: 'unchanged' | 'added' | 'removed';
  line: string;
}

export interface ArtifactRevision {
  id: string;
  filename: string;
  timestamp: string;
  summary: string;
  addedCount: number;
  removedCount: number;
  diffLines: ArtifactDiffLine[];
}

export interface StructuredGoal {
  id: string;
  rawCommand: string;
  title: string;
  objective: string;
  domain: string;
  deadlineIso: string | null;
  deadlineLabel: string;
  urgency: number;
  importance: number;
  estimatedTotalMinutes: number;
  constraints: string[];
  successCriteria: string[];
  status: GoalStatus;
  priorityScore: number;
  decisionSummary: string;
  replanCount: number;
  createdAt: string;
  updatedAt: string;
  steps: PlanStep[];
  revisions?: PlanRevision[];
}

export interface ToolParameterSpec {
  type: string;
  description: string;
  required?: boolean;
}

export interface ToolDefinition {
  name: string;
  displayName: string;
  description: string;
  category: 'workspace' | 'network' | 'memory' | 'decision' | 'diagnostics';
  permissionTier: PermissionTier;
  requiresApprovalByDefault: boolean;
  parametersSchema: Record<string, ToolParameterSpec>;
}

export interface ExecutionLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'decision' | 'approval' | 'execution' | 'verification' | 'recovery' | 'error';
  phase: string;
  goalId?: string;
  stepId?: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface MemoryEntry {
  id: string;
  kind: 'episodic' | 'semantic' | 'constraint' | 'failure_lesson';
  title: string;
  content: string;
  tags: string[];
  importance: number;
  sourceGoalId?: string;
  createdAt: string;
  lastReferencedAt?: string;
  referenceCount: number;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  timestamp: string;
  relatedGoalId?: string;
  actionsTaken?: string[];
}

export interface DecisionRecommendation {
  goalId: string;
  stepId: string;
  rank: number;
  goalTitle: string;
  stepTitle: string;
  toolName: string;
  permissionTier: PermissionTier;
  requiresApproval: boolean;
  approvalStatus: ApprovalDecision;
  status: StepStatus;
  totalScore: number;
  urgency: number;
  deadlineProximity: number;
  importance: number;
  resourceFit: number;
  dependencyReadiness: number;
  estimatedMinutes: number;
  blockedReason: string | null;
  rationale: string;
}

export interface WorkspaceArtifact {
  name: string;
  sizeBytes: number;
  updatedAt: string;
  content: string;
}

export interface AegisState {
  constraints: AgentConstraints;
  goals: StructuredGoal[];
  logs: ExecutionLogEntry[];
  memories: MemoryEntry[];
  conversation: ConversationMessage[];
  decisionQueue: DecisionRecommendation[];
  toolRegistry: ToolDefinition[];
  artifacts: WorkspaceArtifact[];
  artifactDiffs: ArtifactRevision[];
  lastUpdatedAt: string;
}
