import React, { useEffect, useRef, useState } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Download, RotateCcw, Search } from "lucide-react";
import { api, formatKst, getTodayKstDate } from "../api.js";

function isoToLocalInput(iso) {
  if (!iso) return "";
  return String(iso).slice(0, 16);
}

function localInputToKstIso(val, isEnd = false) {
  if (!val) return "";
  return `${val}:${isEnd ? "59" : "00"}+09:00`;
}

export default function TableView({ sensors = [], sensorId, from, to, refreshKey }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState("asc");

  // 구간 조회 입력 상태 (관측 도시 + 일시 구간 + 수치 구간)
  const [draftSensorId, setDraftSensorId] = useState(sensorId);
  const [draftFrom, setDraftFrom] = useState(isoToLocalInput(from));
  const [draftTo, setDraftTo] = useState(isoToLocalInput(to));
  const [draftMetric, setDraftMetric] = useState("");
  const [draftMin, setDraftMin] = useState("");
  const [draftMax, setDraftMax] = useState("");

  // 실제 적용된 조건
  const [applied, setApplied] = useState({
    sensorId,
    from,
    to,
    metric: "",
    minVal: "",
    maxVal: "",
  });

  const [data, setData] = useState({ rows: [], total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const prevGlobalRef = useRef({ sensorId, from, to });

  // 상단 글로벌 도시/기간이 바뀌면 표 필터도 동기화 (실제 변경 시에만 갱신)
  useEffect(() => {
    const prev = prevGlobalRef.current;
    if (prev.sensorId === sensorId && prev.from === from && prev.to === to) {
      return;
    }
    prevGlobalRef.current = { sensorId, from, to };
    setDraftSensorId(sensorId);
    setDraftFrom(isoToLocalInput(from));
    setDraftTo(isoToLocalInput(to));
    setApplied((curr) => ({ ...curr, sensorId, from, to }));
    setPage(1);
  }, [sensorId, from, to]);

  useEffect(() => {
    setPage(1);
  }, [pageSize, sort]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    api
      .readingsTable({
        sensorId: applied.sensorId,
        from: applied.from,
        to: applied.to,
        metric: applied.metric,
        minVal: applied.minVal,
        maxVal: applied.maxVal,
        page,
        pageSize,
        sort,
      })
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applied, page, pageSize, sort, refreshKey]);

  function handleApplyFilter(e) {
    e.preventDefault();
    setPage(1);
    setApplied({
      sensorId: draftSensorId,
      from: localInputToKstIso(draftFrom, false),
      to: localInputToKstIso(draftTo, true),
      metric: draftMetric,
      minVal: draftMin,
      maxVal: draftMax,
    });
  }

  function handleResetFilter() {
    setDraftSensorId(sensorId);
    setDraftFrom(isoToLocalInput(from));
    setDraftTo(isoToLocalInput(to));
    setDraftMetric("");
    setDraftMin("");
    setDraftMax("");
    setPage(1);
    setApplied({ sensorId, from, to, metric: "", minVal: "", maxVal: "" });
  }

  function handleExportCsv() {
    if (!data.rows.length) return;
    const headers = [
      "측정시각(KST)",
      "센서ID",
      "지점명",
      "기온(°C)",
      "상대습도(%)",
      "강수량(mm)",
      "풍속(m/s)",
      "기압(hPa)",
      "출처",
    ];
    const lines = [
      headers.join(","),
      ...data.rows.map((r) =>
        [
          `"${formatKst(r.recorded_at)}"`,
          r.sensor_id,
          `"${r.sensor_name}"`,
          r.temperature_c ?? "",
          r.humidity_pct ?? "",
          r.precipitation_mm ?? "",
          r.wind_speed_ms ?? "",
          r.pressure_hpa ?? "",
          r.source ?? "",
        ].join(",")
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `korea_weather_page${page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const maxDateTime = `${getTodayKstDate()}T23:59`;

  return (
    <section className="panel-card">
      <div className="table-toolbar">
        <div>
          <h3>센서 측정 데이터 표</h3>
          <span className="muted">
            총 <strong>{data.total.toLocaleString()}</strong>건 (페이지 {page} / {data.totalPages})
          </span>
        </div>

        <div className="toolbar-actions">
          <button
            className="btn-secondary"
            onClick={() => setSort((s) => (s === "asc" ? "desc" : "asc"))}
          >
            <ArrowDownUp size={14} /> {sort === "asc" ? "오름차순 (과거→최신)" : "내림차순 (최신→과거)"}
          </button>

          <select
            className="select-input"
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
          >
            <option value={25}>25행씩 보기</option>
            <option value={50}>50행씩 보기</option>
            <option value={100}>100행씩 보기</option>
          </select>

          <button className="btn-secondary" onClick={handleExportCsv} disabled={!data.rows.length}>
            <Download size={14} /> 현재 페이지 CSV
          </button>
        </div>
      </div>

      <form className="range-filter-bar" onSubmit={handleApplyFilter}>
        <div className="range-group">
          <label className="range-label">관측 도시</label>
          <select
            className="select-input"
            value={draftSensorId}
            onChange={(e) => setDraftSensorId(e.target.value)}
            aria-label="표 관측 도시 선택"
          >
            <option value="ALL">전체 도시</option>
            {sensors.map((s) => (
              <option key={s.sensor_id} value={s.sensor_id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="range-group">
          <label className="range-label">일시 구간</label>
          <input
            type="datetime-local"
            className="date-input"
            min="2025-01-01T00:00"
            max={draftTo || maxDateTime}
            value={draftFrom}
            onChange={(e) => setDraftFrom(e.target.value)}
            aria-label="시작 일시"
          />
          <span className="muted">~</span>
          <input
            type="datetime-local"
            className="date-input"
            min={draftFrom || "2025-01-01T00:00"}
            max={maxDateTime}
            value={draftTo}
            onChange={(e) => setDraftTo(e.target.value)}
            aria-label="종료 일시"
          />
        </div>

        <div className="range-group">
          <label className="range-label">수치 구간</label>
          <select
            className="select-input"
            value={draftMetric}
            onChange={(e) => {
              setDraftMetric(e.target.value);
              if (!e.target.value) {
                setDraftMin("");
                setDraftMax("");
              }
            }}
          >
            <option value="">항목 선택 안 함</option>
            <option value="temperature_c">기온 (°C)</option>
            <option value="humidity_pct">상대습도 (%)</option>
            <option value="precipitation_mm">강수량 (mm)</option>
            <option value="wind_speed_ms">풍속 (m/s)</option>
            <option value="pressure_hpa">기압 (hPa)</option>
          </select>

          <input
            type="number"
            step="0.1"
            className="num-input"
            placeholder="최소값"
            value={draftMin}
            disabled={!draftMetric}
            onChange={(e) => setDraftMin(e.target.value)}
          />
          <span className="muted">~</span>
          <input
            type="number"
            step="0.1"
            className="num-input"
            placeholder="최대값"
            value={draftMax}
            disabled={!draftMetric}
            onChange={(e) => setDraftMax(e.target.value)}
          />
        </div>

        <div className="range-actions">
          <button type="submit" className="btn-primary">
            <Search size={14} /> 구간 조회
          </button>
          <button type="button" className="btn-secondary" onClick={handleResetFilter}>
            <RotateCcw size={14} /> 초기화
          </button>
        </div>
      </form>

      {error && <div className="error-banner">{error}</div>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>측정 시각 (KST)</th>
              <th>관측 도시</th>
              <th className="num">기온 (°C)</th>
              <th className="num">습도 (%)</th>
              <th className="num">강수량 (mm)</th>
              <th className="num">풍속 (m/s)</th>
              <th className="num">기압 (hPa)</th>
              <th>출처</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} className="table-empty">
                  데이터를 불러오는 중...
                </td>
              </tr>
            ) : data.rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="table-empty">
                  조건에 맞는 데이터가 없습니다.
                </td>
              </tr>
            ) : (
              data.rows.map((r) => (
                <tr key={`${r.sensor_id}-${r.recorded_at}`}>
                  <td>{formatKst(r.recorded_at)}</td>
                  <td>{r.sensor_name}</td>
                  <td className="num temp">{r.temperature_c != null ? `${r.temperature_c}°C` : "-"}</td>
                  <td className="num hum">{r.humidity_pct != null ? `${r.humidity_pct}%` : "-"}</td>
                  <td className="num">{r.precipitation_mm != null ? r.precipitation_mm : "-"}</td>
                  <td className="num wind">{r.wind_speed_ms != null ? r.wind_speed_ms : "-"}</td>
                  <td className="num">{r.pressure_hpa != null ? r.pressure_hpa : "-"}</td>
                  <td className="muted">{r.source}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="pagination">
        <button
          className="btn-secondary"
          disabled={page <= 1 || loading}
          onClick={() => setPage((p) => Math.max(1, p - 1))}
        >
          <ChevronLeft size={15} /> 이전
        </button>
        <span className="muted">
          {page} / {data.totalPages} 페이지
        </span>
        <button
          className="btn-secondary"
          disabled={page >= data.totalPages || loading}
          onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
        >
          다음 <ChevronRight size={15} />
        </button>
      </div>
    </section>
  );
}
