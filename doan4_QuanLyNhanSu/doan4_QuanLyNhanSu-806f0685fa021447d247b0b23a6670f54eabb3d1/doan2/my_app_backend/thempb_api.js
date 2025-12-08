const express = require("express");
const cors = require("cors");
const connectDB = require("./db");

// ✅ auto chat
const {
  ensureAdminManagerGroup,
  ensureDepartmentRoom,
} = require("./utils/chatAuto");

const app = express();
app.use(cors());
app.use(express.json());

let db;

const normalizeRole = (r = "") =>
  String(r).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

connectDB()
  .then((database) => {
    db = database;
    console.log("✅ thempb_api kết nối database thành công!");
  })
  .catch((err) => {
    console.error("❌ Lỗi kết nối database:", err.message);
    process.exit(1);
  });

// ============================================
// GET danh sách phòng ban
// ============================================
app.get("/phongban", async (req, res) => {
  try {
    const [rows] = await db.execute(
      "SELECT ma_phongban, ten_phongban, truongphong_id, ngay_thanh_lap FROM phongban ORDER BY ten_phongban ASC"
    );
    res.json(rows);
  } catch (err) {
    console.error("❌ Lỗi lấy phòng ban:", err);
    res.status(500).json({ error: "Không thể lấy danh sách phòng ban." });
  }
});

// ============================================
// POST thêm phòng ban
// giữ route cũ: /thempb
// ============================================
app.post("/thempb", async (req, res) => {
  try {
    const { ma_phongban, ten_phongban, truongphong_id, ngay_thanh_lap } =
      req.body;

    if (!ma_phongban || !ten_phongban) {
      return res
        .status(400)
        .json({ error: "Vui lòng nhập đầy đủ mã và tên phòng ban." });
    }

    // check tồn tại mã/tên
    const [existing] = await db.execute(
      `
      SELECT ma_phongban, ten_phongban 
      FROM phongban 
      WHERE ma_phongban = ? OR ten_phongban = ?
      LIMIT 1
      `,
      [ma_phongban, ten_phongban]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        error: "Mã phòng ban hoặc tên phòng ban đã tồn tại.",
      });
    }

    // insert phòng ban
    await db.execute(
      `
      INSERT INTO phongban (ma_phongban, ten_phongban, truongphong_id, ngay_thanh_lap)
      VALUES (?, ?, ?, ?)
      `,
      [
        ma_phongban,
        ten_phongban,
        truongphong_id || null,
        ngay_thanh_lap || null,
      ]
    );

    // ✅ nếu có trưởng phòng -> gợi ý auto gán nhân viên thành quản lý phòng này
    if (truongphong_id) {
      const [nvRows] = await db.execute(
        `SELECT ma_nhanvien, role FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
        [truongphong_id]
      );

      if (nvRows.length > 0) {
        const r = normalizeRole(nvRows[0].role);

        // không đụng admin
        if (!r.includes("admin")) {
          await db.execute(
            `
            UPDATE nhanvien 
            SET ma_phongban = ?, role = 'quan ly'
            WHERE ma_nhanvien = ?
            `,
            [ma_phongban, truongphong_id]
          );
        }
      }
    }

    // ✅ auto sync chat
    try {
      await ensureAdminManagerGroup(db);
      await ensureDepartmentRoom(db, ma_phongban);
    } catch (syncErr) {
      console.error("⚠️ Lỗi auto-sync chat (thêm phòng ban):", syncErr.message);
    }

    res.status(201).json({ message: "Thêm phòng ban thành công!" });
  } catch (err) {
    console.error("❌ Lỗi khi thêm phòng ban:", err);
    res.status(500).json({
      error: "Lỗi server khi thêm phòng ban",
      details: err.message,
    });
  }
});

// ============================================
// POST cập nhật phòng ban
// giữ route cũ: /capnhat
// ============================================
app.post("/capnhat", async (req, res) => {
  try {
    const { ma_phongban, ten_phongban, truongphong_id, ngay_thanh_lap } =
      req.body;

    if (!ma_phongban || !ten_phongban) {
      return res.status(400).json({ error: "Thiếu mã hoặc tên phòng ban." });
    }

    // check phòng tồn tại
    const [check] = await db.execute(
      "SELECT * FROM phongban WHERE ma_phongban = ? LIMIT 1",
      [ma_phongban]
    );

    if (check.length === 0) {
      return res.status(404).json({ error: "Phòng ban không tồn tại." });
    }

    // cập nhật phòng ban
    await db.execute(
      `
      UPDATE phongban 
      SET ten_phongban = ?, truongphong_id = ?, ngay_thanh_lap = ?
      WHERE ma_phongban = ?
      `,
      [
        ten_phongban,
        truongphong_id || null,
        ngay_thanh_lap || null,
        ma_phongban,
      ]
    );

    // ✅ nếu có trưởng phòng -> đồng bộ nhân viên trưởng phòng
    if (truongphong_id) {
      const [nvRows] = await db.execute(
        `SELECT ma_nhanvien, role FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
        [truongphong_id]
      );

      if (nvRows.length > 0) {
        const r = normalizeRole(nvRows[0].role);
        if (!r.includes("admin")) {
          await db.execute(
            `
            UPDATE nhanvien
            SET ma_phongban = ?, role = 'quan ly'
            WHERE ma_nhanvien = ?
            `,
            [ma_phongban, truongphong_id]
          );
        }
      }
    }

    // ✅ auto sync chat:
    // - đảm bảo nhóm quản lý tồn tại
    // - đảm bảo room phòng ban tồn tại và update tên theo ten_phongban mới
    try {
      await ensureAdminManagerGroup(db);
      await ensureDepartmentRoom(db, ma_phongban);
    } catch (syncErr) {
      console.error(
        "⚠️ Lỗi auto-sync chat (cập nhật phòng ban):",
        syncErr.message
      );
    }

    res.json({ message: "Cập nhật phòng ban thành công!" });
  } catch (err) {
    console.error("❌ Lỗi cập nhật phòng ban:", err);
    res.status(500).json({ error: "Lỗi server", details: err.message });
  }
});

const PORT = 5009;
app.listen(PORT, () => {
  console.log(`✅ thempb_api chạy tại http://localhost:${PORT}`);
});
