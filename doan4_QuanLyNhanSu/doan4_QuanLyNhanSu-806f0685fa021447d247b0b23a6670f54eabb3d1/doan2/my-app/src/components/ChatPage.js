import React, { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { io } from "socket.io-client";

// ✅ giữ 1 socket global để tránh reconnect nhiều lần
const socket = io("http://localhost:5050", {
  transports: ["websocket", "polling"],
});

function ChatPage({ userId: propUserId, role: propRole }) {
  // fallback nếu wrapper chưa truyền
  const localUser = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem("user"));
    } catch {
      return null;
    }
  }, []);

  const userId = propUserId || localUser?.ma_nhanvien;
  const role = propRole || localUser?.role;

  const [rooms, setRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [activeRoomType, setActiveRoomType] = useState(null);

  const [messages, setMessages] = useState([]);
  const [content, setContent] = useState("");

  const [search, setSearch] = useState("");
  const [searchResults, setSearchResults] = useState([]);

  // ✅ click 1 lần để hiện nút thu hồi
  const [showRevokeFor, setShowRevokeFor] = useState(null);

  const API = "http://localhost:5015/api/chat";
  const msgBoxRef = useRef(null);

  const roleNorm = useMemo(
    () =>
      String(role || "")
        .toLowerCase()
        .replace(/_/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    [role]
  );

  // =========================
  // fetch rooms
  // =========================
  const fetchRooms = async () => {
    if (!userId) return;
    try {
      const res = await axios.get(`${API}/rooms/${userId}`);
      const list = Array.isArray(res.data) ? res.data : [];
      // đảm bảo unread_count luôn có
      setRooms(list.map((r) => ({ ...r, unread_count: r.unread_count || 0 })));
    } catch (e) {
      console.error("fetchRooms error:", e);
    }
  };

  useEffect(() => {
    fetchRooms();
    const t = setInterval(fetchRooms, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line
  }, [userId]);

  // =========================
  // auto scroll xuống cuối
  // =========================
  useEffect(() => {
    if (!msgBoxRef.current) return;
    msgBoxRef.current.scrollTop = msgBoxRef.current.scrollHeight;
  }, [messages]);

  // =========================
  // mark read API
  // =========================
  const markRead = async (roomId) => {
    if (!roomId || !userId) return;
    try {
      await axios.post(`${API}/mark-read`, { userId, roomId });
    } catch {
      // nếu bạn chưa làm endpoint này thì bỏ qua
    }

    setRooms((prev) =>
      prev.map((r) =>
        r.room_id === roomId ? { ...r, unread_count: 0 } : r
      )
    );
  };

  // =========================
  // load messages + join room
  // =========================
  const loadMessages = async (room) => {
    if (!room?.room_id) return;

    const roomId = room.room_id;

    setActiveRoom(roomId);
    setActiveRoomType(room.room_type || null);
    setShowRevokeFor(null);

    socket.emit("join_room", String(roomId));

    try {
      const res = await axios.get(`${API}/messages/${roomId}`);
      setMessages(Array.isArray(res.data) ? res.data : []);
    } catch (e) {
      console.error("loadMessages error:", e);
      setMessages([]);
    }

    await markRead(roomId);

    // ✅ báo realtime read (nếu server có xử lý)
    socket.emit("message_read", { room_id: roomId, user_id: userId });
  };

  // =========================
  // realtime handlers
  // =========================
  useEffect(() => {
    if (!userId) return;

    const onReceive = async (msg) => {
      if (!msg?.room_id) return;

      // ✅ nếu đúng room đang mở
      if (msg.room_id === activeRoom) {
        setMessages((prev) => [...prev, msg]);

        // auto mark read nếu không phải tin của mình
        if (msg.sender_id !== userId) {
          await markRead(activeRoom);
          socket.emit("message_read", {
            room_id: activeRoom,
            user_id: userId,
          });

          // ack delivered (nếu server có dùng)
          if (msg.id) socket.emit("message_delivered", { messageId: msg.id });
        }
      } else {
        // ✅ tăng unread cho room khác + tạo khác biệt trong list
        setRooms((prev) =>
          prev.map((r) =>
            r.room_id === msg.room_id
              ? { ...r, unread_count: (r.unread_count || 0) + 1 }
              : r
          )
        );
      }
    };

    // delivered update
    const onStatus = (payload) => {
      if (!payload?.id) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.id
            ? { ...m, delivered_at: payload.delivered_at || m.delivered_at }
            : m
        )
      );
    };

    // room read update
    const onRoomRead = (payload) => {
      if (!payload?.room_id) return;
      if (payload.room_id !== activeRoom) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.sender_id === userId
            ? { ...m, read_at: payload.read_at || m.read_at }
            : m
        )
      );
    };

    // revoke realtime
    const onRevoked = (payload) => {
      if (!payload?.id) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.id
            ? {
                ...m,
                is_revoked: 1,
                content: payload.content || "Tin nhắn đã thu hồi",
                revoked_at: payload.revoked_at || m.revoked_at,
              }
            : m
        )
      );
    };

    const onSendError = (e) => {
      alert(e?.message || "Không gửi được tin nhắn.");
    };

    socket.on("receive_message", onReceive);
    socket.on("message_status", onStatus);
    socket.on("room_read", onRoomRead);
    socket.on("message_revoked", onRevoked);
    socket.on("send_error", onSendError);

    return () => {
      socket.off("receive_message", onReceive);
      socket.off("message_status", onStatus);
      socket.off("room_read", onRoomRead);
      socket.off("message_revoked", onRevoked);
      socket.off("send_error", onSendError);
    };
  }, [activeRoom, userId]);

  // =========================
  // send message
  // =========================
  const sendMessage = () => {
    if (!content.trim() || !activeRoom || !userId) return;

    const msg = {
      room_id: activeRoom,
      sender_id: userId,
      content: content.trim(),
    };

    socket.emit("send_message", msg);
    setContent("");
    setShowRevokeFor(null);
  };

  // =========================
  // revoke message (UI cập nhật ngay)
  // =========================
  const revokeMessage = async (messageId) => {
    if (!messageId || !userId) return;

    try {
      await axios.post(`${API}/revoke-message`, { userId, messageId });

      // ✅ update UI ngay lập tức
      const nowIso = new Date().toISOString();
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                is_revoked: 1,
                content: "Tin nhắn đã thu hồi",
                revoked_at: nowIso,
              }
            : m
        )
      );

      setShowRevokeFor(null);

      // ✅ báo realtime cho người khác
      socket.emit("revoke_message", { messageId, userId });
    } catch (err) {
      alert(err?.response?.data?.error || "Thu hồi thất bại");
    }
  };

  // =========================
  // search private users
  // =========================
  useEffect(() => {
    if (!search.trim() || !userId) {
      setSearchResults([]);
      return;
    }

    const timeout = setTimeout(() => {
      axios
        .get(`${API}/search-users`, {
          params: { userId, keyword: search },
        })
        .then((res) => setSearchResults(res.data || []))
        .catch(() => setSearchResults([]));
    }, 300);

    return () => clearTimeout(timeout);
  }, [search, userId]);

  const openPrivateChat = async (user) => {
    try {
      const res = await axios.post(`${API}/private-room`, {
        userId,
        targetId: user.ma_nhanvien,
      });

      const room = res.data;

      setRooms((prev) => {
        if (prev.some((r) => r.room_id === room.room_id)) return prev;
        return [ { ...room, unread_count: 0 }, ...prev ];
      });

      await loadMessages(room);
      setSearch("");
      setSearchResults([]);
    } catch (err) {
      console.error("openPrivateChat error:", err);
    }
  };

  const renderSearchPlaceholder = () => {
    if (roleNorm.includes("admin")) return "Tìm quản lý để chat riêng...";
    if (roleNorm.includes("quan ly")) return "Tìm nhân sự trong phòng ban...";
    return "Tìm đồng nghiệp cùng phòng ban...";
  };

  const renderSenderLabel = (m) => {
    if (activeRoomType === "admin_manager") {
      const dept = m.sender_department ? ` - ${m.sender_department}` : "";
      return `${m.sender_name || m.sender_id}${dept}`;
    }
    return m.sender_name || m.sender_id;
  };

  const renderRoomTypeLabel = (t) => {
    if (t === "department") return "Nhóm phòng ban";
    if (t === "admin_manager") return "Nhóm quản lý";
    return "Chat riêng tư";
  };

  const renderStatus = (m) => {
    if (activeRoomType !== "private") return null;
    if (m.is_revoked) return "Đã thu hồi";
    if (m.read_at) return "Đã xem";
    if (m.delivered_at) return "Đã nhận";
    return "Đã gửi";
  };

  // =========================
  // UI
  // =========================
  return (
    <div
      style={{
        display: "flex",
        height: 600,
        border: "1px solid #ddd",
        borderRadius: 6,
        overflow: "hidden",
        background: "#fff",
      }}
    >
      {/* ================= Sidebar trái ================= */}
      <div
        style={{
          width: "30%",
          minWidth: 260,
          borderRight: "1px solid #ddd",
          padding: 10,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>💬 Chat</div>
        </div>

        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={renderSearchPlaceholder()}
          style={{
            padding: 8,
            borderRadius: 4,
            border: "1px solid #ccc",
            outline: "none",
          }}
        />

        {/* search result */}
        {searchResults.length > 0 && (
          <div
            style={{
              maxHeight: 150,
              overflowY: "auto",
              background: "#fafafa",
              border: "1px solid #eee",
              borderRadius: 4,
              marginTop: 6,
              marginBottom: 8,
            }}
          >
            {searchResults.map((u) => (
              <div
                key={u.ma_nhanvien}
                onClick={() => openPrivateChat(u)}
                style={{
                  padding: 8,
                  cursor: "pointer",
                  borderBottom: "1px solid #eee",
                }}
              >
                <b>{u.ten}</b> ({u.ma_nhanvien})
              </div>
            ))}
          </div>
        )}

        {/* room list */}
        <div style={{ flex: 1, overflowY: "auto", marginTop: 8 }}>
          {rooms.map((room) => {
            const unread = (room.unread_count || 0) > 0;
            const isActive = activeRoom === room.room_id;

            return (
              <div
                key={room.room_id}
                onClick={() => loadMessages(room)}
                style={{
                  padding: "10px 12px",
                  marginBottom: 6,
                  borderRadius: 6,
                  border: "1px solid #ddd",
                  cursor: "pointer",
                  position: "relative",
                  background: isActive
                    ? "#f3f6ff"
                    : unread
                    ? "#f0f0f0"
                    : "#fff",
                  fontWeight: unread ? 700 : 500,
                }}
                title={room.room_name}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    paddingRight: 18,
                  }}
                >
                  <span
                    style={{
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: "100%",
                      display: "inline-block",
                    }}
                  >
                    {room.room_name}
                  </span>
                </div>

                <div style={{ fontSize: 11, color: "#777", marginTop: 2 }}>
                  {renderRoomTypeLabel(room.room_type)}
                </div>

                {/* ✅ dấu chấm đỏ đúng vùng bạn khoanh */}
                {unread && (
                  <span
                    style={{
                      position: "absolute",
                      right: 8,
                      top: 12,
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: "#e53935",
                    }}
                  />
                )}
              </div>
            );
          })}

          {rooms.length === 0 && (
            <div style={{ fontSize: 12, color: "#777", marginTop: 6 }}>
              Chưa có phòng chat nào.
            </div>
          )}
        </div>
      </div>

      {/* ================= Khung chat bên phải ================= */}
      <div
        style={{
          flex: 1,
          padding: 10,
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
        }}
      >
        <div style={{ marginBottom: 8 }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>
            {activeRoom ? "Hộp thoại" : "Chọn phòng để bắt đầu"}
          </div>
        </div>

        <div
          ref={msgBoxRef}
          style={{
            flex: 1,
            border: "1px solid #ddd",
            borderRadius: 6,
            background: "#fafafa",
            padding: 10,
            overflowY: "auto",
          }}
        >
          {activeRoom && messages.length === 0 && (
            <div style={{ fontSize: 12, color: "#777" }}>
              Chưa có tin nhắn nào trong phòng này.
            </div>
          )}

          {messages.map((m) => {
            const isMine = String(m.sender_id) === String(userId);
            const isRevoked = !!m.is_revoked;

            return (
              <div
                key={m.id || `${m.sender_id}-${m.sent_at}-${Math.random()}`}
                style={{
                  marginBottom: 10,
                  textAlign: isMine ? "right" : "left",
                }}
              >
                {/* bubble */}
                <div
                  onClick={() => {
                    // ✅ click 1 lần để hiện nút thu hồi
                    if (isMine && !isRevoked) {
                      setShowRevokeFor((prev) => (prev === m.id ? null : m.id));
                    } else {
                      setShowRevokeFor(null);
                    }
                  }}
                  style={{
                    display: "inline-block",
                    width: "fit-content",
                    maxWidth: "75%",
                    padding: "6px 10px",
                    borderRadius: 12,
                    border: "1px solid #ddd",
                    background: "#fff", // ✅ bỏ nền xanh
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    opacity: isRevoked ? 0.7 : 1,
                    cursor: isMine && !isRevoked ? "pointer" : "default",
                  }}
                  title={isMine && !isRevoked ? "Bấm để hiện Thu hồi" : ""}
                >
                  <b>{renderSenderLabel(m)}</b>: {m.content}

                  {/* ✅ nút thu hồi hiện sau 1 click */}
                  {isMine && !isRevoked && showRevokeFor === m.id && (
                    <span style={{ marginLeft: 8 }}>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          revokeMessage(m.id);
                        }}
                        style={{
                          fontSize: 10,
                          padding: "2px 6px",
                          cursor: "pointer",
                        }}
                      >
                        Thu hồi
                      </button>
                    </span>
                  )}
                </div>

                {/* time + status */}
                <div
                  style={{
                    fontSize: 10,
                    color: "#888",
                    marginTop: 2,
                  }}
                >
                  {m.sent_at ? new Date(m.sent_at).toLocaleString() : ""}
                  {isMine && activeRoomType === "private" && (
                    <span style={{ marginLeft: 8 }}>{renderStatus(m)}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* input */}
        {activeRoom && (
          <div style={{ display: "flex", marginTop: 8 }}>
            <input
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendMessage()}
              placeholder="Nhập tin nhắn..."
              style={{
                flex: 1,
                padding: 8,
                borderRadius: 4,
                border: "1px solid #ccc",
                outline: "none",
              }}
            />
            <button
              onClick={sendMessage}
              style={{
                marginLeft: 8,
                padding: "8px 16px",
                borderRadius: 4,
                cursor: "pointer",
              }}
            >
              Gửi
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default ChatPage;
