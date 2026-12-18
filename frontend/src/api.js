async function requestJson(url, options = {}) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `요청 실패 (HTTP ${res.status})`);
  }
  return data;
}

function toQuery(params) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null && val !== "") {
      sp.set(key, String(val));
    }
  });
  const str = sp.toString();
  return str ? `?${str}` : "";
}

export const api = {
  health: () => requestJson("/api/health"),
  sensors: () => requestJson("/api/sensors"),
  summary: (params) => requestJson(`/api/summary${toQuery(params)}`),
  readings: (params) => requestJson(`/api/readings${toQuery(params)}`),
  readingsTable: (params) => requestJson(`/api/readings/table${toQuery(params)}`),
  mediaList: (params) => requestJson(`/api/media${toQuery(params)}`),
  uploadMedia: (formData) =>
    requestJson("/api/media", {
      method: "POST",
      body: formData,
    }),
  deleteMedia: (id) =>
    requestJson(`/api/media/${id}`, {
      method: "DELETE",
    }),
  alerts: (params) => requestJson(`/api/alerts${toQuery(params)}`),
  alertsSummary: (params) => requestJson(`/api/alerts/summary${toQuery(params)}`),
  ackAlert: (id) =>
    requestJson(`/api/alerts/${id}/ack`, {
      method: "PATCH",
    }),
  ackAllAlerts: (body) =>
    requestJson("/api/alerts/ack-all", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    }),
  syncWeather: () =>
    requestJson("/api/weather/sync", {
      method: "POST",
    }),
  weatherSyncStatus: () => requestJson("/api/weather/sync/status"),
};

export function formatKst(isoString, includeTime = true) {
  if (!isoString) return "-";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return String(isoString);
  const hasSeconds = d.getUTCSeconds() !== 0;
  const opts = includeTime
    ? {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        ...(hasSeconds ? { second: "2-digit" } : {}),
        hour12: false,
      }
    : {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      };
  return new Intl.DateTimeFormat("ko-KR", opts).format(d);
}

export function getTodayKstDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return parts; // "YYYY-MM-DD"
}
