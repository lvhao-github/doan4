// my_app_backend/chat_api.js

const express = require("express");
const cors = require("cors");
const connectDB = require("./db");

// auto chat
const {
  ensureAdminManagerGroup,
  ensureDepartmentRoom,
} = require("./utils/chatAuto");

const app = express();
app.use(cors());
app.use(express.json());

let db;

const PORT = 5015;

const normalizeRole = (r = "") =>
  String(r).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

// ============================
// helpers
// ============================
async function getUserInfo(userId) {
  const [rows] = await db.execute(
    `
    SELECT ma_nhanvien, ten, role, ma_phongban
    FROM nhanvien
    WHERE ma_nhanvien = ?
    LIMIT 1
    `,
    [userId]
  );
  return rows[0] || null;
}

async function getUserName(userId) {
  const [rows] = await db.execute(
    "SELECT ten FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1",
    [userId]
  );
  return rows[0]?.ten || userId;
}

async function getRoomById(roomId) {
  const [rows] = await db.execute(
    `
    SELECT room_id, room_name, room_type, ma_phongban, user_a, user_b
    FROM chat_room
    WHERE room_id = ?
    LIMIT 1
    `,
    [roomId]
  );
  return rows[0] || null;
}

// unread count đơn giản dựa trên read_at
// (đủ dùng cho private; group sẽ là bản đơn giản)
async function attachUnreadCounts(rooms, userId) {
  if (!rooms?.length) return [];

  const out = [];
  for (const r of rooms) {
    try {
      const [cRows] = await db.execute(
        `
        SELECT COUNT(*) AS c
        FROM chat_message
        WHERE room_id = ?
          AND sender_id <> ?
          AND (read_at IS NULL)
          AND (is_revoked IS NULL OR is_revoked = 0 OR is_revoked = 1)
        `,
        [r.room_id, userId]
      );
      out.push({ ...r, unread_count: Number(cRows[0]?.c || 0) });
    } catch {
      // nếu DB bạn chưa có read_at/is_revoked thì vẫn trả 0 để không crash
      out.push({ ...r, unread_count: 0 });
    }
  }
  return out;
}

// ============================
// 1) rooms theo user + role
// ============================
app.get("/api/chat/rooms/:userId", async (req, res) => {
  try {
    const { userId } = req.params;
    if (!userId) return res.json([]);

    const me = await getUserInfo(userId);
    if (!me) return res.json([]);

    const roleNorm = normalizeRole(me.role);
    const ma_phongban = me.ma_phongban;

    // đảm bảo nhóm quản lý tồn tại nếu admin/quan ly
    if (roleNorm.includes("admin") || roleNorm.includes("quan ly")) {
      await ensureAdminManagerGroup(db);
    }

    // đảm bảo room phòng ban tồn tại cho người không phải admin
    if (!roleNorm.includes("admin") && ma_phongban) {
      await ensureDepartmentRoom(db, ma_phongban);
    }

    const rooms = [];

    // A) private rooms của chính user
    const [privateRows] = await db.execute(
      `
      SELECT room_id, room_name, room_type, ma_phongban
      FROM chat_room
      WHERE room_type = 'private'
        AND (user_a = ? OR user_b = ?)
      ORDER BY created_at DESC
      `,
      [userId, userId]
    );
    rooms.push(...privateRows);

    // B) admin_manager group
    if (roleNorm.includes("admin") || roleNorm.includes("quan ly")) {
      const [amRows] = await db.execute(
        `
        SELECT room_id, room_name, room_type, ma_phongban
        FROM chat_room
        WHERE room_type = 'admin_manager'
        LIMIT 1
        `
      );
      rooms.unshift(...amRows); // ưu tiên đầu
    }

    // C) department room
    // ✅ Admin KHÔNG thấy tất cả phòng ban nữa
    if (!roleNorm.includes("admin")) {
      if (ma_phongban) {
        const [deptRows] = await db.execute(
          `
          SELECT room_id, room_name, room_type, ma_phongban
          FROM chat_room
          WHERE room_type = 'department' AND ma_phongban = ?
          LIMIT 1
          `,
          [ma_phongban]
        );
        rooms.push(...deptRows);
      }
    }

    // loại trùng
    const map = new Map();
    rooms.forEach((r) => {
      if (r?.room_id) map.set(r.room_id, r);
    });

    // attach unread
    const finalRooms = await attachUnreadCounts([...map.values()], userId);

    res.json(finalRooms);
  } catch (err) {
    console.error("rooms error:", err);
    res.status(500).json({ error: "Lỗi lấy danh sách phòng chat" });
  }
});

// ============================
// 2) lịch sử tin nhắn
// ============================
app.get("/api/chat/messages/:roomId", async (req, res) => {
  try {
    const { roomId } = req.params;

    const [rows] = await db.execute(
      `
      SELECT 
        m.id,
        m.room_id,
        m.sender_id,
        m.content,
        m.sent_at,
        m.delivered_at,
        m.read_at,
        m.is_revoked,
        m.revoked_at,
        n.ten AS sender_name,
        p.ten_phongban AS sender_department
      FROM chat_message m
      LEFT JOIN nhanvien n ON m.sender_id = n.ma_nhanvien
      LEFT JOIN phongban p ON n.ma_phongban = p.ma_phongban
      WHERE m.room_id = ?
      ORDER BY m.sent_at ASC
      `,
      [roomId]
    );

    res.json(rows);
  } catch (err) {
    console.error("messages error:", err);
    res.status(500).json({ error: "Lỗi lấy tin nhắn" });
  }
});

// ============================
// 3) search user để chat riêng
// ============================
app.get("/api/chat/search-users", async (req, res) => {
  try {
    const { userId, keyword = "" } = req.query;
    if (!userId) return res.json([]);

    const me = await getUserInfo(userId);
    if (!me) return res.json([]);

    const roleNorm = normalizeRole(me.role);
    const ma_phongban = me.ma_phongban;
    const kw = String(keyword).trim();

    if (!kw) return res.json([]);

    let query = `
      SELECT 
        nv.ma_nhanvien, nv.ten, nv.role, nv.ma_phongban,
        pb.ten_phongban
      FROM nhanvien nv
      LEFT JOIN phongban pb ON nv.ma_phongban = pb.ma_phongban
      WHERE nv.ma_nhanvien <> ?
        AND (nv.ma_nhanvien LIKE ? OR nv.ten LIKE ?)
    `;
    const params = [userId, `%${kw}%`, `%${kw}%`];

    // Admin chỉ tìm quản lý
    if (roleNorm.includes("admin")) {
      query += " AND LOWER(nv.role) LIKE '%quan%ly%'";
    }
    // Quản lý chỉ tìm nhân sự trong phòng mình (không admin)
    else if (roleNorm.includes("quan ly")) {
      query += " AND nv.ma_phongban = ? AND LOWER(nv.role) NOT LIKE '%admin%'";
      params.push(ma_phongban);
    }
    // Nhân sự tìm đồng nghiệp cùng phòng (không admin)
    else {
      query += " AND nv.ma_phongban = ? AND LOWER(nv.role) NOT LIKE '%admin%'";
      params.push(ma_phongban);
    }

    query += " ORDER BY nv.ten ASC LIMIT 20";

    const [rows] = await db.execute(query, params);
    res.json(rows);
  } catch (err) {
    console.error("search-users error:", err);
    res.status(500).json({ error: "Lỗi tìm kiếm user" });
  }
});

// ============================
// 4) tạo / lấy private room
// ============================
app.post("/api/chat/private-room", async (req, res) => {
  try {
    const { userId, targetId } = req.body;
    if (!userId || !targetId) {
      return res.status(400).json({ error: "Thiếu userId/targetId" });
    }

    const a = String(userId);
    const b = String(targetId);
    const [u1, u2] = a < b ? [a, b] : [b, a];

    const [exists] = await db.execute(
      `
      SELECT room_id, room_name, room_type, ma_phongban
      FROM chat_room
      WHERE room_type = 'private' AND user_a = ? AND user_b = ?
      LIMIT 1
      `,
      [u1, u2]
    );

    if (exists.length > 0) return res.json(exists[0]);

    const name1 = await getUserName(u1);
    const name2 = await getUserName(u2);
    const roomName = `${name1} ↔ ${name2}`;

    const [result] = await db.execute(
      `
      INSERT INTO chat_room (room_name, room_type, ma_phongban, user_a, user_b)
      VALUES (?, 'private', NULL, ?, ?)
      `,
      [roomName, u1, u2]
    );

    res.json({
      room_id: result.insertId,
      room_name: roomName,
      room_type: "private",
      ma_phongban: null,
      unread_count: 0,
    });
  } catch (err) {
    console.error("private-room error:", err);
    res.status(500).json({ error: "Lỗi tạo phòng chat riêng" });
  }
});

// ============================
// 5) mark read
// - đơn giản: ưu tiên private
// ============================
app.post("/api/chat/mark-read", async (req, res) => {
  try {
    const { userId, roomId } = req.body;
    if (!userId || !roomId) return res.json({ ok: true });

    const room = await getRoomById(roomId);
    const roomType = room?.room_type || "";

    // Với private: set read_at cho tin không phải của mình
    // Với group: vẫn set read_at kiểu đơn giản (để badge về 0)
    await db.execute(
      `
      UPDATE chat_message
      SET read_at = NOW()
      WHERE room_id = ?
        AND sender_id <> ?
        AND read_at IS NULL
      `,
      [roomId, userId]
    );

    res.json({ ok: true, room_type: roomType });
  } catch (err) {
    console.error("mark-read error:", err);
    res.status(500).json({ error: "Lỗi mark read" });
  }
});

// ============================
// 6) ✅ THU HỒI TIN NHẮN
// ============================
app.post("/api/chat/revoke-message", async (req, res) => {
  try {
    const { userId, messageId } = req.body;

    if (!userId || !messageId) {
      return res.status(400).json({ error: "Thiếu userId/messageId" });
    }

    const [rows] = await db.execute(
      `
      SELECT id, room_id, sender_id, is_revoked
      FROM chat_message
      WHERE id = ?
      LIMIT 1
      `,
      [messageId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: "Tin nhắn không tồn tại" });
    }

    const msg = rows[0];

    if (String(msg.sender_id) !== String(userId)) {
      return res
        .status(403)
        .json({ error: "Bạn không có quyền thu hồi tin nhắn này" });
    }

    if (msg.is_revoked) {
      return res.json({
        ok: true,
        id: msg.id,
        room_id: msg.room_id,
        content: "Tin nhắn đã thu hồi",
      });
    }

    // ✅ không xoá record, chỉ đánh dấu thu hồi
    // ✅ để reload lịch sử vẫn thấy "Tin nhắn đã thu hồi"
    await db.execute(
      `
      UPDATE chat_message
      SET is_revoked = 1,
          revoked_at = NOW(),
          content = 'Tin nhắn đã thu hồi'
      WHERE id = ?
      `,
      [messageId]
    );

    // trả payload để frontend dùng nếu muốn
    res.json({
      ok: true,
      id: messageId,
      room_id: msg.room_id,
      content: "Tin nhắn đã thu hồi",
      revoked_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error("revoke-message error:", err);
    res.status(500).json({ error: "Lỗi thu hồi tin nhắn" });
  }
});

connectDB()
  .then((database) => {
    db = database;
    app.listen(PORT, () => {
      console.log(`✅ chat_api chạy tại http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("❌ Không thể kết nối database chat_api:", err.message);
  });
