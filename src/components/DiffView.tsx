import { useMemo } from 'react';
import { computeTextDiff } from '../core/diff';

interface DiffViewProps {
  original: string;
  rewritten: string;
}

export function DiffView({ original, rewritten }: DiffViewProps) {
  const segments = useMemo(
    () => computeTextDiff(original, rewritten),
    [original, rewritten],
  );

  const stats = useMemo(() => {
    let deletedChunks = 0;
    let insertedChunks = 0;
    for (const seg of segments) {
      if (seg.type === 'delete' && seg.value.trim()) deletedChunks++;
      if (seg.type === 'insert' && seg.value.trim()) insertedChunks++;
    }
    return { deletedChunks, insertedChunks };
  }, [segments]);

  if (!rewritten) {
    return (
      <div className="flex h-full min-h-[320px] items-center justify-center text-sm text-slate-500">
        完成脱敏改写后，这里会直观高亮原文与改写结果的差异。
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-2.5 py-1 text-rose-300 ring-1 ring-rose-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
          已移除原文片段 ({stats.deletedChunks})
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-300 ring-1 ring-emerald-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          已替换/改写片段 ({stats.insertedChunks})
        </span>
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950/70 p-4 font-mono text-sm leading-relaxed whitespace-pre-wrap break-words">
        {segments.map((seg, idx) => {
          if (seg.type === 'equal') {
            return (
              <span key={idx} className="text-slate-300">
                {seg.value}
              </span>
            );
          }
          if (seg.type === 'delete') {
            return (
              <del
                key={idx}
                className="mx-0.5 rounded bg-rose-500/20 px-1 py-0.5 text-rose-300 line-through decoration-rose-400/70"
              >
                {seg.value}
              </del>
            );
          }
          return (
            <ins
              key={idx}
              className="mx-0.5 rounded bg-emerald-500/20 px-1 py-0.5 text-emerald-200 no-underline ring-1 ring-emerald-500/30"
            >
              {seg.value}
            </ins>
          );
        })}
      </div>
    </div>
  );
}
