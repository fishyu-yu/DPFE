import { ChartContainer } from "./components/ui/chart";
import { LineChart, Line, XAxis, Tooltip, CartesianGrid } from "recharts";
import { today, useHome } from "./store";
export default function Trend() {
  const { state: s } = useHome();
  const data = Array.from({ length: 7 }, (_, i) => {
    const d = today(i - 6);
    return { date: d.slice(5).replace("-", "/"), value: s.days[d]?.n || 0 };
  });
  return (
    <div className="trend">
      <ChartContainer
        config={{ value: { label: "刷题数", color: "var(--teal)" } }}
        className="h-full w-full aspect-auto"
      >
        <LineChart
          data={data}
          margin={{ left: 18, right: 18, bottom: 0, top: 14 }}
        >
          <CartesianGrid vertical={false} strokeDasharray="3 4" />
          <XAxis
            dataKey="date"
            axisLine={false}
            tickLine={false}
            dy={6}
            interval={0}
            tick={{ fill: "var(--sub)", fontSize: 13 }}
          />
          <Tooltip
            cursor={{ stroke: "var(--line)" }}
            contentStyle={{
              background: "var(--paper)",
              border: "1px solid var(--line)",
              borderRadius: 8,
              fontSize: 13,
            }}
            itemStyle={{ color: "var(--ink)" }}
            formatter={(v) => [v + " 题", "练习"]}
          />
          <Line
            dataKey="value"
            type="linear"
            isAnimationActive={false}
            dot={{ r: 3.6, fill: "var(--paper)", strokeWidth: 2 }}
            strokeWidth={2.2}
            stroke="var(--teal)"
          />
        </LineChart>
      </ChartContainer>
      <table className="sr-only">
        <caption>近七天刷题数</caption>
        <tbody>
          {data.map((p) => (
            <tr key={p.date}>
              <th>{p.date}</th>
              <td>{p.value} 题</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
