"""
Open-Meteo Archive API에서 서울 · 전주 · 광주 3개 대표 도시의 100% 실제 기상 데이터를 수집하여
Excel(.xlsx) 및 CSV 파일로 저장하는 스크립트입니다.

기본 수집 기간: 2025년 전체 (2025-01-01 ~ 2025-12-31, 도시당 8,760건 × 3도시 = 26,280건)

사용 예시:
    uv run --project data-pipeline python data-pipeline/fetch_jeonju_data.py
    uv run --project data-pipeline python data-pipeline/fetch_jeonju_data.py --start 2025-01-01 --end 2025-12-31
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

import pandas as pd
import requests

ARCHIVE_API_URL = "https://archive-api.open-meteo.com/v1/archive"

# db/init/01_schema.sql에 정의된 3개 대표 도시
CITY_SENSORS = [
    {
        "sensor_id": "KR-SEOUL-01",
        "name": "서울시",
        "district": "서울특별시",
        "latitude": 37.5665,
        "longitude": 126.9780,
    },
    {
        "sensor_id": "KR-JEONJU-01",
        "name": "전주시",
        "district": "전북특별자치도",
        "latitude": 35.8242,
        "longitude": 127.1480,
    },
    {
        "sensor_id": "KR-GWANGJU-01",
        "name": "광주시",
        "district": "광주광역시",
        "latitude": 35.1595,
        "longitude": 126.8526,
    },
]


def fetch_city_archive(city: dict, start_date: str, end_date: str) -> pd.DataFrame:
    params = {
        "latitude": city["latitude"],
        "longitude": city["longitude"],
        "start_date": start_date,
        "end_date": end_date,
        "hourly": ",".join(
            [
                "temperature_2m",
                "relative_humidity_2m",
                "precipitation",
                "wind_speed_10m",
                "surface_pressure",
            ]
        ),
        "wind_speed_unit": "ms",
        "timezone": "Asia/Seoul",
    }

    resp = requests.get(ARCHIVE_API_URL, params=params, timeout=45)
    resp.raise_for_status()
    payload = resp.json()

    hourly = payload.get("hourly")
    if not hourly or not hourly.get("time"):
        raise ValueError(f"{city['sensor_id']} 응답에 hourly 데이터가 없습니다.")

    df = pd.DataFrame(
        {
            "recorded_at": hourly["time"],
            "sensor_id": city["sensor_id"],
            "sensor_name": city["name"],
            "temperature_c": hourly["temperature_2m"],
            "humidity_pct": hourly["relative_humidity_2m"],
            "precipitation_mm": hourly["precipitation"],
            "wind_speed_ms": hourly["wind_speed_10m"],
            "pressure_hpa": hourly["surface_pressure"],
        }
    )
    return df


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Open-Meteo에서 서울·전주·광주 실제 기상 데이터를 수집해 Excel/CSV로 저장합니다."
    )
    parser.add_argument(
        "--start",
        default="2025-01-01",
        help="시작 날짜 YYYY-MM-DD (기본: 2025-01-01)",
    )
    parser.add_argument(
        "--end",
        default="2025-12-31",
        help="종료 날짜 YYYY-MM-DD (기본: 2025-12-31)",
    )
    parser.add_argument(
        "--output-dir",
        default=str(Path(__file__).resolve().parent.parent / "data"),
        help="결과 Excel/CSV 저장 폴더 (기본: ../data)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"[수집 시작] 서울 · 전주 · 광주 3개 도시 | 기간: {args.start} ~ {args.end}")

    frames: list[pd.DataFrame] = []
    for city in CITY_SENSORS:
        print(f"  - {city['sensor_id']} ({city['name']}) 요청 중...")
        df = fetch_city_archive(city, start_date=args.start, end_date=args.end)
        frames.append(df)
        print(f"    -> {len(df):,}건 수신 완료")

    readings_df = pd.concat(frames, ignore_index=True)
    readings_df.sort_values(["recorded_at", "sensor_id"], inplace=True)

    sensors_df = pd.DataFrame(CITY_SENSORS)

    xlsx_path = output_dir / "korea_3cities_2025.xlsx"
    csv_path = output_dir / "korea_3cities_2025.csv"

    with pd.ExcelWriter(xlsx_path, engine="openpyxl") as writer:
        readings_df.to_excel(writer, sheet_name="readings", index=False)
        sensors_df.to_excel(writer, sheet_name="sensors", index=False)

    readings_df.to_csv(csv_path, index=False, encoding="utf-8-sig")

    print("\n[저장 완료]")
    print(f"  - Excel: {xlsx_path} ({len(readings_df):,}행)")
    print(f"  - CSV  : {csv_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
