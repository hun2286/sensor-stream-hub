"""
Excel(.xlsx) 또는 CSV 파일(Open-Meteo 원본 CSV 자동 인식 포함)의 전주 센서 데이터를
정제·단위 통일(km/h → m/s)하여 PostgreSQL(TimescaleDB)에 일괄 적재(UPSERT)하는 스크립트입니다.

지원 형식:
  1) Open-Meteo 원본 CSV (상단 3줄 메타데이터 자동 파싱 + 풍속 km/h → m/s 자동 변환)
  2) fetch_jeonju_data.py로 생성한 Excel(.xlsx) / CSV

사용 예시:
    # Open-Meteo 원본 CSV 바로 적재 (원본 수정 불필요)
    python import_excel_to_db.py --file ../data/raw/open-meteo-35.82N127.16E44m.csv

    # DB 연결 없이 파싱·단위변환 결과만 미리 검증 (--dry-run)
    python import_excel_to_db.py --file ../data/raw/open-meteo-35.82N127.16E44m.csv --dry-run

    # fetch_jeonju_data.py로 만든 Excel 적재
    python import_excel_to_db.py --file ../data/jeonju_sensor_data.xlsx
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import sys

from dotenv import load_dotenv
import pandas as pd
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


def is_open_meteo_raw_csv(file_path: Path) -> bool:
    if file_path.suffix.lower() != ".csv":
        return False
    with file_path.open("r", encoding="utf-8-sig") as f:
        first_line = f.readline().strip().lower()
    return first_line.startswith("latitude,longitude,elevation")


def load_open_meteo_raw_csv(
    file_path: Path,
    sensor_id: str,
) -> tuple[pd.DataFrame, dict]:
    # 상단 2줄에서 지점 메타데이터 추출 (원본 파일 보존)
    meta_df = pd.read_csv(file_path, nrows=1)
    meta_row = meta_df.iloc[0]
    sensor_meta = {
        "sensor_id": sensor_id,
        "latitude": float(meta_row["latitude"]),
        "longitude": float(meta_row["longitude"]),
        "elevation_m": float(meta_row["elevation"]) if pd.notna(meta_row.get("elevation")) else None,
        "timezone": str(meta_row.get("timezone", "Asia/Seoul")),
    }
    print(
        f"[Open-Meteo 원본 감지] 위도={sensor_meta['latitude']}, 경도={sensor_meta['longitude']}, "
        f"고도={sensor_meta['elevation_m']}m, 시간대={sensor_meta['timezone']}"
    )

    # 1~3줄(메타데이터 + 빈줄) 건너뛰고 4행 헤더부터 읽기
    raw_df = pd.read_csv(file_path, skiprows=3)

    # 컬럼명 표준화 매핑
    col_map = {
        "time": "recorded_at",
        "temperature_2m (°C)": "temperature_c",
        "relative_humidity_2m (%)": "humidity_pct",
        "precipitation (mm)": "precipitation_mm",
        "surface_pressure (hPa)": "pressure_hpa",
    }

    wind_converted = False
    if "wind_speed_10m (km/h)" in raw_df.columns:
        col_map["wind_speed_10m (km/h)"] = "wind_speed_ms"
        wind_converted = True
    elif "wind_speed_10m (m/s)" in raw_df.columns:
        col_map["wind_speed_10m (m/s)"] = "wind_speed_ms"

    df = raw_df.rename(columns=col_map).copy()
    df["sensor_id"] = sensor_id

    if wind_converted:
        df["wind_speed_ms"] = (pd.to_numeric(df["wind_speed_ms"], errors="coerce") / 3.6).round(2)
        print("[단위 변환] 풍속 wind_speed_10m (km/h) → wind_speed_ms (m/s) (÷ 3.6 적용)")

    # 타임스탬프를 메타데이터 타임존(Asia/Seoul)으로 통일
    tz_name = sensor_meta["timezone"] or "Asia/Seoul"
    dt = pd.to_datetime(df["recorded_at"], errors="coerce")
    if dt.dt.tz is None:
        dt = dt.dt.tz_localize(tz_name)
    else:
        dt = dt.dt.tz_convert(tz_name)
    df["recorded_at"] = dt

    return df, sensor_meta


def load_input_file(
    file_path: Path,
    sensor_id: str,
) -> tuple[pd.DataFrame, dict | None, str]:
    if not file_path.exists():
        raise FileNotFoundError(
            f"입력 파일을 찾을 수 없습니다: {file_path}\n"
            "data/raw/open-meteo-*.csv 또는 `python fetch_jeonju_data.py`로 생성한 파일을 지정해 주세요."
        )

    sensor_meta: dict | None = None
    source_tag = "excel_import"

    if is_open_meteo_raw_csv(file_path):
        df, sensor_meta = load_open_meteo_raw_csv(file_path, sensor_id=sensor_id)
        source_tag = f"open_meteo_csv:{file_path.name}"
    else:
        suffix = file_path.suffix.lower()
        if suffix in (".xlsx", ".xls"):
            df = pd.read_excel(file_path, sheet_name="readings")
        elif suffix == ".csv":
            df = pd.read_csv(file_path)
            source_tag = f"csv_import:{file_path.name}"
        else:
            raise ValueError(f"지원하지 않는 파일 형식입니다: {suffix} (.xlsx, .csv만 지원)")

        dt = pd.to_datetime(df["recorded_at"], errors="coerce")
        if dt.dt.tz is None:
            dt = dt.dt.tz_localize("Asia/Seoul")
        else:
            dt = dt.dt.tz_convert("Asia/Seoul")
        df["recorded_at"] = dt

    required_cols = {
        "recorded_at",
        "sensor_id",
        "temperature_c",
        "humidity_pct",
        "precipitation_mm",
        "wind_speed_ms",
        "pressure_hpa",
    }
    missing = required_cols - set(df.columns)
    if missing:
        raise ValueError(f"필수 컬럼이 누락되었습니다: {sorted(missing)}")

    before = len(df)
    df = df.dropna(subset=["recorded_at", "sensor_id"]).copy()
    dropped = before - len(df)
    if dropped > 0:
        print(f"[정제] 타임스탬프/센서ID 누락 {dropped}행 제외")

    return df, sensor_meta, source_tag


def to_float_or_none(value) -> float | None:
    if pd.isna(value):
        return None
    return float(value)


def upsert_readings(
    df: pd.DataFrame,
    sensor_meta: dict | None,
    source: str,
) -> int:
    rows = [
        (
            row.recorded_at.to_pydatetime(),
            str(row.sensor_id),
            to_float_or_none(row.temperature_c),
            to_float_or_none(row.humidity_pct),
            to_float_or_none(row.precipitation_mm),
            to_float_or_none(row.wind_speed_ms),
            to_float_or_none(row.pressure_hpa),
            source[:30],
        )
        for row in df.itertuples(index=False)
    ]

    sql = """
        INSERT INTO sensor_readings (
            recorded_at,
            sensor_id,
            temperature_c,
            humidity_pct,
            precipitation_mm,
            wind_speed_ms,
            pressure_hpa,
            source
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON CONFLICT (recorded_at, sensor_id) DO UPDATE SET
            temperature_c    = EXCLUDED.temperature_c,
            humidity_pct     = EXCLUDED.humidity_pct,
            precipitation_mm = EXCLUDED.precipitation_mm,
            wind_speed_ms    = EXCLUDED.wind_speed_ms,
            pressure_hpa     = EXCLUDED.pressure_hpa,
            source           = EXCLUDED.source;
    """

    with psycopg.connect(get_db_dsn()) as conn:
        with conn.cursor() as cur:
            # Open-Meteo 원본 CSV 메타데이터가 있으면 sensors 테이블의 좌표·고도도 동기화
            if sensor_meta is not None:
                cur.execute(
                    """
                    INSERT INTO sensors (sensor_id, name, district, latitude, longitude, elevation_m, timezone, description)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    ON CONFLICT (sensor_id) DO UPDATE SET
                        latitude    = EXCLUDED.latitude,
                        longitude   = EXCLUDED.longitude,
                        elevation_m = EXCLUDED.elevation_m,
                        timezone    = EXCLUDED.timezone;
                    """,
                    (
                        sensor_meta["sensor_id"],
                        f"전주 관측소 ({sensor_meta['sensor_id']})",
                        "전주시",
                        sensor_meta["latitude"],
                        sensor_meta["longitude"],
                        sensor_meta["elevation_m"],
                        sensor_meta["timezone"],
                        "Open-Meteo 원본 CSV에서 자동 동기화된 관측 지점",
                    ),
                )

            cur.executemany(sql, rows)
        conn.commit()

        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COUNT(*),
                    MIN(recorded_at) AT TIME ZONE 'Asia/Seoul',
                    MAX(recorded_at) AT TIME ZONE 'Asia/Seoul'
                FROM sensor_readings;
                """
            )
            total_count, min_ts, max_ts = cur.fetchone()

    print("\n[DB 적재 완료]")
    print(f"  - 이번 처리 행 수 : {len(rows):,}건")
    print(f"  - DB 전체 누적 행 : {total_count:,}건")
    print(f"  - 저장 시간 범위  : {min_ts} ~ {max_ts} (KST)")
    return len(rows)


def resolve_default_file() -> Path:
    cities_xlsx = ROOT_DIR / "data" / "korea_3cities_2025.xlsx"
    if cities_xlsx.exists():
        return cities_xlsx
    raw_csv = ROOT_DIR / "data" / "raw" / "open-meteo-35.82N127.16E44m.csv"
    if raw_csv.exists():
        return raw_csv
    return ROOT_DIR / "data" / "jeonju_sensor_data.xlsx"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Open-Meteo 원본 CSV 또는 Excel 전주 센서 데이터를 PostgreSQL에 적재합니다."
    )
    parser.add_argument(
        "--file",
        default=str(resolve_default_file()),
        help="적재할 CSV 또는 Excel(.xlsx) 파일 경로",
    )
    parser.add_argument(
        "--sensor-id",
        default="JJ-WANSAN-01",
        help="Open-Meteo 단일 지점 CSV 적재 시 부여할 sensor_id (기본: JJ-WANSAN-01)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="DB에 저장하지 않고 파싱·정제·단위 변환 결과만 콘솔에서 검증",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    file_path = Path(args.file)
    print(f"[파일 읽기] {file_path}")
    df, sensor_meta, source_tag = load_input_file(file_path, sensor_id=args.sensor_id)

    print(f"[파싱 완료] 총 {len(df):,}행 | 기간: {df['recorded_at'].min()} ~ {df['recorded_at'].max()}")
    print("\n[정제된 데이터 미리보기 (상위 5행)]")
    preview_cols = [
        "recorded_at",
        "sensor_id",
        "temperature_c",
        "humidity_pct",
        "precipitation_mm",
        "wind_speed_ms",
        "pressure_hpa",
    ]
    print(df[preview_cols].head(5).to_string(index=False))

    if args.dry_run:
        print("\n[DRY-RUN 완료] 실제 DB에는 저장하지 않았습니다.")
        return 0

    print(f"\n[DB 연결 및 UPSERT 진행] source={source_tag}")
    upsert_readings(df, sensor_meta=sensor_meta, source=source_tag)
    return 0


if __name__ == "__main__":
    sys.exit(main())
