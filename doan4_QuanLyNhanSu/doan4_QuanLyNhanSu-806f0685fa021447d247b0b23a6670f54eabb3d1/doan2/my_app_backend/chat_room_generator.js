const mysql = require("mysql2");

const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "12345",
  database: "quanlynhansu",
});

db.connect((err) => {
  if (err) throw err;
  console.log("✅ Đã kết nối MySQL");
});

// =============================================
//  LẤY DANH SÁCH QUẢN LÝ, ADMIN, NHÂN VIÊN, PHÒNG BAN
// =============================================
const getManagers = `SELECT ma_nhanvien, ten FROM nhanvien WHERE role LIKE '%quan%'`;
const getAdmin = `SELECT ma_nhanvien, ten FROM nhanvien WHERE role LIKE '%admin%' LIMIT 1`;
const getDepartments = `SELECT * FROM phongban`;

// =============================================
//  TẠO PHÒNG CHAT
// =============================================

db.query(getAdmin, (err, adminRows) => {
  if (err) throw err;

  if (adminRows.length === 0) {
    console.log("❌ Không tìm thấy Admin trong bảng nhanvien");
    process.exit();
  }

  const admin = adminRows[0];

  // ---- Tạo phòng Admin ↔ Quản lý ----
  db.query(getManagers, (err, managerRows) => {
    if (err) throw err;

    managerRows.forEach((m) => {
      const roomName = `Admin ↔ ${m.ten}`;
      const sql = `INSERT INTO chat_room (room_name, room_type) VALUES (?, 'admin_manager')`;

      db.query(sql, [roomName]);
    });

    console.log("✅ Đã tạo phòng chat Admin ↔ Quản lý");
  });

  // ---- Tạo phòng ban ----
  db.query(getDepartments, (err, deptRows) => {
    if (err) throw err;

    deptRows.forEach((dept) => {
      const sql = `
        INSERT INTO chat_room (room_name, room_type, ma_phongban)
        VALUES (?, 'department', ?)
      `;

      db.query(sql, [dept.ten_phongban, dept.ma_phongban]);
    });

    console.log("✅ Đã tạo phòng chat phòng ban");

    console.log("🎉 XONG! Hãy kiểm tra bảng chat_room.");
    process.exit();
  });
});
