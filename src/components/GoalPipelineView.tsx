import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  GitCompare,
  HelpCircle,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import type { PlanStep, StructuredGoal } from '../types/aegis';
import { GoalStatusText, StepStatusText } from './StatusLabel';

interface GoalPipelineViewProps {
  goals: StructuredGoal[];
  selectedGoalId: string | null;
  selectedStepId: string | null;
  busy: boolean;
  onSelectGoal: (goalId: string) => void;
  onSelectStep: (stepId: string) => void;
  onOpenDiff: (goalId: string) => void;
  onRunSafeSteps: (goalId: string) => Promise<void>;
  onApproveStep: (
    goalId: string,
    stepId: string,
    editedArgs?: Record<string, unknown>
  ) => Promise<void>;
  onRejectStep: (goalId: string, stepId: string, reason: string) => Promise<void>;
  onTestFailure: (goalId: string, stepId: string) => Promise<void>;
  onTogglePauseGoal: (goalId: string, nextStatus: 'active' | 'paused') => Promise<void>;
  onDeleteGoal: (goalId: string) => Promise<void>;
}

function describeStepActionPlainly(step: PlanStep): string {
  const args = step.toolArgs ?? {};
  if (step.toolName === 'web_http_probe' && args.url) {
    return `AEGIS wants to send a live ${String(args.method ?? 'GET')} check to ${String(args.url)}.`;
  }
  if (step.toolName === 'workspace_write_artifact' && args.filename) {
    return `AEGIS wants to save "${String(args.filename)}" inside your workspace folder.`;
  }
  if (step.toolName === 'webhook_dispatch' && args.url) {
    return `AEGIS wants to send a webhook notification to ${String(args.url)}.`;
  }
  return `AEGIS is asking permission to run "${step.title}".`;
}

export function GoalPipelineView({
  goals,
  selectedGoalId,
  selectedStepId,
  busy,
  onSelectGoal,
  onSelectStep,
  onOpenDiff,
  onRunSafeSteps,
  onApproveStep,
  onRejectStep,
  onTestFailure,
  onTogglePauseGoal,
  onDeleteGoal,
}: GoalPipelineViewProps) {
  const [showGoalDetails, setShowGoalDetails] = useState(false);
  const [showRawParamsFor, setShowRawParamsFor] = useState<string | null>(null);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [argsDraft, setArgsDraft] = useState<string>('');
  const [argsError, setArgsError] = useState<string | null>(null);
  const [rejectingStepId, setRejectingStepId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<string>(
    'Use a safer local alternative instead.'
  );

  const activeGoal =
    goals.find((g) => g.id === selectedGoalId) ?? goals[0] ?? null;

  if (!activeGoal) {
    return (
      <section className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-8 text-center space-y-2">
        <h3 className="text-base font-semibold text-slate-200">No Active Goals</h3>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          Use the voice assistant or command bar above to give AEGIS a goal.
        </p>
      </section>
    );
  }

  const completedSteps = activeGoal.steps.filter((s) => s.status === 'completed').length;
  const totalSteps = activeGoal.steps.length;
  const progressPct = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  const startEditingArgs = (step: PlanStep) => {
    setShowRawParamsFor(step.id);
    setEditingStepId(step.id);
    setArgsDraft(JSON.stringify(step.toolArgs, null, 2));
    setArgsError(null);
  };

  const handleApprove = async (step: PlanStep) => {
    if (editingStepId === step.id) {
      try {
        const parsed = JSON.parse(argsDraft);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          setArgsError('Parameters must be a valid JSON object.');
          return;
        }
        setArgsError(null);
        setEditingStepId(null);
        await onApproveStep(activeGoal.id, step.id, parsed as Record<string, unknown>);
      } catch {
        setArgsError('Invalid JSON syntax.');
      }
    } else {
      await onApproveStep(activeGoal.id, step.id);
    }
  };

  return (
    <section className="bg-[#0F1624] border border-slate-800/90 rounded-2xl divide-y divide-slate-800/80 overflow-hidden">
      {/* Clean Goal Selector */}
      <div className="px-5 py-3 flex items-center justify-between gap-4 overflow-x-auto">
        <div className="flex items-center gap-1.5 min-w-0">
          {goals.map((g) => {
            const isSelected = g.id === activeGoal.id;
            const pendingCount = g.steps.filter(
              (s) => s.status === 'awaiting_approval'
            ).length;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => onSelectGoal(g.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer ${
                  isSelected
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <span className="truncate max-w-[180px]">{g.title}</span>
                {pendingCount > 0 && (
                  <span className="font-mono tabular-nums text-amber-400">
                    ({pendingCount})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenDiff(activeGoal.id)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-[#141D2F] border border-slate-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <GitCompare className="w-3.5 h-3.5 text-sky-400" />
            View Diff ({activeGoal.revisions?.length ?? 1})
          </button>

          <button
            type="button"
            disabled={busy || activeGoal.status === 'completed'}
            onClick={() => onRunSafeSteps(activeGoal.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#162136] hover:bg-[#1D2B45] text-sky-300 border border-slate-700/80 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Run Safe Steps
          </button>

          <button
            type="button"
            disabled={busy || activeGoal.status === 'completed'}
            onClick={() =>
              onTogglePauseGoal(
                activeGoal.id,
                activeGoal.status === 'paused' ? 'active' : 'paused'
              )
            }
            title={activeGoal.status === 'paused' ? 'Resume goal' : 'Pause goal'}
            className="p-1.5 text-slate-400 hover:text-slate-200 bg-[#090D16] border border-slate-800 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
          >
            {activeGoal.status === 'paused' ? (
              <Play className="w-3.5 h-3.5" />
            ) : (
              <Pause className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onDeleteGoal(activeGoal.id)}
            title="Remove goal"
            className="p-1.5 text-slate-400 hover:text-rose-400 bg-[#090D16] border border-slate-800 rounded-lg transition-colors disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Simple Active Goal Overview */}
      <div className="p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{activeGoal.deadlineLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Priority {activeGoal.priorityScore.toFixed(1)}
              </span>
              {activeGoal.replanCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-400">
                    <RefreshCw className="w-3 h-3" />
                    Adapted {activeGoal.replanCount}x
                  </span>
                </>
              )}
            </div>
            <h3 className="text-lg font-semibold text-slate-100 leading-snug">
              {activeGoal.title}
            </h3>
            <p className="text-sm text-slate-300 leading-relaxed">{activeGoal.objective}</p>
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <GoalStatusText status={activeGoal.status} />
            <div className="text-xs font-mono tabular-nums text-slate-400">
              {completedSteps} of {totalSteps} steps done
            </div>
            <div className="w-36 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${progressPct}%` }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
                className="h-full bg-sky-400 rounded-full"
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowGoalDetails((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
        >
          {showGoalDetails ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Hide constraints & success criteria
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Show constraints & success criteria
            </>
          )}
        </button>

        <AnimatePresence initial={false}>
          {showGoalDetails && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs">
                <div className="space-y-1">
                  <div className="font-semibold text-slate-300">Constraints</div>
                  <ul className="space-y-1 text-slate-400">
                    {activeGoal.constraints.map((c, idx) => (
                      <li key={idx}>— {c}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-slate-300">Success Criteria</div>
                  <ul className="space-y-1 text-slate-400">
                    {activeGoal.successCriteria.map((sc, idx) => (
                      <li key={idx}>— {sc}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Clean Animated Steps List */}
      <div className="divide-y divide-slate-800/80">
        <AnimatePresence initial={false}>
          {activeGoal.steps.map((step, idx) => {
            const isSelected = step.id === selectedStepId;
            const isAwaiting = step.status === 'awaiting_approval';

            return (
              <motion.div
                key={step.id}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, delay: idx * 0.03 }}
                onClick={() => onSelectStep(step.id)}
                className={`p-4 md:p-5 transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#141E33]' : 'hover:bg-[#121A2B]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono tabular-nums text-slate-300 font-semibold">
                        Step {step.order}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-sky-300">{step.toolName}</span>
                      {step.adaptedFromStepId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300">Recovery Step</span>
                        </>
                      )}
                    </div>
                    <h4 className="text-sm font-semibold text-slate-100">{step.title}</h4>
                    <p className="text-xs text-slate-400 leading-relaxed">{step.description}</p>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <StepStatusText status={step.status} />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectStep(step.id);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                          : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      Why?
                    </button>
                  </div>
                </div>

                {/* Friendly Plain-English Approval Card */}
                {isAwaiting && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.99 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className="mt-4 p-4 bg-[#090D16] border border-amber-500/35 rounded-xl space-y-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-300">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        Your Permission Needed
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() =>
                            setShowRawParamsFor(
                              showRawParamsFor === step.id ? null : step.id
                            )
                          }
                          className="text-slate-400 hover:text-slate-200 cursor-pointer"
                        >
                          {showRawParamsFor === step.id ? 'Hide Details' : 'Inspect Details'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            editingStepId === step.id
                              ? setEditingStepId(null)
                              : startEditingArgs(step)
                          }
                          className="text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          {editingStepId === step.id ? 'Cancel Edit' : 'Edit Parameters'}
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-200 leading-relaxed">
                      {describeStepActionPlainly(step)}
                    </p>

                    {(showRawParamsFor === step.id || editingStepId === step.id) && (
                      <div className="space-y-1.5">
                        {editingStepId === step.id ? (
                          <>
                            <textarea
                              rows={4}
                              value={argsDraft}
                              onChange={(e) => setArgsDraft(e.target.value)}
                              className="w-full bg-[#0F1624] border border-slate-700 rounded-lg p-2.5 text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500"
                            />
                            {argsError && <p className="text-xs text-rose-400">{argsError}</p>}
                          </>
                        ) : (
                          <pre className="bg-[#0F1624] border border-slate-800 rounded-lg p-2.5 text-xs font-mono text-slate-300 overflow-x-auto">
                            {JSON.stringify(step.toolArgs, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}

                    {rejectingStepId === step.id && (
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          className="flex-1 bg-[#0F1624] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setRejectingStepId(null);
                            await onRejectStep(activeGoal.id, step.id, rejectReason);
                          }}
                          className="px-3 py-1.5 text-xs font-medium bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          Confirm & Replan
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApprove(step)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve & Run
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setRejectingStepId(rejectingStepId === step.id ? null : step.id)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#141D2F] hover:bg-[#1C2840] text-slate-200 border border-slate-700 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        Skip & Adapt
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onTestFailure(activeGoal.id, step.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-300 hover:text-amber-200 bg-transparent hover:bg-amber-500/10 border border-amber-500/30 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer ml-auto"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Test Failure Recovery
                      </button>
                    </div>
                  </motion.div>
                )}

                {step.status === 'pending' &&
                  step.priorityBreakdown.dependencyReadiness === 100 && (
                    <div
                      className="mt-2.5 flex items-center justify-end"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onTestFailure(activeGoal.id, step.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-400 hover:text-amber-300 border border-slate-800 hover:border-amber-500/30 rounded-md transition-colors cursor-pointer"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        Test Failure Recovery
                      </button>
                    </div>
                  )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </section>
  );
}
