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

// =============================
// XÓA NHÂN VIÊN
// =============================
app.delete("/xoanhanvien/:ma_nhanvien", async (req, res) => {
  const { ma_nhanvien } = req.params;

  if (!ma_nhanvien) {
    return res.status(400).json({ error: "Mã nhân viên không hợp lệ" });
  }

  let connection;
  try {
    connection = await connectDB();

    // lấy info cũ để biết phòng ban/role (phục vụ sync)
    const [oldRows] = await connection.execute(
      "SELECT ma_phongban, role FROM nhanvien WHERE ma_nhanvien = ?",
      [ma_nhanvien]
    );

    if (oldRows.length === 0) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    const oldData = oldRows[0];

    // xóa
    const [result] = await connection.execute(
      "DELETE FROM nhanvien WHERE ma_nhanvien = ?",
      [ma_nhanvien]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ message: "Không tìm thấy nhân viên" });
    }

    // ✅ auto sync chat:
    // - đảm bảo nhóm quản lý vẫn tồn tại
    // - đảm bảo nhóm phòng ban vẫn đúng tên (không bắt buộc nhưng an toàn)
    try {
      await ensureAdminManagerGroup(connection);
      if (oldData.ma_phongban) {
        await ensureDepartmentRoom(connection, oldData.ma_phongban);
      }
    } catch (syncErr) {
      console.error("⚠️ Lỗi auto-sync chat (xóa nhân sự):", syncErr.message);
    }

    res.status(200).json({ message: "Xoá thành công" });
  } catch (err) {
    console.error("❌ Lỗi khi xoá:", err);
    res.status(500).json({ error: "Lỗi xoá nhân viên" });
  } finally {
    if (connection) {
      await connection.end();
    }
  }
});

const PORT = 5006;
app.listen(PORT, () => {
  console.log(`✅ xoanhanvien chạy tại http://localhost:${PORT}`);
});
