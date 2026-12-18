"""
실전 관제 시나리오용 실시간 센서 시뮬레이터입니다.
주기적으로 서울·전주·광주 3개 도시의 실시간 기온·습도·강수량·풍속·기압 데이터를 생성하여
Node.js Express API로 전송(--mode api)하거나 PostgreSQL에 직접 적재(--mode db)합니다.

이상치(폭염/한파/호우/강풍)가 발생하면 alert_events 테이블에 [시뮬레이터] 경보도 함께 기록합니다.
테스트가 끝난 뒤 --cleanup 옵션으로 시뮬레이터 데이터와 경보만 안전하게 삭제할 수 있습니다.

사용 예시:
    uv run --project data-pipeline python data-pipeline/simulate_realtime.py --mode api --interval 5
    uv run --project data-pipeline python data-pipeline/simulate_realtime.py --cleanup
"""

from __future__ import annotations

import argparse
from datetime import datetime
import math
import os
from pathlib import Path
import random
import sys
import time
from zoneinfo import ZoneInfo

from dotenv import load_dotenv
import psycopg
import requests

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

KST = ZoneInfo("Asia/Seoul")
SIMULATOR_ALERT_TAG = "[시뮬레이터]"

SENSORS = [
    {"sensor_id": "KR-SEOUL-01", "base_temp": 14.0, "base_hum": 58.0, "base_wind": 2.4},
    {"sensor_id": "KR-JEONJU-01", "base_temp": 16.0, "base_hum": 64.0, "base_wind": 2.1},
    {"sensor_id": "KR-GWANGJU-01", "base_temp": 17.2, "base_hum": 65.0, "base_wind": 2.3},
]


def get_db_dsn() -> str:
    host = os.getenv("POSTGRES_HOST", "localhost")
    port = os.getenv("POSTGRES_PORT", "5432")
    dbname = os.getenv("POSTGRES_DB", "jeonju_iot")
    user = os.getenv("POSTGRES_USER", "jeonju_admin")
    password = os.getenv("POSTGRES_PASSWORD", "jeonju_pass1234")
    return f"host={host} port={port} dbname={dbname} user={user} password={password}"


def generate_reading(sensor: dict, step: int, anomaly_prob: float) -> dict:
    now = datetime.now(KST).replace(microsecond=0)
    wave = math.sin(step / 6.0)

    temp = round(sensor["base_temp"] + wave * 2.5 + random.uniform(-0.6, 0.6), 2)
    hum = round(
        max(15.0, min(99.0, sensor["base_hum"] - wave * 5.0 + random.uniform(-2.0, 2.0))),
        1,
    )
    precip = round(random.choice([0.0, 0.0, 0.0, 0.0, 0.5, 1.8]), 1)
    wind = round(max(0.2, sensor["base_wind"] + random.uniform(-0.8, 1.5)), 2)
    pressure = round(1013.2 + random.uniform(-2.5, 2.5), 1)

    # 실전 경보 테스트를 위해 일정 확률로 폭염·한파·호우·강풍 이상치 주입
    if random.random() < anomaly_prob:
        kind = random.choice(["heat_temp", "cold_temp", "precipitation_mm", "wind_speed_ms"])
        if kind == "heat_temp":
            temp = round(random.uniform(33.5, 37.5), 2)
        elif kind == "cold_temp":
            temp = round(random.uniform(-14.5, -10.2), 2)
        elif kind == "precipitation_mm":
            precip = round(random.uniform(11.0, 24.0), 1)
        elif kind == "wind_speed_ms":
            wind = round(random.uniform(11.0, 18.0), 2)

    return {
        "recorded_at": now,
        "sensor_id": sensor["sensor_id"],
        "temperature_c": temp,
        "humidity_pct": hum,
        "precipitation_mm": precip,
        "wind_speed_ms": wind,
        "pressure_hpa": pressure,
        "source": "simulator",
    }


def detect_alerts(reading: dict) -> list[tuple]:
    """백엔드 evaluateAlertRules 및 generate_alerts.py와 동일한 4대 기상 경보 기준"""
    alerts = []
    sid = reading["sensor_id"]
    ts = reading["recorded_at"]

    temp = reading["temperature_c"]
    if temp >= 33.0:
        is_crit = temp >= 35.0
        sev = "CRITICAL" if is_crit else "WARNING"
        thr = 35.0 if is_crit else 33.0
        label = "폭염 경보" if is_crit else "폭염 주의"
        alerts.append((sid, "heat_temp", temp, thr, sev, f"{SIMULATOR_ALERT_TAG} [{sid}] {label} (기온 {temp}°C)", ts))

    if temp <= -10.0:
        is_crit = temp <= -12.0
        sev = "CRITICAL" if is_crit else "WARNING"
        thr = -12.0 if is_crit else -10.0
        label = "한파 경보" if is_crit else "한파 주의"
        alerts.append((sid, "cold_temp", temp, thr, sev, f"{SIMULATOR_ALERT_TAG} [{sid}] {label} (기온 {temp}°C)", ts))

    precip = reading["precipitation_mm"]
    if precip >= 10.0:
        is_crit = precip >= 15.0
        sev = "CRITICAL" if is_crit else "WARNING"
        thr = 15.0 if is_crit else 10.0
        label = "호우 경보" if is_crit else "호우 주의"
        alerts.append((sid, "precipitation_mm", precip, thr, sev, f"{SIMULATOR_ALERT_TAG} [{sid}] {label} (강수량 {precip}mm/h)", ts))

    wind = reading["wind_speed_ms"]
    if wind >= 10.0:
        is_crit = wind >= 14.0
        sev = "CRITICAL" if is_crit else "WARNING"
        thr = 14.0 if is_crit else 10.0
        label = "강풍 경보" if is_crit else "강풍 주의"
        alerts.append((sid, "wind_speed_ms", wind, thr, sev, f"{SIMULATOR_ALERT_TAG} [{sid}] {label} (풍속 {wind}m/s)", ts))

    return alerts


def save_to_db(conn: psycopg.Connection, readings: list[dict]) -> int:
    alert_count = 0
    with conn.cursor() as cur:
        for r in readings:
            cur.execute(
                """
                INSERT INTO sensor_readings (
                    recorded_at, sensor_id, temperature_c, humidity_pct,
                    precipitation_mm, wind_speed_ms, pressure_hpa, source
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (recorded_at, sensor_id) DO UPDATE SET
                    temperature_c    = EXCLUDED.temperature_c,
                    humidity_pct     = EXCLUDED.humidity_pct,
                    precipitation_mm = EXCLUDED.precipitation_mm,
                    wind_speed_ms    = EXCLUDED.wind_speed_ms,
                    pressure_hpa     = EXCLUDED.pressure_hpa,
                    source           = EXCLUDED.source;
                """,
                (
                    r["recorded_at"],
                    r["sensor_id"],
                    r["temperature_c"],
                    r["humidity_pct"],
                    r["precipitation_mm"],
                    r["wind_speed_ms"],
                    r["pressure_hpa"],
                    r["source"],
                ),
            )
            alerts = detect_alerts(r)
            for alert in alerts:
                cur.execute(
                    """
                    INSERT INTO alert_events (
                        sensor_id, metric, measured_value, threshold_value,
                        severity, message, triggered_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s);
                    """,
                    alert,
                )
                alert_count += 1
                print(f"  [경보 발생] {alert[5]}")
    conn.commit()
    return alert_count


def send_to_api(api_url: str, readings: list[dict]) -> int:
    payload = [
        {**r, "recorded_at": r["recorded_at"].isoformat()}
        for r in readings
    ]
    resp = requests.post(api_url, json={"readings": payload}, timeout=10)
    resp.raise_for_status()
    data = resp.json()
    return int(data.get("alertsCreated", data.get("alerts_created", 0)))


def cleanup_simulator_data() -> int:
    """실제 2025년 기상 데이터는 보존하고 시뮬레이터 테스트 데이터·경보만 삭제"""
    with psycopg.connect(get_db_dsn()) as conn:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM sensor_readings WHERE source = 'simulator';")
            deleted_readings = cur.rowcount
            cur.execute(
                "DELETE FROM alert_events WHERE message LIKE %s;",
                (f"{SIMULATOR_ALERT_TAG}%",),
            )
            deleted_alerts = cur.rowcount
        conn.commit()

    print(
        f"[시뮬레이터 데이터 정리 완료] "
        f"sensor_readings {deleted_readings}건, alert_events {deleted_alerts}건 삭제 "
        f"(2025년 실제 관측 데이터 보존)"
    )
    return 0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="서울·전주·광주 실시간 센서 시뮬레이터")
    parser.add_argument(
        "--mode",
        choices=["db", "api"],
        default="api",
        help="전송 대상: api(Node.js Express API, 기본) 또는 db(PostgreSQL 직접)",
    )
    parser.add_argument(
        "--api-url",
        default="http://localhost:4000/api/readings",
        help="--mode api일 때 전송할 엔드포인트 URL",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=5.0,
        help="송출 주기(초, 기본 5초)",
    )
    parser.add_argument(
        "--anomaly-prob",
        type=float,
        default=0.12,
        help="이상치(경보) 발생 확률 0.0~1.0 (기본 0.12)",
    )
    parser.add_argument(
        "--count",
        type=int,
        default=0,
        help="반복 횟수 (0이면 Ctrl+C로 중단할 때까지 무한 실행)",
    )
    parser.add_argument(
        "--cleanup",
        action="store_true",
        help="시뮬레이터로 넣은 테스트 데이터(source='simulator')와 시뮬레이터 경보만 삭제 후 종료",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.cleanup:
        return cleanup_simulator_data()

    print(
        f"[시뮬레이터 시작] mode={args.mode}, interval={args.interval}s, "
        f"anomaly_prob={args.anomaly_prob} (종료: Ctrl+C)"
    )

    conn = psycopg.connect(get_db_dsn()) if args.mode == "db" else None
    step = 0
    try:
        while args.count == 0 or step < args.count:
            step += 1
            batch = [generate_reading(s, step, args.anomaly_prob) for s in SENSORS]

            if args.mode == "db" and conn is not None:
                alerts_created = save_to_db(conn, batch)
            else:
                alerts_created = send_to_api(args.api_url, batch)

            summary = " | ".join(
                f"{r['sensor_id']}: {r['temperature_c']}°C, {r['humidity_pct']}%, "
                f"{r['precipitation_mm']}mm, {r['wind_speed_ms']}m/s"
                for r in batch
            )
            alert_note = f" [경보 +{alerts_created}]" if alerts_created > 0 else ""
            print(f"[#{step} {batch[0]['recorded_at'].strftime('%H:%M:%S')}] {summary}{alert_note}")

            if args.count == 0 or step < args.count:
                time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\n[시뮬레이터 종료] 사용자 요청으로 중지되었습니다.")
    finally:
        if conn is not None:
            conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
