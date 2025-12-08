// my-app/src/components/ResetPasswordAdmin.js

import React, { useMemo, useState } from "react";
import axios from "axios";

const API = "http://localhost:5020";

export default function ResetPasswordAdmin() {
  const [targetId, setTargetId] = useState("");
  const [customMode, setCustomMode] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const currentUser = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem("user"));
    } catch {
      return null;
    }
  }, []);

  const adminId = currentUser?.ma_nhanvien;

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setResult(null);

    if (!adminId) {
      setError("Không tìm thấy thông tin admin trong localStorage.");
      return;
    }

    if (!targetId.trim()) {
      setError("Vui lòng nhập mã nhân viên cần cấp lại mật khẩu.");
      return;
    }

    if (customMode && !newPassword.trim()) {
      setError("Bạn đang chọn đặt mật khẩu mới, vui lòng nhập mật khẩu.");
      return;
    }

    try {
      setLoading(true);

      const payload = {
        adminId,
        targetId: targetId.trim(),
      };

      if (customMode) payload.newPassword = newPassword.trim();

      const res = await axios.post(`${API}/admin/reset-password`, payload);
      setResult(res.data);

      // reset input
      setNewPassword("");
    } catch (err) {
      setError(err?.response?.data?.error || "Reset mật khẩu thất bại.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: 720, margin: "0 auto" }}>
      <h3 style={{ marginBottom: 12 }}>🔐 Cấp lại mật khẩu (Admin)</h3>

      <form onSubmit={submit}>
        <div style={{ marginBottom: 10 }}>
          <label style={{ fontWeight: 600 }}>Mã nhân viên cần reset</label>
          <input
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            placeholder="VD: NV001"
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 6,
              border: "1px solid #ccc",
              marginTop: 6,
            }}
          />
        </div>

        <div
          style={{
            display: "flex",
            gap: 12,
            alignItems: "center",
            marginBottom: 10,
            flexWrap: "wrap",
          }}
        >
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={customMode}
              onChange={(e) => setCustomMode(e.target.checked)}
            />
            Đặt mật khẩu mới thủ công
          </label>

          {!customMode && (
            <span style={{ fontSize: 12, color: "#666" }}>
              (Bỏ chọn để hệ thống tự tạo mật khẩu tạm)
            </span>
          )}
        </div>

        {customMode && (
          <div style={{ marginBottom: 10 }}>
            <label style={{ fontWeight: 600 }}>Mật khẩu mới</label>
            <input
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Nhập mật khẩu mới..."
              style={{
                width: "100%",
                padding: 10,
                borderRadius: 6,
                border: "1px solid #ccc",
                marginTop: 6,
              }}
            />
          </div>
        )}

        <button
          disabled={loading}
          style={{
            padding: "10px 16px",
            borderRadius: 6,
            border: "1px solid #222",
            cursor: "pointer",
          }}
        >
          {loading ? "Đang xử lý..." : "Cấp lại mật khẩu"}
        </button>
      </form>

      {error && (
        <div
          style={{
            marginTop: 12,
            padding: 10,
            background: "#ffecec",
            border: "1px solid #ffb3b3",
            borderRadius: 6,
          }}
        >
          ❌ {error}
        </div>
      )}

      {result && (
        <div
          style={{
            marginTop: 12,
            padding: 12,
            background: "#f4fff4",
            border: "1px solid #b7f2b7",
            borderRadius: 6,
          }}
        >
          <div style={{ fontWeight: 700 }}>{result.message}</div>
          <div style={{ marginTop: 6 }}>
            <b>{result.target?.ten}</b> ({result.target?.ma_nhanvien})
          </div>
          <div style={{ marginTop: 6 }}>
            <span style={{ fontWeight: 600 }}>Mật khẩu tạm:</span>{" "}
            <span
              style={{
                display: "inline-block",
                padding: "2px 8px",
                borderRadius: 6,
                border: "1px dashed #2e7d32",
                marginLeft: 6,
              }}
            >
              {result.tempPassword}
            </span>
          </div>
          <div style={{ fontSize: 12, color: "#555", marginTop: 6 }}>
            Hãy gửi mật khẩu này cho nhân viên và yêu cầu đổi lại sau khi đăng
            nhập.
          </div>
        </div>
      )}
    </div>
  );
}
