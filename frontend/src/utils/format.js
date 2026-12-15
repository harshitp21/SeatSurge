export function formatINR(amountInPaise) {
  const rupees = Number(amountInPaise || 0) / 100;
  const hasFraction = Math.round(Number(amountInPaise || 0)) % 100 !== 0;

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: hasFraction ? 2 : 0,
  }).format(rupees);
}

export function formatDateIN(isoString) {
  if (!isoString) return '';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(isoString));
}

/**
 * Formats an event show date as "Sat 21 Dec" (no comma) in en-IN.
 */
export function formatEventDay(isoString) {
  if (!isoString) return '';
  const parts = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).formatToParts(new Date(isoString));

  const weekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const day = parts.find((p) => p.type === 'day')?.value || '';
  const month = parts.find((p) => p.type === 'month')?.value || '';
  return `${weekday} ${day} ${month}`.trim();
}

export function formatEventTime(isoString) {
  if (!isoString) return '';
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(isoString));
}
