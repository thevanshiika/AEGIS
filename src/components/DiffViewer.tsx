import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { FileDiff, GitCompare, Minus, Plus, RefreshCw } from 'lucide-react';
import type { ArtifactRevision, PlanRevision, StructuredGoal } from '../types/aegis';

interface DiffViewerProps {
  goals: StructuredGoal[];
  artifactDiffs: ArtifactRevision[];
  selectedGoalId?: string | null;
}

export function DiffViewer({
  goals,
  artifactDiffs,
  selectedGoalId,
}: DiffViewerProps) {
  const [diffMode, setDiffMode] = useState<'plan' | 'files'>('plan');
  const [layoutMode, setLayoutMode] = useState<'unified' | 'split'>('unified');
  const [goalId, setGoalId] = useState<string>(selectedGoalId ?? goals[0]?.id ?? '');
  const [selectedRevId, setSelectedRevId] = useState<string | null>(null);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(
    artifactDiffs[0]?.id ?? null
  );

  const activeGoal = goals.find((g) => g.id === goalId) ?? goals[0] ?? null;
  const revisions: PlanRevision[] = activeGoal?.revisions ?? [];
  const activeRevision =
    revisions.find((r) => r.id === selectedRevId) ??
    revisions[revisions.length - 1] ??
    null;

  const activeIndex = activeRevision
    ? revisions.findIndex((r) => r.id === activeRevision.id)
    : -1;
  const previousRevision = activeIndex > 0 ? revisions[activeIndex - 1] : null;

  const activeArtifactDiff =
    artifactDiffs.find((d) => d.id === selectedArtifactId) ?? artifactDiffs[0] ?? null;

  return (
    <section className="bg-[#0F1624] border border-slate-800/90 rounded-2xl divide-y divide-slate-800/80">
      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <GitCompare className="w-4 h-4 text-sky-400 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Live Plan & Artifact Diff
            </h2>
            <p className="text-xs text-slate-400">
              Compare how AEGIS adapts steps, priorities, and workspace files across revisions.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setDiffMode('plan')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                diffMode === 'plan'
                  ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              Plan Diffs
            </button>
            <button
              type="button"
              onClick={() => setDiffMode('files')}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                diffMode === 'files'
                  ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              File Diffs ({artifactDiffs.length})
            </button>
          </div>

          {diffMode === 'plan' && (
            <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setLayoutMode('unified')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'unified'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Unified
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('split')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  layoutMode === 'split'
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Before / After
              </button>
            </div>
          )}
        </div>
      </div>

      {diffMode === 'plan' && (
        <div className="p-5 space-y-5">
          {!activeGoal || revisions.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              No plan revisions recorded yet. Create or run a goal to see live plan diffs.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activeGoal.id}
                    onChange={(e) => {
                      setGoalId(e.target.value);
                      setSelectedRevId(null);
                    }}
                    className="bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                  >
                    {goals.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </select>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {revisions.map((rev) => (
                      <button
                        key={rev.id}
                        type="button"
                        onClick={() => setSelectedRevId(rev.id)}
                        className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          activeRevision?.id === rev.id
                            ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                            : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Rev {rev.revisionNumber} · {rev.trigger}
                      </button>
                    ))}
                  </div>
                </div>

                {activeRevision && (
                  <div className="text-xs font-mono tabular-nums text-slate-400">
                    Priority {activeRevision.priorityScoreBefore.toFixed(1)} →{' '}
                    <span className="text-sky-400 font-semibold">
                      {activeRevision.priorityScoreAfter.toFixed(1)}
                    </span>
                  </div>
                )}
              </div>

              {activeRevision && (
                <AnimatePresence mode="wait">
                  <motion.div
                    key={`${activeRevision.id}-${layoutMode}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="bg-[#090D16] border border-slate-800/80 rounded-xl px-4 py-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
                      <span>{activeRevision.summary}</span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {new Date(activeRevision.timestamp).toLocaleTimeString()}
                      </span>
                    </div>

                    {layoutMode === 'unified' ? (
                      <div className="space-y-2">
                        {activeRevision.changes.length === 0 ? (
                          <div className="text-xs text-slate-400 py-3">
                            No structural step differences in this revision.
                          </div>
                        ) : (
                          activeRevision.changes.map((chg, idx) => {
                            const styleMap = {
                              added:
                                'bg-emerald-500/10 border-emerald-500/30 text-emerald-200',
                              removed:
                                'bg-rose-500/10 border-rose-500/30 text-rose-200',
                              modified:
                                'bg-amber-500/10 border-amber-500/30 text-amber-200',
                            } as const;

                            return (
                              <motion.div
                                key={`${chg.stepId}-${idx}`}
                                initial={{ opacity: 0, x: -6 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: idx * 0.04 }}
                                className={`border rounded-xl p-3.5 space-y-1.5 ${styleMap[chg.kind]}`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 font-semibold">
                                    {chg.kind === 'added' && <Plus className="w-3.5 h-3.5" />}
                                    {chg.kind === 'removed' && <Minus className="w-3.5 h-3.5" />}
                                    {chg.kind === 'modified' && (
                                      <RefreshCw className="w-3.5 h-3.5" />
                                    )}
                                    <span>{chg.stepTitle}</span>
                                  </div>
                                  <span className="font-mono opacity-80">{chg.toolName}</span>
                                </div>
                                <div className="text-xs opacity-90">{chg.note}</div>
                                {chg.beforeArgs && chg.afterArgs && (
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                                    <pre className="bg-rose-950/40 border border-rose-500/20 rounded-lg p-2 overflow-x-auto">
                                      - {JSON.stringify(chg.beforeArgs, null, 2)}
                                    </pre>
                                    <pre className="bg-emerald-950/40 border border-emerald-500/20 rounded-lg p-2 overflow-x-auto">
                                      + {JSON.stringify(chg.afterArgs, null, 2)}
                                    </pre>
                                  </div>
                                )}
                              </motion.div>
                            );
                          })
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-2.5">
                          <div className="text-xs font-semibold text-slate-400">
                            {previousRevision
                              ? `Before · Rev ${previousRevision.revisionNumber}`
                              : 'Before · Empty'}
                          </div>
                          {previousRevision ? (
                            previousRevision.stepsSnapshot.map((s) => (
                              <div
                                key={s.id}
                                className="border border-slate-800/80 rounded-lg p-2.5 text-xs space-y-0.5"
                              >
                                <div className="flex justify-between gap-2 text-slate-200 font-medium">
                                  <span>
                                    {s.order}. {s.title}
                                  </span>
                                  <span className="font-mono text-slate-400">{s.status}</span>
                                </div>
                                <div className="font-mono text-[11px] text-slate-500">
                                  {s.toolName}
                                </div>
                              </div>
                            ))
                          ) : (
                            <p className="text-xs text-slate-500">No prior steps.</p>
                          )}
                        </div>

                        <div className="bg-[#090D16] border border-slate-800 rounded-xl p-4 space-y-2.5">
                          <div className="text-xs font-semibold text-sky-400">
                            After · Rev {activeRevision.revisionNumber}
                          </div>
                          {activeRevision.stepsSnapshot.map((s) => {
                            const wasPresent = previousRevision?.stepsSnapshot.some(
                              (p) => p.id === s.id
                            );
                            const prev = previousRevision?.stepsSnapshot.find(
                              (p) => p.id === s.id
                            );
                            const changed = prev && prev.status !== s.status;

                            return (
                              <div
                                key={s.id}
                                className={`border rounded-lg p-2.5 text-xs space-y-0.5 ${
                                  !wasPresent
                                    ? 'border-emerald-500/40 bg-emerald-500/5'
                                    : changed
                                      ? 'border-amber-500/40 bg-amber-500/5'
                                      : 'border-slate-800/80'
                                }`}
                              >
                                <div className="flex justify-between gap-2 text-slate-100 font-medium">
                                  <span>
                                    {s.order}. {s.title}
                                  </span>
                                  <span className="font-mono text-sky-300">{s.status}</span>
                                </div>
                                <div className="font-mono text-[11px] text-slate-400">
                                  {s.toolName}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              )}
            </>
          )}
        </div>
      )}

      {diffMode === 'files' && (
        <div className="p-5 space-y-4">
          {artifactDiffs.length === 0 ? (
            <p className="text-xs text-slate-400 py-4">
              No workspace file edits recorded yet. Approve a workspace write step to see line-by-line file diffs.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                {artifactDiffs.map((diff) => (
                  <button
                    key={diff.id}
                    type="button"
                    onClick={() => setSelectedArtifactId(diff.id)}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs rounded-lg border transition-colors cursor-pointer ${
                      activeArtifactDiff?.id === diff.id
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                        : 'bg-[#090D16] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <FileDiff className="w-3.5 h-3.5" />
                    <span className="font-mono">{diff.filename}</span>
                    <span className="font-mono text-emerald-400">+{diff.addedCount}</span>
                    {diff.removedCount > 0 && (
                      <span className="font-mono text-rose-400">-{diff.removedCount}</span>
                    )}
                  </button>
                ))}
              </div>

              {activeArtifactDiff && (
                <div className="bg-[#090D16] border border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between text-xs text-slate-400">
                    <span className="font-mono text-slate-200">
                      workspace/{activeArtifactDiff.filename}
                    </span>
                    <span>{activeArtifactDiff.summary}</span>
                  </div>
                  <div className="p-3 font-mono text-xs overflow-x-auto max-h-80 space-y-0.5">
                    {activeArtifactDiff.diffLines.map((line, i) => (
                      <div
                        key={i}
                        className={`px-2 py-0.5 rounded whitespace-pre ${
                          line.type === 'added'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : line.type === 'removed'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'text-slate-400'
                        }`}
                      >
                        <span className="inline-block w-5 select-none opacity-70">
                          {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                        </span>
                        {line.line}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
