export const dashes = '—';
const timeFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'UTC' });

export function timeLabel(value: string | undefined): string {
  if (!value || value.startsWith('0001-')) return dashes;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? timeFormat.format(time) : dashes;
}
export function byteLabel(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return (bytes / 1024).toFixed(1) + ' KiB';
  if (bytes < 1024 ** 3) return (bytes / 1024 ** 2).toFixed(1) + ' MiB';
  return (bytes / 1024 ** 3).toFixed(2) + ' GiB';
}
export function durationLabel(seconds: number | undefined): string {
  if (seconds === undefined) return dashes;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours + 'h ' + minutes + 'm ' + seconds % 60 + 's';
}
