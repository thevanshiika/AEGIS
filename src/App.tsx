import { useCallback, useEffect, useState } from 'react';
import { MotionConfig, motion, AnimatePresence } from 'motion/react';
import {
  AlertCircle,
  Play,
  RotateCcw,
  Shield,
} from 'lucide-react';
import type { AegisState, AgentConstraints, MemoryEntry } from './types/aegis';
import { aegisApi } from './api/aegisClient';
import { JarvisVoiceAgent } from './components/JarvisVoiceAgent';
import { CommandConsole } from './components/CommandConsole';
import { GoalPipelineView } from './components/GoalPipelineView';
import { ExplainabilityPanel } from './components/ExplainabilityPanel';
import { DiffViewer } from './components/DiffViewer';
import { DecisionMatrixView } from './components/DecisionMatrixView';
import { ToolRegistryView } from './components/ToolRegistryView';
import { MemoryAndLogsView } from './components/MemoryAndLogsView';

type ActiveTab = 'workspace' | 'diff' | 'settings';

export default function App() {
  const [state, setState] = useState<AegisState | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [selectedGoalId, setSelectedGoalId] = useState<string | null>(null);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const syncSelection = useCallback(
    (nextState: AegisState, preferredGoalId?: string) => {
      const targetGoal =
        nextState.goals.find((g) => g.id === (preferredGoalId ?? selectedGoalId)) ??
        nextState.goals[0] ??
        null;

      if (!targetGoal) {
        setSelectedGoalId(null);
        setSelectedStepId(null);
        return;
      }

      setSelectedGoalId(targetGoal.id);
      const existingStep = targetGoal.steps.find((s) => s.id === selectedStepId);
      if (existingStep) {
        setSelectedStepId(existingStep.id);
      } else {
        const priorityStep =
          targetGoal.steps.find((s) => s.status === 'awaiting_approval') ??
          targetGoal.steps.find((s) => s.status === 'failed') ??
          targetGoal.steps[0] ??
          null;
        setSelectedStepId(priorityStep ? priorityStep.id : null);
      }
    },
    [selectedGoalId, selectedStepId]
  );

  const refreshState = useCallback(async () => {
    const next = await aegisApi.getState();
    setState(next);
    syncSelection(next);
  }, [syncSelection]);

  const loadInitial = useCallback(async () => {
    try {
      setLoading(true);
      const [health, initialState] = await Promise.all([
        aegisApi.getHealth(),
        aegisApi.getState(),
      ]);
      setGeminiConfigured(health.geminiConfigured);
      setState(initialState);
      syncSelection(initialState);
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load AEGIS state.');
    } finally {
      setLoading(false);
    }
  }, [syncSelection]);

  useEffect(() => {
    loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runAction = async (
    fn: () => Promise<{ state: AegisState; notice?: string; focusGoalId?: string }>
  ) => {
    try {
      setBusy(true);
      setErrorMessage(null);
      const result = await fn();
      setState(result.state);
      syncSelection(result.state, result.focusGoalId);
      if (result.notice) {
        setStatusNotice(result.notice);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCommand = async (text: string, mode: 'goal' | 'chat') => {
    await runAction(async () => {
      if (mode === 'goal') {
        const res = await aegisApi.createGoal(text, true);
        return {
          state: res.state,
          focusGoalId: res.goal.id,
          notice: `Goal planned: ${res.goal.title}`,
        };
      }
      const res = await aegisApi.sendCommand(text);
      return {
        state: res.state,
        notice: 'Command processed.',
      };
    });
  };

  const handleRunSafeCycle = async (goalId?: string) => {
    await runAction(async () => {
      const res = await aegisApi.runAutonomousCycle(goalId);
      return { state: res.state, notice: res.summary };
    });
  };

  const handleApproveStep = async (
    goalId: string,
    stepId: string,
    editedArgs?: Record<string, unknown>
  ) => {
    await runAction(async () => {
      const res = await aegisApi.approveStep(goalId, stepId, editedArgs);
      return { state: res.state, focusGoalId: goalId, notice: res.message };
    });
  };

  const handleRejectStep = async (goalId: string, stepId: string, reason: string) => {
    await runAction(async () => {
      const res = await aegisApi.rejectStep(goalId, stepId, reason);
      return { state: res.state, focusGoalId: goalId, notice: res.message };
    });
  };

  const handleTestFailure = async (goalId: string, stepId: string) => {
    await runAction(async () => {
      const res = await aegisApi.testStepFailure(
        goalId,
        stepId,
        'Simulated upstream HTTP 503 timeout during verification check.'
      );
      return { state: res.state, focusGoalId: goalId, notice: res.message };
    });
  };

  const handleTogglePauseGoal = async (goalId: string, nextStatus: 'active' | 'paused') => {
    await runAction(async () => {
      const res = await aegisApi.updateGoal(goalId, { status: nextStatus });
      return {
        state: res.state,
        focusGoalId: goalId,
        notice: `Goal ${nextStatus === 'paused' ? 'paused' : 'resumed'}.`,
      };
    });
  };

  const handleDeleteGoal = async (goalId: string) => {
    await runAction(async () => {
      const res = await aegisApi.deleteGoal(goalId);
      return { state: res.state, notice: 'Goal removed.' };
    });
  };

  const handleUpdateConstraints = async (patch: Partial<AgentConstraints>) => {
    await runAction(async () => {
      const res = await aegisApi.updateConstraints(patch);
      return { state: res.state, notice: 'Preferences updated.' };
    });
  };

  const handleAddMemory = async (payload: {
    title: string;
    content: string;
    kind: MemoryEntry['kind'];
    tags: string[];
  }) => {
    await runAction(async () => {
      const res = await aegisApi.addMemory(payload);
      return { state: res.state, notice: `Saved memory "${res.memory.title}".` };
    });
  };

  const handleDeleteMemory = async (id: string) => {
    await runAction(async () => {
      const res = await aegisApi.deleteMemory(id);
      return { state: res.state, notice: 'Memory removed.' };
    });
  };

  const handleResetState = async () => {
    await runAction(async () => {
      const res = await aegisApi.resetState();
      return { state: res.state, notice: 'Workspace reset to initial baseline.' };
    });
  };

  const activeGoal =
    state?.goals.find((g) => g.id === selectedGoalId) ?? state?.goals[0] ?? null;
  const activeStep =
    activeGoal?.steps.find((s) => s.id === selectedStepId) ??
    activeGoal?.steps[0] ??
    null;

  const activeGoalsCount = state?.goals.filter((g) => g.status !== 'completed').length ?? 0;
  const pendingApprovalsCount =
    state?.goals.reduce(
      (acc, g) => acc + g.steps.filter((s) => s.status === 'awaiting_approval').length,
      0
    ) ?? 0;
  const verifiedStepsCount =
    state?.goals.reduce(
      (acc, g) => acc + g.steps.filter((s) => s.status === 'completed').length,
      0
    ) ?? 0;

  const latestAgentMessage = [...(state?.conversation ?? [])]
    .reverse()
    .find((m) => m.role === 'agent')?.content;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#090D16] text-slate-100 flex flex-col">
        {/* Clean 3-Zone Top Navigation Bar */}
        <header className="sticky top-0 z-30 bg-[#090D16]/95 backdrop-blur border-b border-slate-800/90 px-6 py-3.5 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            AEGIS
          </span>

          <nav className="hidden md:flex items-center gap-8 text-sm font-medium">
            {(
              [
                ['workspace', 'Workspace'],
                ['diff', 'Diff & Decisions'],
                ['settings', 'Settings & Memory'],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setActiveTab(tabId)}
                className={`relative py-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tabId
                    ? 'text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
                {activeTab === tabId && (
                  <motion.span
                    layoutId="activeNavUnderline"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-sky-400"
                  />
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => handleRunSafeCycle()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run Safe Steps
            </button>
          </div>
        </header>

        {/* Mobile Nav Bar */}
        <div className="md:hidden border-b border-slate-800 px-4 py-2 flex items-center gap-6 overflow-x-auto bg-[#0C121E]">
          {(
            [
              ['workspace', 'Workspace'],
              ['diff', 'Diff & Decisions'],
              ['settings', 'Settings & Memory'],
            ] as const
          ).map(([tabId, label]) => (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 py-1 border-b-2 ${
                activeTab === tabId
                  ? 'border-sky-400 text-white'
                  : 'border-transparent text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <main className="flex-1 max-w-[1320px] w-full mx-auto p-5 md:p-6 space-y-6">
          {!geminiConfigured && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex items-start gap-3 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Gemini API Key Required:</span> Add{' '}
                <code className="font-mono">GEMINI_API_KEY</code> in Settings &gt; Secrets (or local{' '}
                <code className="font-mono">.env</code>) to activate voice and reasoning.
              </div>
            </div>
          )}

          <AnimatePresence>
            {errorMessage && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 flex items-center justify-between gap-4 text-xs text-rose-200"
              >
                <div className="flex items-center gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setErrorMessage(null)}
                  className="text-rose-300 hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {statusNotice && !errorMessage && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="bg-[#0F1624] border border-slate-800 rounded-xl px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-slate-300"
              >
                <span>{statusNotice}</span>
                <button
                  type="button"
                  onClick={() => setStatusNotice(null)}
                  className="text-slate-500 hover:text-slate-300 cursor-pointer"
                >
                  Clear
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {loading || !state ? (
            <div className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-10 text-center text-sm text-slate-400">
              Loading AEGIS workspace...
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {activeTab === 'workspace' && (
                <motion.div
                  key="tab-workspace"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-6"
                >
                  <JarvisVoiceAgent
                    onStateSync={(next) => {
                      setState(next);
                      syncSelection(next);
                    }}
                    onRefreshState={refreshState}
                    onError={(msg) => setErrorMessage(msg)}
                    latestAgentText={latestAgentMessage}
                  />

                  <CommandConsole
                    messages={state.conversation}
                    busy={busy}
                    onSubmitCommand={handleSubmitCommand}
                    onSelectGoal={(gid) => {
                      setSelectedGoalId(gid);
                      const g = state.goals.find((item) => item.id === gid);
                      setSelectedStepId(g?.steps[0]?.id ?? null);
                    }}
                  />

                  {/* Lightweight 3-Metric Summary */}
                  <div className="grid grid-cols-3 gap-4">
                    <div className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-4 space-y-1">
                      <div className="text-xs text-slate-400">Active Goals</div>
                      <div className="text-2xl font-display font-semibold tabular-nums text-slate-100">
                        {activeGoalsCount}
                      </div>
                    </div>
                    <div className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-4 space-y-1">
                      <div className="text-xs text-slate-400">Waiting for Approval</div>
                      <div
                        className={`text-2xl font-display font-semibold tabular-nums ${
                          pendingApprovalsCount > 0 ? 'text-amber-400' : 'text-slate-100'
                        }`}
                      >
                        {pendingApprovalsCount}
                      </div>
                    </div>
                    <div className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-4 space-y-1">
                      <div className="text-xs text-slate-400">Completed Steps</div>
                      <div className="text-2xl font-display font-semibold tabular-nums text-emerald-400">
                        {verifiedStepsCount}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                    <div className="xl:col-span-7">
                      <GoalPipelineView
                        goals={state.goals}
                        selectedGoalId={activeGoal?.id ?? null}
                        selectedStepId={activeStep?.id ?? null}
                        busy={busy}
                        onSelectGoal={(gid) => {
                          setSelectedGoalId(gid);
                          const g = state.goals.find((item) => item.id === gid);
                          const firstStep =
                            g?.steps.find((s) => s.status === 'awaiting_approval') ??
                            g?.steps[0] ??
                            null;
                          setSelectedStepId(firstStep?.id ?? null);
                        }}
                        onSelectStep={(sid) => setSelectedStepId(sid)}
                        onOpenDiff={(gid) => {
                          setSelectedGoalId(gid);
                          setActiveTab('diff');
                        }}
                        onRunSafeSteps={handleRunSafeCycle}
                        onApproveStep={handleApproveStep}
                        onRejectStep={handleRejectStep}
                        onTestFailure={handleTestFailure}
                        onTogglePauseGoal={handleTogglePauseGoal}
                        onDeleteGoal={handleDeleteGoal}
                      />
                    </div>

                    <div className="xl:col-span-5">
                      <ExplainabilityPanel goal={activeGoal} step={activeStep} />
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === 'diff' && (
                <motion.div
                  key="tab-diff"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-6"
                >
                  <DiffViewer
                    goals={state.goals}
                    artifactDiffs={state.artifactDiffs ?? []}
                    selectedGoalId={activeGoal?.id ?? null}
                  />

                  <DecisionMatrixView
                    decisionQueue={state.decisionQueue}
                    constraints={state.constraints}
                    busy={busy}
                    onRecalculate={() =>
                      handleUpdateConstraints({
                        availableHours: state.constraints.availableHours,
                      })
                    }
                    onSelectDecision={(gid, sid) => {
                      setSelectedGoalId(gid);
                      setSelectedStepId(sid);
                      setActiveTab('workspace');
                    }}
                  />
                </motion.div>
              )}

              {activeTab === 'settings' && (
                <motion.div
                  key="tab-settings"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-6"
                >
                  {/* Clean Constraints & Autonomy Card */}
                  <section className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="flex items-center gap-2.5">
                        <Shield className="w-4 h-4 text-sky-400" />
                        <div>
                          <h2 className="text-base font-semibold text-slate-100">
                            Constraints & Autonomy Policy
                          </h2>
                          <p className="text-xs text-slate-400">
                            Adjust available time, run limits, and which actions need your approval.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleResetState}
                        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-white bg-[#090D16] hover:bg-[#141D2F] border border-slate-800 rounded-lg transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset Baseline
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="budget-hours" className="text-slate-300 font-medium">
                            Available Time Budget
                          </label>
                          <span className="font-mono tabular-nums text-sky-400">
                            {state.constraints.availableHours}h
                          </span>
                        </div>
                        <input
                          id="budget-hours"
                          type="range"
                          min={0.5}
                          max={24}
                          step={0.5}
                          disabled={busy}
                          value={state.constraints.availableHours}
                          onChange={(e) =>
                            handleUpdateConstraints({
                              availableHours: Number(e.target.value),
                            })
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor="max-actions" className="text-slate-300 font-medium">
                            Max Steps Per Cycle
                          </label>
                          <span className="font-mono tabular-nums text-slate-200">
                            {state.constraints.maxActionsPerRun}
                          </span>
                        </div>
                        <input
                          id="max-actions"
                          type="range"
                          min={1}
                          max={8}
                          step={1}
                          disabled={busy}
                          value={state.constraints.maxActionsPerRun}
                          onChange={(e) =>
                            handleUpdateConstraints({
                              maxActionsPerRun: Number(e.target.value),
                            })
                          }
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {(
                        [
                          ['supervised', 'Supervised', 'Ask approval for every action'],
                          ['balanced', 'Balanced (Recommended)', 'Auto-run reads; ask for writes & web'],
                          ['autonomous_safe', 'Autonomous Safe', 'Only ask for external network calls'],
                        ] as const
                      ).map(([mode, title, desc]) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={busy}
                          onClick={() => handleUpdateConstraints({ autonomyMode: mode })}
                          className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                            state.constraints.autonomyMode === mode
                              ? 'bg-sky-500/10 border-sky-500/40 text-slate-100'
                              : 'bg-[#090D16] border-slate-800/80 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <div className="text-xs font-semibold">{title}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{desc}</div>
                        </button>
                      ))}
                    </div>
                  </section>

                  <ToolRegistryView
                    tools={state.toolRegistry}
                    constraints={state.constraints}
                    busy={busy}
                    onUpdateConstraints={handleUpdateConstraints}
                  />

                  <MemoryAndLogsView
                    logs={state.logs}
                    memories={state.memories}
                    artifacts={state.artifacts}
                    busy={busy}
                    onAddMemory={handleAddMemory}
                    onDeleteMemory={handleDeleteMemory}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </main>
      </div>
    </MotionConfig>
  );
}
