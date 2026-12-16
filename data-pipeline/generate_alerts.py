"""
PostgreSQL sensor_readings 테이블에 적재된 실제 기상 데이터에서
폭염 · 한파 · 호우 · 강풍 이상기상 이벤트를 추출하여 alert_events 테이블에 기록합니다.

중복 스팸을 방지하기 위해 '도시 × 날짜(KST) × 항목'별로
가장 극심했던 피크 시각 1건씩만 대표 경보로 저장합니다.

기준:
  - 폭염: 기온 >= 33.0°C (WARNING), >= 35.0°C (CRITICAL)
  - 한파: 기온 <= -10.0°C (WARNING), <= -12.0°C (CRITICAL)
  - 호우: 시간당 강수량 >= 10.0mm (WARNING), >= 15.0mm (CRITICAL)
  - 강풍: 풍속 >= 10.0m/s (WARNING), >= 14.0m/s (CRITICAL)

사용 예시:
    uv run --project data-pipeline python data-pipeline/generate_alerts.py
"""

from __future__ import annotations

import os
from pathlib import Path
import sys

from dotenv import load_dotenv
import psycopg

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")


def get_db_dsn() -> str:
    host = os.getenv("POSTGRES_HOST", "localhost")
    port = os.getenv("POSTGRES_PORT", "5432")
    dbname = os.getenv("POSTGRES_DB", "jeonju_iot")
    user = os.getenv("POSTGRES_USER", "jeonju_admin")
    password = os.getenv("POSTGRES_PASSWORD", "jeonju_pass1234")
    return f"host={host} port={port} dbname={dbname} user={user} password={password}"


EXTRACT_AND_INSERT_SQL = """
WITH heat_peaks AS (
    SELECT DISTINCT ON (r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date)
        r.sensor_id,
        s.name AS city_name,
        'heat_temp' AS metric,
        r.temperature_c AS measured_value,
        CASE WHEN r.temperature_c >= 35.0 THEN 35.0 ELSE 33.0 END AS threshold_value,
        CASE WHEN r.temperature_c >= 35.0 THEN 'CRITICAL' ELSE 'WARNING' END AS severity,
        s.name || ' ' ||
            CASE WHEN r.temperature_c >= 35.0 THEN '폭염 경보' ELSE '폭염 주의' END ||
            ' (최고 기온 ' || ROUND(r.temperature_c::numeric, 1) || '°C)' AS message,
        r.recorded_at AS triggered_at
    FROM sensor_readings r
    JOIN sensors s ON s.sensor_id = r.sensor_id
    WHERE r.temperature_c >= 33.0
    ORDER BY r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date, r.temperature_c DESC, r.recorded_at ASC
),
cold_peaks AS (
    SELECT DISTINCT ON (r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date)
        r.sensor_id,
        s.name AS city_name,
        'cold_temp' AS metric,
        r.temperature_c AS measured_value,
        CASE WHEN r.temperature_c <= -12.0 THEN -12.0 ELSE -10.0 END AS threshold_value,
        CASE WHEN r.temperature_c <= -12.0 THEN 'CRITICAL' ELSE 'WARNING' END AS severity,
        s.name || ' ' ||
            CASE WHEN r.temperature_c <= -12.0 THEN '한파 경보' ELSE '한파 주의' END ||
            ' (최저 기온 ' || ROUND(r.temperature_c::numeric, 1) || '°C)' AS message,
        r.recorded_at AS triggered_at
    FROM sensor_readings r
    JOIN sensors s ON s.sensor_id = r.sensor_id
    WHERE r.temperature_c <= -10.0
    ORDER BY r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date, r.temperature_c ASC, r.recorded_at ASC
),
rain_peaks AS (
    SELECT DISTINCT ON (r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date)
        r.sensor_id,
        s.name AS city_name,
        'precipitation_mm' AS metric,
        r.precipitation_mm AS measured_value,
        CASE WHEN r.precipitation_mm >= 15.0 THEN 15.0 ELSE 10.0 END AS threshold_value,
        CASE WHEN r.precipitation_mm >= 15.0 THEN 'CRITICAL' ELSE 'WARNING' END AS severity,
        s.name || ' ' ||
            CASE WHEN r.precipitation_mm >= 15.0 THEN '호우 경보' ELSE '호우 주의' END ||
            ' (시간당 ' || ROUND(r.precipitation_mm::numeric, 1) || 'mm)' AS message,
        r.recorded_at AS triggered_at
    FROM sensor_readings r
    JOIN sensors s ON s.sensor_id = r.sensor_id
    WHERE r.precipitation_mm >= 10.0
    ORDER BY r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date, r.precipitation_mm DESC, r.recorded_at ASC
),
wind_peaks AS (
    SELECT DISTINCT ON (r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date)
        r.sensor_id,
        s.name AS city_name,
        'wind_speed_ms' AS metric,
        r.wind_speed_ms AS measured_value,
        CASE WHEN r.wind_speed_ms >= 14.0 THEN 14.0 ELSE 10.0 END AS threshold_value,
        CASE WHEN r.wind_speed_ms >= 14.0 THEN 'CRITICAL' ELSE 'WARNING' END AS severity,
        s.name || ' ' ||
            CASE WHEN r.wind_speed_ms >= 14.0 THEN '강풍 경보' ELSE '강풍 주의' END ||
            ' (풍속 ' || ROUND(r.wind_speed_ms::numeric, 1) || 'm/s)' AS message,
        r.recorded_at AS triggered_at
    FROM sensor_readings r
    JOIN sensors s ON s.sensor_id = r.sensor_id
    WHERE r.wind_speed_ms >= 10.0
    ORDER BY r.sensor_id, (r.recorded_at AT TIME ZONE 'Asia/Seoul')::date, r.wind_speed_ms DESC, r.recorded_at ASC
),
all_events AS (
    SELECT sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at FROM heat_peaks
    UNION ALL
    SELECT sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at FROM cold_peaks
    UNION ALL
    SELECT sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at FROM rain_peaks
    UNION ALL
    SELECT sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at FROM wind_peaks
)
INSERT INTO alert_events (
    sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at
)
SELECT sensor_id, metric, measured_value, threshold_value, severity, message, triggered_at
FROM all_events
ORDER BY triggered_at ASC;
"""


def main() -> int:
    with psycopg.connect(get_db_dsn()) as conn:
        with conn.cursor() as cur:
            # 기존 자동 추출 이력을 깔끔하게 재계산 (중복 방지)
            cur.execute("TRUNCATE TABLE alert_events RESTART IDENTITY;")
            cur.execute(EXTRACT_AND_INSERT_SQL)
        conn.commit()

        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT metric, severity, COUNT(*)
                FROM alert_events
                GROUP BY metric, severity
                ORDER BY metric, severity;
                """
            )
            summary = cur.fetchall()
            cur.execute("SELECT COUNT(*) FROM alert_events;")
            total = cur.fetchone()[0]

    print(f"[이상기상 경보 추출 완료] 총 {total}건 생성")
    for metric, severity, cnt in summary:
        print(f"  - {metric:16s} | {severity:8s} : {cnt}건")
    return 0


if __name__ == "__main__":
    sys.exit(main())
