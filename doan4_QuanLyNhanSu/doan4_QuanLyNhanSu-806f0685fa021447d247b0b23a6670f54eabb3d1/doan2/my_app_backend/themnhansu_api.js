const express = require("express");
const cors = require("cors");
const connectDB = require("./db");
const bcrypt = require("bcrypt");

// ✅ auto chat
const {
  ensureAdminManagerGroup,
  ensureDepartmentRoom,
} = require("./utils/chatAuto");

const app = express();
app.use(cors());
app.use(express.json());

let db;

connectDB()
  .then((database) => {
    db = database;
    console.log("✅ themnhansu_api kết nối database thành công!");
  })
  .catch((err) => {
    console.error("❌ Lỗi kết nối database:", err.message);
  });

// =============================
// Lấy danh sách phòng ban
// =============================
app.get("/phongban", async (req, res) => {
  try {
    const [rows] = await db.execute(
      "SELECT ma_phongban, ten_phongban FROM phongban"
    );
    res.json(rows);
  } catch (err) {
    console.error("Lỗi lấy phòng ban:", err);
    res.status(500).json({ error: "Không thể lấy danh sách phòng ban." });
  }
});

// =============================
// Lấy danh sách chức vụ
// =============================
app.get("/chucvu", async (req, res) => {
  try {
    const [rows] = await db.execute("SELECT ma_chucvu, ten_chucvu FROM chucvu");
    res.json(rows);
  } catch (err) {
    console.error("Lỗi lấy chức vụ:", err);
    res.status(500).json({ error: "Không thể lấy danh sách chức vụ." });
  }
});

// =============================
// API thêm nhân sự + audit log
// + auto sync chat
// =============================
app.post("/themnhansu", async (req, res) => {
  const {
    ten,
    ma_nhanvien,
    password,
    sdt,
    ma_chucvu,
    gioi_tinh,
    trang_thai,
    ma_phongban,
    ngay_sinh,
    ngay_vao_lam,
    role,
    luong_cb,

    // audit / quyền
    ma_nhanvien_nguoi_tao,
    role_nguoi_tao,
    ma_phongban_nguoi_tao,
  } = req.body;

  // validate bắt buộc
  if (!ten || !ma_nhanvien || !password || !ma_chucvu || !luong_cb || !ma_phongban) {
    return res.status(400).json({ error: "Thiếu thông tin bắt buộc." });
  }

  // quyền: quản lý chỉ tạo trong phòng mình
  if (role_nguoi_tao === "quan ly" && ma_phongban !== ma_phongban_nguoi_tao) {
    return res
      .status(403)
      .json({ error: "Quản lý chỉ được tạo nhân sự trong cùng phòng ban." });
  }

  try {
    // kiểm tra trùng mã nhân viên
    const [checkNv] = await db.execute(
      "SELECT ma_nhanvien FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1",
      [ma_nhanvien]
    );
    if (checkNv.length > 0) {
      return res.status(409).json({ error: "Mã nhân viên đã tồn tại." });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    // 1) Thêm nhân sự
    await db.execute(
      `INSERT INTO nhanvien 
       (ten, ma_nhanvien, password, sdt, ma_chucvu, gioi_tinh, trang_thai, ma_phongban, ngay_sinh, ngay_vao_lam, role, luong_cb)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ten,
        ma_nhanvien,
        hashedPassword,
        sdt || null,
        ma_chucvu,
        gioi_tinh || null,
        trang_thai ?? 1,
        ma_phongban,
        ngay_sinh || null,
        ngay_vao_lam || null,
        role || "nhan su",
        luong_cb,
      ]
    );

    // 2) ✅ Đồng bộ room nhóm
    // - Đảm bảo nhóm quản lý luôn tồn tại
    await ensureAdminManagerGroup(db);

    // - Đảm bảo room phòng ban mà nhân sự thuộc về tồn tại
    await ensureDepartmentRoom(db, ma_phongban);

    // 3) Audit log
    try {
      await db.execute(
        `INSERT INTO audit_logs 
         (action_type, table_name, record_id, performed_by, changes) 
         VALUES (?, ?, ?, ?, ?)`,
        [
          "INSERT",
          "nhanvien",
          ma_nhanvien,
          ma_nhanvien_nguoi_tao || "unknown",
          JSON.stringify({
            ma_nhanvien_moi: ma_nhanvien,
            ten,
            phongban: ma_phongban,
            chucvu: ma_chucvu,
            role: role || "nhan su",
          }),
        ]
      );
    } catch (logErr) {
      console.error("⚠️ Không thể ghi audit log:", logErr.message);
    }

    res.json({ message: "Thêm nhân sự thành công." });
  } catch (error) {
    console.error("Lỗi thêm nhân sự:", error);
    res.status(500).json({ error: "Lỗi server khi thêm nhân sự." });
  }
});

const PORT = 5004;
app.listen(PORT, () => {
  console.log(`✅ themnhansu_api chạy tại http://localhost:${PORT}`);
});
