-- ============================================================================
-- 전주 기후·센서 & 미디어 관제 DB 초기 스키마 (PostgreSQL 16 + TimescaleDB)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- 1. 센서/관측 지점 메타데이터 테이블
CREATE TABLE IF NOT EXISTS sensors (
    sensor_id    VARCHAR(50) PRIMARY KEY,
    name         VARCHAR(100) NOT NULL,
    district     VARCHAR(50) NOT NULL,
    latitude     DOUBLE PRECISION NOT NULL,
    longitude    DOUBLE PRECISION NOT NULL,
    elevation_m  DOUBLE PRECISION,
    timezone     VARCHAR(50) NOT NULL DEFAULT 'Asia/Seoul',
    description  TEXT,
    status       VARCHAR(20) NOT NULL DEFAULT 'ACTIVE'
                 CHECK (status IN ('ACTIVE', 'INACTIVE', 'MAINTENANCE')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 시계열 센서 측정 데이터 테이블 (TimescaleDB Hypertable)
CREATE TABLE IF NOT EXISTS sensor_readings (
    recorded_at       TIMESTAMPTZ NOT NULL,
    sensor_id         VARCHAR(50) NOT NULL REFERENCES sensors(sensor_id) ON DELETE CASCADE,
    temperature_c     DOUBLE PRECISION,       -- 기온 (°C)
    humidity_pct      DOUBLE PRECISION,       -- 상대습도 (%)
    precipitation_mm  DOUBLE PRECISION,       -- 강수량 (mm)
    wind_speed_ms     DOUBLE PRECISION,       -- 풍속 (m/s)
    pressure_hpa      DOUBLE PRECISION,       -- 지표 기압 (hPa)
    source            VARCHAR(30) NOT NULL DEFAULT 'excel_import',
    PRIMARY KEY (recorded_at, sensor_id)
);

-- recorded_at 기준으로 시계열 파티셔닝(Hypertable) 활성화
SELECT create_hypertable(
    'sensor_readings',
    'recorded_at',
    if_not_exists => TRUE
);

-- 특정 센서의 최신 구간 조회를 빠르게 하기 위한 복합 인덱스
CREATE INDEX IF NOT EXISTS idx_sensor_readings_sensor_time
    ON sensor_readings (sensor_id, recorded_at DESC);

-- 3. 현장 이미지·비디오 메타데이터 테이블
--    (실제 파일은 서버 스토리지/객체 스토리지에 저장하고 DB에는 경로/메타만 보관)
CREATE TABLE IF NOT EXISTS media_assets (
    id               BIGSERIAL PRIMARY KEY,
    sensor_id        VARCHAR(50) NOT NULL REFERENCES sensors(sensor_id) ON DELETE CASCADE,
    media_type       VARCHAR(20) NOT NULL CHECK (media_type IN ('image', 'video')),
    title            VARCHAR(200) NOT NULL,
    file_url         TEXT NOT NULL,
    thumbnail_url    TEXT,
    captured_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    file_size_bytes  BIGINT,
    metadata         JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_media_assets_sensor_time
    ON media_assets (sensor_id, captured_at DESC);

-- 4. 이상치 및 경보 이력 테이블 (실전 관제 시나리오)
CREATE TABLE IF NOT EXISTS alert_events (
    id               BIGSERIAL PRIMARY KEY,
    sensor_id        VARCHAR(50) NOT NULL REFERENCES sensors(sensor_id) ON DELETE CASCADE,
    metric           VARCHAR(50) NOT NULL,
    measured_value   DOUBLE PRECISION NOT NULL,
    threshold_value  DOUBLE PRECISION NOT NULL,
    severity         VARCHAR(20) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    message          TEXT NOT NULL,
    triggered_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    acknowledged     BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_alert_events_time
    ON alert_events (triggered_at DESC);

-- ============================================================================
-- 초기 시드 데이터: 전주시 3개 주요 관측 지점
-- ============================================================================
INSERT INTO sensors (sensor_id, name, district, latitude, longitude, elevation_m, timezone, description)
VALUES
    ('JJ-WANSAN-01', '전주 완산구 (한옥마을)', '완산구', 35.817223, 127.16129, 44.0, 'Asia/Seoul', '전주 한옥마을 인근 도심 기상·환경 관측 지점'),
    ('JJ-DEOKJIN-01', '전주 덕진구 (덕진공원)', '덕진구', 35.8468, 127.1294, 36.0, 'Asia/Seoul', '전북대·덕진공원 인근 기상·환경 관측 지점'),
    ('JJ-INNOVATION-01', '전주 혁신도시 (만성·중동)', '덕진구/완주경계', 35.8342, 127.0660, 42.0, 'Asia/Seoul', '전주 혁신도시 외곽 기상·환경 관측 지점')
ON CONFLICT (sensor_id) DO NOTHING;

-- 초기 확인용 샘플 미디어 메타데이터 (3단계에서 실제 업로드 파일로 대체/확장)
INSERT INTO media_assets (sensor_id, media_type, title, file_url, captured_at, metadata)
VALUES
    ('JJ-WANSAN-01', 'image', '완산구 한옥마을 현장 스냅샷 (샘플)', '/uploads/sample_wansan.jpg', NOW() - INTERVAL '1 hour', '{"camera": "CAM-01", "resolution": "1920x1080"}'::jsonb),
    ('JJ-DEOKJIN-01', 'video', '덕진공원 기상 타임랩스 (샘플)', '/uploads/sample_deokjin.mp4', NOW() - INTERVAL '30 minutes', '{"camera": "CAM-02", "duration_sec": 15}'::jsonb)
ON CONFLICT DO NOTHING;
