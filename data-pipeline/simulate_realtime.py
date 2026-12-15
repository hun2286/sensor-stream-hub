"""
실전 관제 시나리오용 실시간 센서 시뮬레이터입니다.
주기적으로 전주 3개 지점의 실시간 기온·습도·강수량·풍속·기압 데이터를 생성하여
PostgreSQL에 직접 적재(--mode db)하거나 Node.js Express API로 전송(--mode api)합니다.

이상치(고온/고습/강풍)가 발생하면 alert_events 테이블에 경보도 함께 기록합니다.

사용 예시:
    python simulate_realtime.py --interval 5
    python simulate_realtime.py --mode api --api-url http://localhost:4000/api/readings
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

SENSORS = [
    {"sensor_id": "JJ-WANSAN-01", "base_temp": 18.5, "base_hum": 58.0, "base_wind": 2.2},
    {"sensor_id": "JJ-DEOKJIN-01", "base_temp": 17.8, "base_hum": 63.0, "base_wind": 2.6},
    {"sensor_id": "JJ-INNOVATION-01", "base_temp": 17.2, "base_hum": 60.0, "base_wind": 3.4},
]

THRESHOLDS = {
    "temperature_c": ("WARNING", 33.0, "고온 주의보 임계치 초과"),
    "humidity_pct": ("WARNING", 88.0, "고습 주의보 임계치 초과"),
    "wind_speed_ms": ("CRITICAL", 14.0, "강풍 경보 임계치 초과"),
}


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

    # 실전 경보 테스트를 위해 일정 확률로 이상치 주입
    if random.random() < anomaly_prob:
        kind = random.choice(["temperature_c", "humidity_pct", "wind_speed_ms"])
        if kind == "temperature_c":
            temp = round(random.uniform(34.0, 37.5), 2)
        elif kind == "humidity_pct":
            hum = round(random.uniform(90.0, 97.0), 1)
        elif kind == "wind_speed_ms":
            wind = round(random.uniform(14.5, 18.0), 2)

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
    alerts = []
    for metric, (severity, threshold, label) in THRESHOLDS.items():
        val = reading[metric]
        if val >= threshold:
            msg = f"[{reading['sensor_id']}] {label}: {val} (기준 {threshold})"
            alerts.append(
                (
                    reading["sensor_id"],
                    metric,
                    val,
                    threshold,
                    severity,
                    msg,
                    reading["recorded_at"],
                )
            )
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


def send_to_api(api_url: str, readings: list[dict]) -> None:
    payload = [
        {**r, "recorded_at": r["recorded_at"].isoformat()}
        for r in readings
    ]
    resp = requests.post(api_url, json={"readings": payload}, timeout=10)
    resp.raise_for_status()


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="전주 실시간 센서 시뮬레이터")
    parser.add_argument(
        "--mode",
        choices=["db", "api"],
        default="db",
        help="전송 대상: db(PostgreSQL 직접) 또는 api(Node.js Express API)",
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
        default=0.08,
        help="이상치(경보) 발생 확률 0.0~1.0 (기본 0.08)",
    )
    parser.add_argument(
        "--count",
        type=int,
        default=0,
        help="반복 횟수 (0이면 Ctrl+C로 중단할 때까지 무한 실행)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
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
                save_to_db(conn, batch)
            else:
                send_to_api(args.api_url, batch)

            summary = " | ".join(
                f"{r['sensor_id']}: {r['temperature_c']}°C, {r['humidity_pct']}%, {r['wind_speed_ms']}m/s"
                for r in batch
            )
            print(f"[#{step} {batch[0]['recorded_at'].strftime('%H:%M:%S')}] {summary}")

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
