import React, { useEffect, useMemo, useState } from "react";
import axios from "axios";
import ChatPage from "./ChatPage";

const CHAT_API_BASE = "http://localhost:5015/api/chat";

function safeParse(json) {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export default function ChatPageWrapper() {
  const user = useMemo(() => safeParse(localStorage.getItem("user")), []);
  const userId =
    user?.ma_nhanvien || user?.maNhanVien || user?.id || user?.username || "";

  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(true);

  // ✅ Load rooms user được phép thấy
  useEffect(() => {
    let mounted = true;

    async function loadRooms() {
      if (!userId) {
        if (mounted) {
          setRooms([]);
          setLoading(false);
        }
        return;
      }

      try {
        setLoading(true);
        const res = await axios.get(`${CHAT_API_BASE}/rooms/${userId}`);
        if (mounted) setRooms(res.data || []);
      } catch (err) {
        console.error("❌ load rooms error:", err);
        if (mounted) setRooms([]);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    loadRooms();

    return () => {
      mounted = false;
    };
  }, [userId]);

  // ✅ AUTO CLEAR: vào trang chat là đánh dấu đã đọc tất cả rooms thấy được
  useEffect(() => {
    let mounted = true;

    async function markAllRead() {
      if (!userId || !rooms.length) return;

      try {
        // chạy tuần tự để đỡ spam DB
        for (const r of rooms) {
          if (!mounted) break;
          await axios.post(`${CHAT_API_BASE}/mark-read`, {
            userId,
            roomId: r.room_id,
          });
        }
      } catch (err) {
        // không chặn UI nếu lỗi
        console.warn("⚠️ markAllRead error:", err?.message);
      }
    }

    markAllRead();

    return () => {
      mounted = false;
    };
  }, [userId, rooms]);

  if (!userId) {
    return (
      <div style={{ padding: 16 }}>
        <h5>Bạn chưa đăng nhập hoặc thiếu thông tin user.</h5>
      </div>
    );
  }

  // ✅ Truyền props cho ChatPage (nếu ChatPage của bạn nhận props thì dùng)
  // Nếu ChatPage hiện tại không nhận props, cũng không sao.
  return (
    <ChatPage
      user={user}
      userId={userId}
      initialRooms={rooms}
      loadingRoomsFromWrapper={loading}
    />
  );
}
