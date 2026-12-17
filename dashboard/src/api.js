export const METRICS_URLS = (
  import.meta.env.VITE_METRICS_URLS ??
  "https://rateforge.duckdns.org/metrics/app1,https://rateforge.duckdns.org/metrics/app2"
)
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);

export const API_URL = import.meta.env.VITE_API_URL ?? "https://rateforge.duckdns.org";

export async function fetchMetrics(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  if (
    typeof data.instance_id !== "string" ||
    !Number.isFinite(data.total_requests) ||
    !Number.isFinite(data.allowed_requests) ||
    !Number.isFinite(data.rejected_requests) ||
    !Number.isFinite(data.total_latency_ns) ||
    !Array.isArray(data.routes)
  ) {
    throw new Error("The metrics response has an unexpected format");
  }
  if (
    data.routes.some(
      (route) =>
        typeof route.route !== "string" ||
        typeof route.algorithm !== "string" ||
        !Number.isFinite(route.total_requests) ||
        !Number.isFinite(route.allowed_requests) ||
        !Number.isFinite(route.rejected_requests),
    )
  ) {
    throw new Error("The metrics response contains an invalid route entry");
  }

  return data;
}

// Turns histogram buckets into a percentile. We only know which bucket the
// request falls in, so we assume an even spread inside it (the same estimate
// Prometheus makes). Returns milliseconds, or null when there were no requests.
export function percentileMs(histogram, percentile) {
  if (!histogram) return null;
  const { bounds_us: bounds, counts } = histogram;
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;

  const target = (percentile / 100) * total;
  let seen = 0;
  for (let i = 0; i < bounds.length; i += 1) {
    if (counts[i] > 0 && seen + counts[i] >= target) {
      const lower = i === 0 ? 0 : bounds[i - 1];
      const fraction = (target - seen) / counts[i];
      return (lower + (bounds[i] - lower) * fraction) / 1000;
    }
    seen += counts[i];
  }
  return bounds[bounds.length - 1] / 1000; // slower than the largest bound
}

// What one server did between two polls. The server only keeps totals since it
// started, so "just now" is: new totals minus old totals. Returns null when the
// two can't be compared (new server, or one that restarted and counts from zero).
export function difference(now, before) {
  if (!before || now.total_requests < before.total_requests) return null;
  return {
    instance_id: now.instance_id,
    total_requests: now.total_requests - before.total_requests,
    routes: now.routes.map((route) => {
      const old = before.routes.find((r) => r.route === route.route);
      return old ? routeDifference(route, old) : route;
    }),
  };
}

function routeDifference(now, old) {
  return {
    route: now.route,
    algorithm: now.algorithm,
    total_requests: now.total_requests - old.total_requests,
    allowed_requests: now.allowed_requests - old.allowed_requests,
    rejected_requests: now.rejected_requests - old.rejected_requests,
    fail_open_requests: (now.fail_open_requests ?? 0) - (old.fail_open_requests ?? 0),
    latency_histogram: subtractHistogram(now.latency_histogram, old.latency_histogram),
    limiter_histogram: subtractHistogram(now.limiter_histogram, old.limiter_histogram),
  };
}

function subtractHistogram(now, old) {
  if (!now || !old) return null; // server version without histograms
  return { ...now, counts: now.counts.map((count, i) => count - old.counts[i]) };
}

function addHistogram(sum, next) {
  if (!next) return sum;
  if (!sum) return next;
  return { ...next, counts: next.counts.map((count, i) => count + sum.counts[i]) };
}

// Adds up several servers. Works on totals and on differences alike.
// "unchecked" requests were let through because Redis was down, so they are
// kept apart from requests the limiter really allowed.
export function summarize(servers) {
  const routes = new Map();
  for (const server of servers) {
    for (const route of server.routes) {
      const sum = routes.get(route.route) ?? {
        route: route.route,
        algorithm: route.algorithm,
        total: 0,
        allowed: 0,
        limited: 0,
        unchecked: 0,
        latency: null,
        limiter: null,
      };
      const unchecked = route.fail_open_requests ?? 0;
      sum.total += route.total_requests;
      // A request still in progress can be counted as unchecked just before it is
      // counted as allowed, so this can briefly dip below zero.
      sum.allowed += Math.max(0, route.allowed_requests - unchecked);
      sum.limited += route.rejected_requests;
      sum.unchecked += unchecked;
      sum.latency = addHistogram(sum.latency, route.latency_histogram);
      sum.limiter = addHistogram(sum.limiter, route.limiter_histogram);
      routes.set(route.route, sum);
    }
  }

  const list = [...routes.values()].sort((a, b) => a.route.localeCompare(b.route));
  const add = (field) => list.reduce((sum, route) => sum + route[field], 0);
  const latency = list.reduce((sum, route) => addHistogram(sum, route.latency), null);
  const limiter = list.reduce((sum, route) => addHistogram(sum, route.limiter), null);
  return {
    total: add("total"),
    allowed: add("allowed"),
    limited: add("limited"),
    unchecked: add("unchecked"),
    servers: servers.map((s) => ({ id: s.instance_id, total: s.total_requests })),
    routes: list,
    latency,
    p50: percentileMs(latency, 50),
    p99: percentileMs(latency, 99),
    limiterP50: percentileMs(limiter, 50),
  };
}
