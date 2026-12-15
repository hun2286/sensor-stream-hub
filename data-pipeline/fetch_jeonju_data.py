"""
Open-Meteo Archive API에서 전주시 3개 관측 지점의 실제 기상 데이터를 수집하여
Excel(.xlsx) 및 CSV 파일로 저장하는 스크립트입니다.

사용 예시:
    python fetch_jeonju_data.py
    python fetch_jeonju_data.py --start 2025-01-01 --end 2025-01-31
    python fetch_jeonju_data.py --no-offset
"""

from __future__ import annotations

import argparse
from datetime import date, timedelta
from pathlib import Path
import random
import sys

import pandas as pd
import requests

ARCHIVE_API_URL = "https://archive-api.open-meteo.com/v1/archive"

# db/init/01_schema.sql에 시드된 전주시 3개 지점과 동일
JEONJU_SENSORS = [
    {
        "sensor_id": "JJ-WANSAN-01",
        "name": "전주 완산구 (한옥마을)",
        "district": "완산구",
        "latitude": 35.8150,
        "longitude": 127.1530,
        # 도심 열섬 미세 편차 (다중 센서 비교 시각화용, --no-offset으로 비활성화 가능)
        "temp_bias": 0.4,
        "hum_bias": -1.5,
        "wind_bias": -0.2,
    },
    {
        "sensor_id": "JJ-DEOKJIN-01",
        "name": "전주 덕진구 (덕진공원)",
        "district": "덕진구",
        "latitude": 35.8468,
        "longitude": 127.1294,
        "temp_bias": 0.0,
        "hum_bias": 1.2,
        "wind_bias": 0.0,
    },
    {
        "sensor_id": "JJ-INNOVATION-01",
        "name": "전주 혁신도시 (만성·중동)",
        "district": "덕진구/완주경계",
        "latitude": 35.8342,
        "longitude": 127.0660,
        "temp_bias": -0.5,
        "hum_bias": 0.5,
        "wind_bias": 0.5,
    },
]


def fetch_sensor_archive(
    sensor: dict,
    start_date: str,
    end_date: str,
    apply_offset: bool = True,
) -> pd.DataFrame:
    params = {
        "latitude": sensor["latitude"],
        "longitude": sensor["longitude"],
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

    resp = requests.get(ARCHIVE_API_URL, params=params, timeout=30)
    resp.raise_for_status()
    payload = resp.json()

    hourly = payload.get("hourly")
    if not hourly or not hourly.get("time"):
        raise ValueError(f"{sensor['sensor_id']} 응답에 hourly 데이터가 없습니다.")

    df = pd.DataFrame(
        {
            "recorded_at": hourly["time"],
            "sensor_id": sensor["sensor_id"],
            "sensor_name": sensor["name"],
            "temperature_c": hourly["temperature_2m"],
            "humidity_pct": hourly["relative_humidity_2m"],
            "precipitation_mm": hourly["precipitation"],
            "wind_speed_ms": hourly["wind_speed_10m"],
            "pressure_hpa": hourly["surface_pressure"],
        }
    )

    if apply_offset:
        rng = random.Random(hash(sensor["sensor_id"]) & 0xFFFFFFFF)
        df["temperature_c"] = df["temperature_c"].apply(
            lambda v: round(v + sensor["temp_bias"] + rng.uniform(-0.15, 0.15), 2)
            if pd.notna(v)
            else None
        )
        df["humidity_pct"] = df["humidity_pct"].apply(
            lambda v: round(
                max(0.0, min(100.0, v + sensor["hum_bias"] + rng.uniform(-0.8, 0.8))), 1
            )
            if pd.notna(v)
            else None
        )
        df["wind_speed_ms"] = df["wind_speed_ms"].apply(
            lambda v: round(max(0.0, v + sensor["wind_bias"] + rng.uniform(-0.1, 0.1)), 2)
            if pd.notna(v)
            else None
        )

    return df


def parse_args() -> argparse.Namespace:
    # Open-Meteo Archive API는 보통 2~5일 전 데이터까지 확정되므로 5일 전을 기본 종료일로 설정
    default_end = date.today() - timedelta(days=5)

    parser = argparse.ArgumentParser(
        description="Open-Meteo에서 전주 3개 지점 기상 데이터를 수집해 Excel/CSV로 저장합니다."
    )
    parser.add_argument(
        "--days",
        type=int,
        default=180,
        help="수집 기간 일수 (--start 미지정 시 사용, 기본: 180일 = 약 반년)",
    )
    parser.add_argument(
        "--start",
        default=None,
        help="시작 날짜 YYYY-MM-DD (미지정 시 종료일 기준 --days 전)",
    )
    parser.add_argument(
        "--end",
        default=default_end.isoformat(),
        help=f"종료 날짜 YYYY-MM-DD (기본: {default_end.isoformat()})",
    )
    parser.add_argument(
        "--no-offset",
        action="store_true",
        help="지점별 미세 편차를 적용하지 않고 Open-Meteo 원본 값을 그대로 저장",
    )
    parser.add_argument(
        "--output-dir",
        default=str(Path(__file__).resolve().parent.parent / "data"),
        help="결과 Excel/CSV 저장 폴더 (기본: ../data)",
    )
    args = parser.parse_args()
    if not args.start:
        end_dt = date.fromisoformat(args.end)
        args.start = (end_dt - timedelta(days=args.days)).isoformat()
    return args


def main() -> int:
    args = parse_args()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"[수집 시작] 전주 3개 지점 | 기간: {args.start} ~ {args.end}")

    frames: list[pd.DataFrame] = []
    for sensor in JEONJU_SENSORS:
        print(f"  - {sensor['sensor_id']} ({sensor['name']}) 요청 중...")
        df = fetch_sensor_archive(
            sensor=sensor,
            start_date=args.start,
            end_date=args.end,
            apply_offset=not args.no_offset,
        )
        frames.append(df)
        print(f"    -> {len(df):,}건 수신 완료")

    readings_df = pd.concat(frames, ignore_index=True)
    readings_df.sort_values(["recorded_at", "sensor_id"], inplace=True)

    sensors_df = pd.DataFrame(
        [
            {
                "sensor_id": s["sensor_id"],
                "name": s["name"],
                "district": s["district"],
                "latitude": s["latitude"],
                "longitude": s["longitude"],
            }
            for s in JEONJU_SENSORS
        ]
    )

    xlsx_path = output_dir / "jeonju_sensor_data.xlsx"
    csv_path = output_dir / "jeonju_sensor_data.csv"

    with pd.ExcelWriter(xlsx_path, engine="openpyxl") as writer:
        readings_df.to_excel(writer, sheet_name="readings", index=False)
        sensors_df.to_excel(writer, sheet_name="sensors", index=False)

    readings_df.to_csv(csv_path, index=False, encoding="utf-8-sig")

    print("\n[저장 완료]")
    print(f"  - Excel: {xlsx_path} ({len(readings_df):,}행)")
    print(f"  - CSV  : {csv_path}")
    print("\n[샘플 미리보기 (상위 5행)]")
    print(readings_df.head(5).to_string(index=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
