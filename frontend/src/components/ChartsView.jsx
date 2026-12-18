import React, { useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import EChartBox from "./EChartBox.jsx";

const CITY_COLORS = {
  "KR-SEOUL-01": "#60a5fa",   // 선명한 블루 (서울시)
  "KR-JEONJU-01": "#facc15",  // 선명한 옐로우 (전주시)
  "KR-GWANGJU-01": "#f43f5e", // 선명한 코랄 레드 (광주시)
};

const FALLBACK_COLORS = ["#60a5fa", "#facc15", "#f43f5e", "#c084fc", "#2dd4bf"];

function computeAxisBounds(
  sensors,
  extractMetric,
  field,
  { step = 5, minFloor = null, fallbackMin = 0, fallbackMax = 100 } = {}
) {
  let rawMin = Infinity;
  let rawMax = -Infinity;

  for (const s of sensors) {
    const arr = extractMetric(s.id, field);
    for (const v of arr) {
      if (v === null || v === undefined) continue;
      const num = Number(v);
      if (!Number.isFinite(num)) continue;
      if (num < rawMin) rawMin = num;
      if (num > rawMax) rawMax = num;
    }
  }

  if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax)) {
    return { min: fallbackMin, max: fallbackMax };
  }

  const resolvedStep =
    typeof step === "function" ? step(rawMin, rawMax) : step;

  let min =
    minFloor !== null
      ? minFloor
      : Math.floor(rawMin / resolvedStep) * resolvedStep;
  let max = Math.ceil(rawMax / resolvedStep) * resolvedStep;

  if (minFloor === null && rawMin === min) min -= resolvedStep;
  if (rawMax === max) max += resolvedStep;
  if (min >= max) max = min + resolvedStep;

  return { min, max };
}

function formatLabel(raw, bucket, { hasSubHourly = false, singleDay = false } = {}) {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw).slice(0, 16);
  const pad = (n) => String(n).padStart(2, "0");
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const mm = pad(kst.getUTCMonth() + 1);
  const dd = pad(kst.getUTCDate());
  if (bucket === "day") {
    return `${kst.getUTCFullYear()}-${mm}-${dd}`;
  }
  const hh = pad(kst.getUTCHours());
  if (hasSubHourly) {
    const mi = pad(kst.getUTCMinutes());
    const ss = pad(kst.getUTCSeconds());
    return singleDay ? `${hh}:${mi}:${ss}` : `${mm}/${dd} ${hh}:${mi}:${ss}`;
  }
  return `${mm}/${dd} ${hh}:00`;
}

const COMMON_TOOLTIP = {
  trigger: "axis",
  backgroundColor: "rgba(15, 23, 42, 0.94)",
  borderColor: "#334155",
  textStyle: { color: "#f1f5f9", fontSize: 12 },
  axisPointer: { type: "cross", label: { backgroundColor: "#1e293b" } },
};

const COMMON_DATA_ZOOM = [
  {
    type: "inside",
    zoomOnMouseWheel: true,
    moveOnMouseMove: true,
    moveOnMouseWheel: false,
    preventDefaultMouseMove: false,
  },
  {
    type: "slider",
    height: 22,
    bottom: 6,
    borderColor: "#334155",
    backgroundColor: "#0f172a",
    fillerColor: "rgba(56, 189, 248, 0.22)",
    handleStyle: { color: "#38bdf8", borderColor: "#38bdf8" },
    textStyle: { color: "#94a3b8", fontSize: 11 },
  },
];

export default function ChartsView({ readings, bucket, loading, scopeKey = "" }) {
  const [resetSignal, setResetSignal] = useState(0);

  const grouped = useMemo(() => {
    const timeKeySet = new Set();
    const sensorMeta = new Map();
    const bySensorTime = new Map();

    let hasSubHourly = false;
    const daySet = new Set();
    const yearSet = new Set();
    for (const r of readings) {
      const d = new Date(r.recorded_at || r.time_kst);
      if (Number.isNaN(d.getTime())) continue;
      const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
      yearSet.add(kst.getUTCFullYear());
      if (bucket !== "day") {
        if (kst.getUTCMinutes() !== 0 || kst.getUTCSeconds() !== 0) {
          hasSubHourly = true;
        }
        daySet.add(`${kst.getUTCFullYear()}-${kst.getUTCMonth()}-${kst.getUTCDate()}`);
      }
    }
    const years = Array.from(yearSet).sort((a, b) => a - b);
    const singleYear = years.length <= 1;
    const yearBadge =
      years.length === 0
        ? ""
        : years.length === 1
          ? `${years[0]}년`
          : `${years[0]}~${years[years.length - 1]}년`;
    const labelOpts = { hasSubHourly, singleDay: daySet.size <= 1 };

    for (const r of readings) {
      const rawTime = r.recorded_at || r.time_kst;
      const label = formatLabel(rawTime, bucket, labelOpts);
      timeKeySet.add(label);

      if (!sensorMeta.has(r.sensor_id)) {
        sensorMeta.set(r.sensor_id, r.sensor_name || r.sensor_id);
      }
      if (!bySensorTime.has(r.sensor_id)) {
        bySensorTime.set(r.sensor_id, new Map());
      }
      bySensorTime.get(r.sensor_id).set(label, r);
    }

    const labels = Array.from(timeKeySet);
    const sensors = Array.from(sensorMeta.entries()).map(([id, name], idx) => ({
      id,
      name,
      color: CITY_COLORS[id] || FALLBACK_COLORS[idx % FALLBACK_COLORS.length],
    }));

    function extractMetric(sensorId, field) {
      const map = bySensorTime.get(sensorId);
      return labels.map((lbl) => {
        const row = map?.get(lbl);
        return row ? row[field] : null;
      });
    }

    return { labels, sensors, extractMetric, singleYear, yearBadge };
  }, [readings, bucket]);

  const isMultiCity = grouped.sensors.length > 1;
  const bucketLabel = bucket === "day" ? "일별 평균" : "시간별 관측";
  const periodBadge = grouped.yearBadge ? `${grouped.yearBadge} · ${bucketLabel}` : bucketLabel;

  const xAxisConfig = useMemo(
    () => ({
      type: "category",
      data: grouped.labels,
      axisLabel: {
        color: "#94a3b8",
        fontSize: 11,
        formatter: (val) => {
          if (bucket !== "day" || !val || val.length < 10) return val;
          return grouped.singleYear
            ? val.slice(5).replace("-", "/")
            : val.slice(2).replaceAll("-", "/");
        },
      },
      axisLine: { lineStyle: { color: "#334155" } },
    }),
    [grouped.labels, grouped.singleYear, bucket]
  );

  // 단일 도시: 기온 + 상대습도 복합 차트
  const singleTempHumOption = useMemo(() => {
    if (isMultiCity || grouped.sensors.length === 0) return null;
    const city = grouped.sensors[0];
    const tempBounds = computeAxisBounds(
      grouped.sensors,
      grouped.extractMetric,
      "temperature_c",
      { step: 5, fallbackMin: -10, fallbackMax: 40 }
    );
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: { top: 0, textStyle: { color: "#cbd5e1" } },
      grid: { left: 14, right: 16, top: 40, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: [
        {
          type: "value",
          name: "기온 (°C)",
          min: tempBounds.min,
          max: tempBounds.max,
          nameTextStyle: { color: "#fb923c", fontSize: 11 },
          axisLabel: { color: "#94a3b8", formatter: "{value}°C" },
          splitLine: { lineStyle: { color: "#1e293b" } },
        },
        {
          type: "value",
          name: "습도 (%)",
          min: 0,
          max: 100,
          nameTextStyle: { color: "#38bdf8", fontSize: 11 },
          axisLabel: { color: "#94a3b8", formatter: "{value}%" },
          splitLine: { show: false },
        },
      ],
      dataZoom: COMMON_DATA_ZOOM,
      series: [
        {
          name: `${city.name} 기온 (°C)`,
          type: "line",
          yAxisIndex: 0,
          sampling: "lttb",
          data: grouped.extractMetric(city.id, "temperature_c"),
          showSymbol: false,
          smooth: true,
          emphasis: { focus: "series", lineStyle: { width: 3 } },
          lineStyle: { width: 2.2, color: "#fb923c" },
          itemStyle: { color: "#fb923c" },
          areaStyle: { color: "rgba(251, 146, 60, 0.14)" },
        },
        {
          name: `${city.name} 상대습도 (%)`,
          type: "line",
          yAxisIndex: 1,
          sampling: "lttb",
          data: grouped.extractMetric(city.id, "humidity_pct"),
          showSymbol: false,
          smooth: true,
          emphasis: { focus: "series", lineStyle: { width: 2.8 } },
          lineStyle: { width: 1.8, color: "#38bdf8" },
          itemStyle: { color: "#38bdf8" },
        },
      ],
    };
  }, [grouped, isMultiCity, xAxisConfig]);

  // 다중 도시: 기온 비교 차트
  const multiTempOption = useMemo(() => {
    if (!isMultiCity) return null;
    const tempBounds = computeAxisBounds(
      grouped.sensors,
      grouped.extractMetric,
      "temperature_c",
      { step: 5, fallbackMin: -10, fallbackMax: 40 }
    );
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: { top: 0, textStyle: { color: "#cbd5e1" } },
      grid: { left: 14, right: 18, top: 38, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: {
        type: "value",
        min: tempBounds.min,
        max: tempBounds.max,
        axisLabel: { color: "#94a3b8", formatter: "{value}°C" },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      dataZoom: COMMON_DATA_ZOOM,
      series: grouped.sensors.map((s) => ({
        name: s.name,
        type: "line",
        sampling: "lttb",
        showSymbol: false,
        smooth: true,
        emphasis: { focus: "series" },
        lineStyle: { width: 2.2, color: s.color },
        itemStyle: { color: s.color },
        data: grouped.extractMetric(s.id, "temperature_c"),
      })),
    };
  }, [grouped, isMultiCity, xAxisConfig]);

  // 다중 도시: 상대습도 비교 차트
  const multiHumOption = useMemo(() => {
    if (!isMultiCity) return null;
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: { top: 0, textStyle: { color: "#cbd5e1" } },
      grid: { left: 14, right: 18, top: 38, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        axisLabel: { color: "#94a3b8", formatter: "{value}%" },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      dataZoom: COMMON_DATA_ZOOM,
      series: grouped.sensors.map((s) => ({
        name: s.name,
        type: "line",
        sampling: "lttb",
        showSymbol: false,
        smooth: true,
        emphasis: { focus: "series" },
        lineStyle: { width: 2, color: s.color },
        itemStyle: { color: s.color },
        data: grouped.extractMetric(s.id, "humidity_pct"),
      })),
    };
  }, [grouped, isMultiCity, xAxisConfig]);

  const precipOption = useMemo(() => {
    const precipBounds = computeAxisBounds(
      grouped.sensors,
      grouped.extractMetric,
      "precipitation_mm",
      {
        minFloor: 0,
        step: (_, max) => (max <= 5 ? 1 : max <= 20 ? 5 : max <= 100 ? 10 : 20),
        fallbackMin: 0,
        fallbackMax: 5,
      }
    );
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: isMultiCity ? { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } } : undefined,
      grid: { left: 14, right: 16, top: isMultiCity ? 36 : 20, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: {
        type: "value",
        min: 0,
        max: precipBounds.max,
        minInterval: 1,
        axisLabel: { color: "#94a3b8", formatter: "{value} mm" },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      dataZoom: COMMON_DATA_ZOOM,
      series: grouped.sensors.map((s) => ({
        name: isMultiCity ? s.name : bucket === "day" ? "일 강수량 (mm)" : "시간당 강수량 (mm)",
        type: "bar",
        emphasis: { focus: "series" },
        itemStyle: { color: isMultiCity ? s.color : "#60a5fa", borderRadius: [2, 2, 0, 0] },
        data: grouped.extractMetric(s.id, "precipitation_mm"),
      })),
    };
  }, [grouped, isMultiCity, bucket, xAxisConfig]);

  const windOption = useMemo(() => {
    const windBounds = computeAxisBounds(
      grouped.sensors,
      grouped.extractMetric,
      "wind_speed_ms",
      {
        minFloor: 0,
        step: (_, max) => (max <= 15 ? 2 : 5),
        fallbackMin: 0,
        fallbackMax: 10,
      }
    );
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: isMultiCity ? { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } } : undefined,
      grid: { left: 14, right: 16, top: isMultiCity ? 36 : 20, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: {
        type: "value",
        min: 0,
        max: windBounds.max,
        axisLabel: { color: "#94a3b8", formatter: "{value} m/s" },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      dataZoom: COMMON_DATA_ZOOM,
      series: grouped.sensors.map((s, idx) => ({
        name: isMultiCity ? s.name : "풍속 (m/s)",
        type: "line",
        sampling: "lttb",
        showSymbol: false,
        smooth: true,
        emphasis: { focus: "series" },
        lineStyle: { width: 1.9, color: isMultiCity ? s.color : "#facc15" },
        itemStyle: { color: isMultiCity ? s.color : "#facc15" },
        data: grouped.extractMetric(s.id, "wind_speed_ms"),
        ...(idx === 0
          ? {
              markLine: {
                silent: true,
                symbol: "none",
                lineStyle: { color: "#ef4444", type: "dashed" },
                label: { color: "#fca5a5", formatter: "강풍 14 m/s" },
                data: [{ yAxis: 14 }],
              },
            }
          : {}),
      })),
    };
  }, [grouped, isMultiCity, xAxisConfig]);

  const pressureOption = useMemo(() => {
    const pressureBounds = computeAxisBounds(
      grouped.sensors,
      grouped.extractMetric,
      "pressure_hpa",
      { step: 5, fallbackMin: 990, fallbackMax: 1040 }
    );
    return {
      backgroundColor: "transparent",
      tooltip: COMMON_TOOLTIP,
      legend: isMultiCity ? { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } } : undefined,
      grid: { left: 14, right: 16, top: isMultiCity ? 36 : 20, bottom: 52, containLabel: true },
      xAxis: xAxisConfig,
      yAxis: {
        type: "value",
        min: pressureBounds.min,
        max: pressureBounds.max,
        axisLabel: { color: "#94a3b8", formatter: "{value} hPa" },
        splitLine: { lineStyle: { color: "#1e293b" } },
      },
      dataZoom: COMMON_DATA_ZOOM,
      series: grouped.sensors.map((s) => ({
        name: isMultiCity ? s.name : "지표 기압 (hPa)",
        type: "line",
        sampling: "lttb",
        showSymbol: false,
        smooth: true,
        emphasis: { focus: "series" },
        lineStyle: { width: 1.9, color: isMultiCity ? s.color : "#c084fc" },
        itemStyle: { color: isMultiCity ? s.color : "#c084fc" },
        data: grouped.extractMetric(s.id, "pressure_hpa"),
      })),
    };
  }, [grouped, isMultiCity, xAxisConfig]);

  if (loading) {
    return <div className="empty-box">차트 데이터를 불러오는 중입니다...</div>;
  }

  if (readings.length === 0) {
    return <div className="empty-box">선택한 기간/도시에 표시할 센서 데이터가 없습니다.</div>;
  }

  return (
    <div className="charts-stack">
      <div className="hint-bar">
        <span>
          마우스 휠 스크롤로 확대·축소, 드래그로 좌우 이동, 모바일은 두 손가락 핀치 줌이 가능합니다.
          (조회 건수: <strong>{readings.length.toLocaleString()}</strong>건)
        </span>
        <button className="btn-secondary" onClick={() => setResetSignal((n) => n + 1)}>
          <RotateCcw size={14} /> 줌 초기화
        </button>
      </div>

      {isMultiCity ? (
        <div className="charts-grid-2">
          <section className="panel-card">
            <div className="panel-header">
              <h3>도시별 기온 비교 (°C)</h3>
              <span className="badge">{periodBadge}</span>
            </div>
            <EChartBox option={multiTempOption} height={340} resetSignal={resetSignal} scopeKey={scopeKey} />
          </section>

          <section className="panel-card">
            <div className="panel-header">
              <h3>도시별 상대습도 비교 (%)</h3>
              <span className="badge">{periodBadge}</span>
            </div>
            <EChartBox option={multiHumOption} height={340} resetSignal={resetSignal} scopeKey={scopeKey} />
          </section>
        </div>
      ) : (
        <section className="panel-card">
          <div className="panel-header">
            <h3>{grouped.sensors[0]?.name} 기온 (°C) 및 상대습도 (%) 추이</h3>
            <span className="badge">{periodBadge}</span>
          </div>
          <EChartBox option={singleTempHumOption} height={360} resetSignal={resetSignal} scopeKey={scopeKey} />
        </section>
      )}

      <div className="charts-grid-3">
        <section className="panel-card">
          <div className="panel-header">
            <h3>{bucket === "day" ? "강수량 (일별 합계, mm)" : "강수량 (시간당, mm/h)"}</h3>
            {grouped.yearBadge && <span className="badge">{grouped.yearBadge}</span>}
          </div>
          <EChartBox option={precipOption} height={280} resetSignal={resetSignal} scopeKey={scopeKey} />
        </section>

        <section className="panel-card">
          <div className="panel-header">
            <h3>풍속 (m/s)</h3>
            {grouped.yearBadge && <span className="badge">{grouped.yearBadge}</span>}
          </div>
          <EChartBox option={windOption} height={280} resetSignal={resetSignal} scopeKey={scopeKey} />
        </section>

        <section className="panel-card">
          <div className="panel-header">
            <h3>지표 기압 (hPa)</h3>
            {grouped.yearBadge && <span className="badge">{grouped.yearBadge}</span>}
          </div>
          <EChartBox option={pressureOption} height={280} resetSignal={resetSignal} scopeKey={scopeKey} />
        </section>
      </div>
    </div>
  );
}
