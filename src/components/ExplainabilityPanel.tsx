import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { PlanStep, StructuredGoal } from '../types/aegis';
import {
  formatPermissionTier,
  formatRiskLevel,
  StepStatusText,
} from './StatusLabel';

interface ExplainabilityPanelProps {
  goal: StructuredGoal | null;
  step: PlanStep | null;
}

function ScoreRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-400">{label}</span>
        <span className="font-mono tabular-nums text-slate-200">{value}/100</span>
      </div>
      <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
        <motion.div
          initial={{ width: 0 }}
          animate={{ width: `${Math.min(100, Math.max(0, value))}%` }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className="h-full bg-sky-400 rounded-full"
        />
      </div>
    </div>
  );
}

export function ExplainabilityPanel({ goal, step }: ExplainabilityPanelProps) {
  const [expanded, setExpanded] = useState(false);

  if (!goal || !step) {
    return (
      <aside className="bg-[#0F1624] border border-slate-800/90 rounded-2xl p-6 flex flex-col justify-center items-start gap-2 min-h-[240px]">
        <Info className="w-5 h-5 text-slate-500" />
        <h3 className="text-sm font-semibold text-slate-200">
          Why AEGIS Chose This
        </h3>
        <p className="text-xs text-slate-400 leading-relaxed">
          Click any step or press "Why?" to see AEGIS&apos;s reasoning, alternatives rejected, and verification evidence.
        </p>
      </aside>
    );
  }

  const tierInfo = formatPermissionTier(step.permissionTier);
  const riskInfo = formatRiskLevel(step.explainability.riskLevel);

  return (
    <motion.aside
      key={step.id}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="bg-[#0F1624] border border-slate-800/90 rounded-2xl divide-y divide-slate-800/80 overflow-hidden"
    >
      <div className="p-5 space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-sky-400">
            Why AEGIS Chose Step {step.order}
          </span>
          <StepStatusText status={step.status} />
        </div>
        <h3 className="text-base font-semibold text-slate-100 leading-snug">
          {step.title}
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span className={tierInfo.colorClass}>{tierInfo.label}</span>
          <span aria-hidden="true">·</span>
          <span className={riskInfo.colorClass}>{riskInfo.label}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            Score {step.priorityBreakdown.totalScore.toFixed(1)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {Math.round(step.explainability.confidence * 100)}% confident
          </span>
        </div>
      </div>

      <div className="p-5 space-y-3">
        <p className="text-sm text-slate-200 leading-relaxed">
          {step.explainability.whySelected}
        </p>

        <div className="bg-[#090D16] border border-slate-800/80 rounded-xl p-3 space-y-1">
          <div className="text-xs font-semibold text-slate-300">Success Check</div>
          <p className="text-xs text-slate-400 leading-relaxed">
            {step.explainability.verificationCriteria}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Hide priority breakdown & alternatives
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Show priority breakdown & alternatives
            </>
          )}
        </button>

        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden space-y-4 pt-2"
            >
              <div className="space-y-2.5">
                <ScoreRow label="Urgency (25%)" value={step.priorityBreakdown.urgency} />
                <ScoreRow
                  label="Deadline Proximity (25%)"
                  value={step.priorityBreakdown.deadlineProximity}
                />
                <ScoreRow label="Importance (25%)" value={step.priorityBreakdown.importance} />
                <ScoreRow label="Resource Fit (15%)" value={step.priorityBreakdown.resourceFit} />
                <ScoreRow
                  label="Dependency Readiness (10%)"
                  value={step.priorityBreakdown.dependencyReadiness}
                />
              </div>

              {step.explainability.alternativesConsidered.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-300">
                    Alternatives Rejected
                  </h4>
                  {step.explainability.alternativesConsidered.map((alt, i) => (
                    <div
                      key={i}
                      className="bg-[#090D16] border border-slate-800/80 rounded-lg p-3 space-y-1 text-xs"
                    >
                      <div className="font-medium text-slate-200">{alt.option}</div>
                      <div className="text-slate-400">Rejected: {alt.rejectedBecause}</div>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {(step.executionResult || step.verificationResult) && (
        <div className="p-5 space-y-3 bg-[#0C121E]">
          {step.verificationResult && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                  {step.verificationResult.verified ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400" />
                  )}
                  Outcome Verification
                </span>
                <span className="font-mono tabular-nums text-xs text-slate-400">
                  {Math.round(step.verificationResult.confidence * 100)}%
                </span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {step.verificationResult.summary}
              </p>
              {step.verificationResult.discrepancy && (
                <p className="text-xs text-rose-300 leading-relaxed">
                  Issue: {step.verificationResult.discrepancy}
                </p>
              )}
            </div>
          )}

          {step.executionResult && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                  {step.executionResult.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                  )}
                  Result Payload
                </span>
                <span className="font-mono tabular-nums">
                  {step.executionResult.durationMs}ms
                </span>
              </div>
              <pre className="bg-[#090D16] border border-slate-800 rounded-lg p-3 text-xs font-mono text-slate-300 overflow-x-auto max-h-40">
                {JSON.stringify(
                  step.executionResult.output ?? {
                    errorCode: step.executionResult.errorCode,
                    errorMessage: step.executionResult.errorMessage,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          )}
        </div>
      )}
    </motion.aside>
  );
}
