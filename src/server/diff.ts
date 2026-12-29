export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
}

export function computeLineDiff(original: string, updated: string): {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
} {
  const a = original ? original.replace(/\r\n/g, '\n').split('\n') : [];
  const b = updated ? updated.replace(/\r\n/g, '\n').split('\n') : [];

  // Bounded LCS table so huge model outputs stay fast and memory-safe
  const maxLines = 400;
  const aTrim = a.slice(0, maxLines);
  const bTrim = b.slice(0, maxLines);
  const m = aTrim.length;
  const n = bTrim.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (aTrim[i] === bTrim[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let oldLine = 1;
  let newLine = 1;
  let addedCount = 0;
  let removedCount = 0;
  let unchangedCount = 0;

  while (i < m && j < n) {
    if (aTrim[i] === bTrim[j]) {
      lines.push({ type: 'same', text: aTrim[i], oldLine, newLine });
      i++;
      j++;
      oldLine++;
      newLine++;
      unchangedCount++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'removed', text: aTrim[i], oldLine });
      i++;
      oldLine++;
      removedCount++;
    } else {
      lines.push({ type: 'added', text: bTrim[j], newLine });
      j++;
      newLine++;
      addedCount++;
    }
  }

  while (i < m) {
    lines.push({ type: 'removed', text: aTrim[i], oldLine });
    i++;
    oldLine++;
    removedCount++;
  }

  while (j < n) {
    lines.push({ type: 'added', text: bTrim[j], newLine });
    j++;
    newLine++;
    addedCount++;
  }

  return { lines, addedCount, removedCount, unchangedCount };
}
