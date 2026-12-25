import { formatChartValue, type ChartConfig, type ChartSeries } from "@/lib/chart"
import { cn } from "@/lib/utils"

export interface ChartDataTableProps {
  config: ChartConfig
  categories: string[]
  series: ChartSeries[]
  className?: string
}

export function ChartDataTable({ config, categories, series, className }: ChartDataTableProps) {
  return (
    <div className={cn("scrollbar-thin mt-3 max-h-64 overflow-auto rounded-lg border", className)}>
      <table className="w-full text-xs">
        <thead className="bg-muted/50 sticky top-0">
          <tr>
            <th className="px-2 py-1 text-left font-medium">{config.x || "—"}</th>
            {series.map((item) => (
              <th key={item.name} className="px-2 py-1 text-right font-medium">
                {item.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {categories.map((category, index) => (
            <tr key={`${category}-${index}`} className="border-t">
              <td className="max-w-[18rem] truncate px-2 py-1" title={category}>
                {category}
              </td>
              {series.map((item) => (
                <td key={item.name} className="px-2 py-1 text-right font-mono">
                  {formatChartValue(item.values[index] ?? 0, config)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
