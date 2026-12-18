"""
Open-Meteo 실시간 기상 API에서 서울 · 전주 · 광주 3개 도시의 실제 현재 날씨를 수집하여
백엔드 Express API(--mode api) 또는 PostgreSQL(--mode db)에 적재하는 스크립트입니다.

특징:
  - API 키 불필요 (Open-Meteo 무료 Forecast/Current API 사용)
  - 오늘 00시부터 현재 정시(HH:00)까지의 실제 1시간 단위 관측값을 적재해
    대시보드 [실시간 (오늘)] 화면에서 기존 2025년 데이터와 동일한 1시간 단위로 조회됩니다.
  - 이후 --interval 주기(기본 3600초 = 1시간)마다 최신 정시 날씨를 계속 갱신합니다.
  - --once 옵션을 주면 1회만 수집하고 종료합니다.

사용 예시:
    # 1회 즉시 수집 (오늘 00시 ~ 현재 정시 실제 날씨 적재)
    uv run --project data-pipeline python data-pipeline/fetch_realtime_weather.py --once

    # 1시간마다 자동 실시간 수집 (종료: Ctrl+C)
    uv run --project data-pipeline python data-pipeline/fetch_realtime_weather.py --interval 3600
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys
import time

from dotenv import load_dotenv
import psycopg
import requests

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

FORECAST_API_URL = "https://api.open-meteo.com/v1/forecast"
SOURCE_NAME = "open_meteo_realtime"

CITY_SENSORS = [
    {"sensor_id": "KR-SEOUL-01", "name": "서울시", "latitude": 37.5665, "longitude": 126.9780},
    {"sensor_id": "KR-JEONJU-01", "name": "전주시", "latitude": 35.8242, "longitude": 127.1480},
    {"sensor_id": "KR-GWANGJU-01", "name": "광주시", "latitude": 35.1595, "longitude": 126.8526},
]

WEATHER_FIELDS = [
    "temperature_2m",
    "relative_humidity_2m",
    "precipitation",
    "wind_speed_10m",
    "surface_pressure",
]


def get_db_dsn() -> str:
    host = os.getenv("POSTGRES_HOST", "localhost")
    port = os.getenv("POSTGRES_PORT", "5432")
    dbname = os.getenv("POSTGRES_DB", "jeonju_iot")
    user = os.getenv("POSTGRES_USER", "jeonju_admin")
    password = os.getenv("POSTGRES_PASSWORD", "jeonju_pass1234")
    return f"host={host} port={port} dbname={dbname} user={user} password={password}"


def to_kst_iso(ts_str: str) -> str:
    """Open-Meteo 'YYYY-MM-DDTHH:MM' 문자열을 KST ISO(+09:00)로 정규화"""
    if len(ts_str) == 16:
        return f"{ts_str}:00+09:00"
    if "+" in ts_str or ts_str.endswith("Z"):
        return ts_str
    return f"{ts_str}+09:00"


def fetch_city_realtime(city: dict, latest_only: bool = False) -> list[dict]:
    params = {
        "latitude": city["latitude"],
        "longitude": city["longitude"],
        "current": "temperature_2m",
        "hourly": ",".join(WEATHER_FIELDS),
        "wind_speed_unit": "ms",
        "timezone": "Asia/Seoul",
        "forecast_days": 1,
    }

    resp = requests.get(FORECAST_API_URL, params=params, timeout=20)
    resp.raise_for_status()
    data = resp.json()

    current_time = (data.get("current") or {}).get("time")
    if not current_time:
        return []

    hourly = data.get("hourly") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    hums = hourly.get("relative_humidity_2m") or []
    precips = hourly.get("precipitation") or []
    winds = hourly.get("wind_speed_10m") or []
    pressures = hourly.get("surface_pressure") or []

    today_prefix = current_time[:10]
    rows: list[dict] = []

    for idx, t in enumerate(times):
        if not t.startswith(today_prefix) or t > current_time:
            continue
        rows.append(
            {
                "recorded_at": to_kst_iso(t),
                "sensor_id": city["sensor_id"],
                "temperature_c": temps[idx] if idx < len(temps) else None,
                "humidity_pct": hums[idx] if idx < len(hums) else None,
                "precipitation_mm": precips[idx] if idx < len(precips) else 0.0,
                "wind_speed_ms": winds[idx] if idx < len(winds) else None,
                "pressure_hpa": pressures[idx] if idx < len(pressures) else None,
                "source": SOURCE_NAME,
            }
        )

    if latest_only and rows:
        return [rows[-1]]
    return rows


def send_to_api(api_url: str, readings: list[dict]) -> dict:
    resp = requests.post(api_url, json={"readings": readings}, timeout=20)
    resp.raise_for_status()
    return resp.json()


def save_to_db(readings: list[dict]) -> int:
    with psycopg.connect(get_db_dsn()) as conn:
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
        conn.commit()
    return len(readings)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Open-Meteo 서울·전주·광주 실제 실시간 기상 수집기")
    parser.add_argument(
        "--mode",
        choices=["api", "db"],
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
        type=int,
        default=3600,
        help="수집 주기(초, 기본 3600초 = 1시간)",
    )
    parser.add_argument(
        "--once",
        action="store_true",
        help="오늘 00시~현재 정시 날씨를 1회 수집하고 즉시 종료",
    )
    parser.add_argument(
        "--latest-only",
        action="store_true",
        help="오늘 전체 시간별 이력 없이 가장 최근 정시 1건씩만 수집",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    print(
        f"[Open-Meteo 1시간 단위 수집 시작] mode={args.mode}, "
        f"once={args.once}, interval={args.interval}s (종료: Ctrl+C)"
    )

    step = 0
    try:
        while True:
            step += 1
            latest_only = args.latest_only or (step > 1)
            batch: list[dict] = []
            latest_by_city: list[dict] = []

            for city in CITY_SENSORS:
                city_rows = fetch_city_realtime(city, latest_only=latest_only)
                batch.extend(city_rows)
                if city_rows:
                    latest_by_city.append({**city_rows[-1], "name": city["name"]})

            if args.mode == "api":
                res = send_to_api(args.api_url, batch)
                saved = res.get("count", len(batch))
                alerts_created = res.get("alertsCreated", 0)
            else:
                saved = save_to_db(batch)
                alerts_created = 0

            ts_label = latest_by_city[0]["recorded_at"][:16].replace("T", " ") if latest_by_city else "-"
            summary = " | ".join(
                f"{r['name']}: {r['temperature_c']}°C, {r['humidity_pct']}%, "
                f"{r['precipitation_mm']}mm, {r['wind_speed_ms']}m/s, {r['pressure_hpa']}hPa"
                for r in latest_by_city
            )
            alert_note = f" [경보 +{alerts_created}]" if alerts_created else ""
            print(f"[#{step} {ts_label} KST | {saved}건 적재] {summary}{alert_note}")

            if args.once:
                break
            time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\n[수집 종료] 사용자 요청으로 중지되었습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
