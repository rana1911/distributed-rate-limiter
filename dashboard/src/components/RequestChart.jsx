import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCount } from "../format.js";

const compact = new Intl.NumberFormat("en", { notation: "compact" });
const tick = { fill: "#9ba2ad", fontSize: 12 };

const SERIES = [
  { key: "allowed", name: "Allowed", color: "#68d5a5" },
  { key: "unchecked", name: "Unchecked", color: "#e065b5" },
  { key: "limited", name: "Limited", color: "#f1a16b" },
];

function RequestChart({ data }) {
  // Unchecked traffic only exists when Redis has been down.
  const series = SERIES.filter((s) => s.key !== "unchecked" || data.some((d) => d.unchecked > 0));
  return (
    <>
      <ul className="legend">
        {series.map((s) => (
          <li key={s.key}><i style={{ background: s.color }} />{s.name}</li>
        ))}
      </ul>
      <div className="chart">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#272c35" vertical={false} />
            <XAxis dataKey="time" axisLine={false} tickLine={false} tick={tick} minTickGap={60} />
            <YAxis
              axisLine={false}
              tickLine={false}
              tick={tick}
              width={44}
              allowDecimals={false}
              domain={[0, "auto"]}
              tickFormatter={(value) => compact.format(value)}
            />
            <Tooltip
              formatter={(value, name) => [`${formatCount(value)}/s`, name]}
              itemStyle={{ color: "#f1f2f5" }}
              contentStyle={{ background: "#181c23", border: "1px solid #39404c", borderRadius: 4, fontSize: 13 }}
            />
            {series.map((s) => (
              <Area
                key={s.key}
                dataKey={s.key}
                name={s.name}
                stackId="requests"
                stroke="#101318"
                strokeWidth={2}
                fill={s.color}
                fillOpacity={1}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}

export default RequestChart;
