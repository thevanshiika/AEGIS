import type { AegisState, AgentConstraints, MemoryEntry, StructuredGoal } from '../types/aegis';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await response.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: text };
    }
  }

  if (!response.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
        ? (parsed as { error: string }).error
        : `Request failed with status ${response.status}`;
    throw new Error(errMsg);
  }

  return parsed as T;
}

export const aegisApi = {
  getHealth: () =>
    requestJson<{ ok: boolean; geminiConfigured: boolean; timestamp: string }>('/api/health'),

  getState: () => requestJson<AegisState>('/api/state'),

  createGoal: (command: string, autoRun = true) =>
    requestJson<{ state: AegisState; goal: StructuredGoal; summary: string }>('/api/goals', {
      method: 'POST',
      body: JSON.stringify({ command, autoRun }),
    }),

  sendCommand: (message: string) =>
    requestJson<{ state: AegisState; reply: string }>('/api/command', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  runAutonomousCycle: (goalId?: string) =>
    requestJson<{ state: AegisState; summary: string }>('/api/agent/run', {
      method: 'POST',
      body: JSON.stringify({ goalId }),
    }),

  approveStep: (goalId: string, stepId: string, toolArgs?: Record<string, unknown>) =>
    requestJson<{ state: AegisState; message: string }>(
      `/api/goals/${encodeURIComponent(goalId)}/steps/${encodeURIComponent(stepId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ toolArgs }),
      }
    ),

  rejectStep: (goalId: string, stepId: string, reason: string) =>
    requestJson<{ state: AegisState; message: string }>(
      `/api/goals/${encodeURIComponent(goalId)}/steps/${encodeURIComponent(stepId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  testStepFailure: (goalId: string, stepId: string, reason?: string) =>
    requestJson<{ state: AegisState; message: string }>(
      `/api/goals/${encodeURIComponent(goalId)}/steps/${encodeURIComponent(stepId)}/test-failure`,
      {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }
    ),

  updateGoal: (
    goalId: string,
    patch: { status?: 'active' | 'paused'; urgency?: number; importance?: number }
  ) =>
    requestJson<{ state: AegisState }>(`/api/goals/${encodeURIComponent(goalId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteGoal: (goalId: string) =>
    requestJson<{ state: AegisState }>(`/api/goals/${encodeURIComponent(goalId)}`, {
      method: 'DELETE',
    }),

  updateConstraints: (patch: Partial<AgentConstraints>) =>
    requestJson<{ state: AegisState }>('/api/constraints', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  addMemory: (payload: {
    title: string;
    content: string;
    kind: MemoryEntry['kind'];
    tags: string[];
    importance?: number;
  }) =>
    requestJson<{ state: AegisState; memory: MemoryEntry }>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMemory: (id: string) =>
    requestJson<{ state: AegisState }>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  resetState: () =>
    requestJson<{ state: AegisState }>('/api/state/reset', {
      method: 'POST',
    }),

  voiceTurn: (audioBase64: string, mimeType: string) =>
    requestJson<{
      transcript: string;
      reply: string;
      audioWavBase64: string | null;
      state: AegisState;
    }>('/api/voice/turn', {
      method: 'POST',
      body: JSON.stringify({ audioBase64, mimeType }),
    }),

  voiceSpeak: (text: string) =>
    requestJson<{ audioWavBase64: string | null }>('/api/voice/speak', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }),
};
