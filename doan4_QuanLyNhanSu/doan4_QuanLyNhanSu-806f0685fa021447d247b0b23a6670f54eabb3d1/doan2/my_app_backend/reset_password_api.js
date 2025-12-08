// my_app_backend/reset_password_api.js

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcrypt");
const connectDB = require("./db");

const app = express();
app.use(cors());
app.use(express.json());

let db;

// ========= helpers =========
const normalizeRole = (r = "") =>
  String(r).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

const genTempPassword = (len = 10) => {
  const chars =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$";
  let out = "";
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
};

async function getUserById(ma_nhanvien) {
  const [rows] = await db.execute(
    `
    SELECT ma_nhanvien, ten, role, ma_phongban
    FROM nhanvien
    WHERE ma_nhanvien = ?
    LIMIT 1
    `,
    [ma_nhanvien]
  );
  return rows[0] || null;
}

// ========= connect db =========
connectDB()
  .then((database) => {
    db = database;
    console.log("✅ reset_password_api kết nối database thành công!");
  })
  .catch((err) => {
    console.error("❌ Không thể kết nối database:", err.message);
    process.exit(1);
  });

// =========================================
// ✅ ADMIN RESET PASSWORD
// POST /admin/reset-password
// body:
// {
//   adminId,
//   targetId,
//   newPassword?  // nếu không gửi -> server tự tạo mật khẩu tạm
// }
// =========================================
app.post("/admin/reset-password", async (req, res) => {
  try {
    const { adminId, targetId, newPassword } = req.body;

    if (!adminId || !targetId) {
      return res
        .status(400)
        .json({ error: "Thiếu adminId hoặc targetId." });
    }

    // 1) verify admin thật sự
    const admin = await getUserById(adminId);
    if (!admin) {
      return res.status(404).json({ error: "Không tìm thấy admin." });
    }

    const adminRole = normalizeRole(admin.role);
    if (!adminRole.includes("admin")) {
      return res.status(403).json({ error: "Bạn không có quyền admin." });
    }

    // 2) verify target
    const target = await getUserById(targetId);
    if (!target) {
      return res.status(404).json({ error: "Không tìm thấy nhân viên." });
    }

    // 3) nếu muốn chặn reset admin khác (tuỳ bạn)
    // nếu bạn muốn admin vẫn reset được admin khác thì bỏ đoạn này
    const targetRole = normalizeRole(target.role);
    if (targetRole.includes("admin") && adminId !== targetId) {
      // vẫn cho reset admin khác nếu bạn muốn:
      // => comment block này
      // return res.status(403).json({
      //   error: "Không được reset mật khẩu của admin khác.",
      // });
    }

    // 4) tạo mật khẩu
    const tempPassword =
      typeof newPassword === "string" && newPassword.trim()
        ? newPassword.trim()
        : genTempPassword(10);

    const hashed = await bcrypt.hash(tempPassword, 10);

    // 5) update db
    const [result] = await db.execute(
      "UPDATE nhanvien SET password = ? WHERE ma_nhanvien = ?",
      [hashed, targetId]
    );

    if (!result.affectedRows) {
      return res.status(500).json({ error: "Cập nhật mật khẩu thất bại." });
    }

    // 6) audit log (nếu bạn có bảng audit_logs)
    try {
      await db.execute(
        `
        INSERT INTO audit_logs (action_type, table_name, record_id, performed_by, changes)
        VALUES (?, ?, ?, ?, ?)
        `,
        [
          "RESET_PASSWORD",
          "nhanvien",
          targetId,
          adminId,
          JSON.stringify({
            targetId,
            targetName: target.ten,
            note: "Admin reset password",
          }),
        ]
      );
    } catch (e) {
      // không bắt buộc
    }

    return res.json({
      message: "✅ Cấp lại mật khẩu thành công!",
      target: {
        ma_nhanvien: target.ma_nhanvien,
        ten: target.ten,
        role: target.role,
      },
      // trả về mật khẩu tạm để admin copy
      tempPassword,
    });
  } catch (err) {
    console.error("❌ reset-password error:", err);
    res.status(500).json({ error: "Lỗi server khi reset password." });
  }
});

const PORT = 5020;
app.listen(PORT, () => {
  console.log(`🚀 reset_password_api chạy tại http://localhost:${PORT}`);
});
