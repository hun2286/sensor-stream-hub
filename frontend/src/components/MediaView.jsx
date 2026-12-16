import React, { useEffect, useRef, useState } from "react";
import { Film, Image as ImageIcon, Trash2, Upload } from "lucide-react";
import { api, formatKst } from "../api.js";

function formatSize(bytes) {
  if (!bytes) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MediaView({ sensors, sensorId, refreshKey }) {
  const [items, setItems] = useState([]);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [uploadSensorId, setUploadSensorId] = useState("KR-JEONJU-01");
  const [title, setTitle] = useState("");
  const [previewImg, setPreviewImg] = useState(null);
  const fileInputRef = useRef(null);

  async function loadMedia() {
    setLoading(true);
    setError("");
    try {
      const res = await api.mediaList({ sensorId, type: typeFilter });
      setItems(res.media || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMedia();
  }, [sensorId, typeFilter, refreshKey]);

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
      await loadMedia();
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
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err.message);
    }
  }

  function renderCard(item) {
    return (
      <article key={item.id} className="media-card">
        <div className="media-preview">
          {item.media_type === "video" ? (
            <video
              src={item.file_url}
              controls
              playsInline
              preload="metadata"
              className="media-video"
            />
          ) : (
            <img
              src={item.file_url}
              alt={item.title}
              className="media-img"
              onClick={() => setPreviewImg(item)}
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
            placeholder="제목 입력 (예: 완산구 현장 CCTV 스냅샷)"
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
          <h3>현장 미디어 갤러리 ({items.length}건)</h3>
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

        {loading ? (
          <div className="empty-box">미디어 목록을 불러오는 중...</div>
        ) : items.length === 0 ? (
          <div className="empty-box">등록된 현장 사진·비디오가 없습니다. 위에서 파일을 올려보세요!</div>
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
      </section>

      {previewImg && (
        <div className="modal-backdrop" onClick={() => setPreviewImg(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <img src={previewImg.file_url} alt={previewImg.title} />
            <div className="modal-caption">
              <strong>{previewImg.title}</strong> ({previewImg.sensor_name})
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
