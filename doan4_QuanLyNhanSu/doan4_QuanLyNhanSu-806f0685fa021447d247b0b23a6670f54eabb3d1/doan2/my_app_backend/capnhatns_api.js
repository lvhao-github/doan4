const express = require("express");
const cors = require("cors");
const bcrypt = require("bcrypt");
const connectDB = require("./db");
const logAudit = require("./utils/auditLog");

// ✅ auto chat
const {
  ensureAdminManagerGroup,
  ensureDepartmentRoom,
} = require("./utils/chatAuto");

const app = express();
app.use(cors());
app.use(express.json());

let db;

// format date để tránh lỗi ISO string
const formatDate = (value) => {
  if (value && typeof value === "string" && value.includes("T")) {
    return value.split("T")[0];
  }
  return value;
};

connectDB()
  .then((database) => {
    db = database;
    console.log("✅ capnhatns_api kết nối database thành công!");
  })
  .catch((err) => {
    console.error("❌ Không thể kết nối database:", err.message);
    process.exit(1);
  });

// ============================================
// Lấy danh sách nhân viên (lọc + tìm kiếm)
// ============================================
app.get("/dsnhanvien", async (req, res) => {
  try {
    const {
      keyword = "",
      ma_phongban = "",
      role = "",
      filter_phongban = "",
      filter_trangthai = "",
      filter_chucvu = "",
    } = req.query;

    let query = "SELECT ma_nhanvien, ho, ten FROM nhanvien WHERE 1=1";
    const params = [];

    // nếu là quản lý -> chỉ thấy nhân sự phòng mình
    if (role === "quan ly" && ma_phongban) {
      query += " AND ma_phongban = ?";
      params.push(ma_phongban);
    }

    // keyword
    if (keyword.trim()) {
      query += " AND (ma_nhanvien LIKE ? OR ho LIKE ? OR ten LIKE ?)";
      params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }

    // filter phòng ban dropdown
    if (filter_phongban) {
      query += " AND ma_phongban = ?";
      params.push(filter_phongban);
    }

    // filter trạng thái
    if (filter_trangthai !== "") {
      query += " AND trang_thai = ?";
      params.push(filter_trangthai);
    }

    // filter chức vụ
    if (filter_chucvu) {
      query += " AND ma_chucvu = ?";
      params.push(filter_chucvu);
    }

    query += " ORDER BY ho, ten";

    const [rows] = await db.execute(query, params);
    res.json(rows);
  } catch (err) {
    console.error("❌ Lỗi lấy danh sách nhân viên:", err);
    res.status(500).json({ error: "Lỗi server khi lấy danh sách nhân viên." });
  }
});

// ============================================
// Lấy chi tiết nhân viên
// ============================================
app.get("/nhansu/:ma_nhanvien", async (req, res) => {
  try {
    const { ma_nhanvien } = req.params;

    const [rows] = await db.execute(
      `SELECT nv.*, pb.ten_phongban 
       FROM nhanvien nv 
       LEFT JOIN phongban pb ON nv.ma_phongban = pb.ma_phongban 
       WHERE nv.ma_nhanvien = ?`,
      [ma_nhanvien]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "Không tìm thấy nhân viên." });
    }

    res.json(rows[0]);
  } catch (err) {
    console.error("❌ Lỗi lấy thông tin nhân viên:", err);
    res.status(500).json({ error: "Lỗi server." });
  }
});

// ============================================
// Cập nhật nhân viên
// ============================================
app.put("/nhansu/:ma_nhanvien", async (req, res) => {
  try {
    const { ma_nhanvien } = req.params;

    const {
      ho,
      ten,
      password,
      gioi_tinh,
      ngay_sinh,
      ngay_vao_lam,
      sdt,
      luong_cb,
      ma_chucvu,
      trang_thai,

      // UI của bạn dùng ten_phongban để map -> ma_phongban
      ten_phongban,

      // role account
      role,

      // audit + quyền
      nguoi_thuchien,
      role_nguoi_tao, // người đang sửa

    } = req.body;

    // 1) lấy dữ liệu cũ
    const [oldRows] = await db.execute(
      "SELECT * FROM nhanvien WHERE ma_nhanvien = ?",
      [ma_nhanvien]
    );
    if (oldRows.length === 0) {
      return res.status(404).json({ error: "Nhân viên không tồn tại." });
    }

    const oldData = oldRows[0];

    // 2) kiểm tra quyền sửa admin/quan ly
    if (oldData.role === "admin" && role_nguoi_tao !== "admin") {
      return res.status(403).json({
        error: "Chỉ admin mới được phép chỉnh sửa tài khoản admin!",
      });
    }

    if (oldData.role === "quan ly" && role_nguoi_tao !== "admin") {
      return res.status(403).json({
        error: "Chỉ admin mới được phép chỉnh sửa tài khoản quản lý!",
      });
    }

    // 3) xác định ma_phongban mới (nếu có đổi theo tên phòng ban)
    let ma_phongban_new = oldData.ma_phongban;

    if (ten_phongban) {
      const [pbRows] = await db.execute(
        "SELECT ma_phongban FROM phongban WHERE ten_phongban = ? LIMIT 1",
        [ten_phongban]
      );
      if (pbRows.length > 0) {
        ma_phongban_new = pbRows[0].ma_phongban;
      }
    }

    // 4) so sánh field thay đổi
    const fields = [];
    const values = [];
    const changes = {};

    const updateField = async (key, newValue, hash = false) => {
      if (
        newValue !== undefined &&
        newValue !== "" &&
        newValue !== oldData[key]
      ) {
        const val = hash ? await bcrypt.hash(newValue, 10) : newValue;
        fields.push(`\`${key}\` = ?`);
        values.push(val);
        changes[key] = {
          old: oldData[key],
          new: hash ? "[BCRYPTED]" : newValue,
        };
      }
    };

    await updateField("ho", ho);
    await updateField("ten", ten);
    await updateField("gioi_tinh", gioi_tinh);
    await updateField("ngay_sinh", formatDate(ngay_sinh));
    await updateField("ngay_vao_lam", formatDate(ngay_vao_lam));
    await updateField("sdt", sdt);
    await updateField("luong_cb", luong_cb);
    await updateField("ma_chucvu", ma_chucvu);
    await updateField("trang_thai", trang_thai);
    await updateField("password", password, true);

    // ✅ update phòng ban nếu có thay đổi
    if (ma_phongban_new && ma_phongban_new !== oldData.ma_phongban) {
      fields.push("`ma_phongban` = ?");
      values.push(ma_phongban_new);
      changes["ma_phongban"] = {
        old: oldData.ma_phongban,
        new: ma_phongban_new,
      };
    }

    // ✅ update role nếu có thay đổi
    if (role && role !== oldData.role) {
      fields.push("`role` = ?");
      values.push(role);
      changes["role"] = {
        old: oldData.role,
        new: role,
      };
    }

    // 5) nếu không đổi gì
    if (fields.length === 0) {
      try {
        await logAudit(db, {
          actionType: "NO_CHANGE",
          tableName: "nhanvien",
          recordId: ma_nhanvien,
          performedBy: nguoi_thuchien || "unknown",
          changes: {},
        });
      } catch (e) {}

      return res.status(200).json({ message: "Không có thay đổi." });
    }

    // 6) update DB
    await db.execute(
      `UPDATE nhanvien SET ${fields.join(", ")} WHERE ma_nhanvien = ?`,
      [...values, ma_nhanvien]
    );

    // 7) ✅ auto sync chat theo thay đổi
    try {
      // luôn đảm bảo nhóm quản lý tồn tại (an toàn)
      await ensureAdminManagerGroup(db);

      // nếu đổi phòng ban -> đảm bảo room dept mới tồn tại
      if (changes.ma_phongban) {
        await ensureDepartmentRoom(db, ma_phongban_new);
      }
    } catch (syncErr) {
      console.error("⚠️ Lỗi auto-sync chat (update nhân sự):", syncErr.message);
    }

    // 8) audit log UPDATE
    try {
      await logAudit(db, {
        actionType: "UPDATE",
        tableName: "nhanvien",
        recordId: ma_nhanvien,
        performedBy: nguoi_thuchien || "unknown",
        changes,
      });
    } catch (logErr) {
      console.error("⚠️ Không thể ghi log thay đổi:", logErr.message);
    }

    res.status(200).json({ message: "Cập nhật thành công!" });
  } catch (err) {
    console.error("❌ Lỗi cập nhật nhân viên:", err);
    res.status(500).json({
      error: "Lỗi máy chủ khi cập nhật.",
      detail: err.message,
    });
  }
});

// ============================================
// Lấy lịch sử audit logs
// ============================================
app.get("/audit-logs/:ma_nhanvien", async (req, res) => {
  const { ma_nhanvien } = req.params;

  try {
    const [logs] = await db.execute(
      `SELECT * FROM audit_logs 
       WHERE table_name = 'nhanvien' AND record_id = ? 
       ORDER BY created_at DESC`,
      [ma_nhanvien]
    );
    res.json(logs);
  } catch (err) {
    console.error("❌ Lỗi truy vấn audit logs:", err.message);
    res.status(500).json({ error: "Lỗi khi lấy lịch sử chỉnh sửa." });
  }
});

const PORT = 5001;
app.listen(PORT, () => {
  console.log(`✅ capnhatns_api chạy tại http://localhost:${PORT}`);
});
