import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import {
  buildFullStateResponse,
  handleApproveStep,
  handleConversationalCommand,
  handleCreateGoal,
  handleRejectStep,
  handleRunAutonomousCycle,
  handleSimulateStepFailure,
} from './server/agentOrchestrator.ts';
import {
  createLogEntry,
  loadState,
  resetStateToDefault,
  resolveSafeWorkspacePath,
  saveState,
} from './server/memoryStore.ts';
import { recalculateGoalsAndDecisionQueue } from './server/decisionEngine.ts';
import {
  attachVoiceWebSocketServer,
  processPushToTalkTurn,
  synthesizeJarvisSpeech,
} from './server/voiceEngine.ts';
import type { AgentConstraints, MemoryEntry } from './src/types/aegis.ts';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'AEGIS',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/state', (_req: Request, res: Response) => {
    try {
      const persisted = loadState();
      res.json(buildFullStateResponse(persisted));
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/goals', async (req: Request, res: Response) => {
    try {
      const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
      if (!command || command.length < 4) {
        res.status(400).json({ error: 'Goal command must be at least 4 characters.' });
        return;
      }
      const autoRun = req.body?.autoRun !== false;
      const result = await handleCreateGoal(command, autoRun);
      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/command', async (req: Request, res: Response) => {
    try {
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message) {
        res.status(400).json({ error: 'Command message is required.' });
        return;
      }
      const result = await handleConversationalCommand(message);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/agent/run', async (req: Request, res: Response) => {
    try {
      const goalId = typeof req.body?.goalId === 'string' ? req.body.goalId : undefined;
      const result = await handleRunAutonomousCycle(goalId);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/goals/:goalId/steps/:stepId/approve', async (req: Request, res: Response) => {
    try {
      const goalId = String(req.params.goalId);
      const stepId = String(req.params.stepId);
      const updatedArgs =
        req.body?.toolArgs && typeof req.body.toolArgs === 'object' && !Array.isArray(req.body.toolArgs)
          ? (req.body.toolArgs as Record<string, unknown>)
          : undefined;

      const result = await handleApproveStep(goalId, stepId, updatedArgs);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/goals/:goalId/steps/:stepId/reject', async (req: Request, res: Response) => {
    try {
      const goalId = String(req.params.goalId);
      const stepId = String(req.params.stepId);
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim()
          : 'Operator declined this action.';
      const result = await handleRejectStep(goalId, stepId, reason);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/goals/:goalId/steps/:stepId/test-failure', async (req: Request, res: Response) => {
    try {
      const goalId = String(req.params.goalId);
      const stepId = String(req.params.stepId);
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim()
          : 'Upstream endpoint returned HTTP 503 Service Unavailable during verification probe.';
      const result = await handleSimulateStepFailure(goalId, stepId, reason);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.patch('/api/goals/:goalId', (req: Request, res: Response) => {
    try {
      const goalId = String(req.params.goalId);
      const persisted = loadState();
      const goal = persisted.goals.find((g) => g.id === goalId);
      if (!goal) {
        res.status(404).json({ error: 'Goal not found.' });
        return;
      }

      if (req.body?.status === 'active' || req.body?.status === 'paused') {
        goal.status = req.body.status;
      }
      if (typeof req.body?.urgency === 'number') {
        goal.urgency = Math.min(100, Math.max(0, Math.round(req.body.urgency)));
      }
      if (typeof req.body?.importance === 'number') {
        goal.importance = Math.min(100, Math.max(0, Math.round(req.body.importance)));
      }
      goal.updatedAt = new Date().toISOString();

      const recalc = recalculateGoalsAndDecisionQueue(persisted.goals, persisted.constraints);
      persisted.goals = recalc.goals;
      persisted.logs = [
        createLogEntry({
          level: 'decision',
          phase: 'Goal Update',
          goalId,
          message: `Updated goal "${goal.title}" (status: ${goal.status}, urgency: ${goal.urgency}, importance: ${goal.importance}).`,
        }),
        ...persisted.logs,
      ].slice(0, 150);

      const saved = saveState(persisted);
      res.json({ state: buildFullStateResponse(saved) });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.delete('/api/goals/:goalId', (req: Request, res: Response) => {
    try {
      const goalId = String(req.params.goalId);
      const persisted = loadState();
      persisted.goals = persisted.goals.filter((g) => g.id !== goalId);
      persisted.logs = [
        createLogEntry({
          level: 'info',
          phase: 'Goal Archive',
          goalId,
          message: `Removed goal ${goalId} from active workspace.`,
        }),
        ...persisted.logs,
      ].slice(0, 150);
      const saved = saveState(persisted);
      res.json({ state: buildFullStateResponse(saved) });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.patch('/api/constraints', (req: Request, res: Response) => {
    try {
      const persisted = loadState();
      const body = req.body ?? {};
      const next: AgentConstraints = { ...persisted.constraints };

      if (typeof body.availableHours === 'number' && Number.isFinite(body.availableHours)) {
        next.availableHours = Math.max(0.5, Math.min(168, body.availableHours));
      }
      if (typeof body.maxActionsPerRun === 'number' && Number.isFinite(body.maxActionsPerRun)) {
        next.maxActionsPerRun = Math.max(1, Math.min(8, Math.round(body.maxActionsPerRun)));
      }
      if (
        body.autonomyMode === 'supervised' ||
        body.autonomyMode === 'balanced' ||
        body.autonomyMode === 'autonomous_safe'
      ) {
        next.autonomyMode = body.autonomyMode;
      }
      if (typeof body.allowExternalNetwork === 'boolean') {
        next.allowExternalNetwork = body.allowExternalNetwork;
      }
      if (typeof body.allowWorkspaceWrite === 'boolean') {
        next.allowWorkspaceWrite = body.allowWorkspaceWrite;
      }

      persisted.constraints = next;
      const recalc = recalculateGoalsAndDecisionQueue(persisted.goals, next);
      persisted.goals = recalc.goals;
      persisted.logs = [
        createLogEntry({
          level: 'decision',
          phase: 'Policy Update',
          message: `Updated constraints: ${next.availableHours}h available, mode ${next.autonomyMode}, external network ${next.allowExternalNetwork ? 'enabled' : 'disabled'}.`,
        }),
        ...persisted.logs,
      ].slice(0, 150);

      const saved = saveState(persisted);
      res.json({ state: buildFullStateResponse(saved) });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/memories', (req: Request, res: Response) => {
    try {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      if (!title || !content) {
        res.status(400).json({ error: 'Memory title and content are required.' });
        return;
      }
      const rawKind = String(req.body?.kind ?? 'constraint');
      const kind = (['episodic', 'semantic', 'constraint', 'failure_lesson'].includes(rawKind)
        ? rawKind
        : 'constraint') as MemoryEntry['kind'];
      const tags = Array.isArray(req.body?.tags)
        ? req.body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
        : ['operator-rule'];

      const persisted = loadState();
      const entry: MemoryEntry = {
        id: `mem-${crypto.randomUUID().slice(0, 8)}`,
        kind,
        title,
        content,
        tags,
        importance: Math.min(100, Math.max(10, Number(req.body?.importance ?? 85))),
        createdAt: new Date().toISOString(),
        referenceCount: 0,
      };
      persisted.memories = [entry, ...persisted.memories];
      persisted.logs = [
        createLogEntry({
          level: 'info',
          phase: 'Memory Store',
          message: `Added ${kind} memory "${title}".`,
        }),
        ...persisted.logs,
      ].slice(0, 150);

      const saved = saveState(persisted);
      res.status(201).json({ state: buildFullStateResponse(saved), memory: entry });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.delete('/api/memories/:id', (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const persisted = loadState();
      persisted.memories = persisted.memories.filter((m) => m.id !== id);
      const saved = saveState(persisted);
      res.json({ state: buildFullStateResponse(saved) });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/artifacts/:filename', (req: Request, res: Response) => {
    try {
      const filename = String(req.params.filename);
      const safePath = resolveSafeWorkspacePath(filename);
      if (!fs.existsSync(safePath)) {
        res.status(404).json({ error: 'Artifact not found.' });
        return;
      }
      const content = fs.readFileSync(safePath, 'utf8');
      res.type('text/plain; charset=utf-8').send(content);
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/state/reset', (_req: Request, res: Response) => {
    try {
      const reset = resetStateToDefault();
      res.json({ state: buildFullStateResponse(reset) });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/voice/turn', async (req: Request, res: Response) => {
    try {
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
      if (!audioBase64) {
        res.status(400).json({ error: 'Audio recording data is required.' });
        return;
      }
      const result = await processPushToTalkTurn(audioBase64, mimeType);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text) {
        res.status(400).json({ error: 'Text is required for speech synthesis.' });
        return;
      }
      const audioWavBase64 = await synthesizeJarvisSpeech(text);
      res.json({ audioWavBase64 });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachVoiceWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AEGIS server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AEGIS server:', err);
  process.exit(1);
});
