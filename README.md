# DB-Graph: 전주 센서 데이터 · PostgreSQL · Grafana · 웹/앱 실습 프로젝트

전주시 실제 기상 데이터(Open-Meteo)를 Excel(`.xlsx`)로 수집한 뒤 **PostgreSQL(TimescaleDB)**에 적재하고, **Grafana** 시각화 및 **Node.js(Express) + React(Vite)** 웹/모바일(PWA)까지 단계적으로 구축하는 실습 프로젝트입니다.

자세한 전체 로드맵은 [PLAN.md](./PLAN.md)를 참고하세요.

---

## 폴더 구조

```text
c:\projects\DB-Graph\
├── PLAN.md                      # 5단계 상세 구축 계획서 및 아키텍처
├── docker-compose.yml           # PostgreSQL(TimescaleDB) + Grafana
├── .env                         # 로컬 환경변수 (DB/Grafana 계정)
├── db/
│   └── init/
│       └── 01_schema.sql        # 테이블 · Hypertable · 전주 지점 초기 데이터
├── grafana/
│   └── provisioning/            # 데이터소스 & 기본 대시보드 자동 등록
├── data-pipeline/               # Python 수집 · 엑셀 적재 · 실시간 시뮬레이터
├── data/                        # 생성되는 Excel/CSV 파일 저장 위치 (자동 생성)
├── backend/                     # (3단계 예정) Node.js Express API & 미디어 서버
└── frontend/                    # (5단계 예정) React + Vite 웹/모바일(PWA)
```

---

## 빠른 시작 (1~2단계)

### 1. Docker로 PostgreSQL(TimescaleDB) & Grafana 실행
Docker Desktop이 켜져 있는 상태에서 VS Code 터미널을 열고 실행합니다.

```powershell
docker compose up -d
docker compose ps
```

* **PostgreSQL**: `localhost:5432` (DB: `jeonju_iot`, User: `jeonju_admin`, PW: `jeonju_pass1234`)
* **Grafana**: http://localhost:3000 (ID: `admin`, PW: `admin1234`)

### 2. Python 가상환경 생성 및 패키지 설치 (`uv` 사용)

```powershell
# 프로젝트 루트(C:\projects\DB-Graph)에서 바로 실행 가능
uv sync --project data-pipeline
```

### 3. 데이터 준비 (둘 중 하나 선택)

* **방법 A — 이미 다운로드한 Open-Meteo 원본 CSV 바로 적재 (추천)**
  * 원본 파일(`data/raw/open-meteo-35.82N127.16E44m.csv`)을 손대지 않고 그대로 적재합니다.
  * 상단 3줄 메타데이터 자동 파싱 + 풍속 `km/h → m/s` 자동 변환까지 처리됩니다.
  ```powershell
  # (선택) DB 저장 전 파싱·단위 변환 결과만 미리 검증
  uv run --project data-pipeline python data-pipeline\import_excel_to_db.py --dry-run

  # PostgreSQL에 적재
  uv run --project data-pipeline python data-pipeline\import_excel_to_db.py
  ```

* **방법 B — 전주 3개 지점(완산구·덕진구·혁신도시) 통합 Excel 수집 후 적재**
  ```powershell
  # 기본: 최근 반년(180일)치 전주 3개 지점 데이터 수집 (~13,000행)
  uv run --project data-pipeline python data-pipeline\fetch_jeonju_data.py
  uv run --project data-pipeline python data-pipeline\import_excel_to_db.py --file data\jeonju_sensor_data.xlsx
  ```

### 4. Grafana에서 그래프 확인
1. 브라우저에서 http://localhost:3000 접속
2. 좌측 메뉴 **Dashboards** → **Jeonju Monitoring** → **Jeonju Sensor Overview** 대시보드 클릭
3. 2025년 상반기 전주 온도·습도·강수량·풍속·기압 그래프 확인

### 5. (실전 시나리오) 실시간 센서 시뮬레이터 실행

```powershell
# 5초마다 전주 3개 지점의 실시간 측정값과 이상치 경보 생성
uv run --project data-pipeline python data-pipeline\simulate_realtime.py --interval 5
```

---

## DB 초기화가 필요할 때
스키마(`db/init/01_schema.sql`)를 수정한 뒤 처음부터 깨끗하게 다시 띄우려면:

```powershell
docker compose down -v
docker compose up -d
```
