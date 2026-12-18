import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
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

const START_YEAR = 2025;

function buildYearPresets(year, todayKst) {
  const currentYear = Number(todayKst.slice(0, 4));
  const clampEnd = (d) => (year === currentYear && d > todayKst ? todayKst : d);
  const yearEnd = clampEnd(`${year}-12-31`);

  return [
    {
      label: `${year}년 전체`,
      from: `${year}-01-01`,
      to: yearEnd,
      disabled: `${year}-01-01` > todayKst,
    },
    {
      label: "1분기 (1~3월)",
      from: `${year}-01-01`,
      to: clampEnd(`${year}-03-31`),
      disabled: `${year}-01-01` > todayKst,
    },
    {
      label: "2분기 (4~6월)",
      from: `${year}-04-01`,
      to: clampEnd(`${year}-06-30`),
      disabled: `${year}-04-01` > todayKst,
    },
    {
      label: "3분기 (7~9월)",
      from: `${year}-07-01`,
      to: clampEnd(`${year}-09-30`),
      disabled: `${year}-07-01` > todayKst,
    },
    {
      label: "4분기 (10~12월)",
      from: `${year}-10-01`,
      to: yearEnd,
      disabled: `${year}-10-01` > todayKst,
    },
  ];
}

const VALID_TABS = new Set(["charts", "table", "media", "alerts"]);

function getKstHourKey(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())} ${pad(kst.getUTCHours())}`;
}

function getCurrentKstHourInfo(nowDate) {
  const kst = new Date(nowDate.getTime() + 9 * 60 * 60 * 1000);
  const currentHour = kst.getUTCHours();
  const nextHour = (currentHour + 1) % 24;
  return {
    hourKey: getKstHourKey(nowDate),
    currentHour,
    nextHour,
  };
}

function getInitialTab() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("tab");
  if (fromUrl && VALID_TABS.has(fromUrl)) return fromUrl;
  const fromStorage = window.localStorage.getItem("dbgraph_active_tab");
  if (fromStorage && VALID_TABS.has(fromStorage)) return fromStorage;
  return "charts";
}

export default function App() {
  const todayKst = getTodayKstDate();
  const currentYear = Number(todayKst.slice(0, 4));
  const availableYears = [];
  for (let y = START_YEAR; y <= currentYear; y += 1) {
    availableYears.push(y);
  }

  const [activeTab, setActiveTab] = useState(getInitialTab);
  const [sensors, setSensors] = useState([]);
  const [sensorId, setSensorId] = useState("ALL");
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [fromDate, setFromDate] = useState(`${currentYear}-01-01`);
  const [toDate, setToDate] = useState(todayKst);
  const [bucket, setBucket] = useState("day");

  useEffect(() => {
    window.localStorage.setItem("dbgraph_active_tab", activeTab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", activeTab);
    window.history.replaceState(null, "", url.toString());
  }, [activeTab]);

  const [summary, setSummary] = useState(null);
  const [readings, setReadings] = useState([]);
  const [alertSummary, setAlertSummary] = useState({
    total: 0,
    unacknowledged: 0,
    criticalUnacknowledged: 0,
  });
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [latestWeatherAt, setLatestWeatherAt] = useState(null);
  const [nowForHourCheck, setNowForHourCheck] = useState(() => new Date());
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(null);

  const fromIso = fromDate ? `${fromDate}T00:00:00+09:00` : "";
  const toIso = toDate ? `${toDate}T23:59:59+09:00` : "";
  const isTodayLive = fromDate === todayKst && toDate === todayKst;
  const chartScopeKey = `${sensorId}|${fromDate}|${toDate}|${bucket}`;
  const yearPresets = buildYearPresets(selectedYear, todayKst);

  const { hourKey: currentKstHourKey, currentHour: currentKstHour, nextHour: nextKstHour } =
    getCurrentKstHourInfo(nowForHourCheck);
  const latestWeatherHourKey = latestWeatherAt ? getKstHourKey(latestWeatherAt) : "";
  const isCurrentHourSynced =
    Boolean(latestWeatherHourKey) && latestWeatherHourKey >= currentKstHourKey;

  // 다음 정시(00분 02초)가 지나면 날씨 수집 버튼을 자동으로 다시 활성화
  useEffect(() => {
    const now = new Date();
    const nextHour = new Date(now);
    nextHour.setHours(nextHour.getHours() + 1, 0, 2, 0);
    const waitMs = Math.max(1000, nextHour.getTime() - now.getTime());
    const id = window.setTimeout(() => setNowForHourCheck(new Date()), waitMs);
    return () => window.clearTimeout(id);
  }, [nowForHourCheck]);

  function handleSelectYear(year) {
    setSelectedYear(year);
    setFromDate(`${year}-01-01`);
    setToDate(year === currentYear ? todayKst : `${year}-12-31`);
    setBucket("day");
  }

  const loadSensors = useCallback(() => {
    api
      .sensors()
      .then((res) => setSensors(res.sensors || []))
      .catch((err) => setError(`백엔드 서버 연결 실패: ${err.message}`));
  }, []);

  const loadAlertSummary = useCallback(() => {
    api
      .alertsSummary({ sensorId, from: fromIso, to: toIso })
      .then((res) =>
        setAlertSummary({
          total: res.total ?? 0,
          unacknowledged: res.unacknowledged ?? 0,
          criticalUnacknowledged: res.criticalUnacknowledged ?? 0,
        })
      )
      .catch(() => {});
  }, [sensorId, fromIso, toIso]);

  useEffect(() => {
    loadSensors();
    api
      .weatherSyncStatus()
      .then((res) => {
        if (res?.latestWeatherAt) setLatestWeatherAt(res.latestWeatherAt);
      })
      .catch(() => {});
  }, [loadSensors, refreshKey]);

  const loadDashboardData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [sumRes, readRes, alertRes] = await Promise.all([
        api.summary({ sensorId, from: fromIso, to: toIso }),
        api.readings({ sensorId, from: fromIso, to: toIso, bucket }),
        api.alertsSummary({ sensorId, from: fromIso, to: toIso }),
      ]);
      setSummary(sumRes.summary || null);
      setReadings(readRes.readings || []);
      setAlertSummary({
        total: alertRes.total ?? 0,
        unacknowledged: alertRes.unacknowledged ?? 0,
        criticalUnacknowledged: alertRes.criticalUnacknowledged ?? 0,
      });
      setLastUpdated(new Date());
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

  async function handleSyncWeather() {
    if (syncing || isCurrentHourSynced) return;
    setSyncing(true);
    setError("");
    setSyncMessage("");
    try {
      const res = await api.syncWeather();
      if (res.skipped) {
        setSyncMessage("이미 최신 날씨 수집이 진행 중입니다.");
      } else {
        const inserted = res.insertedCount ?? 0;
        const updated = res.updatedCount ?? 0;
        const alerts = res.alertsCreated ?? 0;
        if (res.latestWeatherAt) {
          setLatestWeatherAt(res.latestWeatherAt);
        }
        setNowForHourCheck(new Date());
        setSyncMessage(
          `최신 날씨 수집 완료 (신규 ${inserted.toLocaleString()}건 · 최신화 ${updated.toLocaleString()}건${alerts > 0 ? ` · 신규 경보 ${alerts}건` : ""})`
        );
        setRefreshKey((k) => k + 1);
      }
      window.setTimeout(() => setSyncMessage(""), 5000);
    } catch (err) {
      setError(`날씨 수집 실패: ${err.message}`);
    } finally {
      setSyncing(false);
    }
  }

  function formatTimeOnly(date) {
    if (!date) return "";
    return new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(date);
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
              onChange={(e) => {
                const val = e.target.value;
                setFromDate(val);
                const yr = Number(val.slice(0, 4));
                if (yr >= START_YEAR && yr <= currentYear) {
                  setSelectedYear(yr);
                }
              }}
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

          <button
            className="btn-secondary btn-sync"
            onClick={handleSyncWeather}
            disabled={syncing || isCurrentHourSynced}
            title={
              isCurrentHourSynced
                ? `현재 정시(${currentKstHour}시) 기상 데이터가 이미 최신 상태입니다. ${nextKstHour}시 이후 다시 수집할 수 있습니다.`
                : "Open-Meteo에서 최신 정시 기상 데이터를 즉시 수집합니다"
            }
          >
            {syncing ? (
              <>
                <CloudDownload size={14} className="spin" /> 수집 중...
              </>
            ) : isCurrentHourSynced ? (
              <>
                <CheckCircle2 size={14} /> 최신 완료 ({nextKstHour}시 갱신)
              </>
            ) : (
              <>
                <CloudDownload size={14} /> 날씨 수집
              </>
            )}
          </button>

          <button className="btn-secondary" onClick={handleRefresh} disabled={loading}>
            <RefreshCw size={14} className={loading ? "spin" : ""} /> 새로고침
          </button>
        </div>
      </header>

      <div className="preset-row">
        <div className="year-tabs" role="tablist" aria-label="조회 연도 선택">
          {availableYears.map((yr) => (
            <button
              key={yr}
              role="tab"
              aria-selected={selectedYear === yr}
              className={selectedYear === yr ? "year-tab-btn active" : "year-tab-btn"}
              onClick={() => handleSelectYear(yr)}
            >
              {yr}년
            </button>
          ))}
        </div>

        <span className="preset-divider" aria-hidden="true" />

        {yearPresets.map((p) => (
          <button
            key={p.label}
            disabled={p.disabled}
            className={
              !isTodayLive && fromDate === p.from && toDate === p.to
                ? "preset-btn active"
                : "preset-btn"
            }
            onClick={() => {
              setFromDate(p.from);
              setToDate(p.to);
              setBucket("day");
            }}
          >
            {p.label}
          </button>
        ))}

        <button
          className={
            isTodayLive ? "preset-btn live-preset-btn active" : "preset-btn live-preset-btn"
          }
          onClick={() => {
            setSelectedYear(currentYear);
            setFromDate(todayKst);
            setToDate(todayKst);
            setBucket("hour");
          }}
        >
          <span className={isTodayLive ? "live-dot pulsing" : "live-dot"} />
          실시간 (오늘)
        </button>

        {lastUpdated && (
          <span className="last-updated muted">
            최근 갱신 {formatTimeOnly(lastUpdated)}
          </span>
        )}
      </div>

      {syncMessage && <div className="sync-banner">{syncMessage}</div>}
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
          className={
            activeTab === "alerts" ? "tab-btn tab-btn-alerts active" : "tab-btn tab-btn-alerts"
          }
          onClick={() => setActiveTab("alerts")}
        >
          <AlertTriangle size={16} /> 경보 로그
          {alertSummary.unacknowledged > 0 && (
            <span
              className={
                alertSummary.criticalUnacknowledged > 0
                  ? "tab-badge critical"
                  : "tab-badge warning"
              }
              title={`미확인 경보 ${alertSummary.unacknowledged}건`}
            >
              {alertSummary.unacknowledged > 999 ? "999+" : alertSummary.unacknowledged}
            </span>
          )}
        </button>
        <button
          className={activeTab === "media" ? "tab-btn active" : "tab-btn"}
          onClick={() => setActiveTab("media")}
        >
          <ImageIcon size={16} /> 현장 사진·비디오
        </button>
      </nav>

      <main className="main-content">
        {activeTab === "charts" && (
          <ChartsView
            readings={readings}
            bucket={bucket}
            loading={loading}
            scopeKey={chartScopeKey}
          />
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
        {activeTab === "alerts" && (
          <AlertsView
            sensors={sensors}
            sensorId={sensorId}
            from={fromIso}
            to={toIso}
            refreshKey={refreshKey}
            onAlertsChanged={loadAlertSummary}
          />
        )}
        {activeTab === "media" && (
          <MediaView
            sensors={sensors}
            sensorId={sensorId}
            globalFromDate={fromDate}
            globalToDate={toDate}
            refreshKey={refreshKey}
          />
        )}
      </main>
    </div>
  );
}
