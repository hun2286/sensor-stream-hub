const FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast";
const WEATHER_FIELDS = [
  "temperature_2m",
  "relative_humidity_2m",
  "precipitation",
  "wind_speed_10m",
  "surface_pressure",
];

let isSyncing = false;
let lastStatus = {
  enabled: true,
  running: false,
  lastRunAt: null,
  lastSuccessAt: null,
  latestWeatherAt: null,
  insertedCount: 0,
  updatedCount: 0,
  upsertedCount: 0,
  alertsCreated: 0,
  pastDays: 0,
  lastError: null,
};

function toKstIso(tsStr) {
  if (!tsStr) return null;
  if (tsStr.length === 16) return `${tsStr}:00+09:00`;
  if (tsStr.includes("+") || tsStr.endsWith("Z")) return tsStr;
  return `${tsStr}+09:00`;
}

function getMsUntilNextHourlyTick() {
  const now = new Date();
  // 매 정시 + 2분(예: 15:02, 16:02...)에 Open-Meteo 반영 여유를 두고 실행
  const next = new Date(now);
  next.setMinutes(2, 0, 0);
  if (next.getTime() <= now.getTime() + 5000) {
    next.setHours(next.getHours() + 1);
  }
  return next.getTime() - now.getTime();
}

async function fetchCityHourly(sensor, pastDays) {
  const params = new URLSearchParams({
    latitude: String(sensor.latitude),
    longitude: String(sensor.longitude),
    current: "temperature_2m",
    hourly: WEATHER_FIELDS.join(","),
    wind_speed_unit: "ms",
    timezone: "Asia/Seoul",
    past_days: String(pastDays),
    forecast_days: "1",
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000);
  try {
    const resp = await fetch(`${FORECAST_API_URL}?${params.toString()}`, {
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Open-Meteo HTTP ${resp.status}`);
    }
    const data = await resp.json();
    const currentTime = data?.current?.time;
    if (!currentTime) return [];

    const hourly = data?.hourly || {};
    const times = hourly.time || [];
    const temps = hourly.temperature_2m || [];
    const hums = hourly.relative_humidity_2m || [];
    const precips = hourly.precipitation || [];
    const winds = hourly.wind_speed_10m || [];
    const pressures = hourly.surface_pressure || [];

    const rows = [];
    for (let i = 0; i < times.length; i += 1) {
      const t = times[i];
      if (!t || t > currentTime) continue;
      rows.push({
        recorded_at: toKstIso(t),
        sensor_id: sensor.sensor_id,
        sensor_name: sensor.name,
        temperature_c: temps[i] ?? null,
        humidity_pct: hums[i] ?? null,
        precipitation_mm: precips[i] ?? 0,
        wind_speed_ms: winds[i] ?? null,
        pressure_hpa: pressures[i] ?? null,
        source: "open_meteo_realtime",
      });
    }
    return rows;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getWeatherSyncStatus(pool) {
  let latestWeatherAt = lastStatus.latestWeatherAt;
  if (pool) {
    try {
      const { rows } = await pool.query(
        `SELECT MAX(recorded_at) AS latest_ts
         FROM sensor_readings
         WHERE source IN ('open_meteo_api', 'open_meteo_realtime');`
      );
      if (rows[0]?.latest_ts) {
        latestWeatherAt = new Date(rows[0].latest_ts).toISOString();
      }
    } catch {
      // DB 조회 실패 시 캐시된 값 유지
    }
  }
  return { ...lastStatus, latestWeatherAt, running: isSyncing };
}

export async function syncRealtimeWeather({
  pool,
  evaluateAlertRules,
  maxBackfillDays = 7,
  reason = "auto",
}) {
  if (isSyncing) {
    return { skipped: true, reason: "already_running", status: getWeatherSyncStatus() };
  }

  isSyncing = true;
  const runAt = new Date().toISOString();
  lastStatus = { ...lastStatus, running: true, lastRunAt: runAt, lastError: null };

  try {
    const { rows: sensors } = await pool.query(
      `SELECT sensor_id, name, latitude, longitude
       FROM sensors
       WHERE status = 'ACTIVE' AND latitude IS NOT NULL AND longitude IS NOT NULL
       ORDER BY sensor_id ASC;`
    );
    if (sensors.length === 0) {
      lastStatus = { ...lastStatus, running: false, lastSuccessAt: new Date().toISOString() };
      return { ok: true, upsertedCount: 0, alertsCreated: 0, pastDays: 0 };
    }

    // 마지막 실제 기상 적재 시각 기준으로 필요한 past_days만 계산 (상한: maxBackfillDays)
    const { rows: lastRows } = await pool.query(
      `SELECT MAX(recorded_at) AS last_ts
       FROM sensor_readings
       WHERE source IN ('open_meteo_api', 'open_meteo_realtime');`
    );
    const lastTs = lastRows[0]?.last_ts ? new Date(lastRows[0].last_ts) : null;

    let pastDays = 0;
    if (lastTs && !Number.isNaN(lastTs.getTime())) {
      const diffHours = (Date.now() - lastTs.getTime()) / (1000 * 60 * 60);
      if (diffHours > 12) {
        pastDays = Math.min(maxBackfillDays, Math.max(1, Math.ceil(diffHours / 24)));
      }
    }

    const allRows = [];
    for (const s of sensors) {
      const cityRows = await fetchCityHourly(s, pastDays);
      allRows.push(...cityRows);
    }

    const client = await pool.connect();
    let insertedCount = 0;
    let updatedCount = 0;
    let alertsCreated = 0;
    let latestWeatherMs = 0;

    try {
      await client.query("BEGIN");
      for (const r of allRows) {
        const tsMs = new Date(r.recorded_at).getTime();
        if (Number.isFinite(tsMs) && tsMs > latestWeatherMs) {
          latestWeatherMs = tsMs;
        }

        // 기존 open_meteo_api 아카이브 행은 보존하고, 새 시각이거나 realtime 행만 UPSERT
        const res = await client.query(
          `INSERT INTO sensor_readings (
             recorded_at, sensor_id, temperature_c, humidity_pct,
             precipitation_mm, wind_speed_ms, pressure_hpa, source
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (recorded_at, sensor_id) DO UPDATE SET
             temperature_c    = EXCLUDED.temperature_c,
             humidity_pct     = EXCLUDED.humidity_pct,
             precipitation_mm = EXCLUDED.precipitation_mm,
             wind_speed_ms    = EXCLUDED.wind_speed_ms,
             pressure_hpa     = EXCLUDED.pressure_hpa,
             source           = EXCLUDED.source
           WHERE sensor_readings.source <> 'open_meteo_api'
           RETURNING (xmax = 0) AS inserted;`,
          [
            r.recorded_at,
            r.sensor_id,
            r.temperature_c,
            r.humidity_pct,
            r.precipitation_mm,
            r.wind_speed_ms,
            r.pressure_hpa,
            r.source,
          ]
        );
        if (res.rows.length > 0) {
          if (res.rows[0].inserted) insertedCount += 1;
          else updatedCount += 1;
        }

        for (const alert of evaluateAlertRules(r)) {
          const alertRes = await client.query(
            `INSERT INTO alert_events (
               sensor_id, metric, measured_value, threshold_value,
               severity, message, triggered_at
             )
             SELECT $1, $2, $3, $4, $5, $6, $7::timestamptz
             WHERE NOT EXISTS (
               SELECT 1 FROM alert_events
               WHERE sensor_id = $1
                 AND metric = $2
                 AND (triggered_at AT TIME ZONE 'Asia/Seoul')::date = ($7::timestamptz AT TIME ZONE 'Asia/Seoul')::date
             );`,
            [
              r.sensor_id,
              alert.metric,
              alert.value,
              alert.threshold,
              alert.severity,
              alert.message,
              r.recorded_at,
            ]
          );
          alertsCreated += alertRes.rowCount || 0;
        }
      }
      await client.query("COMMIT");
    } catch (dbErr) {
      await client.query("ROLLBACK");
      throw dbErr;
    } finally {
      client.release();
    }

    const upsertedCount = insertedCount + updatedCount;
    const latestWeatherAt =
      latestWeatherMs > 0 ? new Date(latestWeatherMs).toISOString() : lastStatus.latestWeatherAt;

    lastStatus = {
      ...lastStatus,
      running: false,
      lastSuccessAt: new Date().toISOString(),
      latestWeatherAt,
      insertedCount,
      updatedCount,
      upsertedCount,
      alertsCreated,
      pastDays,
      lastError: null,
    };

    console.log(
      `[WeatherSync:${reason}] Open-Meteo 동기화 완료 (past_days=${pastDays}, 신규=${insertedCount}건, 최신화=${updatedCount}건, 신규 경보=${alertsCreated}건)`
    );
    return {
      ok: true,
      insertedCount,
      updatedCount,
      upsertedCount,
      alertsCreated,
      pastDays,
      latestWeatherAt,
    };
  } catch (err) {
    lastStatus = {
      ...lastStatus,
      running: false,
      lastError: err.message,
    };
    console.warn(`[WeatherSync:${reason}] 동기화 실패 (서버 동작에는 영향 없음): ${err.message}`);
    return { ok: false, error: err.message };
  } finally {
    isSyncing = false;
  }
}

export function startWeatherAutoSync({ pool, evaluateAlertRules }) {
  const enabled = String(process.env.AUTO_WEATHER_SYNC ?? "true").toLowerCase() !== "false";
  const maxBackfillDays = Math.min(
    30,
    Math.max(1, Number.parseInt(process.env.AUTO_WEATHER_MAX_BACKFILL_DAYS || "7", 10) || 7)
  );
  lastStatus = { ...lastStatus, enabled };

  if (!enabled) {
    console.log("[WeatherSync] AUTO_WEATHER_SYNC=false 설정으로 자동 수집 비활성화");
    return;
  }

  // 1) 서버 시작 1.5초 후 비동기로 밀린 시간 자동 보충 실행
  setTimeout(() => {
    syncRealtimeWeather({ pool, evaluateAlertRules, maxBackfillDays, reason: "startup" });
  }, 1500);

  // 2) 이후 매 정시 + 2분(HH:02)마다 자동 수집 반복
  const scheduleNext = () => {
    const waitMs = getMsUntilNextHourlyTick();
    setTimeout(async () => {
      await syncRealtimeWeather({ pool, evaluateAlertRules, maxBackfillDays, reason: "hourly" });
      scheduleNext();
    }, waitMs);
  };
  scheduleNext();
}
