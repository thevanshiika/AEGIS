import { Lock, ShieldCheck } from 'lucide-react';
import type { AgentConstraints, ToolDefinition } from '../types/aegis';
import { formatPermissionTier } from './StatusLabel';

interface ToolRegistryViewProps {
  tools: ToolDefinition[];
  constraints: AgentConstraints;
  busy: boolean;
  onUpdateConstraints: (patch: Partial<AgentConstraints>) => Promise<void>;
}

export function ToolRegistryView({
  tools,
  constraints,
  busy,
  onUpdateConstraints,
}: ToolRegistryViewProps) {
  const isToolBlockedByPolicy = (tool: ToolDefinition): boolean => {
    if (tool.permissionTier === 'restricted_external' && !constraints.allowExternalNetwork) {
      return true;
    }
    if (tool.name === 'workspace_write_artifact' && !constraints.allowWorkspaceWrite) {
      return true;
    }
    return false;
  };

  const doesRequireApprovalNow = (tool: ToolDefinition): boolean => {
    if (constraints.autonomyMode === 'supervised') return true;
    if (constraints.autonomyMode === 'balanced') {
      return (
        tool.permissionTier === 'elevated_write' ||
        tool.permissionTier === 'restricted_external'
      );
    }
    return tool.permissionTier === 'restricted_external';
  };

  return (
    <div className="space-y-6">
      <section className="bg-[#0F1624] border border-slate-800/90 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-100">
            Permission Policy & Tool Governance
          </h2>
          <p className="text-xs text-slate-400">
            Server-enforced permission gates prevent unapproved external network calls and filesystem mutations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={busy}
              checked={constraints.allowExternalNetwork}
              onChange={(e) =>
                onUpdateConstraints({ allowExternalNetwork: e.target.checked })
              }
              className="rounded border-slate-600 bg-[#090D16] text-sky-500 focus:ring-sky-500"
            />
            Allow External Network
          </label>
          <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              disabled={busy}
              checked={constraints.allowWorkspaceWrite}
              onChange={(e) =>
                onUpdateConstraints({ allowWorkspaceWrite: e.target.checked })
              }
              className="rounded border-slate-600 bg-[#090D16] text-sky-500 focus:ring-sky-500"
            />
            Allow Workspace Writes
          </label>
        </div>
      </section>

      <section className="bg-[#0F1624] border border-slate-800/90 rounded-xl divide-y divide-slate-800/80">
        {tools.map((tool) => {
          const tier = formatPermissionTier(tool.permissionTier);
          const blocked = isToolBlockedByPolicy(tool);
          const gated = doesRequireApprovalNow(tool);
          const paramEntries = Object.entries(tool.parametersSchema);

          return (
            <div key={tool.name} className="p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-100">
                    {tool.displayName}
                  </span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-xs text-sky-300">{tool.name}</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-slate-400 capitalize">{tool.category}</span>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <span className={tier.colorClass}>{tier.label}</span>
                  <span className="text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  {blocked ? (
                    <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                      <Lock className="w-3.5 h-3.5" />
                      Disabled by Policy
                    </span>
                  ) : gated ? (
                    <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                      <Lock className="w-3.5 h-3.5" />
                      Approval Required
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Auto-Approved
                    </span>
                  )}
                </div>
              </div>

              <p className="text-xs text-slate-400 leading-relaxed">{tool.description}</p>

              {paramEntries.length > 0 && (
                <div className="pt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
                  {paramEntries.map(([param, spec]) => (
                    <span key={param} className="font-mono">
                      <span className="text-slate-200">{param}</span>
                      <span className="text-slate-500">
                        : {spec.type}
                        {spec.required ? '*' : ''}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
