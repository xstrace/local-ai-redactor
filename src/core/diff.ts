export interface DiffSegment {
  type: 'equal' | 'delete' | 'insert';
  value: string;
}

/**
 * Tokenize mixed Chinese/English text into fine-grained units:
 * - Individual CJK characters
 * - Contiguous Latin words/numbers
 * - Contiguous whitespace/newlines
 * - Single punctuation characters
 */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  const pattern = /[\u4e00-\u9fff]|[^\s\u4e00-\u9fff\p{P}\p{S}]+|\s+|./gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

function computeLcsDiff(a: string[], b: string[]): DiffSegment[] {
  const n = a.length;
  const m = b.length;

  // Trim common prefix & suffix for speed
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < n - prefix &&
    suffix < m - prefix &&
    a[n - 1 - suffix] === b[m - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, n - suffix);
  const bMid = b.slice(prefix, m - suffix);
  const nMid = aMid.length;
  const mMid = bMid.length;

  const segments: DiffSegment[] = [];
  if (prefix > 0) {
    segments.push({ type: 'equal', value: a.slice(0, prefix).join('') });
  }

  if (nMid === 0 && mMid > 0) {
    segments.push({ type: 'insert', value: bMid.join('') });
  } else if (mMid === 0 && nMid > 0) {
    segments.push({ type: 'delete', value: aMid.join('') });
  } else if (nMid > 0 && mMid > 0) {
    const dp: Int32Array[] = Array.from({ length: nMid + 1 }, () => new Int32Array(mMid + 1));
    for (let i = nMid - 1; i >= 0; i--) {
      for (let j = mMid - 1; j >= 0; j--) {
        if (aMid[i] === bMid[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < nMid && j < mMid) {
      if (aMid[i] === bMid[j]) {
        pushSegment(segments, 'equal', aMid[i]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        pushSegment(segments, 'delete', aMid[i]);
        i++;
      } else {
        pushSegment(segments, 'insert', bMid[j]);
        j++;
      }
    }
    while (i < nMid) {
      pushSegment(segments, 'delete', aMid[i++]);
    }
    while (j < mMid) {
      pushSegment(segments, 'insert', bMid[j++]);
    }
  }

  if (suffix > 0) {
    pushSegment(segments, 'equal', a.slice(n - suffix).join(''));
  }

  return segments;
}

function pushSegment(
  segments: DiffSegment[],
  type: DiffSegment['type'],
  value: string,
) {
  const last = segments[segments.length - 1];
  if (last && last.type === type) {
    last.value += value;
  } else {
    segments.push({ type, value });
  }
}

/**
 * Pure visual comparison between original text and model-rewritten text.
 * Automatically falls back to line-level diff for very long documents.
 */
export function computeTextDiff(original: string, rewritten: string): DiffSegment[] {
  if (!original && !rewritten) return [];
  if (original === rewritten) return [{ type: 'equal', value: original }];

  const aTokens = tokenize(original);
  const bTokens = tokenize(rewritten);

  if (aTokens.length * bTokens.length <= 2_500_000) {
    return computeLcsDiff(aTokens, bTokens);
  }

  // Fallback to line-level diff for huge texts
  const aLines = original.split(/(\n)/);
  const bLines = rewritten.split(/(\n)/);
  return computeLcsDiff(aLines, bLines);
}
