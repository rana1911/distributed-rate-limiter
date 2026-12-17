import { useState } from "react";
import { formatMs } from "../format.js";

// One bar per time range the server counts. The ranges get wider to the right,
// so fast and slow requests both stay readable.
function LatencyChart({ histogram, p50, p99 }) {
  const [active, setActive] = useState(null);
  const total = histogram?.counts.reduce((sum, count) => sum + count, 0) ?? 0;
  if (total === 0) {
    return <p className="chart-empty">Send some requests to see how long they take.</p>;
  }

  const edges = [0, ...histogram.bounds_us, Infinity].map((us) => us / 1000);
  const all = histogram.counts.map((count, i) => ({
    from: edges[i],
    to: edges[i + 1],
    share: (count / total) * 100,
  }));
  // Leave out empty ranges at both ends, and bars too small to see.
  const visible = (bar) => bar.share >= 0.05;
  const first = all.findIndex(visible);
  const last = all.findLastIndex(visible);
  const bars = all.slice(first, last + 1);
  const tallest = Math.max(...bars.map((bar) => bar.share));

  const holds = (bar, value) => value > bar.from && value <= bar.to;
  const name = (bar) =>
    bar.to === Infinity ? `over ${formatMs(bar.from)}` : `${formatMs(bar.from)} to ${formatMs(bar.to)}`;
  const shown = active === null ? null : bars[active];

  return (
    <div className="latency" onMouseLeave={() => setActive(null)}>
      <p className="latency-readout" aria-live="off">
        {shown
          ? `${shown.share.toFixed(1)}% took ${name(shown)}`
          : "Point at a bar to see its share of requests"}
      </p>
      <div className="latency-bars">
        {bars.map((bar, i) => {
          const marks = [holds(bar, p50) && "p50", holds(bar, p99) && "p99"].filter(Boolean);
          return (
            <div
              className={`latency-slot ${marks.length ? "marked" : ""}`}
              key={bar.from}
              tabIndex={0}
              role="img"
              aria-label={`${bar.share.toFixed(1)}% took ${name(bar)}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              <div className="latency-column">
                {marks.length > 0 && <span className="latency-mark">{marks.join(", ")}</span>}
                {marks.length > 0 && <span className="latency-line" />}
                <div className="latency-bar" style={{ height: `${(bar.share / tallest) * 82}%`, minHeight: bar.share > 0 ? 2 : 0 }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="latency-axis">
        <span>{formatMs(bars[0].from)}</span>
        <span>{formatMs(bars[Math.floor(bars.length / 2)].from)}</span>
        <span>{bars.at(-1).to === Infinity ? "slower" : formatMs(bars.at(-1).to)}</span>
      </div>
    </div>
  );
}

export default LatencyChart;
