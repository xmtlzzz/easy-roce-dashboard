export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(decimals)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(decimals)} MB`;
  return `${(mb / 1024).toFixed(decimals)} GB`;
}

export function formatKBInt(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 1024));
}

export function formatMB(bytes: number, decimals = 2): string {
  return `${(bytes / (1024 * 1024)).toFixed(decimals)} MB`;
}

export function formatUs(us: number): string {
  if (!Number.isFinite(us)) return '—';
  if (us < 1) return `${Math.round(us * 1000)} ns`;
  if (us < 1000) return `${us.toFixed(1)} μs`;
  return `${(us / 1000).toFixed(2)} ms`;
}

export function formatNs(ns: number): string {
  if (!Number.isFinite(ns)) return '—';
  if (ns < 1000) return `${Math.round(ns)} ns`;
  return `${(ns / 1000).toFixed(2)} μs`;
}

export function formatPct(ratio: number, decimals = 1): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function ceilToCell(bytes: number, cellSize: number): number {
  const c = Math.max(64, cellSize);
  return Math.ceil(Math.max(0, bytes) / c) * c;
}

export function bytesToCells(bytes: number, cellSize: number): number {
  const c = Math.max(64, cellSize);
  return Math.ceil(Math.max(0, bytes) / c);
}
