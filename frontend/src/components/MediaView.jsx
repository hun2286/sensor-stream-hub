import React, { useEffect, useRef, useState } from "react";
import {
  ArrowDownUp,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  Play,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { api, formatKst, getTodayKstDate } from "../api.js";

const MIN_MEDIA_DATE = "2025-01-01";

function formatSize(bytes) {
  if (!bytes) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return "";
  const total = Math.round(n);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (v) => String(v).padStart(2, "0");
  if (hours > 0) return `${hours}:${pad(mins)}:${pad(secs)}`;
  return `${mins}:${pad(secs)}`;
}

function dateInputToKstIso(val, isEnd = false) {
  if (!val) return "";
  return `${val}T${isEnd ? "23:59:59" : "00:00:00"}+09:00`;
}

function openDatePicker(e) {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // 브라우저가 showPicker를 지원하지 않는 경우 기본 동작 유지
  }
}

export default function MediaView({
  sensors = [],
  sensorId,
  globalFromDate = "",
  globalToDate = "",
  refreshKey,
}) {
  const [data, setData] = useState({ media: [], total: 0, totalPages: 1 });
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [sort, setSort] = useState("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);

  // 갤러리 필터 입력 상태 (기본 기간은 비워두어 방금 올린 최신 미디어도 항상 표시)
  const [draftSensorId, setDraftSensorId] = useState(sensorId);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [draftQuery, setDraftQuery] = useState("");

  const [applied, setApplied] = useState({
    sensorId,
    from: "",
    to: "",
    q: "",
  });

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [uploadSensorId, setUploadSensorId] = useState("KR-JEONJU-01");
  const [title, setTitle] = useState("");
  const [previewMedia, setPreviewMedia] = useState(null);
  const [localRefresh, setLocalRefresh] = useState(0);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (!previewMedia) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") setPreviewMedia(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewMedia]);

  // 상단 글로벌 도시 선택 변경 시 동기화
  useEffect(() => {
    setDraftSensorId(sensorId);
    setApplied((prev) => ({ ...prev, sensorId }));
    setPage(1);
  }, [sensorId]);

  useEffect(() => {
    setPage(1);
  }, [typeFilter, sort, pageSize]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api
      .mediaList({
        sensorId: applied.sensorId,
        type: typeFilter,
        from: applied.from,
        to: applied.to,
        q: applied.q,
        sort,
        page,
        pageSize,
      })
      .then((res) => {
        if (active) {
          setData({
            media: res.media || [],
            total: res.total ?? (res.media || []).length,
            totalPages: res.totalPages ?? 1,
          });
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applied, typeFilter, sort, page, pageSize, refreshKey, localRefresh]);

  function handleApplyFilter(e) {
    e.preventDefault();
    setPage(1);
    setApplied({
      sensorId: draftSensorId,
      from: dateInputToKstIso(draftFrom, false),
      to: dateInputToKstIso(draftTo, true),
      q: draftQuery.trim(),
    });
  }

  function handleApplyGlobalRange() {
    setDraftSensorId(sensorId);
    setDraftFrom(globalFromDate || "");
    setDraftTo(globalToDate || "");
    setPage(1);
    setApplied((prev) => ({
      ...prev,
      sensorId,
      from: dateInputToKstIso(globalFromDate, false),
      to: dateInputToKstIso(globalToDate, true),
    }));
  }

  function handleResetFilter() {
    setDraftSensorId(sensorId);
    setDraftFrom("");
    setDraftTo("");
    setDraftQuery("");
    setPage(1);
    setApplied({ sensorId, from: "", to: "", q: "" });
  }

  async function handleUpload(e) {
    e.preventDefault();
    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setError("업로드할 사진 또는 비디오 파일을 선택해 주세요.");
      return;
    }

    const formData = new FormData();
    formData.append("file", file);
    formData.append("sensor_id", uploadSensorId);
    formData.append("title", title.trim() || file.name);

    setUploading(true);
    setError("");
    try {
      await api.uploadMedia(formData);
      setTitle("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      setPage(1);
      setLocalRefresh((n) => n + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id) {
    if (!window.confirm("이 미디어를 삭제하시겠습니까?")) return;
    try {
      await api.deleteMedia(id);
      setLocalRefresh((n) => n + 1);
    } catch (err) {
      setError(err.message);
    }
  }

  function renderCard(item) {
    const durationText =
      item.media_type === "video" ? formatDuration(item.metadata?.durationSec) : "";

    return (
      <article key={item.id} className="media-card">
        <div className="media-preview">
          {item.media_type === "video" ? (
            <button
              type="button"
              className="video-thumb-btn"
              onClick={() => setPreviewMedia(item)}
              aria-label={`${item.title} 영상 재생`}
            >
              {item.thumbnail_url ? (
                <img
                  src={item.thumbnail_url}
                  alt={item.title}
                  loading="lazy"
                  className="media-img"
                />
              ) : (
                <div className="video-thumb-fallback">
                  <Film size={32} />
                  <span>미리보기 없음</span>
                </div>
              )}
              <span className="video-play-overlay" aria-hidden="true">
                <Play size={24} fill="currentColor" />
              </span>
              {durationText && (
                <span className="video-duration-badge">{durationText}</span>
              )}
            </button>
          ) : (
            <img
              src={item.file_url}
              alt={item.title}
              loading="lazy"
              className="media-img"
              onClick={() => setPreviewMedia(item)}
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
            />
          )}
        </div>

        <div className="media-meta">
          <div className="media-title-row">
            <span className={`media-badge ${item.media_type}`}>
              {item.media_type === "video" ? <Film size={12} /> : <ImageIcon size={12} />}
              {item.media_type === "video" ? "비디오" : "사진"}
            </span>
            <button
              className="icon-btn danger"
              title="삭제"
              onClick={() => handleDelete(item.id)}
            >
              <Trash2 size={14} />
            </button>
          </div>
          <h4 title={item.title}>{item.title}</h4>
          <div className="media-footer">
            <p className="muted">
              {item.sensor_name} · {formatSize(item.file_size_bytes)}
            </p>
            <p className="muted">{formatKst(item.captured_at)}</p>
          </div>
        </div>
      </article>
    );
  }

  const todayKst = getTodayKstDate();
  const items = data.media;
  const videoItems = items.filter((item) => item.media_type === "video");
  const imageItems = items.filter((item) => item.media_type === "image");

  return (
    <div className="charts-stack">
      <section className="panel-card">
        <div className="panel-header">
          <h3>현장 사진 · 비디오 업로드</h3>
        </div>

        <form className="upload-form" onSubmit={handleUpload}>
          <select
            className="select-input"
            value={uploadSensorId}
            onChange={(e) => setUploadSensorId(e.target.value)}
          >
            {(sensors.length ? sensors : [{ sensor_id: "KR-JEONJU-01", name: "전주시" }]).map(
              (s) => (
                <option key={s.sensor_id} value={s.sensor_id}>
                  {s.name}
                </option>
              )
            )}
          </select>

          <input
            type="text"
            className="text-input"
            placeholder="제목 입력 (예: 전주시 현장 CCTV 스냅샷)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*,.ogv,.mkv,.mov,.avi"
            className="file-input"
          />

          <button type="submit" className="btn-primary" disabled={uploading}>
            <Upload size={15} /> {uploading ? "업로드·변환 중..." : "업로드"}
          </button>
        </form>

        {error && <div className="error-banner">{error}</div>}
      </section>

      <section className="panel-card">
        <div className="table-toolbar">
          <div>
            <h3>현장 미디어 갤러리</h3>
            <span className="muted">
              총 <strong>{data.total.toLocaleString()}</strong>건 (페이지 {page} / {data.totalPages})
            </span>
          </div>

          <div className="toolbar-actions">
            <button
              className="btn-secondary"
              onClick={() => setSort((s) => (s === "desc" ? "asc" : "desc"))}
            >
              <ArrowDownUp size={14} /> {sort === "desc" ? "최신순" : "과거순"}
            </button>

            <select
              className="select-input"
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
            >
              <option value={8}>8개씩 보기</option>
              <option value={12}>12개씩 보기</option>
              <option value={24}>24개씩 보기</option>
            </select>

            <div className="segmented">
              {[
                { key: "ALL", label: "전체" },
                { key: "video", label: "비디오" },
                { key: "image", label: "사진" },
              ].map((opt) => (
                <button
                  key={opt.key}
                  className={typeFilter === opt.key ? "seg-btn active" : "seg-btn"}
                  onClick={() => setTypeFilter(opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <form className="range-filter-bar" onSubmit={handleApplyFilter}>
          <div className="range-group">
            <label className="range-label">관측 도시</label>
            <select
              className="select-input"
              value={draftSensorId}
              onChange={(e) => setDraftSensorId(e.target.value)}
            >
              <option value="ALL">전체 도시</option>
              {sensors.map((s) => (
                <option key={s.sensor_id} value={s.sensor_id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="range-group">
            <label className="range-label">촬영 날짜</label>
            <input
              type="date"
              className="date-input"
              min={MIN_MEDIA_DATE}
              max={draftTo || todayKst}
              value={draftFrom}
              onClick={openDatePicker}
              onChange={(e) => setDraftFrom(e.target.value)}
              aria-label="미디어 시작 날짜"
            />
            <span className="muted">~</span>
            <input
              type="date"
              className="date-input"
              min={draftFrom || MIN_MEDIA_DATE}
              max={todayKst}
              value={draftTo}
              onClick={openDatePicker}
              onChange={(e) => setDraftTo(e.target.value)}
              aria-label="미디어 종료 날짜"
            />
          </div>

          <div className="range-group">
            <label className="range-label">제목 검색</label>
            <input
              type="text"
              className="text-input"
              style={{ minWidth: 160 }}
              placeholder="키워드 (예: 타임랩스, 서울)"
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
            />
          </div>

          <div className="range-actions">
            <button
              type="button"
              className="btn-secondary"
              onClick={handleApplyGlobalRange}
              disabled={!globalFromDate && !globalToDate}
              title={`상단 선택 기간(${globalFromDate || "-"} ~ ${globalToDate || "-"})을 갤러리에 적용합니다`}
            >
              <CalendarRange size={14} /> 상단 기간 적용
            </button>
            <button type="submit" className="btn-primary">
              <Search size={14} /> 조회
            </button>
            <button type="button" className="btn-secondary" onClick={handleResetFilter}>
              <RotateCcw size={14} /> 초기화
            </button>
          </div>
        </form>

        {loading ? (
          <div className="empty-box">미디어 목록을 불러오는 중...</div>
        ) : items.length === 0 ? (
          <div className="empty-box">조건에 맞는 현장 사진·비디오가 없습니다.</div>
        ) : typeFilter === "ALL" ? (
          <div className="media-sections">
            {videoItems.length > 0 && (
              <div className="media-section">
                <div className="media-section-header">
                  <Film size={16} className="c-purple" />
                  <h4>현장 비디오 ({videoItems.length}건)</h4>
                </div>
                <div className="media-grid">{videoItems.map(renderCard)}</div>
              </div>
            )}

            {imageItems.length > 0 && (
              <div className="media-section">
                <div className="media-section-header">
                  <ImageIcon size={16} className="c-sky" />
                  <h4>현장 사진 ({imageItems.length}건)</h4>
                </div>
                <div className="media-grid">{imageItems.map(renderCard)}</div>
              </div>
            )}
          </div>
        ) : (
          <div className="media-grid">{items.map(renderCard)}</div>
        )}

        <div className="pagination">
          <button
            className="btn-secondary"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={15} /> 이전
          </button>
          <span className="muted">
            {page} / {data.totalPages} 페이지 (총 {data.total.toLocaleString()}건)
          </span>
          <button
            className="btn-secondary"
            disabled={page >= data.totalPages || loading}
            onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
          >
            다음 <ChevronRight size={15} />
          </button>
        </div>
      </section>

      {previewMedia && (
        <div className="modal-backdrop" onClick={() => setPreviewMedia(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-title-group">
                <span className={`media-badge ${previewMedia.media_type}`}>
                  {previewMedia.media_type === "video" ? (
                    <Film size={12} />
                  ) : (
                    <ImageIcon size={12} />
                  )}
                  {previewMedia.media_type === "video" ? "비디오" : "사진"}
                </span>
                <strong>{previewMedia.title}</strong>
              </div>
              <button
                type="button"
                className="icon-btn modal-close-btn"
                onClick={() => setPreviewMedia(null)}
                aria-label="닫기"
              >
                <X size={18} />
              </button>
            </div>

            {previewMedia.media_type === "video" ? (
              <video
                src={previewMedia.file_url}
                poster={previewMedia.thumbnail_url || undefined}
                controls
                autoPlay
                playsInline
                className="modal-video"
              />
            ) : (
              <img src={previewMedia.file_url} alt={previewMedia.title} />
            )}

            <div className="modal-caption">
              <span>{previewMedia.sensor_name}</span>
              <span className="muted"> · {formatSize(previewMedia.file_size_bytes)}</span>
              {previewMedia.media_type === "video" &&
                formatDuration(previewMedia.metadata?.durationSec) && (
                  <span className="muted">
                    {" "}
                    · {formatDuration(previewMedia.metadata?.durationSec)}
                  </span>
                )}
              <span className="muted"> · {formatKst(previewMedia.captured_at)}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
