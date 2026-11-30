import fs from 'node:fs';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import type {
  AgentConstraints,
  ArtifactRevision,
  MemoryEntry,
  PermissionTier,
  PlanStep,
  StructuredGoal,
  ToolDefinition,
  ToolExecutionResult,
} from '../src/types/aegis.ts';
import {
  listWorkspaceArtifacts,
  recallRelevantMemories,
  resolveSafeWorkspacePath,
  WORKSPACE_DIR,
} from './memoryStore.ts';
import { recalculateGoalsAndDecisionQueue } from './decisionEngine.ts';
import { buildArtifactRevision } from './diffEngine.ts';

export const TOOL_REGISTRY: ToolDefinition[] = [
  {
    name: 'memory_recall',
    displayName: 'Memory Recall',
    description:
      'Queries persistent episodic, semantic, and failure-lesson memory entries relevant to a topic.',
    category: 'memory',
    permissionTier: 'safe_read',
    requiresApprovalByDefault: false,
    parametersSchema: {
      query: { type: 'string', description: 'Search terms for recalling relevant memory entries', required: true },
      limit: { type: 'number', description: 'Max memory entries to retrieve (1-10)', required: false },
    },
  },
  {
    name: 'memory_store_lesson',
    displayName: 'Store Operational Lesson',
    description:
      'Persists a reusable operational constraint, heuristic, or failure recovery lesson into long-term memory.',
    category: 'memory',
    permissionTier: 'elevated_write',
    requiresApprovalByDefault: true,
    parametersSchema: {
      title: { type: 'string', description: 'Short concise title for the memory entry', required: true },
      content: { type: 'string', description: 'Detailed insight, rule, or lesson learned', required: true },
      kind: { type: 'string', description: 'One of: semantic, episodic, constraint, failure_lesson', required: false },
      tags: { type: 'array', description: 'Keywords for future recall', required: false },
    },
  },
  {
    name: 'workspace_list_artifacts',
    displayName: 'List Workspace Artifacts',
    description: 'Lists files currently persisted inside the confined ./workspace directory.',
    category: 'workspace',
    permissionTier: 'safe_read',
    requiresApprovalByDefault: false,
    parametersSchema: {},
  },
  {
    name: 'workspace_read_artifact',
    displayName: 'Read Workspace Artifact',
    description: 'Reads the contents and metadata of a file inside ./workspace.',
    category: 'workspace',
    permissionTier: 'safe_read',
    requiresApprovalByDefault: false,
    parametersSchema: {
      filename: { type: 'string', description: 'Filename relative to ./workspace', required: true },
    },
  },
  {
    name: 'workspace_write_artifact',
    displayName: 'Write Workspace Artifact',
    description: 'Creates or updates a markdown, JSON, or text artifact inside ./workspace.',
    category: 'workspace',
    permissionTier: 'elevated_write',
    requiresApprovalByDefault: true,
    parametersSchema: {
      filename: { type: 'string', description: 'Target filename inside ./workspace', required: true },
      content: { type: 'string', description: 'UTF-8 text or markdown content to write', required: true },
    },
  },
  {
    name: 'compute_priority_matrix',
    displayName: 'Compute Priority Matrix',
    description:
      'Recalculates weighted urgency, deadline, importance, resource fit, and dependency readiness scores across active goals.',
    category: 'decision',
    permissionTier: 'safe_read',
    requiresApprovalByDefault: false,
    parametersSchema: {
      focusGoalId: { type: 'string', description: 'Optional goal ID to highlight in output', required: false },
    },
  },
  {
    name: 'system_health_check',
    displayName: 'System Diagnostics Check',
    description:
      'Inspects local runtime health, memory usage, workspace file count, and Gemini engine configuration status.',
    category: 'diagnostics',
    permissionTier: 'safe_read',
    requiresApprovalByDefault: false,
    parametersSchema: {},
  },
  {
    name: 'web_http_probe',
    displayName: 'External HTTP Endpoint Probe',
    description:
      'Executes a real server-side HTTP/HTTPS GET or HEAD check against a public URL with SSRF protection and latency telemetry.',
    category: 'network',
    permissionTier: 'restricted_external',
    requiresApprovalByDefault: true,
    parametersSchema: {
      url: { type: 'string', description: 'Public http:// or https:// URL to probe', required: true },
      method: { type: 'string', description: 'GET or HEAD (default GET)', required: false },
      timeoutMs: { type: 'number', description: 'Request timeout in ms (1000-10000)', required: false },
    },
  },
  {
    name: 'webhook_dispatch',
    displayName: 'Outbound Webhook Dispatch',
    description:
      'Validates and dispatches a structured JSON notification payload to an external HTTPS webhook (supports dryRun verification).',
    category: 'network',
    permissionTier: 'restricted_external',
    requiresApprovalByDefault: true,
    parametersSchema: {
      url: { type: 'string', description: 'Public https:// webhook URL', required: true },
      payload: { type: 'object', description: 'JSON payload to deliver', required: true },
      dryRun: { type: 'boolean', description: 'If true, validates payload & endpoint without sending POST', required: false },
    },
  },
];

export function getToolDefinition(name: string): ToolDefinition | undefined {
  return TOOL_REGISTRY.find((t) => t.name === name);
}

export function doesStepRequireApproval(
  tier: PermissionTier,
  constraints: AgentConstraints
): boolean {
  if (constraints.autonomyMode === 'supervised') {
    return true;
  }
  if (constraints.autonomyMode === 'balanced') {
    return tier === 'elevated_write' || tier === 'restricted_external';
  }
  // autonomous_safe: auto-approves safe_read and elevated_write, always gates restricted_external
  return tier === 'restricted_external';
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  if (lower.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIp(lower.replace('::ffff:', ''));
  }
  return false;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL format: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Blocked protocol "${parsed.protocol}". Only http/https are allowed.`);
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error(`Blocked internal or local hostname "${host}".`);
  }

  if (net.isIP(host)) {
    if (isPrivateOrLoopbackIp(host)) {
      throw new Error(`Blocked private or loopback IP address "${host}".`);
    }
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error(`DNS resolution failed for "${host}".`);
  }
  for (const record of records) {
    if (isPrivateOrLoopbackIp(record.address)) {
      throw new Error(`Blocked DNS resolution to private address "${record.address}".`);
    }
  }

  return parsed;
}

export interface ToolContext {
  constraints: AgentConstraints;
  goals: StructuredGoal[];
  memories: MemoryEntry[];
  onMemoryAdded: (entry: MemoryEntry) => void;
  onMemoryReferenced: (ids: string[]) => void;
  onArtifactDiff?: (diff: ArtifactRevision) => void;
}

export async function executeToolStep(
  step: PlanStep,
  ctx: ToolContext,
  options?: { simulateFailureReason?: string }
): Promise<ToolExecutionResult> {
  const startedAt = Date.now();
  const executedAt = new Date().toISOString();
  const toolDef = getToolDefinition(step.toolName);

  if (!toolDef) {
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt,
      summary: `Unknown tool "${step.toolName}".`,
      errorCode: 'TOOL_NOT_FOUND',
      errorMessage: `Tool "${step.toolName}" is not registered in the AEGIS Tool Registry.`,
    };
  }

  // Permission & policy enforcement on the server
  const needsApproval = doesStepRequireApproval(toolDef.permissionTier, ctx.constraints);
  if (needsApproval && step.approvalStatus !== 'approved') {
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt,
      summary: `Execution blocked: "${toolDef.displayName}" requires operator approval.`,
      errorCode: 'APPROVAL_REQUIRED',
      errorMessage: `Permission tier "${toolDef.permissionTier}" requires explicit approval before execution.`,
    };
  }

  if (toolDef.permissionTier === 'restricted_external' && !ctx.constraints.allowExternalNetwork) {
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt,
      summary: 'Execution blocked by policy: External network actions are disabled.',
      errorCode: 'POLICY_DISABLED',
      errorMessage: 'Constraint allowExternalNetwork is false.',
    };
  }

  if (toolDef.name === 'workspace_write_artifact' && !ctx.constraints.allowWorkspaceWrite) {
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt,
      summary: 'Execution blocked by policy: Workspace writes are disabled.',
      errorCode: 'POLICY_DISABLED',
      errorMessage: 'Constraint allowWorkspaceWrite is false.',
    };
  }

  if (options?.simulateFailureReason) {
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt + 12,
      summary: `Execution failed: ${options.simulateFailureReason}`,
      errorCode: 'EXECUTION_FAULT',
      errorMessage: options.simulateFailureReason,
    };
  }

  try {
    const args = step.toolArgs ?? {};

    switch (step.toolName) {
      case 'memory_recall': {
        const query = String(args.query ?? step.title);
        const limit = Math.min(10, Math.max(1, Number(args.limit ?? 5)));
        const matches = recallRelevantMemories(ctx.memories, query, limit);
        ctx.onMemoryReferenced(matches.map((m) => m.id));
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Recalled ${matches.length} memory record(s) for query "${query}".`,
          output: {
            query,
            matchCount: matches.length,
            matches: matches.map((m) => ({
              id: m.id,
              kind: m.kind,
              title: m.title,
              content: m.content,
              importance: m.importance,
            })),
          },
        };
      }

      case 'memory_store_lesson': {
        const title = String(args.title ?? '').trim();
        const content = String(args.content ?? '').trim();
        if (!title || !content) {
          throw new Error('Both "title" and "content" are required for memory_store_lesson.');
        }
        const rawKind = String(args.kind ?? 'semantic');
        const kind = (['episodic', 'semantic', 'constraint', 'failure_lesson'].includes(rawKind)
          ? rawKind
          : 'semantic') as MemoryEntry['kind'];
        const tags = Array.isArray(args.tags)
          ? args.tags.map((t) => String(t).trim()).filter(Boolean)
          : ['agent-learned'];

        const entry: MemoryEntry = {
          id: `mem-${crypto.randomUUID().slice(0, 8)}`,
          kind,
          title,
          content,
          tags,
          importance: 85,
          sourceGoalId: step.goalId,
          createdAt: executedAt,
          referenceCount: 0,
        };
        ctx.onMemoryAdded(entry);

        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Persisted new ${kind} memory: "${title}".`,
          output: entry,
        };
      }

      case 'workspace_list_artifacts': {
        const artifacts = listWorkspaceArtifacts();
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Listed ${artifacts.length} file(s) in ./workspace.`,
          output: {
            workspaceRoot: WORKSPACE_DIR,
            files: artifacts.map((a) => ({
              name: a.name,
              sizeBytes: a.sizeBytes,
              updatedAt: a.updatedAt,
            })),
          },
        };
      }

      case 'workspace_read_artifact': {
        const filename = String(args.filename ?? '');
        const safePath = resolveSafeWorkspacePath(filename);
        if (!fs.existsSync(safePath)) {
          return {
            ok: false,
            toolName: step.toolName,
            executedAt,
            durationMs: Date.now() - startedAt,
            summary: `Artifact "${filename}" was not found in ./workspace.`,
            errorCode: 'ENOENT',
            errorMessage: `File "${filename}" does not exist in ./workspace.`,
          };
        }
        const stat = fs.statSync(safePath);
        const content = fs.readFileSync(safePath, 'utf8');
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Read "${filename}" (${stat.size} bytes).`,
          output: {
            filename,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
            content: content.slice(0, 6000),
          },
        };
      }

      case 'workspace_write_artifact': {
        const filename = String(args.filename ?? '');
        const content = String(args.content ?? '');
        if (!filename.trim()) {
          throw new Error('Parameter "filename" is required.');
        }
        if (!content.trim()) {
          throw new Error('Parameter "content" cannot be empty.');
        }
        const safePath = resolveSafeWorkspacePath(filename);
        const beforeContent = fs.existsSync(safePath) ? fs.readFileSync(safePath, 'utf8') : '';
        fs.writeFileSync(safePath, content, 'utf8');
        const stat = fs.statSync(safePath);
        if (ctx.onArtifactDiff) {
          ctx.onArtifactDiff(buildArtifactRevision(filename, beforeContent, content));
        }
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Wrote artifact "${filename}" (${stat.size} bytes) to ./workspace.`,
          output: {
            filename,
            sizeBytes: stat.size,
            updatedAt: stat.mtime.toISOString(),
          },
        };
      }

      case 'compute_priority_matrix': {
        const { decisionQueue } = recalculateGoalsAndDecisionQueue(ctx.goals, ctx.constraints);
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Scored and ranked ${decisionQueue.length} pending action(s) under ${ctx.constraints.availableHours}h budget.`,
          output: {
            availableHours: ctx.constraints.availableHours,
            rankedTop5: decisionQueue.slice(0, 5),
          },
        };
      }

      case 'system_health_check': {
        const memUsage = process.memoryUsage();
        const artifacts = listWorkspaceArtifacts();
        return {
          ok: true,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Runtime nominal: Node ${process.version}, RSS ${Math.round(memUsage.rss / 1024 / 1024)}MB, ${artifacts.length} workspace file(s).`,
          output: {
            nodeVersion: process.version,
            uptimeSeconds: Math.round(process.uptime()),
            rssMb: Math.round(memUsage.rss / 1024 / 1024),
            heapUsedMb: Math.round(memUsage.heapUsed / 1024 / 1024),
            workspaceFiles: artifacts.length,
            geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
          },
        };
      }

      case 'web_http_probe': {
        const rawUrl = String(args.url ?? '');
        const method = String(args.method ?? 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
        const timeoutMs = Math.min(10000, Math.max(1000, Number(args.timeoutMs ?? 5000)));
        const safeUrl = await assertSafePublicUrl(rawUrl);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const response = await fetch(safeUrl.toString(), {
            method,
            signal: controller.signal,
            headers: {
              'User-Agent': 'AEGIS-Agent-Probe/1.0',
              Accept: 'application/json, text/plain, */*',
            },
          });
          const textBody = method === 'GET' ? (await response.text()).slice(0, 600) : '';
          const durationMs = Date.now() - startedAt;
          const ok = response.ok;
          return {
            ok,
            toolName: step.toolName,
            executedAt,
            durationMs,
            summary: `${method} ${safeUrl.hostname} returned HTTP ${response.status} in ${durationMs}ms.`,
            output: {
              url: safeUrl.toString(),
              status: response.status,
              statusText: response.statusText,
              durationMs,
              contentType: response.headers.get('content-type'),
              bodyPreview: textBody,
            },
            errorCode: ok ? undefined : `HTTP_${response.status}`,
            errorMessage: ok ? undefined : `Target responded with non-2xx status ${response.status}.`,
          };
        } finally {
          clearTimeout(timer);
        }
      }

      case 'webhook_dispatch': {
        const rawUrl = String(args.url ?? '');
        const dryRun = Boolean(args.dryRun ?? true);
        const payload = args.payload && typeof args.payload === 'object' ? args.payload : { event: 'aegis_notification' };
        const safeUrl = await assertSafePublicUrl(rawUrl);
        if (safeUrl.protocol !== 'https:') {
          throw new Error('Webhook dispatch strictly requires https:// URL.');
        }
        if (dryRun) {
          return {
            ok: true,
            toolName: step.toolName,
            executedAt,
            durationMs: Date.now() - startedAt,
            summary: `Dry-run validated HTTPS webhook payload for ${safeUrl.hostname} (${JSON.stringify(payload).length} bytes).`,
            output: {
              dryRun: true,
              target: safeUrl.toString(),
              payloadBytes: JSON.stringify(payload).length,
            },
          };
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(safeUrl.toString(), {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const durationMs = Date.now() - startedAt;
          return {
            ok: response.ok,
            toolName: step.toolName,
            executedAt,
            durationMs,
            summary: `Webhook POST to ${safeUrl.hostname} returned HTTP ${response.status}.`,
            output: { status: response.status, durationMs },
            errorCode: response.ok ? undefined : `HTTP_${response.status}`,
            errorMessage: response.ok ? undefined : `Webhook returned HTTP ${response.status}.`,
          };
        } finally {
          clearTimeout(timer);
        }
      }

      default:
        return {
          ok: false,
          toolName: step.toolName,
          executedAt,
          durationMs: Date.now() - startedAt,
          summary: `Unhandled tool "${step.toolName}".`,
          errorCode: 'UNHANDLED_TOOL',
          errorMessage: `No executor registered for "${step.toolName}".`,
        };
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      toolName: step.toolName,
      executedAt,
      durationMs: Date.now() - startedAt,
      summary: `Tool "${step.toolName}" threw error: ${message}`,
      errorCode: 'EXECUTION_ERROR',
      errorMessage: message,
    };
  }
}
