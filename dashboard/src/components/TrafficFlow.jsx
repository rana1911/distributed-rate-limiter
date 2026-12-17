import { useEffect, useRef, useState } from "react";
import { formatCount, formatMs } from "../format.js";

// Draws traffic as streams whose thickness is the share of requests:
// incoming -> each server -> the Redis check -> allowed / limited / unchecked.

const HEIGHT = 330;
const MIDDLE = 180;
const THICKNESS = 130; // of all traffic together
const GAP = 58; // between streams that run side by side

// A smooth line through [x, y] points, shifted down by `offset`.
function line(points, offset) {
  return points
    .map(([x, y], i) => {
      if (i === 0) return `${x},${y + offset}`;
      const [beforeX, beforeY] = points[i - 1];
      const bend = (beforeX + x) / 2;
      return `C${bend},${beforeY + offset} ${bend},${y + offset} ${x},${y + offset}`;
    })
    .join(" ");
}

// A filled stream: along its top edge, then back along its bottom edge.
function ribbon(points, size) {
  return `M${line(points, 0)} L${line([...points].reverse(), size)} Z`;
}

// Dots that travel along a stream, in as many lanes as its thickness fits.
function Dots({ points, size }) {
  const lanes = Math.max(1, Math.floor(size / 16));
  return Array.from({ length: lanes }, (_, i) => (
    <path
      key={i}
      d={`M${line(points, (size * (i + 0.5)) / lanes)}`}
      style={{ animationDelay: `${-((i * 0.37) % 1)}s` }}
    />
  ));
}

// Places streams in a column, centred on MIDDLE, and gives each its position
// both there (y) and in the single joined stream (joinedY).
function stack(items, total) {
  const sized = items.map((item) => ({
    ...item,
    // With no traffic at all, thin lines still show the path requests take.
    size: total === 0 || item.value > 0 ? Math.max(3, (item.value / (total || 1)) * THICKNESS) : 0,
  }));
  const height = sized.reduce((sum, s) => sum + s.size, 0);
  let joinedY = MIDDLE - height / 2;
  let y = MIDDLE - (height + GAP * (sized.length - 1)) / 2;
  return sized.map((s) => {
    const placed = { ...s, y, joinedY };
    y += s.size + GAP;
    joinedY += s.size;
    return placed;
  });
}

function TrafficFlow({ summary, perSecond, moving }) {
  const holder = useRef(null);
  const [width, setWidth] = useState(1100);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(holder.current);
    return () => observer.disconnect();
  }, []);

  const small = width < 640;
  const total = summary.total;
  const unit = perSecond ? "/s" : "";
  const show = (value) => `${formatCount(value)}${unit}`;

  const serverX = width * (small ? 0.2 : 0.24);
  const serverEnd = width * (small ? 0.34 : 0.42);
  const gateX = width * (small ? 0.5 : 0.58);
  const endX = width - (small ? 98 : 210);

  const servers = stack(
    summary.servers.map((s) => ({ key: s.id, value: s.total })),
    total,
  );
  const results = stack(
    [
      { key: "allowed", label: "allowed", value: summary.allowed },
      { key: "unchecked", label: "let through unchecked", value: summary.unchecked },
      { key: "limited", label: "limited", value: summary.limited },
    ].filter((r) => (summary.unchecked > 0 ? r.value > 0 : r.key !== "unchecked")),
    total,
  );
  const serverPath = (s) => [[0, s.joinedY], [serverX, s.y], [serverEnd, s.y], [gateX, s.joinedY]];
  const resultPath = (r) => [[gateX, r.joinedY], [endX, r.y]];
  const top = MIDDLE - THICKNESS / 2;

  return (
    <div className="flow" ref={holder}>
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={`${show(summary.total)} requests came in. ${show(summary.allowed)} allowed, ${show(summary.limited)} limited, ${show(summary.unchecked)} let through unchecked.`}
      >
        {servers.map((s) => (
          <g key={s.key}>
            <path className="stream incoming" d={ribbon(serverPath(s), s.size)} />
            {!small && (
              <text className="flow-label" x={serverX} y={s.y - 10}>
                {s.key} <tspan className="flow-strong">{show(s.value)}</tspan>
              </text>
            )}
          </g>
        ))}
        {results.map((r) => (
          <path key={r.key} className={`stream ${r.key}`} d={ribbon(resultPath(r), r.size)} />
        ))}

        {moving && (
          <g className="dots-moving" aria-hidden="true">
            {servers.map((s) => <Dots key={s.key} points={serverPath(s)} size={s.size} />)}
            {results.map((r) => <Dots key={r.key} points={resultPath(r)} size={r.size} />)}
          </g>
        )}

        <rect className="gate" x={gateX - 4} y={top - 16} width={8} height={THICKNESS + 32} rx={4} />
        <text className="flow-label" x={gateX} y={top - 44} textAnchor="middle">
          Redis check
        </text>
        <text className="flow-label flow-strong" x={gateX} y={top - 26} textAnchor="middle">
          {summary.unchecked > 0 && summary.limiterP50 === null
            ? "no answer"
            : formatMs(summary.limiterP50)}
        </text>

        {results.map((r) => (
          <g key={r.key} transform={`translate(${endX + 14}, ${r.y + r.size / 2})`}>
            <text className="flow-number" y={2}>{show(r.value)}</text>
            <text className="flow-label" y={22}>{small && r.key === "unchecked" ? "unchecked" : r.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export default TrafficFlow;
