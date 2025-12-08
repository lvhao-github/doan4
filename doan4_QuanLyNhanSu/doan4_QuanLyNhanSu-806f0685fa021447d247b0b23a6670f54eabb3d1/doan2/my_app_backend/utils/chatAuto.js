// utils/chatAuto.js

async function ensureAdminManagerGroup(db) {
  // ✅ Đừng check cứng theo room_name nữa
  const [rows] = await db.execute(
    `
    SELECT room_id, room_name
    FROM chat_room
    WHERE room_type = 'admin_manager'
    LIMIT 1
    `
  );

  if (rows.length === 0) {
    await db.execute(
      `
      INSERT INTO chat_room (room_name, room_type, ma_phongban)
      VALUES (?, 'admin_manager', NULL)
      `,
      ["Nhóm Quản lý"]
    );
    return;
  }

  // ✅ Nếu có nhưng tên sai -> update lại chuẩn
  const room = rows[0];
  if (room.room_name !== "Nhóm Quản lý") {
    await db.execute(
      `UPDATE chat_room SET room_name = ? WHERE room_id = ?`,
      ["Nhóm Quản lý", room.room_id]
    );
  }
}

async function ensureDepartmentRoom(db, ma_phongban) {
  if (!ma_phongban) return;

  // lấy tên phòng ban
  const [pbRows] = await db.execute(
    `
    SELECT ten_phongban 
    FROM phongban 
    WHERE ma_phongban = ? 
    LIMIT 1
    `,
    [ma_phongban]
  );

  const tenPhong = pbRows[0]?.ten_phongban || `Phòng ${ma_phongban}`;

  // kiểm tra room phòng ban
  const [roomRows] = await db.execute(
    `
    SELECT room_id, room_name
    FROM chat_room
    WHERE room_type = 'department' AND ma_phongban = ?
    LIMIT 1
    `,
    [ma_phongban]
  );

  if (roomRows.length === 0) {
    await db.execute(
      `
      INSERT INTO chat_room (room_name, room_type, ma_phongban)
      VALUES (?, 'department', ?)
      `,
      [tenPhong, ma_phongban]
    );
  } else {
    // nếu đổi tên phòng ban -> update tên room
    if (roomRows[0].room_name !== tenPhong) {
      await db.execute(
        `UPDATE chat_room SET room_name = ? WHERE room_id = ?`,
        [tenPhong, roomRows[0].room_id]
      );
    }
  }
}

module.exports = {
  ensureAdminManagerGroup,
  ensureDepartmentRoom,
};
