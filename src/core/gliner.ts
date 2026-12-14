import type {
  DetectedSpan,
  EntityLabelOption,
  MappingEntry,
  RedactionMode,
} from './types';

export interface WordToken {
  text: string;
  start: number;
  end: number;
}

/**
 * CJK-aware word splitter:
 * - Keeps contiguous ASCII words/numbers/emails/IPs/API keys intact
 * - Splits individual CJK characters so GLiNER span matrices match exact Chinese entity boundaries
 */
export function splitWordsCJK(text: string): WordToken[] {
  const words: WordToken[] = [];
  const regex = /[A-Za-z0-9_.@+$-]+|[\u4e00-\u9fff]|[^\s]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    words.push({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return words;
}

/**
 * Slices long word arrays into overlapping windows safely under GLiNER's 384-token limit.
 */
export function chunkWordTokens(
  words: WordToken[],
  maxWords = 150,
  overlap = 20,
): WordToken[][] {
  if (words.length <= maxWords) {
    return words.length > 0 ? [words] : [];
  }

  const chunks: WordToken[][] = [];
  const step = Math.max(1, maxWords - overlap);
  for (let start = 0; start < words.length; start += step) {
    const end = Math.min(words.length, start + maxWords);
    chunks.push(words.slice(start, end));
    if (end >= words.length) break;
  }
  return chunks;
}

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

export interface RawSpanCandidate {
  start: number;
  end: number;
  text: string;
  modelLabel: string;
  score: number;
}

/**
 * Decodes GLiNER output logits [1, numWords, maxWidth, numLabels] into raw scored candidates.
 */
export function decodeChunkSpans(
  logits: Float32Array | number[],
  numWords: number,
  maxWidth: number,
  modelLabels: string[],
  chunkWords: WordToken[],
  fullText: string,
  minScore = 0.15,
): RawSpanCandidate[] {
  const numLabels = modelLabels.length;
  const candidates: RawSpanCandidate[] = [];

  for (let start = 0; start < numWords; start++) {
    for (let width = 0; width < maxWidth; width++) {
      const end = start + width;
      if (end >= numWords) continue;

      for (let c = 0; c < numLabels; c++) {
        const offset = (start * maxWidth + width) * numLabels + c;
        const score = sigmoid(logits[offset]);
        if (score >= minScore) {
          const charStart = chunkWords[start].start;
          const charEnd = chunkWords[end].end;
          candidates.push({
            start: charStart,
            end: charEnd,
            text: fullText.slice(charStart, charEnd),
            modelLabel: modelLabels[c],
            score,
          });
        }
      }
    }
  }

  return candidates;
}

/**
 * Deduplicates overlapping chunk candidates, applies confidence threshold & greedy NMS,
 * and maps model labels back to UI label metadata.
 */
export function resolveSpans(
  rawCandidates: RawSpanCandidate[],
  activeLabels: EntityLabelOption[],
  threshold: number,
): DetectedSpan[] {
  const labelMap = new Map<string, EntityLabelOption>();
  for (const item of activeLabels) {
    labelMap.set(item.modelLabel, item);
  }

  // Keep highest score per (start, end, modelLabel) across overlapping chunks
  const bestByKey = new Map<string, RawSpanCandidate>();
  for (const cand of rawCandidates) {
    if (cand.score < threshold) continue;
    const key = `${cand.start}:${cand.end}:${cand.modelLabel}`;
    const prev = bestByKey.get(key);
    if (!prev || cand.score > prev.score) {
      bestByKey.set(key, cand);
    }
  }

  const sorted = Array.from(bestByKey.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.end - b.start - (a.end - a.start);
  });

  // Greedy non-maximum suppression
  const kept: DetectedSpan[] = [];
  for (const cand of sorted) {
    const overlaps = kept.some((k) => !(cand.end <= k.start || cand.start >= k.end));
    if (overlaps) continue;

    const meta = labelMap.get(cand.modelLabel);
    kept.push({
      id: `${cand.start}-${cand.end}-${cand.modelLabel}`,
      start: cand.start,
      end: cand.end,
      text: cand.text,
      modelLabel: cand.modelLabel,
      displayLabel: meta?.display ?? cand.modelLabel,
      tagPrefix: meta?.tagPrefix ?? cand.modelLabel,
      colorClass:
        meta?.colorClass ?? 'bg-indigo-500/20 text-indigo-200 ring-indigo-400/40',
      score: cand.score,
    });
  }

  kept.sort((a, b) => a.start - b.start);
  return kept;
}

/**
 * Applies lossless character-offset redaction and builds a reversible placeholder mapping table.
 */
export function applyRedaction(
  text: string,
  spans: DetectedSpan[],
  excludedIds: Set<string>,
  mode: RedactionMode,
): { redactedText: string; mappings: MappingEntry[] } {
  const active = spans
    .filter((sp) => !excludedIds.has(sp.id))
    .sort((a, b) => a.start - b.start);

  if (active.length === 0) {
    return { redactedText: text, mappings: [] };
  }

  // Assign consistent placeholder per (tagPrefix, originalText)
  const counters = new Map<string, number>();
  const entityToPlaceholder = new Map<string, MappingEntry>();

  const parts: string[] = [];
  let cursor = 0;

  for (const sp of active) {
    if (sp.start < cursor) continue;
    parts.push(text.slice(cursor, sp.start));

    const mapKey = `${sp.tagPrefix}::${sp.text}`;
    let entry = entityToPlaceholder.get(mapKey);
    if (!entry) {
      const nextIdx = (counters.get(sp.tagPrefix) ?? 0) + 1;
      counters.set(sp.tagPrefix, nextIdx);
      const placeholder = `[${sp.tagPrefix}_${nextIdx}]`;
      entry = {
        placeholder,
        original: sp.text,
        displayLabel: sp.displayLabel,
        count: 0,
      };
      entityToPlaceholder.set(mapKey, entry);
    }
    entry.count++;

    parts.push(mode === 'placeholder' ? entry.placeholder : '***');
    cursor = sp.end;
  }

  parts.push(text.slice(cursor));
  return {
    redactedText: parts.join(''),
    mappings: Array.from(entityToPlaceholder.values()),
  };
}

/**
 * Restores placeholders like [公司_1] back to original values using the mapping table.
 */
export function restoreRedactedText(
  text: string,
  mappings: MappingEntry[],
): string {
  let result = text;
  // Replace longer placeholders first to avoid partial collisions
  const sorted = [...mappings].sort(
    (a, b) => b.placeholder.length - a.placeholder.length,
  );
  for (const entry of sorted) {
    result = result.split(entry.placeholder).join(entry.original);
  }
  return result;
}
