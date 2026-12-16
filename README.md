# sensor-stream-hub (DB-Graph)

서울 · 전주 · 광주 3개 대표 도시의 2025년 실제 기상 데이터(Open-Meteo)와 현장 이미지·비디오를 **PostgreSQL(TimescaleDB)**에 적재하고, **Node.js(Express)** REST API 및 **React + Vite + Apache ECharts(PWA)**로 **PC 웹과 스마트폰(APP)** 양쪽에서 차트·데이터 표·사진/비디오·경보 로그를 조회하는 실전 관제 프로젝트입니다.

---

## 주요 기능
* **3개 도시 2025년 1년치 실제 기상 데이터** (`서울시 · 전주시 · 광주시`, 각 8,760건 → 총 **26,280건**, 출처: Open-Meteo Archive API)
* **인터랙티브 차트 (`Apache ECharts`)**:
  * `전체` 선택 시 3개 도시 고대비 색상별 동시 비교 + 호버 강조(`emphasis.focus`) + 범례 클릭 토글
  * **PC 마우스 휠 확대·축소 / 드래그 좌우 이동 / 모바일 두 손가락 핀치 줌** 지원
  * 시간별 원본 조회 ↔ TimescaleDB `time_bucket` 기반 일별 평균·합계 집계 전환
* **데이터 표(Table)**: 기본 오름차순 정렬, 관측 도시 · 일시 구간 · 수치 구간(최소~최대) 필터, 페이지네이션, 현재 페이지 CSV 내보내기
* **현장 사진·비디오 업로드 & 재생**:
  * 파일 본체는 `backend/uploads/`에 저장하고 DB(`media_assets`)에는 상대경로(`/uploads/...`)와 메타데이터만 기록
  * **자동 영상 변환(`ffmpeg-static`)**: `.ogv`/`.mov`/`.avi`/`.mkv`/`.webm` 등 비표준 영상 업로드 시 브라우저·모바일 표준 H.264 `.mp4`로 자동 변환
  * 전체 탭 비디오·사진 섹션 분리, **페이지네이션(8/12/24개) + 도시 · 촬영 일시 · 제목 검색 필터**, 사진 지연 로딩(`loading="lazy"`) 및 클릭 확대
* **이상기상 경보 로그**: 2025년 실제 데이터 기반 폭염·한파·호우·강풍 일별 피크 경보 129건 자동 추출, 도시·일시·유형·등급 필터 및 확인 처리
* **모바일 앱 대응 (PWA)**: 반응형 UI + `vite-plugin-pwa` 적용으로 같은 Wi-Fi 스마트폰 접속 및 **홈 화면 앱 설치** 지원, 새로고침 시 현재 탭 유지(`?tab=` + `localStorage`)

---

## 사용 언어 및 라이브러리 상세

### 1. 프론트엔드 (`frontend/`, React + Vite — 포트 `5173`)
| 라이브러리 | 역할 및 사용 이유 |
| :--- | :--- |
| **`echarts`** (**Apache ECharts**) | **핵심 차트 라이브러리** — 26,280건 대용량 시계열(`sampling: 'lttb'`), PC 마우스 휠 확대/축소(`dataZoom`), 모바일 두 손가락 핀치 줌, 다중 도시 선 비교, 이중 Y축(기온+습도), 강풍 기준선(`markLine`) 구현 |
| **`react` / `react-dom`** | 컴포넌트 기반 SPA 대시보드 UI (`ChartsView`, `TableView`, `MediaView`, `AlertsView`) |
| **`vite` / `@vitejs/plugin-react`** | 초고속 개발 서버(HMR), 프로덕션 번들링, `/api`·`/uploads` 백엔드 프록시 |
| **`vite-plugin-pwa`** | PWA 매니페스트 및 Service Worker 자동 생성 (스마트폰 홈 화면 앱 설치 지원) |
| **`lucide-react`** | 기온·습도·강수·풍속·기압·업로드·검색 등 경량 SVG 아이콘 |

### 2. 백엔드 API & 미디어 서버 (`backend/`, Node.js + Express — 포트 `4000`)
| 라이브러리 | 역할 및 사용 이유 |
| :--- | :--- |
| **`express`** | Node.js 웹 프레임워크 — REST API 라우팅, JSON 처리, `/uploads` 정적 파일 및 `<video>` HTTP Range 스트리밍 |
| **`pg`** (`node-postgres`) | PostgreSQL 커넥션 풀 관리 및 파라미터 바인딩 SQL 실행 |
| **`multer`** | `multipart/form-data` 이미지·비디오 파일 업로드 및 디스크 저장 처리 |
| **`ffmpeg-static`** | 별도 FFmpeg 설치 없이 비표준 영상(`.ogv`/`.mov`/`.avi`/`.mkv`/`.webm`)을 H.264 `.mp4`로 자동 변환 |
| **`cors`** | 프론트엔드(`5173`) ↔ 백엔드(`4000`) 간 교차 출처 요청 허용 |
| **`dotenv`** | 루트 `.env` 파일의 DB 접속 정보·포트 환경변수 로드 |

### 3. 데이터 파이프라인 (`data-pipeline/`, Python 3.12 + `uv`)
| 라이브러리 | 역할 및 사용 이유 |
| :--- | :--- |
| **`uv`** | 초고속 Python 가상환경·의존성 관리 (`pyproject.toml`, `uv.lock`) |
| **`pandas`** | Open-Meteo CSV/Excel 파싱, KST(`Asia/Seoul`) 타임존 정제, 풍속 단위 변환(`km/h → m/s`), 결측치 처리 |
| **`openpyxl`** | `.xlsx` 엑셀 파일 읽기/쓰기 |
| **`psycopg[binary]`** | PostgreSQL 고속 연결 및 `ON CONFLICT DO UPDATE` 대량 UPSERT 적재 |
| **`requests`** | Open-Meteo Archive API 기상 데이터 수집 및 실시간 시뮬레이터 HTTP POST 전송 |
| **`python-dotenv`** | 루트 `.env` 환경변수 로드 |

### 4. 데이터베이스 & 인프라 (Docker Compose — 포트 `5432`)
| 기술 / 확장 | 역할 및 사용 이유 |
| :--- | :--- |
| **Docker Compose** | 로컬 수동 설치 없이 PostgreSQL(TimescaleDB) 원클릭 구동·초기화 |
| **PostgreSQL 16** | 정규화된 4개 테이블(`sensors`, `sensor_readings`, `media_assets`, `alert_events`), `TIMESTAMPTZ`, `JSONB` 지원 |
| **TimescaleDB** | PostgreSQL 시계열 확장 — `Hypertable` 시간 자동 파티셔닝 및 `time_bucket()` 기반 KST 일별 집계 |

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
├── data-pipeline/           # [Python + uv] 수집 · 정제 · 적재 · 경보 추출 · 실시간 시뮬레이터
├── backend/                 # [Node.js + Express] REST API · 자동 MP4 변환 미디어 서버
├── frontend/                # [React + Vite + ECharts + PWA] 웹 & 모바일 대시보드
└── docs/                    # 로컬 정리 문서 (Git 제외)
```

---

## 빠른 실행 가이드

자주 쓰는 전체 명령어는 루트의 [memo.txt](./memo.txt)에 정리되어 있습니다.

```powershell
# 1) PostgreSQL(TimescaleDB) 실행
docker compose up -d

# 2) 백엔드 API 서버 실행 (터미널 1, 포트 4000)
npm --prefix backend install   # 최초 1회
npm --prefix backend run dev

# 3) 프론트엔드 웹/모바일 실행 (터미널 2, 포트 5173)
npm --prefix frontend install  # 최초 1회
npm --prefix frontend run dev
```

* **PC 접속**: http://localhost:5173
* **스마트폰 접속**: 같은 Wi-Fi에서 `ipconfig`로 확인한 PC IPv4 주소 + `:5173` 접속 → 메뉴에서 **홈 화면에 추가**

### 데이터 수집 · 적재 · 경보 추출 (`uv`)
```powershell
uv sync --project data-pipeline
uv run --project data-pipeline python data-pipeline\fetch_jeonju_data.py
uv run --project data-pipeline python data-pipeline\import_excel_to_db.py --file data\korea_3cities_2025.csv
uv run --project data-pipeline python data-pipeline\generate_alerts.py
```
