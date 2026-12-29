export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0';
  if (tokens >= 10_000) return `${(tokens / 1000).toFixed(1)}k`;
  return tokens.toLocaleString('en-US');
}

export function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function getStatusLabel(status: string): string {
  switch (status) {
    case 'error':
    case 'failed':
      return 'Failed';
    case 'warning':
      return 'Warning';
    case 'running':
      return 'Running';
    default:
      return 'Passed';
  }
}

export function getStatusTextClass(status: string): string {
  switch (status) {
    case 'error':
    case 'failed':
      return 'text-rose-600 dark:text-rose-400';
    case 'warning':
      return 'text-amber-600 dark:text-amber-400';
    case 'running':
      return 'text-blue-600 dark:text-blue-400';
    default:
      return 'text-emerald-600 dark:text-emerald-400';
  }
}

export function getRiskTextClass(risk: string): string {
  switch (risk) {
    case 'critical':
      return 'text-rose-600 dark:text-rose-400';
    case 'high':
      return 'text-amber-600 dark:text-amber-400';
    case 'medium':
      return 'text-blue-600 dark:text-blue-400';
    case 'low':
      return 'text-emerald-600 dark:text-emerald-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function getRiskLabel(risk: string): string {
  switch (risk) {
    case 'critical':
      return 'Critical risk';
    case 'high':
      return 'High risk';
    case 'medium':
      return 'Medium risk';
    case 'low':
      return 'Low risk';
    default:
      return 'Unlinked';
  }
}
