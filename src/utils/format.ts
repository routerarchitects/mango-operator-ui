export const formatBytes = (bytes?: number): string => {
  if (bytes === undefined || bytes === null || bytes === 0) return '-';
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  if (i <= 0) return `${bytes} B`;
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
};

export const formatEpochSeconds = (timestamp?: number, includeTime = false): string => {
  if (!timestamp) return '—';
  const date = new Date(timestamp * 1_000);
  return includeTime ? date.toLocaleString() : date.toLocaleDateString();
};
