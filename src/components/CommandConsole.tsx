import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowUpRight, Loader2, Send } from 'lucide-react';
import type { ConversationMessage } from '../types/aegis';

interface CommandConsoleProps {
  messages: ConversationMessage[];
  busy: boolean;
  onSubmitCommand: (text: string, mode: 'goal' | 'chat') => Promise<void>;
  onSelectGoal?: (goalId: string) => void;
}

const QUICK_EXAMPLES = [
  {
    label: 'Check API & write report',
    prompt:
      'Probe https://httpbin.org/json within 2 hours, verify JSON response integrity, and write a summary report to workspace/api-readiness-summary.md.',
  },
  {
    label: 'Prioritize my tasks',
    prompt:
      'Run system health check, compute current priority matrix under my time budget, and save a prioritized action brief to workspace/priority-brief.md.',
  },
  {
    label: 'Test failure & recovery',
    prompt:
      'Probe https://unreachable-service-check.invalid/status with strict verification and adapt the recovery plan if the endpoint fails.',
  },
];

export function CommandConsole({
  messages,
  busy,
  onSubmitCommand,
  onSelectGoal,
}: CommandConsoleProps) {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'goal' | 'chat'>('goal');
  const [showHistory, setShowHistory] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || busy) return;
    setInput('');
    await onSubmitCommand(trimmed, mode);
  };

  return (
    <section className="bg-[#0F1624] border border-slate-800/90 rounded-2xl overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold text-slate-100">Command Bar</h2>
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="text-xs text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
          >
            {showHistory ? 'Hide history' : `Show history (${messages.length})`}
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#090D16] border border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setMode('goal')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'goal'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            New Goal
          </button>
          <button
            type="button"
            onClick={() => setMode('chat')}
            className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'chat'
                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            Ask AEGIS
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {showHistory && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div
              ref={scrollRef}
              className="px-5 py-3.5 space-y-3 max-h-48 overflow-y-auto divide-y divide-slate-800/60"
            >
              {messages.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  Type a goal or speak to Jarvis above. AEGIS will break it down into clear, verifiable steps.
                </p>
              ) : (
                messages.slice(-6).map((msg) => (
                  <motion.div
                    key={msg.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="pt-2.5 first:pt-0 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          msg.role === 'user' ? 'text-slate-200' : 'text-sky-400'
                        }`}
                      >
                        {msg.role === 'user' ? 'You' : 'AEGIS'}
                      </span>
                      {msg.relatedGoalId && onSelectGoal && (
                        <button
                          type="button"
                          onClick={() => onSelectGoal(msg.relatedGoalId!)}
                          className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          View Goal
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">{msg.content}</p>
                  </motion.div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="px-5 py-3.5 border-t border-slate-800/80 space-y-2.5 bg-[#0C121E]">
        <form onSubmit={handleSubmit} className="flex items-center gap-2.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            placeholder={
              mode === 'goal'
                ? 'Tell AEGIS what you want done (e.g., "Audit https://api.github.com/zen within 2 hours")...'
                : 'Ask AEGIS anything about current tasks, decisions, or memory...'
            }
            className="flex-1 min-w-0 bg-[#090D16] border border-slate-700/80 focus:border-sky-500 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none transition-colors"
          />
          <button
            type="submit"
            disabled={busy || !input.trim()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-xl transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Working
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                {mode === 'goal' ? 'Create Plan' : 'Ask'}
              </>
            )}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Try:</span>
          {QUICK_EXAMPLES.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={busy}
              onClick={() => {
                setMode('goal');
                setInput(preset.prompt);
              }}
              className="px-2.5 py-1 text-xs text-slate-300 hover:text-white bg-[#141D2F] hover:bg-[#1B273F] border border-slate-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
