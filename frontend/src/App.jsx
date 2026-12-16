import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CloudRain,
  Droplets,
  Gauge,
  Image as ImageIcon,
  LineChart,
  RefreshCw,
  Table2,
  Thermometer,
  Wind,
} from "lucide-react";
import { api, getTodayKstDate } from "./api.js";
import ChartsView from "./components/ChartsView.jsx";
import TableView from "./components/TableView.jsx";
import MediaView from "./components/MediaView.jsx";
import AlertsView from "./components/AlertsView.jsx";

const DATE_PRESETS = [
  { label: "2025년 전체 (1년)", from: "2025-01-01", to: "2025-12-31" },
  { label: "상반기 (1~6월)", from: "2025-01-01", to: "2025-06-30" },
  { label: "하반기 (7~12월)", from: "2025-07-01", to: "2025-12-31" },
  { label: "여름 (6~8월)", from: "2025-06-01", to: "2025-08-31" },
  { label: "겨울 (11~12월)", from: "2025-11-01", to: "2025-12-31" },
];

const VALID_TABS = new Set(["charts", "table", "media", "alerts"]);

function getInitialTab() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("tab");
  if (fromUrl && VALID_TABS.has(fromUrl)) return fromUrl;
  const fromStorage = window.localStorage.getItem("dbgraph_active_tab");
  if (fromStorage && VALID_TABS.has(fromStorage)) return fromStorage;
  return "charts";
}

export default function App() {
  const [activeTab, setActiveTab] = useState(getInitialTab);
  const [sensors, setSensors] = useState([]);
  const [sensorId, setSensorId] = useState("ALL");
  const [fromDate, setFromDate] = useState("2025-01-01");
  const [toDate, setToDate] = useState("2025-12-31");
  const [bucket, setBucket] = useState("day");

  useEffect(() => {
    window.localStorage.setItem("dbgraph_active_tab", activeTab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", activeTab);
    window.history.replaceState(null, "", url.toString());
  }, [activeTab]);

  const [summary, setSummary] = useState(null);
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const todayKst = getTodayKstDate();
  const fromIso = fromDate ? `${fromDate}T00:00:00+09:00` : "";
  const toIso = toDate ? `${toDate}T23:59:59+09:00` : "";

  useEffect(() => {
    api
      .sensors()
      .then((res) => setSensors(res.sensors || []))
      .catch((err) => setError(`백엔드 서버 연결 실패: ${err.message}`));
  }, [refreshKey]);

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sumRes, readRes] = await Promise.all([
        api.summary({ sensorId, from: fromIso, to: toIso }),
        api.readings({ sensorId, from: fromIso, to: toIso, bucket }),
      ]);
      setSummary(sumRes.summary || null);
      setReadings(readRes.readings || []);
    } catch (err) {
      setError(`데이터 조회 실패: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [sensorId, fromIso, toIso, bucket]);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData, refreshKey]);

  function handleRefresh() {
    setRefreshKey((k) => k + 1);
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <Activity size={22} className="brand-icon" />
          <div>
            <h1>기후·센서 관제 대시보드 (서울 · 전주 · 광주)</h1>
          </div>
        </div>

        <div className="controls">
          <select
            className="select-input"
            value={sensorId}
            onChange={(e) => setSensorId(e.target.value)}
            aria-label="관측 지점 선택"
          >
            <option value="ALL">관측 지점: 전체</option>
            {sensors.map((s) => (
              <option key={s.sensor_id} value={s.sensor_id}>
                {s.name} ({s.reading_count.toLocaleString()}건)
              </option>
            ))}
          </select>

          <div className="date-range">
            <input
              type="date"
              className="date-input"
              min="2025-01-01"
              max={toDate || todayKst}
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              aria-label="시작 날짜"
            />
            <span className="muted">~</span>
            <input
              type="date"
              className="date-input"
              min={fromDate || "2025-01-01"}
              max={todayKst}
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              aria-label="종료 날짜"
            />
          </div>

          <div className="segmented">
            <button
              className={bucket === "hour" ? "seg-btn active" : "seg-btn"}
              onClick={() => setBucket("hour")}
            >
              시간별
            </button>
            <button
              className={bucket === "day" ? "seg-btn active" : "seg-btn"}
              onClick={() => setBucket("day")}
            >
              일별 평균
            </button>
          </div>

          <button className="btn-secondary" onClick={handleRefresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? "spin" : ""} /> 새로고침
          </button>
        </div>
      </header>

      <div className="preset-row">
        {DATE_PRESETS.map((p) => (
          <button
            key={p.label}
            className={
              fromDate === p.from && toDate === p.to ? "preset-btn active" : "preset-btn"
            }
            onClick={() => {
              setFromDate(p.from);
              setToDate(p.to);
            }}
          >
            {p.label}
          </button>
        ))}
      </div>

      {error && <div className="error-banner">{error}</div>}

      <section className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <Thermometer size={16} className="c-sky" /> 평균 기온
          </div>
          <div className="kpi-value c-sky">
            {summary?.avg_temp != null ? `${summary.avg_temp} °C` : "-"}
          </div>
          <div className="kpi-sub">
            최저 {summary?.min_temp ?? "-"}°C · 최고 {summary?.max_temp ?? "-"}°C
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <Droplets size={16} className="c-emerald" /> 평균 상대습도
          </div>
          <div className="kpi-value c-emerald">
            {summary?.avg_humidity != null ? `${summary.avg_humidity} %` : "-"}
          </div>
          <div className="kpi-sub">조회 건수 {(summary?.count ?? 0).toLocaleString()}건</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <CloudRain size={16} className="c-blue" />{" "}
            {summary?.city_count > 1 ? "도시 평균 누적 강수량" : "기간 누적 강수량"}
          </div>
          <div className="kpi-value c-blue">
            {summary?.total_precipitation != null ? `${summary.total_precipitation} mm` : "-"}
          </div>
          <div className="kpi-sub">
            {summary?.city_count > 1 ? `${summary.city_count}개 도시 평균` : "선택 구간 합계"}
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <Wind size={16} className="c-yellow" /> 최대 풍속
          </div>
          <div className="kpi-value c-yellow">
            {summary?.max_wind != null ? `${summary.max_wind} m/s` : "-"}
          </div>
          <div className="kpi-sub">초속(m/s) 표준 환산</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label">
            <Gauge size={16} className="c-purple" /> 평균 기압
          </div>
          <div className="kpi-value c-purple">
            {summary?.avg_pressure != null ? `${summary.avg_pressure} hPa` : "-"}
          </div>
          <div className="kpi-sub">지표 기압 평균</div>
        </div>
      </section>

      <nav className="tab-nav" aria-label="화면 전환">
        <button
          className={activeTab === "charts" ? "tab-btn active" : "tab-btn"}
          onClick={() => setActiveTab("charts")}
        >
          <LineChart size={16} /> 그래프 (차트)
        </button>
        <button
          className={activeTab === "table" ? "tab-btn active" : "tab-btn"}
          onClick={() => setActiveTab("table")}
        >
          <Table2 size={16} /> 데이터 표
        </button>
        <button
          className={activeTab === "media" ? "tab-btn active" : "tab-btn"}
          onClick={() => setActiveTab("media")}
        >
          <ImageIcon size={16} /> 현장 사진·비디오
        </button>
        <button
          className={activeTab === "alerts" ? "tab-btn active" : "tab-btn"}
          onClick={() => setActiveTab("alerts")}
        >
          <AlertTriangle size={16} /> 경보 로그
        </button>
      </nav>

      <main className="main-content">
        {activeTab === "charts" && (
          <ChartsView readings={readings} bucket={bucket} loading={loading} />
        )}
        {activeTab === "table" && (
          <TableView
            sensors={sensors}
            sensorId={sensorId}
            from={fromIso}
            to={toIso}
            refreshKey={refreshKey}
          />
        )}
        {activeTab === "media" && (
          <MediaView sensors={sensors} sensorId={sensorId} refreshKey={refreshKey} />
        )}
        {activeTab === "alerts" && (
          <AlertsView
            sensors={sensors}
            sensorId={sensorId}
            from={fromIso}
            to={toIso}
            refreshKey={refreshKey}
          />
        )}
      </main>
    </div>
  );
}
