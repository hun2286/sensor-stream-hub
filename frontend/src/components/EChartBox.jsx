import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";

export default function EChartBox({
  option,
  height = 340,
  resetSignal = 0,
  scopeKey = "",
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const prevScopeRef = useRef(scopeKey);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const instance = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = instance;

    const observer = new ResizeObserver(() => {
      instance.resize();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      instance.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const instance = chartRef.current;
    if (!instance || !option) return;

    const sameScope = prevScopeRef.current === scopeKey;
    prevScopeRef.current = scopeKey;

    let nextOption = option;
    if (sameScope) {
      const current = instance.getOption();
      const curZoom = current?.dataZoom?.[0];
      const curLegend = current?.legend?.[0];
      const shouldKeepZoom =
        curZoom &&
        typeof curZoom.start === "number" &&
        typeof curZoom.end === "number" &&
        (curZoom.start > 0 || curZoom.end < 100);
      const shouldKeepLegend =
        curLegend?.selected && Object.keys(curLegend.selected).length > 0 && option.legend;

      if (shouldKeepZoom || shouldKeepLegend) {
        nextOption = {
          ...option,
          ...(shouldKeepZoom && Array.isArray(option.dataZoom)
            ? {
                dataZoom: option.dataZoom.map((dz) => ({
                  ...dz,
                  start: curZoom.start,
                  end: curZoom.end,
                })),
              }
            : {}),
          ...(shouldKeepLegend
            ? {
                legend: {
                  ...option.legend,
                  selected: curLegend.selected,
                },
              }
            : {}),
        };
      }
    }

    instance.setOption(nextOption, { notMerge: true, lazyUpdate: true });
  }, [option, scopeKey]);

  useEffect(() => {
    if (!chartRef.current || resetSignal === 0) return;
    chartRef.current.dispatchAction({
      type: "dataZoom",
      start: 0,
      end: 100,
    });
  }, [resetSignal]);

  return <div ref={containerRef} style={{ width: "100%", height }} />;
}
