export function formatProfileDate(timestamp?: number) {
  if (!timestamp || timestamp <= 0) return undefined;
  const date = new Date(timestamp * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString();
}
