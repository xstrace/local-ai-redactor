import type { DetectedSpan } from '../core/types';

interface HighlightedTextProps {
  text: string;
  spans: DetectedSpan[];
  excludedIds: Set<string>;
  onToggleSpan: (id: string) => void;
}

export function HighlightedText({
  text,
  spans,
  excludedIds,
  onToggleSpan,
}: HighlightedTextProps) {
  if (!text) {
    return (
      <div className="flex h-full min-h-[300px] items-center justify-center text-sm text-slate-500">
        输入待脱敏文本并点击“开始本地检测”后，这里将高亮显示每个命中实体及其置信度。
      </div>
    );
  }

  if (spans.length === 0) {
    return (
      <div className="flex h-full flex-col gap-3">
        <div className="text-xs text-slate-400">
          当前阈值下未命中敏感实体（可调低上方置信度阈值或勾选更多脱敏标签）。
        </div>
        <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950/70 p-4 font-mono text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-300">
          {text}
        </div>
      </div>
    );
  }

  const pieces: Array<{ type: 'text'; value: string } | { type: 'span'; span: DetectedSpan }> = [];
  let cursor = 0;

  for (const sp of spans) {
    if (sp.start < cursor) continue;
    if (sp.start > cursor) {
      pieces.push({ type: 'text', value: text.slice(cursor, sp.start) });
    }
    pieces.push({ type: 'span', span: sp });
    cursor = sp.end;
  }
  if (cursor < text.length) {
    pieces.push({ type: 'text', value: text.slice(cursor) });
  }

  return (
    <div className="flex h-full flex-col gap-2.5">
      <div className="text-xs text-slate-400">
        点击任意高亮实体可快速<strong className="text-slate-200">取消误杀 / 重新启用</strong>（零延迟即时更新脱敏结果）：
      </div>

      <div className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950/70 p-4 font-mono text-sm leading-8 whitespace-pre-wrap break-words text-slate-200">
        {pieces.map((piece, idx) => {
          if (piece.type === 'text') {
            return <span key={idx}>{piece.value}</span>;
          }

          const { span } = piece;
          const isExcluded = excludedIds.has(span.id);
          const pct = Math.round(span.score * 100);

          return (
            <button
              key={span.id}
              type="button"
              onClick={() => onToggleSpan(span.id)}
              title={
                isExcluded
                  ? `已排除（点击恢复脱敏）· ${span.displayLabel} (${span.modelLabel}) · 置信度 ${pct}%`
                  : `点击排除此项 · ${span.displayLabel} (${span.modelLabel}) · 置信度 ${pct}%`
              }
              className={`mx-0.5 inline-flex items-baseline gap-1 rounded-md px-1.5 py-0.5 align-baseline font-mono text-sm transition ring-1 ${
                isExcluded
                  ? 'bg-slate-800/50 text-slate-500 line-through ring-slate-700/60 hover:text-slate-300'
                  : `${span.colorClass} hover:brightness-110`
              }`}
            >
              <span>{span.text}</span>
              <span className="text-[10px] font-sans opacity-80">
                {span.displayLabel} {pct}%
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
