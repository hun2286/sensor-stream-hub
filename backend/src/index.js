import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import cors from "cors";
import dotenv from "dotenv";
import express from "express";
import ffmpegPath from "ffmpeg-static";
import multer from "multer";
import { pool } from "./db.js";
import {
  getWeatherSyncStatus,
  startWeatherAutoSync,
  syncRealtimeWeather,
} from "./weatherSync.js";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");
dotenv.config({ path: path.resolve(ROOT_DIR, ".env") });

const UPLOADS_DIR = path.resolve(__dirname, "..", "uploads");
const THUMBS_DIR = path.join(UPLOADS_DIR, "thumbs");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(THUMBS_DIR, { recursive: true });

const app = express();
const PORT = Number(process.env.API_PORT || 4000);

app.use(cors());
app.use(express.json({ limit: "10mb" }));

// 업로드된 이미지·비디오 정적 제공 (Express 기본 HTTP Range 스트리밍 지원)
app.use("/uploads", express.static(UPLOADS_DIR));

// Multer 파일 업로드 설정 (이미지/비디오, .ogv/.mov/.avi/.mkv 포함)
const ALLOWED_MIME_PREFIXES = ["image/", "video/"];
const VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".ogv", ".ogg", ".mov", ".avi", ".mkv", ".wmv", ".m4v"]);
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"]);

function isVideoFile(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  return file.mimetype.startsWith("video/") || VIDEO_EXTENSIONS.has(ext);
}

function isImageFile(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  return file.mimetype.startsWith("image/") || IMAGE_EXTENSIONS.has(ext);
}

async function transcodeToMp4(inputPath, outputPath) {
  if (!ffmpegPath) {
    throw new Error("ffmpeg 실행 파일을 찾을 수 없습니다.");
  }
  await execFileAsync(
    ffmpegPath,
    [
      "-y",
      "-i",
      inputPath,
      "-vf",
      "scale='min(1280,iw)':-2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      outputPath,
    ],
    { timeout: 120000 }
  );
}

async function probeVideoDuration(videoPath) {
  if (!ffmpegPath) return null;
  try {
    await execFileAsync(ffmpegPath, ["-i", videoPath], { timeout: 15000 });
    return null;
  } catch (err) {
    const stderr = String(err?.stderr || "");
    const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const total = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    return Number.isFinite(total) && total > 0 ? Math.max(1, Math.round(total)) : null;
  }
}

async function generateVideoThumbnail(videoPath, thumbPath, durationSec) {
  if (!ffmpegPath) return false;
  const seekSec =
    durationSec && durationSec >= 2
      ? "1"
      : durationSec && durationSec > 0
        ? (durationSec * 0.25).toFixed(2)
        : "0";

  const runCapture = async (ss) => {
    await execFileAsync(
      ffmpegPath,
      [
        "-y",
        "-ss",
        ss,
        "-i",
        videoPath,
        "-frames:v",
        "1",
        "-vf",
        "scale='min(640,iw)':-2",
        "-q:v",
        "4",
        thumbPath,
      ],
      { timeout: 30000 }
    );
    return fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0;
  };

  try {
    if (await runCapture(seekSec)) return true;
  } catch {
    // 첫 시도가 실패하면 0초 지점으로 폴백
  }
  if (seekSec !== "0") {
    try {
      return await runCapture("0");
    } catch {
      return false;
    }
  }
  return false;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".bin";
    const safeName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 100 * 1024 * 1024 }, // 최대 100MB
  fileFilter: (_req, file, cb) => {
    if (
      ALLOWED_MIME_PREFIXES.some((prefix) => file.mimetype.startsWith(prefix)) ||
      isVideoFile(file) ||
      isImageFile(file)
    ) {
      cb(null, true);
    } else {
      cb(new Error("이미지 또는 비디오 파일만 업로드할 수 있습니다."));
    }
  },
});

// 실시간 수신 시 자동 경보 판정 기준 (generate_alerts.py와 통일)
function evaluateAlertRules(r) {
  const alerts = [];
  const tag = r.source === "simulator" ? "[시뮬레이터] " : "";
  const cityLabel = r.sensor_name || r.sensor_id;
  if (typeof r.temperature_c === "number" && r.temperature_c >= 33.0) {
    const isCritical = r.temperature_c >= 35.0;
    alerts.push({
      metric: "heat_temp",
      value: r.temperature_c,
      threshold: isCritical ? 35.0 : 33.0,
      severity: isCritical ? "CRITICAL" : "WARNING",
      message: `${tag}${cityLabel} ${isCritical ? "폭염 경보" : "폭염 주의"} (기온 ${r.temperature_c}°C)`,
    });
  }
  if (typeof r.temperature_c === "number" && r.temperature_c <= -10.0) {
    const isCritical = r.temperature_c <= -12.0;
    alerts.push({
      metric: "cold_temp",
      value: r.temperature_c,
      threshold: isCritical ? -12.0 : -10.0,
      severity: isCritical ? "CRITICAL" : "WARNING",
      message: `${tag}${cityLabel} ${isCritical ? "한파 경보" : "한파 주의"} (기온 ${r.temperature_c}°C)`,
    });
  }
  if (typeof r.precipitation_mm === "number" && r.precipitation_mm >= 10.0) {
    const isCritical = r.precipitation_mm >= 15.0;
    alerts.push({
      metric: "precipitation_mm",
      value: r.precipitation_mm,
      threshold: isCritical ? 15.0 : 10.0,
      severity: isCritical ? "CRITICAL" : "WARNING",
      message: `${tag}${cityLabel} ${isCritical ? "호우 경보" : "호우 주의"} (강수량 ${r.precipitation_mm}mm/h)`,
    });
  }
  if (typeof r.wind_speed_ms === "number" && r.wind_speed_ms >= 10.0) {
    const isCritical = r.wind_speed_ms >= 14.0;
    alerts.push({
      metric: "wind_speed_ms",
      value: r.wind_speed_ms,
      threshold: isCritical ? 14.0 : 10.0,
      severity: isCritical ? "CRITICAL" : "WARNING",
      message: `${tag}${cityLabel} ${isCritical ? "강풍 경보" : "강풍 주의"} (풍속 ${r.wind_speed_ms}m/s)`,
    });
  }
  return alerts;
}

// 공통 기간/지점 WHERE 절 생성 헬퍼
function buildReadingFilters({ sensorId, from, to }) {
  const conditions = [];
  const params = [];

  if (sensorId && sensorId !== "ALL") {
    params.push(sensorId);
    conditions.push(`r.sensor_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`r.recorded_at >= $${params.length}::timestamptz`);
  }
  if (to) {
    params.push(to);
    conditions.push(`r.recorded_at <= $${params.length}::timestamptz`);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  return { whereSql, params };
}

// 1. 헬스 체크
app.get("/api/health", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         COUNT(*)::int AS total_readings,
         MIN(recorded_at) AS min_time,
         MAX(recorded_at) AS max_time
       FROM sensor_readings;`
    );
    res.json({ ok: true, db: "connected", stats: rows[0] });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 2. 관측 지점 목록 조회 (각 지점별 데이터 건수 포함)
app.get("/api/sensors", async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         s.sensor_id,
         s.name,
         s.district,
         s.latitude,
         s.longitude,
         s.elevation_m,
         s.status,
         COUNT(r.recorded_at)::int AS reading_count,
         MIN(r.recorded_at) AS first_recorded_at,
         MAX(r.recorded_at) AS last_recorded_at
       FROM sensors s
       LEFT JOIN sensor_readings r ON r.sensor_id = s.sensor_id
       GROUP BY s.sensor_id
       ORDER BY s.sensor_id;`
    );
    res.json({ sensors: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 3. 기간별 요약 KPI 조회
app.get("/api/summary", async (req, res) => {
  try {
    const { sensorId = "ALL", from, to } = req.query;
    const { whereSql, params } = buildReadingFilters({ sensorId, from, to });

    const { rows } = await pool.query(
      `WITH filtered AS (
         SELECT r.*
         FROM sensor_readings r
         ${whereSql}
       ),
       city_precip AS (
         SELECT sensor_id, COALESCE(SUM(precipitation_mm), 0) AS city_total
         FROM filtered
         GROUP BY sensor_id
       )
       SELECT
         COUNT(*)::int AS count,
         COUNT(DISTINCT sensor_id)::int AS city_count,
         ROUND(AVG(temperature_c)::numeric, 1)::float AS avg_temp,
         ROUND(MIN(temperature_c)::numeric, 1)::float AS min_temp,
         ROUND(MAX(temperature_c)::numeric, 1)::float AS max_temp,
         ROUND(AVG(humidity_pct)::numeric, 1)::float AS avg_humidity,
         ROUND(COALESCE((SELECT AVG(city_total) FROM city_precip), 0)::numeric, 1)::float AS total_precipitation,
         ROUND(COALESCE(MAX(wind_speed_ms), 0)::numeric, 1)::float AS max_wind,
         ROUND(AVG(pressure_hpa)::numeric, 1)::float AS avg_pressure
       FROM filtered;`,
      params
    );

    res.json({ summary: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 4. 차트용 시계열 데이터 조회 (시간별 또는 일별 집계)
app.get("/api/readings", async (req, res) => {
  try {
    const { sensorId = "ALL", from, to, bucket = "hour" } = req.query;
    const { whereSql, params } = buildReadingFilters({ sensorId, from, to });

    if (bucket === "day") {
      const { rows } = await pool.query(
        `SELECT
           time_bucket('1 day', r.recorded_at, 'Asia/Seoul') AS recorded_at,
           r.sensor_id,
           s.name AS sensor_name,
           ROUND(AVG(r.temperature_c)::numeric, 2)::float AS temperature_c,
           ROUND(AVG(r.humidity_pct)::numeric, 1)::float AS humidity_pct,
           ROUND(COALESCE(SUM(r.precipitation_mm), 0)::numeric, 2)::float AS precipitation_mm,
           ROUND(AVG(r.wind_speed_ms)::numeric, 2)::float AS wind_speed_ms,
           ROUND(AVG(r.pressure_hpa)::numeric, 1)::float AS pressure_hpa
         FROM sensor_readings r
         JOIN sensors s ON s.sensor_id = r.sensor_id
         ${whereSql}
         GROUP BY 1, r.sensor_id, s.name
         ORDER BY 1 ASC, r.sensor_id ASC;`,
        params
      );
      return res.json({ bucket: "day", count: rows.length, readings: rows });
    }

    const { rows } = await pool.query(
      `SELECT
         r.recorded_at,
         r.sensor_id,
         s.name AS sensor_name,
         r.temperature_c,
         r.humidity_pct,
         r.precipitation_mm,
         r.wind_speed_ms,
         r.pressure_hpa,
         r.source
       FROM sensor_readings r
       JOIN sensors s ON s.sensor_id = r.sensor_id
       ${whereSql}
       ORDER BY r.recorded_at ASC, r.sensor_id ASC
       LIMIT 80000;`,
      params
    );

    res.json({ bucket: "hour", count: rows.length, readings: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 5. 데이터 표(Table)용 페이지네이션 조회 (기본 오름차순 + 날짜/수치 구간 필터 지원)
const ALLOWED_RANGE_METRICS = new Set([
  "temperature_c",
  "humidity_pct",
  "precipitation_mm",
  "wind_speed_ms",
  "pressure_hpa",
]);

app.get("/api/readings/table", async (req, res) => {
  try {
    const {
      sensorId = "ALL",
      from,
      to,
      page = "1",
      pageSize = "25",
      sort = "asc",
      metric = "",
      minVal = "",
      maxVal = "",
    } = req.query;

    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const sizeNum = Math.min(200, Math.max(5, Number.parseInt(pageSize, 10) || 25));
    const offset = (pageNum - 1) * sizeNum;
    const orderDir = sort === "desc" ? "DESC" : "ASC";

    const conditions = [];
    const params = [];

    if (sensorId && sensorId !== "ALL") {
      params.push(sensorId);
      conditions.push(`r.sensor_id = $${params.length}`);
    }
    if (from) {
      params.push(from);
      conditions.push(`r.recorded_at >= $${params.length}::timestamptz`);
    }
    if (to) {
      params.push(to);
      conditions.push(`r.recorded_at <= $${params.length}::timestamptz`);
    }
    if (ALLOWED_RANGE_METRICS.has(metric)) {
      if (minVal !== "" && !Number.isNaN(Number(minVal))) {
        params.push(Number(minVal));
        conditions.push(`r.${metric} >= $${params.length}`);
      }
      if (maxVal !== "" && !Number.isNaN(Number(maxVal))) {
        params.push(Number(maxVal));
        conditions.push(`r.${metric} <= $${params.length}`);
      }
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM sensor_readings r ${whereSql};`,
      params
    );
    const total = countResult.rows[0].total;

    const dataParams = [...params, sizeNum, offset];
    const { rows } = await pool.query(
      `SELECT
         r.recorded_at,
         r.sensor_id,
         s.name AS sensor_name,
         r.temperature_c,
         r.humidity_pct,
         r.precipitation_mm,
         r.wind_speed_ms,
         r.pressure_hpa,
         r.source
       FROM sensor_readings r
       JOIN sensors s ON s.sensor_id = r.sensor_id
       ${whereSql}
       ORDER BY r.recorded_at ${orderDir}, r.sensor_id ASC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length};`,
      dataParams
    );

    res.json({
      page: pageNum,
      pageSize: sizeNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / sizeNum)),
      rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 6. 실시간 센서 데이터 수신 (simulate_realtime.py --mode api 연동)
app.post("/api/readings", async (req, res) => {
  const payload = Array.isArray(req.body?.readings)
    ? req.body.readings
    : req.body?.sensor_id
      ? [req.body]
      : [];

  if (payload.length === 0) {
    return res.status(400).json({ error: "readings 배열 또는 센서 데이터 객체가 필요합니다." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let insertedAlerts = 0;

    for (const r of payload) {
      const recordedAt = r.recorded_at || new Date().toISOString();
      await client.query(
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
           source           = EXCLUDED.source;`,
        [
          recordedAt,
          r.sensor_id,
          r.temperature_c ?? null,
          r.humidity_pct ?? null,
          r.precipitation_mm ?? null,
          r.wind_speed_ms ?? null,
          r.pressure_hpa ?? null,
          r.source || "realtime_api",
        ]
      );

      for (const alert of evaluateAlertRules(r)) {
        await client.query(
          `INSERT INTO alert_events (
             sensor_id, metric, measured_value, threshold_value,
             severity, message, triggered_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7);`,
          [r.sensor_id, alert.metric, alert.value, alert.threshold, alert.severity, alert.message, recordedAt]
        );
        insertedAlerts += 1;
      }
    }

    await client.query("COMMIT");
    res.status(201).json({ ok: true, count: payload.length, alertsCreated: insertedAlerts });
  } catch (err) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// 7. 현장 이미지·비디오 목록 조회 (페이지네이션 + 도시/유형/기간/제목 검색 지원)
app.get("/api/media", async (req, res) => {
  try {
    const {
      sensorId = "ALL",
      type = "ALL",
      from = "",
      to = "",
      q = "",
      sort = "desc",
      page = "1",
      pageSize = "12",
    } = req.query;

    const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
    const sizeNum = Math.min(60, Math.max(4, Number.parseInt(pageSize, 10) || 12));
    const offset = (pageNum - 1) * sizeNum;
    const orderDir = sort === "asc" ? "ASC" : "DESC";

    const conditions = [];
    const params = [];

    if (sensorId && sensorId !== "ALL") {
      params.push(sensorId);
      conditions.push(`m.sensor_id = $${params.length}`);
    }
    if (type && type !== "ALL") {
      params.push(type);
      conditions.push(`m.media_type = $${params.length}`);
    }
    if (from) {
      params.push(from);
      conditions.push(`m.captured_at >= $${params.length}::timestamptz`);
    }
    if (to) {
      params.push(to);
      conditions.push(`m.captured_at <= $${params.length}::timestamptz`);
    }
    if (q && String(q).trim()) {
      params.push(`%${String(q).trim()}%`);
      conditions.push(`m.title ILIKE $${params.length}`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM media_assets m ${whereSql};`,
      params
    );
    const total = countResult.rows[0].total;

    const dataParams = [...params, sizeNum, offset];
    const { rows } = await pool.query(
      `SELECT
         m.id,
         m.sensor_id,
         s.name AS sensor_name,
         m.media_type,
         m.title,
         m.file_url,
         m.thumbnail_url,
         m.captured_at,
         m.file_size_bytes,
         m.metadata
       FROM media_assets m
       JOIN sensors s ON s.sensor_id = m.sensor_id
       ${whereSql}
       ORDER BY m.captured_at ${orderDir}, m.id ${orderDir}
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length};`,
      dataParams
    );

    res.json({
      page: pageNum,
      pageSize: sizeNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / sizeNum)),
      media: rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 8. 현장 이미지·비디오 파일 업로드 (비표준 영상 자동 H.264 MP4 변환)
app.post("/api/media", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "업로드할 이미지 또는 비디오 파일이 필요합니다." });
    }

    // Multer는 기본 latin1으로 originalname을 디코딩하므로 한글 파일명 깨짐 방지
    const decodedOriginalName = Buffer.from(req.file.originalname, "latin1").toString("utf8");
    const sensorId = req.body.sensor_id || "KR-JEONJU-01";
    const title = (req.body.title || decodedOriginalName).trim();
    const mediaType = isVideoFile(req.file) ? "video" : "image";

    let finalFilename = req.file.filename;
    let finalSize = req.file.size;
    let finalMime = req.file.mimetype;
    let converted = false;

    const ext = path.extname(req.file.filename).toLowerCase();
    // .mp4가 아닌 영상(.ogv, .mov, .avi, .mkv, .webm 등)은 모든 브라우저/모바일 호환 MP4로 자동 변환
    if (mediaType === "video" && ext !== ".mp4") {
      const inputPath = path.join(UPLOADS_DIR, req.file.filename);
      const mp4Name = `${path.parse(req.file.filename).name}.mp4`;
      const outputPath = path.join(UPLOADS_DIR, mp4Name);

      try {
        await transcodeToMp4(inputPath, outputPath);
        if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
        finalFilename = mp4Name;
        finalSize = fs.statSync(outputPath).size;
        finalMime = "video/mp4";
        converted = true;
      } catch (convErr) {
        if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
        throw new Error(`영상 MP4 자동 변환 실패: ${convErr.message}`);
      }
    }

    let thumbnailUrl = null;
    let durationSec = null;

    if (mediaType === "video") {
      const finalVideoPath = path.join(UPLOADS_DIR, finalFilename);
      durationSec = await probeVideoDuration(finalVideoPath);
      const thumbName = `${path.parse(finalFilename).name}.jpg`;
      const thumbPath = path.join(THUMBS_DIR, thumbName);
      const ok = await generateVideoThumbnail(finalVideoPath, thumbPath, durationSec);
      if (ok) {
        thumbnailUrl = `/uploads/thumbs/${thumbName}`;
      }
    }

    const fileUrl = `/uploads/${finalFilename}`;
    const metadata = {
      originalName: decodedOriginalName,
      mimeType: finalMime,
      ...(converted ? { autoConvertedFrom: ext.replace(".", "") } : {}),
      ...(durationSec ? { durationSec } : {}),
    };

    const { rows } = await pool.query(
      `INSERT INTO media_assets (
         sensor_id, media_type, title, file_url, thumbnail_url, file_size_bytes, metadata
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *;`,
      [sensorId, mediaType, title, fileUrl, thumbnailUrl, finalSize, JSON.stringify(metadata)]
    );

    res.status(201).json({ ok: true, converted, item: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 9. 현장 미디어 삭제
app.delete("/api/media/:id", async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "올바른 미디어 ID가 아닙니다." });
    }

    const { rows } = await pool.query(
      `DELETE FROM media_assets WHERE id = $1 RETURNING file_url, thumbnail_url;`,
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "해당 미디어를 찾을 수 없습니다." });
    }

    const fileUrl = rows[0].file_url || "";
    if (fileUrl.startsWith("/uploads/")) {
      const targetPath = path.join(UPLOADS_DIR, path.basename(fileUrl));
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    }

    const thumbnailUrl = rows[0].thumbnail_url || "";
    if (thumbnailUrl.startsWith("/uploads/thumbs/")) {
      const thumbPath = path.join(THUMBS_DIR, path.basename(thumbnailUrl));
      if (fs.existsSync(thumbPath)) {
        fs.unlinkSync(thumbPath);
      }
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 10. 경보 이력 조회, 미확인 요약 및 확인 처리 (기본 오름차순)
function buildAlertFilters({ sensorId = "ALL", from, to, severity = "ALL", metric = "ALL" }, alias = "a") {
  const col = (name) => (alias ? `${alias}.${name}` : name);
  const conditions = [];
  const params = [];

  if (sensorId && sensorId !== "ALL") {
    params.push(sensorId);
    conditions.push(`${col("sensor_id")} = $${params.length}`);
  }
  if (from) {
    params.push(from);
    conditions.push(`${col("triggered_at")} >= $${params.length}::timestamptz`);
  }
  if (to) {
    params.push(to);
    conditions.push(`${col("triggered_at")} <= $${params.length}::timestamptz`);
  }
  if (severity && severity !== "ALL") {
    params.push(severity);
    conditions.push(`${col("severity")} = $${params.length}`);
  }
  if (metric && metric !== "ALL") {
    params.push(metric);
    conditions.push(`${col("metric")} = $${params.length}`);
  }

  return { conditions, params };
}

app.get("/api/alerts/summary", async (req, res) => {
  try {
    const { sensorId = "ALL", from, to } = req.query;
    const { conditions, params } = buildAlertFilters({ sensorId, from, to }, "a");
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE a.acknowledged = FALSE)::int AS unacknowledged,
         COUNT(*) FILTER (WHERE a.acknowledged = FALSE AND a.severity = 'CRITICAL')::int AS critical_unacknowledged
       FROM alert_events a
       ${whereSql};`,
      params
    );

    res.json({
      total: rows[0]?.total ?? 0,
      unacknowledged: rows[0]?.unacknowledged ?? 0,
      criticalUnacknowledged: rows[0]?.critical_unacknowledged ?? 0,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/alerts", async (req, res) => {
  try {
    const {
      sensorId = "ALL",
      from,
      to,
      severity = "ALL",
      metric = "ALL",
      sort = "asc",
    } = req.query;
    const orderDir = sort === "desc" ? "DESC" : "ASC";
    const { conditions, params } = buildAlertFilters({ sensorId, from, to, severity, metric }, "a");
    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const { rows } = await pool.query(
      `SELECT
         a.id,
         a.sensor_id,
         s.name AS sensor_name,
         a.metric,
         a.measured_value,
         a.threshold_value,
         a.severity,
         a.message,
         a.triggered_at,
         a.acknowledged
       FROM alert_events a
       JOIN sensors s ON s.sensor_id = a.sensor_id
       ${whereSql}
       ORDER BY a.triggered_at ${orderDir}, a.sensor_id ASC
       LIMIT 1000;`,
      params
    );

    res.json({ alerts: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/alerts/ack-all", async (req, res) => {
  try {
    const {
      sensorId = "ALL",
      from,
      to,
      severity = "ALL",
      metric = "ALL",
    } = req.body || {};
    const { conditions, params } = buildAlertFilters({ sensorId, from, to, severity, metric }, "");
    conditions.push("acknowledged = FALSE");
    const whereSql = `WHERE ${conditions.join(" AND ")}`;

    const result = await pool.query(
      `UPDATE alert_events SET acknowledged = TRUE ${whereSql};`,
      params
    );

    res.json({ ok: true, updatedCount: result.rowCount || 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch("/api/alerts/:id/ack", async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "올바른 경보 ID가 아닙니다." });
    }
    const { rows } = await pool.query(
      `UPDATE alert_events SET acknowledged = TRUE WHERE id = $1 RETURNING *;`,
      [id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: "해당 경보를 찾을 수 없습니다." });
    }
    res.json({ ok: true, alert: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 11. Open-Meteo 실시간 기상 수동 동기화 및 상태 조회
app.get("/api/weather/sync/status", async (_req, res) => {
  res.json(await getWeatherSyncStatus(pool));
});

app.post("/api/weather/sync", async (_req, res) => {
  const maxBackfillDays = Math.min(
    30,
    Math.max(1, Number.parseInt(process.env.AUTO_WEATHER_MAX_BACKFILL_DAYS || "7", 10) || 7)
  );
  const result = await syncRealtimeWeather({
    pool,
    evaluateAlertRules,
    maxBackfillDays,
    reason: "manual",
  });
  res.status(result.ok === false ? 502 : 200).json(result);
});

// 에러 핸들러 (Multer 용량/파일유형 오류 등)
app.use((err, _req, res, _next) => {
  res.status(400).json({ error: err.message || "요청 처리 중 오류가 발생했습니다." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`[DB-Graph Backend] Express API 서버 실행 중: http://localhost:${PORT}`);
  startWeatherAutoSync({ pool, evaluateAlertRules });
});
