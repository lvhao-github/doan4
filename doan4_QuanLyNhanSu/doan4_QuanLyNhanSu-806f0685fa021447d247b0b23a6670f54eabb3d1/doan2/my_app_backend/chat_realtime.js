// my_app_backend/chat_realtime.js

const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");
const mysql = require("mysql2/promise");

const app = express();
app.use(cors());
app.use(express.json());

// 🔐 SỬA LẠI CHO ĐÚNG TÀI KHOẢN MYSQL CỦA BẠN
const db = mysql.createPool({
  host: "localhost",
  user: "root",
  password: "12345", // ← mật khẩu MySQL
  database: "quanlynhansu",
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

// ===================================================
// Helpers
// ===================================================
const normalizeRole = (r = "") =>
  String(r).toLowerCase().replace(/_/g, " ").replace(/\s+/g, " ").trim();

async function getUser(userId) {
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

async function getDepartmentName(ma_phongban) {
  if (!ma_phongban) return "";
  const [rows] = await db.execute(
    `SELECT ten_phongban FROM phongban WHERE ma_phongban = ? LIMIT 1`,
    [ma_phongban]
  );
  return rows[0]?.ten_phongban || String(ma_phongban);
}

async function getRoom(roomId) {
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

// Quyền gửi tin nhắn theo room_type + role/phòng ban
async function canSendMessage(room, senderId) {
  const sender = await getUser(senderId);
  if (!sender) {
    return { ok: false, message: "Không tìm thấy người gửi." };
  }

  const role = normalizeRole(sender.role);

  // 1) Department room
  if (room.room_type === "department") {
    // admin được gửi tất cả phòng
    if (role.includes("admin")) return { ok: true };

    // không đúng phòng ban thì chặn
    if (
      !sender.ma_phongban ||
      String(sender.ma_phongban) !== String(room.ma_phongban)
    ) {
      const tenPhong = await getDepartmentName(room.ma_phongban);
      return {
        ok: false,
        message: `Bạn không còn thuộc phòng ban ${tenPhong} nên không thể gửi tin ở nhóm này.`,
      };
    }
    return { ok: true };
  }

  // 2) Admin-Manager group
  if (room.room_type === "admin_manager") {
    if (role.includes("admin") || role.includes("quan ly")) return { ok: true };
    return {
      ok: false,
      message: "Bạn không có quyền gửi tin trong nhóm quản lý.",
    };
  }

  // 3) Private room
  if (room.room_type === "private") {
    const uA = String(room.user_a || "");
    const uB = String(room.user_b || "");
    const sId = String(senderId);

    const otherId = sId === uA ? uB : sId === uB ? uA : null;
    if (!otherId) {
      return { ok: false, message: "Bạn không thuộc phòng chat này." };
    }

    const other = await getUser(otherId);
    if (!other) return { ok: false, message: "Không tìm thấy người nhận." };

    const otherRole = normalizeRole(other.role);

    // Admin chỉ chat riêng với quản lý
    if (role.includes("admin")) {
      if (otherRole.includes("quan ly")) return { ok: true };
      return { ok: false, message: "Admin chỉ được chat riêng với quản lý." };
    }

    // quản lý/nhân sự không chat admin
    if (otherRole.includes("admin")) {
      return { ok: false, message: "Bạn không được chat riêng với admin." };
    }

    // quản lý/nhân sự chỉ chat cùng phòng ban
    if (
      sender.ma_phongban &&
      other.ma_phongban &&
      String(sender.ma_phongban) === String(other.ma_phongban)
    ) {
      return { ok: true };
    }

    const tenPhongMoi = await getDepartmentName(other.ma_phongban);
    return {
      ok: false,
      message: `Nhân viên không còn ở phòng ban ${tenPhongMoi}.`,
    };
  }

  // default allow
  return { ok: true };
}

// Lấy lại message vừa insert (an toàn, chỉ select các field chắc chắn có)
async function fetchFullMessage(messageId) {
  const [rows] = await db.execute(
    `
    SELECT 
      m.id,
      m.room_id,
      m.sender_id,
      m.content,
      m.sent_at,
      n.ten          AS sender_name,
      p.ten_phongban AS sender_department
    FROM chat_message m
    LEFT JOIN nhanvien n  ON m.sender_id = n.ma_nhanvien
    LEFT JOIN phongban p  ON n.ma_phongban = p.ma_phongban
    WHERE m.id = ?
    LIMIT 1
    `,
    [messageId]
  );
  return rows[0] || null;
}

// ===================================================
// Socket events
// ===================================================
io.on("connection", (socket) => {
  console.log("🟢 Client connected:", socket.id);

  // client join room
  socket.on("join_room", (roomId) => {
    if (!roomId) return;
    console.log("➡️ Client joined room", roomId);
    socket.join(String(roomId));
  });

  // =========================
  // SEND MESSAGE (✅ có chặn quyền)
  // =========================
  socket.on("send_message", async (msg) => {
    console.log("📩 Tin nhắn nhận từ client:", msg);
    const { room_id, sender_id, content } = msg || {};

    if (!room_id || !sender_id || !content?.trim()) {
      console.log("⚠️ Thiếu dữ liệu tin nhắn");
      return;
    }

    try {
      const room = await getRoom(room_id);
      if (!room) {
        socket.emit("send_error", {
          room_id,
          message: "Phòng chat không tồn tại.",
        });
        return;
      }

      // ✅ chặn theo phòng ban/role
      const check = await canSendMessage(room, sender_id);
      if (!check.ok) {
        socket.emit("send_error", {
          room_id,
          message: check.message || "Bạn không có quyền gửi tin nhắn.",
        });
        return;
      }

      // 1) lưu DB
      const [result] = await db.execute(
        "INSERT INTO chat_message (room_id, sender_id, content) VALUES (?, ?, ?)",
        [room_id, sender_id, content.trim()]
      );
      const insertedId = result.insertId;

      // 2) lấy lại message kèm tên + phòng ban
      const fullMsg = await fetchFullMessage(insertedId);

      // 3) broadcast realtime
      io.to(String(room_id)).emit("receive_message", fullMsg || {
        id: insertedId,
        room_id,
        sender_id,
        content: content.trim(),
        sent_at: new Date(),
      });
    } catch (err) {
      console.error("❌ Lỗi khi lưu / gửi tin nhắn:", err);
      socket.emit("send_error", {
        room_id,
        message: "Lỗi server khi gửi tin nhắn.",
      });
    }
  });

  // =========================
  // DELIVERED (optional)
  // =========================
  socket.on("message_delivered", async (payload) => {
    try {
      const { messageId } = payload || {};
      if (!messageId) return;

      // thử update delivered_at nếu DB có cột
      let deliveredAt = new Date();
      try {
        await db.execute(
          "UPDATE chat_message SET delivered_at = NOW() WHERE id = ?",
          [messageId]
        );
      } catch (e) {
        // nếu DB chưa có cột delivered_at thì bỏ qua
      }

      io.emit("message_status", {
        id: messageId,
        delivered_at: deliveredAt,
      });
    } catch (err) {
      console.error("message_delivered error:", err.message);
    }
  });

  // =========================
  // READ ROOM (optional)
  // =========================
  socket.on("message_read", async (payload) => {
    try {
      const { room_id, user_id } = payload || {};
      if (!room_id || !user_id) return;

      const readAt = new Date();

      // thử update read_at cho các tin nhắn trong room (nếu DB có cột)
      try {
        await db.execute(
          `
          UPDATE chat_message 
          SET read_at = NOW()
          WHERE room_id = ? AND sender_id <> ?
          `,
          [room_id, user_id]
        );
      } catch (e) {
        // nếu DB chưa có cột read_at thì bỏ qua
      }

      // broadcast cho những người đang ở room
      io.to(String(room_id)).emit("room_read", {
        room_id,
        user_id,
        read_at: readAt,
      });
    } catch (err) {
      console.error("message_read error:", err.message);
    }
  });

  // =========================
  // REVOKE MESSAGE (✅ thu hồi realtime)
  // =========================
  socket.on("revoke_message", async (payload) => {
    try {
      const { messageId, userId } = payload || {};
      if (!messageId || !userId) return;

      const revokedText = "Tin nhắn đã thu hồi";
      const revokedAt = new Date();

      // 1) cố gắng update đủ cột nếu có
      let updated = false;

      try {
        const [rs] = await db.execute(
          `
          UPDATE chat_message
          SET is_revoked = 1, content = ?, revoked_at = NOW()
          WHERE id = ? AND sender_id = ?
          `,
          [revokedText, messageId, userId]
        );
        updated = rs.affectedRows > 0;
      } catch (e) {
        // fallback nếu không có is_revoked/revoked_at
      }

      // 2) fallback tối thiểu: update content
      if (!updated) {
        try {
          const [rs2] = await db.execute(
            `
            UPDATE chat_message
            SET content = ?
            WHERE id = ? AND sender_id = ?
            `,
            [revokedText, messageId, userId]
          );
          updated = rs2.affectedRows > 0;
        } catch (e2) {}
      }

      if (!updated) {
        // không cho thu hồi tin người khác
        socket.emit("send_error", {
          room_id: null,
          message: "Không thể thu hồi tin nhắn này.",
        });
        return;
      }

      const fullMsg = await fetchFullMessage(messageId);

      // broadcast cho tất cả client
      io.emit("message_revoked", {
        id: messageId,
        content: revokedText,
        revoked_at: revokedAt,
        ...(fullMsg ? { room_id: fullMsg.room_id } : {}),
      });
    } catch (err) {
      console.error("revoke_message error:", err.message);
    }
  });

  socket.on("disconnect", () => {
    console.log("🔴 Client disconnected:", socket.id);
  });
});

const PORT = 5050;
server.listen(PORT, () => {
  console.log(`🚀 Chat realtime server chạy tại http://localhost:${PORT}`);
});
