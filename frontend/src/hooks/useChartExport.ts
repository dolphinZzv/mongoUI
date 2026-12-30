import * as React from "react"
import { toast } from "sonner"

import { copyToClipboard } from "@/lib/clipboard"
import { csvField, csvSafe } from "@/lib/csv"
import { inlineSVG } from "@/lib/chartSvg"
import { downloadBlob } from "@/lib/download"
import type { ChartData } from "@/lib/chart"

interface UseChartExportOptions {
  baseData: ChartData
  hidden: Set<string>
  svgRef: React.RefObject<SVGSVGElement | null>
  chartWidth: number
  chartHeight: number
  t: (key: string, params?: Record<string, string | number>) => string
}

/** Copy/download/export actions for the chart view. */
export function useChartExport({
  baseData,
  hidden,
  svgRef,
  chartWidth,
  chartHeight,
  t,
}: UseChartExportOptions) {
  const csv = () => {
    const exportSeries = baseData.series.filter((item) => !hidden.has(item.name))
    const header = ["category", ...exportSeries.map((item) => item.name)]
    const lines = [header.map((value) => csvField(csvSafe(value))).join(",")]
    baseData.categories.forEach((category, index) => {
      lines.push(
        [category, ...exportSeries.map((item) => String(item.values[index] ?? 0))]
          .map((value) => csvField(csvSafe(value)))
          .join(","),
      )
    })
    return lines.join("\n")
  }

  const copyCSV = async () => {
    const ok = await copyToClipboard(csv())
    ok ? toast.success(t("common.copied")) : toast.error(t("common.copyFailed"))
  }

  const downloadCSV = () => {
    downloadBlob("chart.csv", new Blob([csv()], { type: "text/csv;charset=utf-8" }))
  }

  const copyJSON = async () => {
    const exportSeries = baseData.series.filter((item) => !hidden.has(item.name))
    const payload = {
      categories: baseData.categories,
      series: exportSeries.map(({ name, values }) => ({ name, values })),
    }
    const ok = await copyToClipboard(JSON.stringify(payload, null, 2))
    ok ? toast.success(t("common.copied")) : toast.error(t("common.copyFailed"))
  }

  const exportSVG = () => {
    const svg = svgRef.current
    if (!svg) return
    const clone = inlineSVG(svg, chartWidth, chartHeight)
    downloadBlob(
      "chart.svg",
      new Blob([new XMLSerializer().serializeToString(clone)], {
        type: "image/svg+xml;charset=utf-8",
      }),
    )
  }

  const exportPNG = async () => {
    const svg = svgRef.current
    if (!svg) return
    const clone = inlineSVG(svg, chartWidth, chartHeight)
    const markup = new XMLSerializer().serializeToString(clone)
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }))
    try {
      const image = new Image()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error("image"))
        image.src = url
      })
      const ratio = window.devicePixelRatio || 1
      const canvas = document.createElement("canvas")
      canvas.width = chartWidth * ratio
      canvas.height = chartHeight * ratio
      const context = canvas.getContext("2d")
      if (!context) return
      context.scale(ratio, ratio)
      const background = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue("--background")
        .trim()
      context.fillStyle = background || "#ffffff"
      context.fillRect(0, 0, chartWidth, chartHeight)
      context.drawImage(image, 0, 0, chartWidth, chartHeight)
      canvas.toBlob((blob) => {
        if (blob) downloadBlob("chart.png", blob)
      })
    } catch {
      toast.error(t("chart.exportFailed"))
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return { copyCSV, downloadCSV, copyJSON, exportSVG, exportPNG }
}
