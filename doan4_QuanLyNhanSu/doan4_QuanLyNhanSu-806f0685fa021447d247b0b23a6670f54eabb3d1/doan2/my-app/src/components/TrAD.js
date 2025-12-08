import React, { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import axios from "axios";
import {
  CSidebar,
  CSidebarBrand,
  CSidebarHeader,
  CSidebarNav,
  CNavItem,
  CNavTitle,
  CButton,
  CContainer,
} from "@coreui/react";

export const AdminPage = () => {
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const location = useLocation();

  // ✅ lấy user đang đăng nhập
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const userId = user?.ma_nhanvien;

  // ✅ badge tổng unread cho mục "Phòng Chat"
  const [unreadTotal, setUnreadTotal] = useState(0);

  const API = "http://localhost:5015/api/chat";

  const isActive = (path) => location.pathname.includes(path);

  const fetchUnreadTotal = async () => {
    try {
      if (!userId) {
        setUnreadTotal(0);
        return;
      }
      const res = await axios.get(`${API}/rooms/${userId}`);
      const rooms = res.data || [];
      const total = rooms.reduce(
        (sum, r) => sum + (Number(r.unread_count) || 0),
        0
      );
      setUnreadTotal(total);
    } catch (e) {
      // nếu lỗi thì không phá UI
      setUnreadTotal(0);
    }
  };

  useEffect(() => {
    fetchUnreadTotal();
    const t = setInterval(fetchUnreadTotal, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line
  }, [userId]);

  const badgeStyle = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 18,
    height: 18,
    padding: "0 6px",
    borderRadius: 999,
    background: "#e53935",
    color: "#fff",
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1,
  };

  return (
    <div style={{ display: "flex", minHeight: "100vh", flexDirection: "row" }}>
      <CSidebar
        className="border-end d-none d-md-flex"
        colorScheme="dark"
        visible={true}
      >
        <CSidebarHeader className="justify-content-center">
          <CSidebarBrand className="text-white">Admin</CSidebarBrand>
        </CSidebarHeader>

        <CSidebarNav>
          <CNavTitle>Quản lý phòng ban</CNavTitle>
          <CNavItem active={isActive("ds_PhongBan")}>
            <NavLink to="ds_PhongBan" className="nav-link">
              Danh sách phòng ban
            </NavLink>
          </CNavItem>

          <CNavTitle>Quản lý nhân sự</CNavTitle>
          <CNavItem active={isActive("themnhansu")}>
            <NavLink to="themnhansu" className="nav-link">
              Thêm nhân sự
            </NavLink>
          </CNavItem>
          <CNavItem active={isActive("quanly-congviec")}>
            <NavLink to="quanly-congviec" className="nav-link">
              Chi tiết công việc
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("edit")}>
            <NavLink to="edit/id" className="nav-link">
              Sửa thông tin
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("duyet-don")}>
            <NavLink to="duyet-don" className="nav-link">
              Duyệt đơn
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("xem_lich")}>
            <NavLink to="xem_lich" className="nav-link">
              Lịch làm việc chung
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("chamcong")}>
            <NavLink to="chamcong" className="nav-link">
              Chấm công
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("luong")}>
            <NavLink to="luong" className="nav-link">
              Xem lương
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("ds_nhansu")}>
            <NavLink to="ds_nhansu" className="nav-link">
              Danh sách nhân sự
            </NavLink>
          </CNavItem>

          {/* ===== GIAO TIẾP ===== */}
          <CNavTitle>Giao tiếp</CNavTitle>
          <CNavItem active={isActive("chat")}>
            <NavLink to="chat" className="nav-link">
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span>Phòng Chat</span>
                {unreadTotal > 0 && (
                  <span style={badgeStyle}>{unreadTotal}</span>
                )}
              </span>
            </NavLink>
          </CNavItem>

          <CNavTitle>Thống kê</CNavTitle>
          <CNavItem active={isActive("bieudo")}>
            <NavLink to="bieudo" className="nav-link">
              Xem biểu đồ
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("auditlogs")}>
            <NavLink to="auditlogs" className="nav-link">
              Lịch sử truy vết
            </NavLink>
          </CNavItem>
          <CNavTitle>Tài khoản</CNavTitle>
          {/* ✅ MỚI: Admin reset password */}
        <CNavItem active={isActive("reset-password")}>
          <NavLink to="reset-password" className="nav-link">
            Cấp lại mật khẩu
          </NavLink>
        </CNavItem>
          <CNavItem>
            <NavLink to="/" className="nav-link">
              Đăng xuất
            </NavLink>
          </CNavItem>
        </CSidebarNav>
      </CSidebar>
      

      <div style={{ flex: 1, padding: "1rem" }}>
        <div className="d-md-none mb-2">
          <CButton
            color="dark"
            variant="outline"
            onClick={() => setSidebarVisible(!sidebarVisible)}
          >
            ☰ Menu
          </CButton>
        </div>

        <CContainer fluid>
          <Outlet />
        </CContainer>
      </div>
    </div>
  );
};

export default AdminPage;
