import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowDownUp, CheckCheck, CheckCircle2, RotateCcw, Search } from "lucide-react";
import { api, formatKst, getTodayKstDate } from "../api.js";

const METRIC_LABELS = {
  heat_temp: { label: "폭염 (기온)", unit: "°C" },
  cold_temp: { label: "한파 (기온)", unit: "°C" },
  temperature_c: { label: "기온", unit: "°C" },
  humidity_pct: { label: "습도", unit: "%" },
  precipitation_mm: { label: "호우 (강수량)", unit: "mm/h" },
  wind_speed_ms: { label: "강풍 (풍속)", unit: "m/s" },
};

function isoToLocalInput(iso) {
  if (!iso) return "";
  return String(iso).slice(0, 16);
}

function localInputToKstIso(val, isEnd = false) {
  if (!val) return "";
  return `${val}:${isEnd ? "59" : "00"}+09:00`;
}

export default function AlertsView({
  sensors = [],
  sensorId,
  from,
  to,
  refreshKey,
  onAlertsChanged,
}) {
  const [alerts, setAlerts] = useState([]);
  const [sort, setSort] = useState("asc");
  const [bulkAcking, setBulkAcking] = useState(false);

  // 필터 입력 상태 (관측 도시 + 일시 구간 + 유형 + 등급)
  const [draftSensorId, setDraftSensorId] = useState(sensorId);
  const [draftFrom, setDraftFrom] = useState(isoToLocalInput(from));
  const [draftTo, setDraftTo] = useState(isoToLocalInput(to));
  const [draftMetric, setDraftMetric] = useState("ALL");
  const [draftSeverity, setDraftSeverity] = useState("ALL");

  const [applied, setApplied] = useState({
    sensorId,
    from,
    to,
    metric: "ALL",
    severity: "ALL",
  });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const prevGlobalRef = useRef({ sensorId, from, to });

  // 상단 글로벌 도시/기간 변경 시 동기화 (실제 변경 시에만 갱신)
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
  }, [sensorId, from, to]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    api
      .alerts({
        sensorId: applied.sensorId,
        from: applied.from,
        to: applied.to,
        severity: applied.severity,
        metric: applied.metric,
        sort,
      })
      .then((res) => {
        if (active) setAlerts(res.alerts || []);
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
  }, [applied, sort, refreshKey]);

  function handleApplyFilter(e) {
    e.preventDefault();
    setApplied({
      sensorId: draftSensorId,
      from: localInputToKstIso(draftFrom, false),
      to: localInputToKstIso(draftTo, true),
      metric: draftMetric,
      severity: draftSeverity,
    });
  }

  function handleResetFilter() {
    setDraftSensorId(sensorId);
    setDraftFrom(isoToLocalInput(from));
    setDraftTo(isoToLocalInput(to));
    setDraftMetric("ALL");
    setDraftSeverity("ALL");
    setApplied({ sensorId, from, to, metric: "ALL", severity: "ALL" });
  }

  async function handleAck(id) {
    try {
      await api.ackAlert(id);
      setAlerts((prev) =>
        prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a))
      );
      onAlertsChanged?.();
    } catch (err) {
      setError(err.message);
    }
  }

  const unackCount = alerts.filter((a) => !a.acknowledged).length;

  async function handleAckAll() {
    if (unackCount === 0) return;
    if (!window.confirm(`현재 조회 조건의 미확인 경보 ${unackCount}건을 모두 확인 처리하시겠습니까?`)) {
      return;
    }
    setBulkAcking(true);
    setError("");
    try {
      await api.ackAllAlerts({
        sensorId: applied.sensorId,
        from: applied.from,
        to: applied.to,
        severity: applied.severity,
        metric: applied.metric,
      });
      setAlerts((prev) => prev.map((a) => ({ ...a, acknowledged: true })));
      onAlertsChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkAcking(false);
    }
  }

  const maxDateTime = `${getTodayKstDate()}T23:59`;

  return (
    <section className="panel-card">
      <div className="table-toolbar">
        <div>
          <h3>이상기상 경보 로그 ({alerts.length}건)</h3>
          <span className="muted">
            폭염 ≥ 33°C · 한파 ≤ -10°C · 호우 ≥ 10mm/h · 강풍 ≥ 10m/s (일별 피크 및 실시간 감지)
          </span>
        </div>

        <div className="toolbar-actions">
          <button
            className="btn-secondary btn-ack-all"
            onClick={handleAckAll}
            disabled={unackCount === 0 || bulkAcking}
          >
            <CheckCheck size={14} />{" "}
            {bulkAcking ? "처리 중..." : `선택 조건 일괄 확인 (${unackCount}건)`}
          </button>

          <button
            className="btn-secondary"
            onClick={() => setSort((s) => (s === "asc" ? "desc" : "asc"))}
          >
            <ArrowDownUp size={14} /> {sort === "asc" ? "오름차순 (과거→최신)" : "내림차순 (최신→과거)"}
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
            aria-label="경보 관측 도시 선택"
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
            aria-label="경보 시작 일시"
          />
          <span className="muted">~</span>
          <input
            type="datetime-local"
            className="date-input"
            min={draftFrom || "2025-01-01T00:00"}
            max={maxDateTime}
            value={draftTo}
            onChange={(e) => setDraftTo(e.target.value)}
            aria-label="경보 종료 일시"
          />
        </div>

        <div className="range-group">
          <label className="range-label">유형 · 등급</label>
          <select
            className="select-input"
            value={draftMetric}
            onChange={(e) => setDraftMetric(e.target.value)}
          >
            <option value="ALL">유형: 전체</option>
            <option value="heat_temp">폭염 (≥33°C)</option>
            <option value="cold_temp">한파 (≤-10°C)</option>
            <option value="precipitation_mm">호우 (≥10mm/h)</option>
            <option value="wind_speed_ms">강풍 (≥10m/s)</option>
          </select>

          <select
            className="select-input"
            value={draftSeverity}
            onChange={(e) => setDraftSeverity(e.target.value)}
          >
            <option value="ALL">등급: 전체</option>
            <option value="CRITICAL">경보 (CRITICAL)</option>
            <option value="WARNING">주의 (WARNING)</option>
          </select>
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

      {loading ? (
        <div className="empty-box">경보 이력을 불러오는 중...</div>
      ) : alerts.length === 0 ? (
        <div className="empty-box">선택한 기간·조건에 해당하는 이상기상 경보가 없습니다.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>발생 시각 (KST)</th>
                <th>등급</th>
                <th>관측 도시</th>
                <th>유형</th>
                <th className="num">측정값</th>
                <th className="num">기준값</th>
                <th>상세 내용</th>
                <th>확인</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((a) => {
                const info = METRIC_LABELS[a.metric] || { label: a.metric, unit: "" };
                return (
                  <tr key={a.id}>
                    <td>{formatKst(a.triggered_at)}</td>
                    <td>
                      <span className={`sev-badge ${a.severity.toLowerCase()}`}>
                        <AlertTriangle size={12} /> {a.severity === "CRITICAL" ? "경보" : "주의"}
                      </span>
                    </td>
                    <td>{a.sensor_name}</td>
                    <td>{info.label}</td>
                    <td className="num">
                      {a.measured_value} {info.unit}
                    </td>
                    <td className="num muted">
                      {a.threshold_value} {info.unit}
                    </td>
                    <td>{a.message}</td>
                    <td>
                      {a.acknowledged ? (
                        <span className="ack-done">
                          <CheckCircle2 size={14} /> 확인됨
                        </span>
                      ) : (
                        <button className="btn-secondary" onClick={() => handleAck(a.id)}>
                          확인 처리
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
