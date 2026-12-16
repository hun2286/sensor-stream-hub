import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { api, formatKst } from "../api.js";

export default function AlertsView({ sensorId, refreshKey }) {
  const [alerts, setAlerts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadAlerts() {
    setLoading(true);
    setError("");
    try {
      const res = await api.alerts({ sensorId });
      setAlerts(res.alerts || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAlerts();
  }, [sensorId, refreshKey]);

  async function handleAck(id) {
    try {
      await api.ackAlert(id);
      setAlerts((prev) =>
        prev.map((a) => (a.id === id ? { ...a, acknowledged: true } : a))
      );
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="panel-card">
      <div className="panel-header">
        <h3>이상치 경보 로그 (alert_events)</h3>
        <span className="muted">고온 ≥ 33°C · 고습 ≥ 88% · 강풍 ≥ 14 m/s</span>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {loading ? (
        <div className="empty-box">경보 이력을 불러오는 중...</div>
      ) : alerts.length === 0 ? (
        <div className="empty-box">
          <p>아직 기록된 이상치 경보가 없습니다.</p>
          <p className="muted">
            터미널에서 실시간 시뮬레이터를 실행하면 경보가 자동으로 쌓입니다:
            <br />
            <code>
              uv run --project data-pipeline python data-pipeline\simulate_realtime.py --mode api
            </code>
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>발생 시각 (KST)</th>
                <th>등급</th>
                <th>관측 지점</th>
                <th>항목</th>
                <th className="num">측정값</th>
                <th className="num">기준값</th>
                <th>내용</th>
                <th>상태</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id}>
                  <td>{formatKst(a.triggered_at)}</td>
                  <td>
                    <span className={`sev-badge ${a.severity.toLowerCase()}`}>
                      <AlertTriangle size={12} /> {a.severity}
                    </span>
                  </td>
                  <td>{a.sensor_name}</td>
                  <td>{a.metric}</td>
                  <td className="num">{a.measured_value}</td>
                  <td className="num muted">{a.threshold_value}</td>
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
