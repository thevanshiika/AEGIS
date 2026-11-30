import type http from 'node:http';
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  buildFullStateResponse,
  handleApproveStep,
  handleConversationalCommand,
  handleCreateGoal,
  handleRejectStep,
  handleRunAutonomousCycle,
} from './agentOrchestrator.ts';
import { loadState } from './memoryStore.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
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

const VOICE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_aegis_status',
    description:
      'Reads active goals, pending operator approvals, top priority tasks, and recent execution logs.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        detailLevel: {
          type: Type.STRING,
          description: 'brief or full',
        },
      },
    },
  },
  {
    name: 'create_and_plan_goal',
    description:
      'Creates a new structured goal from the user spoken directive, plans steps, and executes safe read-only steps.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directive: {
          type: Type.STRING,
          description: 'Clear natural-language goal directive from the operator',
        },
      },
      required: ['directive'],
    },
  },
  {
    name: 'run_ready_safe_steps',
    description:
      'Runs all currently ready, auto-approved steps across active goals until finished or an approval gate is reached.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalId: {
          type: Type.STRING,
          description: 'Optional goal ID to target',
        },
      },
    },
  },
  {
    name: 'approve_pending_step',
    description:
      'Approves and executes the next step awaiting operator approval. Only call when the user explicitly confirms approval by voice.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goalId: {
          type: Type.STRING,
          description: 'Optional goal ID; defaults to the highest-priority awaiting step',
        },
      },
    },
  },
  {
    name: 'reject_pending_step',
    description:
      'Rejects the pending step and triggers dynamic replanning when the user asks to skip or reject an action.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: {
          type: Type.STRING,
          description: 'Reason given by the operator for rejecting the step',
        },
      },
      required: ['reason'],
    },
  },
];

async function executeVoiceTool(
  name: string,
  args: Record<string, unknown>
): Promise<{ result: unknown; mutatedState: boolean }> {
  switch (name) {
    case 'get_aegis_status': {
      const state = buildFullStateResponse(loadState());
      const awaiting = state.goals.flatMap((g) =>
        g.steps
          .filter((s) => s.status === 'awaiting_approval')
          .map((s) => ({
            goalId: g.id,
            goalTitle: g.title,
            stepId: s.id,
            stepTitle: s.title,
            toolName: s.toolName,
            toolArgs: s.toolArgs,
          }))
      );
      return {
        mutatedState: false,
        result: {
          activeGoalsCount: state.goals.filter((g) => g.status !== 'completed').length,
          goals: state.goals.slice(0, 5).map((g) => ({
            id: g.id,
            title: g.title,
            status: g.status,
            priorityScore: g.priorityScore,
            completedSteps: g.steps.filter((s) => s.status === 'completed').length,
            totalSteps: g.steps.length,
          })),
          pendingApprovals: awaiting,
          topQueuedActions: state.decisionQueue.slice(0, 3).map((d) => ({
            rank: d.rank,
            stepTitle: d.stepTitle,
            score: d.totalScore,
            status: d.status,
          })),
        },
      };
    }

    case 'create_and_plan_goal': {
      const directive = String(args.directive ?? '').trim();
      if (!directive) {
        return { mutatedState: false, result: { error: 'Missing directive text.' } };
      }
      const res = await handleCreateGoal(directive, true);
      return {
        mutatedState: true,
        result: {
          goalId: res.goal.id,
          title: res.goal.title,
          summary: res.summary,
          pendingApprovals: res.goal.steps
            .filter((s) => s.status === 'awaiting_approval')
            .map((s) => ({ title: s.title, toolName: s.toolName })),
        },
      };
    }

    case 'run_ready_safe_steps': {
      const goalId = typeof args.goalId === 'string' && args.goalId ? args.goalId : undefined;
      const res = await handleRunAutonomousCycle(goalId);
      return { mutatedState: true, result: { summary: res.summary } };
    }

    case 'approve_pending_step': {
      const state = buildFullStateResponse(loadState());
      const preferredGoalId = typeof args.goalId === 'string' ? args.goalId : undefined;
      const targetGoal =
        (preferredGoalId
          ? state.goals.find((g) => g.id === preferredGoalId)
          : state.goals.find((g) => g.steps.some((s) => s.status === 'awaiting_approval'))) ??
        null;
      const targetStep = targetGoal?.steps.find((s) => s.status === 'awaiting_approval') ?? null;

      if (!targetGoal || !targetStep) {
        return {
          mutatedState: false,
          result: { message: 'There are no steps currently awaiting approval.' },
        };
      }
      const res = await handleApproveStep(targetGoal.id, targetStep.id);
      return {
        mutatedState: true,
        result: {
          approvedStep: targetStep.title,
          outcome: res.message,
        },
      };
    }

    case 'reject_pending_step': {
      const state = buildFullStateResponse(loadState());
      const targetGoal =
        state.goals.find((g) => g.steps.some((s) => s.status === 'awaiting_approval')) ?? null;
      const targetStep = targetGoal?.steps.find((s) => s.status === 'awaiting_approval') ?? null;
      if (!targetGoal || !targetStep) {
        return {
          mutatedState: false,
          result: { message: 'There are no steps currently awaiting approval.' },
        };
      }
      const reason = String(args.reason ?? 'Operator declined via voice command.');
      const res = await handleRejectStep(targetGoal.id, targetStep.id, reason);
      return {
        mutatedState: true,
        result: {
          rejectedStep: targetStep.title,
          adaptation: res.message,
        },
      };
    }

    default:
      return { mutatedState: false, result: { error: `Unknown voice tool: ${name}` } };
  }
}

export function attachVoiceWebSocketServer(httpServer: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/api/voice-live' });

  wss.on('connection', async (clientWs: WebSocket) => {
    let closed = false;
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

    const safeSend = (payload: Record<string, unknown>) => {
      if (!closed && clientWs.readyState === 1) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const ai = getGeminiClient();
      const snapshot = buildFullStateResponse(loadState());
      const activeSummary = snapshot.goals
        .slice(0, 3)
        .map(
          (g) =>
            `"${g.title}" (${g.status}, ${g.steps.filter((s) => s.status === 'completed').length}/${g.steps.length} done)`
        )
        .join('; ');

      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Charon' },
            },
          },
          tools: [{ functionDeclarations: VOICE_TOOLS }],
          systemInstruction: [
            'You are AEGIS, an intelligent, composed, JARVIS-like autonomous operations assistant.',
            'Speak concisely in natural, helpful sentences (1 to 3 sentences per turn).',
            'Use your AEGIS tools whenever the operator asks about status, wants to create a goal, run safe steps, or approve/reject a pending step.',
            'Never execute approve_pending_step unless the operator explicitly authorizes approval.',
            `Current active workspace snapshot: ${activeSummary || 'No active goals yet.'}`,
          ].join(' '),
        },
        callbacks: {
          onopen: () => {
            safeSend({ ready: true });
          },
          onmessage: async (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              safeSend({ inputTranscript: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              safeSend({ outputTranscript: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSend({ audio: part.inlineData.data });
              }
            }
            if (content?.interrupted) {
              safeSend({ interrupted: true });
            }
            if (content?.turnComplete) {
              safeSend({ turnComplete: true });
            }

            const calls = message.toolCall?.functionCalls ?? [];
            if (calls.length > 0 && liveSession) {
              const responses = [];
              let anyStateMutated = false;

              for (const call of calls) {
                const callName = call.name ?? 'get_aegis_status';
                safeSend({ toolEvent: `Running ${callName}...` });
                try {
                  const outcome = await executeVoiceTool(
                    callName,
                    (call.args ?? {}) as Record<string, unknown>
                  );
                  if (outcome.mutatedState) anyStateMutated = true;
                  responses.push({
                    id: call.id,
                    name: callName,
                    response: outcome.result as Record<string, unknown>,
                  });
                } catch (err) {
                  responses.push({
                    id: call.id,
                    name: callName,
                    response: { error: err instanceof Error ? err.message : String(err) },
                  });
                }
              }

              liveSession.sendToolResponse({ functionResponses: responses });
              if (anyStateMutated) {
                safeSend({ stateUpdated: true });
              }
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Gemini Live connection error.';
            safeSend({ error: msg });
          },
          onclose: () => {
            safeSend({ sessionClosed: true });
          },
        },
      });
    } catch (err) {
      safeSend({
        error: err instanceof Error ? err.message : 'Failed to establish Gemini Live voice session.',
      });
      clientWs.close();
      return;
    }

    clientWs.on('message', (rawData) => {
      if (!liveSession || closed) return;
      try {
        const msg = JSON.parse(rawData.toString()) as { audio?: string; text?: string };
        if (msg.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text) {
          liveSession.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    clientWs.on('close', () => {
      closed = true;
      try {
        liveSession?.close();
      } catch {
        // Ignore close error
      }
    });
  });

  return wss;
}

export async function synthesizeJarvisSpeech(text: string): Promise<string | null> {
  const ai = getGeminiClient();
  const clipped = text.trim().slice(0, 600);
  if (!clipped) return null;

  const response = await ai.models.generateContent({
    model: 'gemini-3.8-flash-lite-tts',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: clipped,
          },
        ],
      },
    ],
    config: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName: 'Charon' },
        },
      },
    },
  });

  const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
  return base64Audio ?? null;
}

export async function processPushToTalkTurn(
  audioBase64: string,
  mimeType: string
): Promise<{
  transcript: string;
  reply: string;
  audioWavBase64: string | null;
  state: ReturnType<typeof buildFullStateResponse>;
}> {
  const ai = getGeminiClient();

  const transcriptionRes = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType || 'audio/webm',
            data: audioBase64,
          },
        },
        { text: 'Transcribe this spoken command accurately. Return only the spoken text.' },
      ],
    },
  });

  const transcript = (transcriptionRes.text ?? '').trim();
  if (!transcript) {
    throw new Error('No speech detected in the recording. Please speak clearly and try again.');
  }

  const commandResult = await handleConversationalCommand(transcript);
  let audioWavBase64: string | null = null;
  try {
    audioWavBase64 = await synthesizeJarvisSpeech(commandResult.reply);
  } catch {
    // Allow text reply to succeed even if TTS temporarily fails
    audioWavBase64 = null;
  }

  return {
    transcript,
    reply: commandResult.reply,
    audioWavBase64,
    state: commandResult.state,
  };
}
