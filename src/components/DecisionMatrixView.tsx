import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { AgentConstraints, DecisionRecommendation } from '../types/aegis';
import { formatPermissionTier, StepStatusText } from './StatusLabel';

interface DecisionMatrixViewProps {
  decisionQueue: DecisionRecommendation[];
  constraints: AgentConstraints;
  busy: boolean;
  onRecalculate: () => Promise<void>;
  onSelectDecision: (goalId: string, stepId: string) => void;
}

export function DecisionMatrixView({
  decisionQueue,
  constraints,
  busy,
  onRecalculate,
  onSelectDecision,
}: DecisionMatrixViewProps) {
  return (
    <section className="bg-[#0F1624] border border-slate-800/90 rounded-xl divide-y divide-slate-800/80">
      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-100">
            Multi-Criteria Decision Matrix
          </h2>
          <p className="text-xs text-slate-400">
            Weighted scoring across Urgency (25%), Deadline Proximity (25%), Importance (25%), Resource Fit against {constraints.availableHours}h budget (15%), and Dependency Readiness (10%).
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={onRecalculate}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#162136] hover:bg-[#1E2C47] text-sky-300 border border-slate-700/80 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
          Recalculate Priorities
        </button>
      </div>

      {decisionQueue.length === 0 ? (
        <div className="p-10 text-center space-y-1">
          <p className="text-sm font-medium text-slate-300">Decision queue is clear</p>
          <p className="text-xs text-slate-500">
            All active goal steps have been completed or resolved. Submit a new directive in Command Center to populate the matrix.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#0C121E] border-b border-slate-800/80 text-xs font-medium text-slate-400">
                <th className="py-3 px-4 whitespace-nowrap">Rank</th>
                <th className="py-3 px-4">Goal & Action Step</th>
                <th className="py-3 px-4 whitespace-nowrap">Tool & Tier</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Score</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Urg</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Deadl</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Imp</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">ResFit</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Dep</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {decisionQueue.map((row) => {
                const tier = formatPermissionTier(row.permissionTier);
                return (
                  <tr
                    key={`${row.goalId}-${row.stepId}`}
                    onClick={() => onSelectDecision(row.goalId, row.stepId)}
                    className="hover:bg-[#141E33] transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-300 font-semibold">
                      #{row.rank}
                    </td>
                    <td className="py-3 px-4 max-w-xs">
                      <div className="font-medium text-slate-100 truncate">{row.stepTitle}</div>
                      <div className="text-slate-400 truncate">
                        {row.goalTitle}
                        {row.blockedReason ? ` — ${row.blockedReason}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-mono text-slate-200">{row.toolName}</div>
                      <div className={tier.colorClass}>{tier.label}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-sky-400">
                      {row.totalScore.toFixed(1)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {row.urgency}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {row.deadlineProximity}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {row.importance}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {row.resourceFit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-300">
                      {row.dependencyReadiness}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <StepStatusText status={row.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span className="inline-flex items-center gap-1 text-sky-400">
                        Open
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
