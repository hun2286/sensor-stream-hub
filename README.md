# sensor-stream-hub (DB-Graph)

서울 · 전주 · 광주 3개 대표 도시의 2025년 실제 기상 데이터(Open-Meteo)와 현장 이미지·비디오를 **PostgreSQL(TimescaleDB)**에 적재하고, **Node.js(Express)** REST API 및 **React + Vite + Apache ECharts(PWA)**로 **PC 웹과 스마트폰(APP)** 양쪽에서 차트·데이터 표·사진/비디오·경보 로그를 조회하는 실전 관제 프로젝트입니다.

---

## 주요 기능
* **3개 도시 2025년 1년치 실제 기상 데이터** (`서울시 · 전주시 · 광주시`, 각 8,760건 → 총 **26,280건**)
* **인터랙티브 차트 (`Apache ECharts`)**:
  * `전체` 선택 시 3개 도시 색상별 동시 비교, 단일 도시 선택 시 기온+습도 복합 차트
  * **PC 마우스 휠 확대·축소 / 드래그 좌우 이동 / 모바일 두 손가락 핀치 줌** 지원
  * 시간별 원본 조회 ↔ TimescaleDB `time_bucket` 기반 일별 평균 집계 전환
* **데이터 표(Table)**: 최신순·과거순 정렬, 25/50/100행 페이지네이션, 현재 페이지 CSV 내보내기
* **현장 사진·비디오 업로드 & 재생**: 파일은 `backend/uploads/`에 저장하고 DB(`media_assets`)에는 URL·메타데이터만 기록 (사진 클릭 확대, HTML5 비디오 플레이어)
* **실시간 센서 시뮬레이터 & 이상치 경보**: 고온(≥33°C)·고습(≥88%)·강풍(≥14m/s) 감지 시 `alert_events` 자동 저장 및 확인 처리
* **모바일 앱 대응 (PWA)**: 반응형 UI + `vite-plugin-pwa` 적용으로 스마트폰 브라우저에서 **홈 화면에 추가** 가능

---

## 기술 스택

| 영역 | 기술 / 라이브러리 | 포트 |
| :--- | :--- | :---: |
| **DB / 인프라** | Docker Compose, PostgreSQL 16 + TimescaleDB | `5432` |
| **데이터 파이프라인** | Python 3.12 + `uv` (`pandas`, `openpyxl`, `psycopg[binary]`, `requests`, `python-dotenv`) | - |
| **백엔드 API** | Node.js + Express (`express`, `pg`, `multer`, `cors`, `dotenv`) | `4000` |
| **프론트엔드 (웹/모바일)** | React + Vite (`echarts`, `lucide-react`, `vite-plugin-pwa`) | `5173` |

---

## 폴더 구조

```text
c:\projects\DB-Graph\
├── docker-compose.yml       # PostgreSQL 16 (TimescaleDB) 컨테이너
├── .env / .env.example      # 로컬 환경변수(Git 제외) / 공유 템플릿
├── memo.txt                 # 자주 쓰는 터미널 실행 명령어 모음
├── PLAN.md                  # 아키텍처 및 단계별 구축 기록
├── db/
│   └── init/
│       └── 01_schema.sql    # 4개 테이블 · Hypertable · 서울/전주/광주 시드
├── data/                    # 수집된 Excel/CSV 저장 위치 (Git 제외)
├── data-pipeline/           # [Python + uv] 수집 · 정제 · DB 적재 · 실시간 시뮬레이터
├── backend/                 # [Node.js + Express] REST API · 이미지/비디오 업로드 서버
├── frontend/                # [React + Vite + ECharts + PWA] 웹 & 모바일 대시보드
└── docs/                    # 로컬 정리 문서 (Git 제외)
```

---

## 빠른 실행 가이드

자주 쓰는 전체 명령어는 루트의 [memo.txt](./memo.txt)에도 정리되어 있습니다.

### 1. PostgreSQL(TimescaleDB) 실행
```powershell
docker compose up -d
```

### 2. 백엔드 API 서버 실행 (터미널 1)
```powershell
npm --prefix backend install   # 최초 1회
npm --prefix backend run dev
```

### 3. 프론트엔드 웹/모바일 실행 (터미널 2)
```powershell
npm --prefix frontend install  # 최초 1회
npm --prefix frontend run dev
```

* **PC 접속**: http://localhost:5173
* **스마트폰 접속**: 같은 Wi-Fi에서 `ipconfig`로 확인한 PC IPv4 주소 + `:5173` 접속 → 메뉴에서 **홈 화면에 추가**

### 4. 데이터 수집 · 적재 · 실시간 시뮬레이터 (`uv`)
```powershell
# Python 의존성 설치 (최초 1회)
uv sync --project data-pipeline

# 서울·전주·광주 2025년 1년치 수집 → Excel(.xlsx) & CSV 생성
uv run --project data-pipeline python data-pipeline\fetch_jeonju_data.py

# 수집된 CSV/Excel을 PostgreSQL에 적재 (중복 방지 UPSERT)
uv run --project data-pipeline python data-pipeline\import_excel_to_db.py --file data\korea_3cities_2025.csv

# 실시간 센서 송출 + 이상치 경보 생성 (5초 주기)
uv run --project data-pipeline python data-pipeline\simulate_realtime.py --mode api --interval 5
```

---

## DB 초기화가 필요할 때
```powershell
docker compose down -v
docker compose up -d
```
