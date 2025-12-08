const express = require("express");
const http = require("http");
const socketio = require("socket.io");
const mysql = require("mysql2");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

// HTTP server + socket server
const server = http.createServer(app);
const io = socketio(server, {
  cors: { origin: "*" },
});

// Kết nối database
const db = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "12345",  // nhập mật khẩu mysql
  database: "quanlynhansu",
});

db.connect((err) => {
  if (err) console.log("❌ Lỗi MySQL:", err);
  else console.log("✅ Đã kết nối MySQL trong Chat Server");
});

// Socket.IO events
io.on("connection", (socket) => {
  console.log("🔵 Client connected:", socket.id);

  socket.on("joinRoom", (roomId) => {
    console.log(`➡️ Client joined room ${roomId}`);
    socket.join(roomId);
  });

  socket.on("sendMessage", (msg) => {
    console.log("📩 Tin nhắn nhận từ client:", msg);

    const { room_id, sender_id, content } = msg;

    // lưu DB
    db.query(
      "INSERT INTO chat_message (room_id, sender_id, content) VALUES (?, ?, ?)",
      [room_id, sender_id, content],
      (err) => {
        if (err) console.log("❌ Lỗi lưu DB:", err);
      }
    );

    // gửi real-time cho các client trong room
    io.to(room_id).emit("receiveMessage", msg);
  });

  socket.on("disconnect", () => {
    console.log("🔴 Client disconnected:", socket.id);
  });
});

// chạy server realtime
const PORT = 5050;
server.listen(PORT, () => {
  console.log(`🚀 Chat realtime server đang chạy tại http://localhost:${PORT}`);
});
