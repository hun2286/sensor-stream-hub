# 기후·센서 데이터 수집 · DB · 차트/표 웹 & 모바일 관제 구축 계획서

## 1. 프로젝트 개요 및 최종 목표
서울 · 전주 · 광주 3개 대표 도시의 실제 기상·환경 데이터(온도, 습도, 강수량, 풍속, 기압)와 현장 이미지·비디오를 수집하여 **PostgreSQL(TimescaleDB)**에 적재하고, **Node.js(Express)** REST API와 **React + Vite + Apache ECharts(PWA)**로 PC 웹과 스마트폰(APP) 양쪽에서 그래프·데이터 표·사진/영상을 조회하는 실전 관제 시스템을 구축합니다.

---

## 2. 전체 시스템 아키텍처 (실무 표준 분리형)

```mermaid
flowchart LR
    EXT["Open-Meteo API / Excel·CSV"] --> PY["Python 데이터 파이프라인 (uv)\n수집 · 정제(km/h→m/s) · 적재 · 시뮬레이터"]
    PY -->|Batch UPSERT| DB[("PostgreSQL 16 +\nTimescaleDB :5432")]
    PY -->|실시간 POST| API["Node.js + Express\nREST API & 미디어 서버 :4000"]
    API -->|SQL Read/Write| DB
    API -->|파일 저장/스트리밍| MEDIA[("로컬 스토리지\nbackend/uploads/")]
    API -->|JSON & Media URL| WEB["React + Vite + Apache ECharts\nPC 웹 & 모바일 PWA :5173"]
```

### 기술 스택 및 역할 분담
| 계층 | 기술 스택 | 주요 역할 |
| :--- | :--- | :--- |
| **인프라** | Docker Compose | PostgreSQL 16 + TimescaleDB 원클릭 구동/초기화 |
| **데이터베이스** | PostgreSQL 16 + TimescaleDB | 도시 메타(`sensors`), 시계열 측정값(`sensor_readings` Hypertable), 미디어 메타(`media_assets`), 경보(`alert_events`) |
| **데이터 파이프라인** | Python 3.12 + `uv` (`pandas`, `openpyxl`, `psycopg`, `requests`) | Open-Meteo 2025년 3개 도시 수집 → Excel/CSV 생성, 단위 통일 및 DB 적재, 실시간 시뮬레이터 |
| **백엔드 API** | Node.js + Express (`pg`, `multer`, `cors`, `dotenv`) | 센서/요약/시계열/표 REST API, 실시간 수신 및 이상치 경보 기록, 이미지·비디오 업로드 및 스트리밍 |
| **웹 & 모바일(APP)** | React + Vite + Apache ECharts + PWA | PC 웹 & 스마트폰(홈 화면 설치 PWA), 마우스 휠·핀치 줌 차트, 데이터 표(CSV 내보내기), 사진·비디오 뷰어 |

---

## 3. 단계별 구축 완료 현황

### 1단계: Docker 인프라 & PostgreSQL(TimescaleDB) 스키마 구축 [완료]
- [x] 프로젝트 구조(`data-pipeline/`, `backend/`, `frontend/`, `db/`) 및 Git/GitHub(`sensor-stream-hub`) 구성
- [x] `docker-compose.yml` 및 `db/init/01_schema.sql` 작성 (4개 테이블, Hypertable, 서울·전주·광주 3개 도시 시드)

### 2단계: Python(`uv`) 데이터 수집 & 정제 적재 파이프라인 [완료]
- [x] `data-pipeline/fetch_jeonju_data.py`: Open-Meteo 2025년 1년치 서울·전주·광주 26,280건 수집 → Excel/CSV 생성
- [x] `data-pipeline/import_excel_to_db.py`: 원본 CSV/Excel 정제(KST 타임존, 풍속 `km/h → m/s`) 및 중복 방지 UPSERT
- [x] `data-pipeline/simulate_realtime.py`: 5초 주기 실시간 센서 송출 및 이상치 경보 시뮬레이터

### 3단계: Node.js(Express) 백엔드 API & 미디어 서버 구축 [완료]
- [x] `GET /api/health`, `/api/sensors`, `/api/summary`, `/api/readings`(시간별/일별), `/api/readings/table`(페이지네이션)
- [x] `POST /api/readings`: 실시간 수신 + 임계치(고온 33°C, 고습 88%, 강풍 14m/s) 초과 시 `alert_events` 자동 기록
- [x] `GET/POST/DELETE /api/media` & `/uploads/*`: `multer` 기반 이미지·비디오 업로드 및 Range 스트리밍 재생

### 4단계: React + Vite + Apache ECharts 웹 & 모바일(PWA) 대시보드 구축 [완료]
- [x] 100% 한국어 반응형 대시보드 + KPI 요약 카드 5종 + 4개 탭(`그래프`, `데이터 표`, `현장 사진·비디오`, `경보 로그`)
- [x] Apache ECharts 다중 도시 비교 차트 + PC 마우스 휠 확대/축소 + 모바일 두 손가락 핀치 줌
- [x] `vite-plugin-pwa` 적용 및 LAN 프록시 설정으로 스마트폰 브라우저/홈 화면 앱 접속 지원
