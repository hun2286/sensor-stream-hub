# 전주 기후·센서 데이터 수집·DB·Grafana 시각화 & 웹/앱 실전 실습 계획서

## 1. 프로젝트 개요 및 최종 목표
전주시 다중 지점(완산구·덕진구·혁신도시)의 실제 기후·환경 센서 데이터(온도, 습도, 강수량, 풍속, 기압)와 현장 미디어(이미지·비디오)를 수집하여 **PostgreSQL(TimescaleDB)**에 적재하고, **Grafana**로 실시간 그래프 및 알림을 시각화하며, **웹(Web)과 모바일(APP/PWA)** 양쪽에서 그래프와 그림/영상을 조회할 수 있는 실전형 파이프라인을 구축합니다.

---

## 2. 전체 시스템 아키텍처 (실무 표준 분리형)

```mermaid
flowchart LR
    EXT["Open-Meteo API / Excel(.xlsx)"] --> PY["Python 데이터 파이프라인\n(수집 · 엑셀 적재 · 시뮬레이터)"]
    PY -->|Batch Import| DB[("PostgreSQL +\nTimescaleDB")]
    PY -->|실시간 POST| API["Node.js (Express)\nREST API & 미디어 서버"]
    API -->|SQL Read/Write| DB
    API -->|파일 저장/서빙| MEDIA[("로컬 스토리지\n이미지 · 비디오")]
    DB -->|SQL Query| GRAFANA["Grafana\n대시보드 · 알림"]
    GRAFANA -->|iframe / WebView| WEB["React + Vite\n웹 & 모바일 PWA"]
    API -->|JSON & Media URL| WEB
```

### 기술 스택 및 역할 분담
| 계층 | 기술 스택 | 주요 역할 |
| :--- | :--- | :--- |
| **인프라** | Docker Compose | PostgreSQL(+TimescaleDB)와 Grafana를 원클릭으로 구동/초기화 |
| **데이터베이스** | PostgreSQL 16 + TimescaleDB | 센서 메타데이터, 시계열 측정값(Hypertable), 이미지/비디오 메타데이터, 알림 이력 저장 |
| **시각화/관제** | Grafana | 시계열 그래프(온도·습도·강수·풍속), 게이지, 임계치 알림(Alert), 대시보드 임베딩 |
| **데이터 파이프라인** | Python 3 (`pandas`, `openpyxl`, `psycopg`) | Open-Meteo 전주 데이터 수집 → Excel(`.xlsx`)/CSV 생성, 엑셀 → DB 적재, 실시간 센서 시뮬레이터 |
| **백엔드 API** | Node.js + Express | 센서 데이터 수신/조회 API, 엑셀 업로드 처리, 이미지·비디오 파일 업로드 및 정적/스트리밍 제공 |
| **웹 & 모바일(APP)** | React + Vite + PWA | PC 웹 대시보드 + 모바일 반응형 앱(홈 화면 설치 가능), Grafana 임베딩 및 커스텀 차트·미디어 뷰어 |

---

## 3. 실전 시나리오 설계
1. **초기 데이터 이관 시나리오 (Batch ETL)**
   * Open-Meteo API로 전주 3개 지점(완산구 한옥마을, 덕진구 덕진공원, 혁신도시)의 최근 30일 시간별 기상 데이터를 수집해 `jeonju_sensor_data.xlsx` 엑셀 파일로 저장합니다.
   * 엑셀 데이터를 정제(시간대 `Asia/Seoul` 통일, 결측치 점검, 중복 방지 `UPSERT`)하여 PostgreSQL 시계열 테이블에 적재합니다.
2. **실시간 관제 시나리오 (Streaming Simulation)**
   * Python 시뮬레이터가 5초 간격으로 전주 3개 지점의 실시간 온도·습도·풍속 데이터를 전송합니다.
   * 온도 35°C 이상 또는 습도 85% 이상 등 이상치가 감지되면 `alert_events` 테이블에 경보를 기록하고 Grafana에서 즉시 확인합니다.
3. **비디오·이미지 미디어 연계 시나리오**
   * 대용량 이미지/비디오 파일은 DB에 직접 넣지 않고 Node.js 미디어 서버(`uploads/`)에 저장하며, DB(`media_assets`)에는 파일 URL, 촬영 시각, 센서 ID, 메타데이터만 기록합니다.
   * 웹/모바일 앱에서 특정 지점의 온·습도 그래프와 현장 스냅샷 이미지/영상을 함께 확인합니다.
4. **웹 & 핸드폰(APP) 멀티 플랫폼 시나리오**
   * PC 브라우저에서는 관리자용 Grafana 대시보드와 통합 React 웹 대시보드를 확인합니다.
   * 스마트폰에서는 동일 네트워크의 React PWA에 접속해 앱처럼 설치하고, 모바일 최적화 화면으로 실시간 그래프와 현장 이미지를 조회합니다.

---

## 4. 단계별 구축 로드맵

### 1단계: 인프라 & DB 스키마 구축 (현재 완료/진행)
- [x] 프로젝트 폴더 구조 및 환경변수(`.env`) 구성
- [x] `docker-compose.yml` 작성 (PostgreSQL 16 + TimescaleDB, Grafana)
- [x] DB 스키마 설계 및 초기화 SQL (`db/init/01_schema.sql`)
  - `sensors` (전주 3개 관측 지점)
  - `sensor_readings` (시계열 Hypertable + 복합 PK)
  - `media_assets` (이미지·비디오 URL 및 메타데이터)
  - `alert_events` (임계치 경보 로그)
- [x] Grafana 데이터소스 및 기본 대시보드 자동 프로비저닝(`grafana/provisioning/`)

### 2단계: Python 데이터 파이프라인 & 엑셀 적재 실습 (현재 준비 완료)
- [x] `data-pipeline/fetch_jeonju_data.py`: Open-Meteo 전주 3개 지점 수집 → Excel(`.xlsx`) / CSV 저장
- [x] `data-pipeline/import_excel_to_db.py`: Excel → PostgreSQL 일괄 적재 및 검증
- [x] `data-pipeline/simulate_realtime.py`: 실시간 센서 데이터 송출 및 이상치 경보 생성
- [ ] Docker 구동 후 실제 데이터 적재 및 Grafana 그래프 확인

### 3단계: Node.js (Express) 백엔드 API & 미디어 서버 구축 (`backend/`)
- [ ] `backend/` Express 프로젝트 초기화 (`pg`, `multer`, `cors`, `dotenv`)
- [ ] 센서 목록 및 시계열 기간 조회 API (`GET /api/sensors`, `GET /api/readings`)
- [ ] 실시간 센서 수신 API (`POST /api/readings`) — Python 시뮬레이터 `--mode api` 연동
- [ ] 이미지/비디오 업로드 및 스트리밍 API (`POST /api/media`, `GET /api/media`, `/uploads/...`)
- [ ] 최근 경보(Alert) 조회 및 확인 처리 API (`GET /api/alerts`, `PATCH /api/alerts/:id/ack`)

### 4단계: Grafana 대시보드 고도화 & 임베딩 설정
- [ ] 지점별 온도/습도/강수량/풍속 패널 및 게이지 최적화
- [ ] 임계치 초과 시 Grafana Alert Rule 구성
- [ ] 웹/앱 연동을 위한 패널별 `d-solo` 임베딩 URL 정리

### 5단계: React + Vite 웹 & 모바일(PWA) 대시보드 구축 (`frontend/`)
- [ ] `frontend/` Vite + React 프로젝트 초기화 및 모바일 반응형 레이아웃 구성
- [ ] Grafana 대시보드/패널 `iframe` 임베딩 뷰 구현
- [ ] Node.js API 연동 커스텀 차트(Recharts) 및 현장 이미지/비디오 갤러리·플레이어 구현
- [ ] PWA(`manifest.json`, Service Worker) 적용 → 스마트폰 홈 화면 앱 설치 및 동일 Wi-Fi 접속 테스트

---

## 5. 학습 체크포인트 (실습 중 꼭 익혀볼 내용)
1. **시계열 DB 설계**: 왜 `recorded_at`이 복합 기본키에 들어가고 TimescaleDB `time_bucket()`이 유리한지
2. **시간대(Timezone) 관리**: `TIMESTAMPTZ` 저장과 Grafana KST(`Asia/Seoul`) 표시 일치
3. **미디어 분리 아키텍처**: DB에는 URL/메타데이터만 두고 파일은 스토리지로 분리하는 이유
4. **역할 분리**: ETL/시뮬레이션(Python)과 서비스 API(Node.js)를 분리했을 때의 장단점
