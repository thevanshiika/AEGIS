import { useState } from 'react';
import { Download, FileText, Plus, Search, Trash2 } from 'lucide-react';
import type {
  ExecutionLogEntry,
  MemoryEntry,
  WorkspaceArtifact,
} from '../types/aegis';

interface MemoryAndLogsViewProps {
  logs: ExecutionLogEntry[];
  memories: MemoryEntry[];
  artifacts: WorkspaceArtifact[];
  busy: boolean;
  onAddMemory: (payload: {
    title: string;
    content: string;
    kind: MemoryEntry['kind'];
    tags: string[];
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

export function MemoryAndLogsView({
  logs,
  memories,
  artifacts,
  busy,
  onAddMemory,
  onDeleteMemory,
}: MemoryAndLogsViewProps) {
  const [subTab, setSubTab] = useState<'logs' | 'memory' | 'artifacts'>('logs');
  const [logLevel, setLogLevel] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArtifactName, setSelectedArtifactName] = useState<string | null>(
    artifacts[0]?.name ?? null
  );

  // Add memory form
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memKind, setMemKind] = useState<MemoryEntry['kind']>('constraint');
  const [memTags, setMemTags] = useState('operations, policy');

  const filteredLogs = logs.filter((entry) => {
    if (logLevel !== 'all' && entry.level !== logLevel) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      entry.message.toLowerCase().includes(q) ||
      entry.phase.toLowerCase().includes(q)
    );
  });

  const filteredMemories = memories.filter((m) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      m.title.toLowerCase().includes(q) ||
      m.content.toLowerCase().includes(q) ||
      m.tags.some((t) => t.toLowerCase().includes(q))
    );
  });

  const activeArtifact =
    artifacts.find((a) => a.name === selectedArtifactName) ?? artifacts[0] ?? null;

  const handleCreateMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memTitle.trim() || !memContent.trim() || busy) return;
    const tags = memTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    await onAddMemory({
      title: memTitle.trim(),
      content: memContent.trim(),
      kind: memKind,
      tags,
    });
    setMemTitle('');
    setMemContent('');
  };

  const levelColor = (level: ExecutionLogEntry['level']) => {
    switch (level) {
      case 'error':
        return 'text-rose-400';
      case 'recovery':
        return 'text-amber-300';
      case 'approval':
        return 'text-amber-400';
      case 'verification':
        return 'text-emerald-400';
      case 'execution':
        return 'text-sky-400';
      case 'decision':
        return 'text-sky-300';
      default:
        return 'text-slate-400';
    }
  };

  return (
    <section className="bg-[#0F1624] border border-slate-800/90 rounded-xl divide-y divide-slate-800/80">
      <div className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'logs'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Execution Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('memory')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'memory'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Persistent Memory ({memories.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('artifacts')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'artifacts'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Workspace Artifacts ({artifacts.length})
          </button>
        </div>

        {subTab !== 'artifacts' && (
          <div className="flex flex-wrap items-center gap-2.5">
            {subTab === 'logs' && (
              <select
                value={logLevel}
                onChange={(e) => setLogLevel(e.target.value)}
                aria-label="Filter log level"
                className="bg-[#090D16] border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
              >
                <option value="all">All Phases</option>
                <option value="decision">Decision</option>
                <option value="approval">Approval</option>
                <option value="execution">Execution</option>
                <option value="verification">Verification</option>
                <option value="recovery">Recovery</option>
                <option value="error">Error</option>
              </select>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search records..."
                className="bg-[#090D16] border border-slate-700/80 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>
        )}
      </div>

      {subTab === 'logs' && (
        <div className="overflow-x-auto">
          {filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No execution log entries match your current filter.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0C121E] border-b border-slate-800/80 text-xs font-medium text-slate-400">
                  <th className="py-2.5 px-4 whitespace-nowrap">Timestamp</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Phase</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Level</th>
                  <th className="py-2.5 px-4">Event Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#131C2F]">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-200 whitespace-nowrap">
                      {log.phase}
                    </td>
                    <td className={`py-2.5 px-4 font-mono capitalize whitespace-nowrap ${levelColor(log.level)}`}>
                      {log.level}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 leading-relaxed">
                      {log.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'memory' && (
        <div className="divide-y divide-slate-800/80">
          <form onSubmit={handleCreateMemory} className="p-5 bg-[#0C121E] space-y-3">
            <div className="text-xs font-semibold text-slate-200">
              Store Persistent Rule or Operational Memory
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                value={memTitle}
                onChange={(e) => setMemTitle(e.target.value)}
                placeholder="Memory title (e.g., Weekend Deployment Freeze)"
                className="bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <select
                value={memKind}
                onChange={(e) => setMemKind(e.target.value as MemoryEntry['kind'])}
                className="bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
              >
                <option value="constraint">Constraint</option>
                <option value="semantic">Semantic Knowledge</option>
                <option value="episodic">Episodic Record</option>
                <option value="failure_lesson">Failure Lesson</option>
              </select>
              <input
                type="text"
                value={memTags}
                onChange={(e) => setMemTags(e.target.value)}
                placeholder="Tags (comma separated)"
                className="bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            <div className="flex items-center gap-3">
              <input
                type="text"
                value={memContent}
                onChange={(e) => setMemContent(e.target.value)}
                placeholder="Describe the rule, preference, or past lesson AEGIS should recall during future planning..."
                className="flex-1 bg-[#090D16] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
              <button
                type="submit"
                disabled={busy || !memTitle.trim() || !memContent.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Memory
              </button>
            </div>
          </form>

          {filteredMemories.map((mem) => (
            <div key={mem.id} className="p-5 flex items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="capitalize font-medium text-sky-400">
                    {mem.kind.replace('_', ' ')}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Importance {mem.importance}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Recalled {mem.referenceCount}x
                  </span>
                  {mem.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{mem.tags.join(', ')}</span>
                    </>
                  )}
                </div>
                <h4 className="text-sm font-semibold text-slate-100">{mem.title}</h4>
                <p className="text-xs text-slate-300 leading-relaxed">{mem.content}</p>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => onDeleteMemory(mem.id)}
                title="Delete memory entry"
                className="p-1.5 text-slate-500 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {subTab === 'artifacts' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/80">
          <div className="divide-y divide-slate-800/70">
            {artifacts.length === 0 ? (
              <div className="p-6 text-xs text-slate-400">
                No files saved in ./workspace yet.
              </div>
            ) : (
              artifacts.map((art) => (
                <button
                  key={art.name}
                  type="button"
                  onClick={() => setSelectedArtifactName(art.name)}
                  className={`w-full text-left p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    activeArtifact?.name === art.name
                      ? 'bg-[#141E33]'
                      : 'hover:bg-[#121A2B]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-slate-100 truncate">
                        {art.name}
                      </div>
                      <div className="text-xs font-mono tabular-nums text-slate-500">
                        {art.sizeBytes} bytes
                      </div>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-2 p-5 space-y-3 bg-[#0C121E]">
            {activeArtifact ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-sm font-mono font-semibold text-slate-100">
                      workspace/{activeArtifact.name}
                    </div>
                    <div className="text-xs text-slate-400 font-mono tabular-nums">
                      {activeArtifact.sizeBytes} bytes · Updated{' '}
                      {new Date(activeArtifact.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <a
                    href={`/api/artifacts/${encodeURIComponent(activeArtifact.name)}`}
                    download={activeArtifact.name}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#141D2F] hover:bg-[#1C2840] text-slate-200 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download File
                  </a>
                </div>
                <pre className="bg-[#090D16] border border-slate-800 rounded-lg p-4 text-xs font-mono text-slate-200 overflow-x-auto max-h-96 whitespace-pre-wrap">
                  {activeArtifact.content}
                </pre>
              </>
            ) : (
              <p className="text-xs text-slate-400">
                Select a workspace artifact to inspect its contents.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
