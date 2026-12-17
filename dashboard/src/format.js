export function formatMs(value) {
  if (value === null || value === undefined) return "—";
  if (value === 0) return "0 ms";
  if (value < 1) return `${value.toFixed(2)} ms`;
  return `${value.toFixed(value < 10 ? 1 : 0)} ms`;
}

// Rates under 10 keep one decimal, so a single request doesn't round to 0.
export function formatCount(value) {
  return value < 9.95 && !Number.isInteger(value)
    ? value.toFixed(1)
    : Math.round(value).toLocaleString();
}
