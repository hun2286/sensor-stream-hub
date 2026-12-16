import React, { useEffect, useState } from "react";
import { ArrowDownUp, ChevronLeft, ChevronRight, Download } from "lucide-react";
import { api, formatKst } from "../api.js";

export default function TableView({ sensorId, from, to, refreshKey }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sort, setSort] = useState("desc");
  const [data, setData] = useState({ rows: [], total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setPage(1);
  }, [sensorId, from, to, pageSize, sort]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    api
      .readingsTable({ sensorId, from, to, page, pageSize, sort })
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
  }, [sensorId, from, to, page, pageSize, sort, refreshKey]);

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
    a.download = `jeonju_readings_page${page}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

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
            onClick={() => setSort((s) => (s === "desc" ? "asc" : "desc"))}
          >
            <ArrowDownUp size={14} /> {sort === "desc" ? "최신순" : "과거순"}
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

      {error && <div className="error-banner">{error}</div>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>측정 시각 (KST)</th>
              <th>관측 지점</th>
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
                  표시할 데이터가 없습니다.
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
