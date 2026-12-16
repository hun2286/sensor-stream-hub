import React, { useEffect, useRef } from "react";
import * as echarts from "echarts";

export default function EChartBox({ option, height = 340, resetSignal = 0 }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);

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
    if (!chartRef.current || !option) return;
    chartRef.current.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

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
