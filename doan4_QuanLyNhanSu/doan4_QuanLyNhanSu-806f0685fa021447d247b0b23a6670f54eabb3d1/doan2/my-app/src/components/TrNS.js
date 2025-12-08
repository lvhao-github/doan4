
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

export const TrNhanVien = () => {
  const [sidebarVisible, setSidebarVisible] = useState(false);

  const user = JSON.parse(localStorage.getItem("user") || "null");
  const userId = user?.ma_nhanvien;
  const maNhanVien = userId;

  const location = useLocation();
  const isActive = (path) => location.pathname.includes(path);

  // ✅ badge tổng unread cho mục "Phòng Chat"
  const [unreadTotal, setUnreadTotal] = useState(0);
  const API = "http://localhost:5015/api/chat";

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
    } catch {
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
          <CSidebarBrand className="text-white">Trang nhân sự</CSidebarBrand>
        </CSidebarHeader>

        <CSidebarNav>
          <CNavTitle>Thông tin cá nhân</CNavTitle>

          <CNavItem active={isActive("nhan-su")}>
            <NavLink to={`nhan-su/${maNhanVien}`} className="nav-link">
              Xem thông tin
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("edit")}>
            <NavLink to={`edit/${maNhanVien}`} className="nav-link">
              Sửa thông tin
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("don_xinnghi")}>
            <NavLink to={`don_xinnghi`} className="nav-link">
              Đơn xin nghỉ
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("don-cua-toi")}>
            <NavLink to={`don-cua-toi`} className="nav-link">
              Trạng thái đơn
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("themanh")}>
            <NavLink to={`themanh`} className="nav-link">
              Cập nhật ảnh
            </NavLink>
          </CNavItem>
          <CNavItem active={isActive("luong")}>
            <NavLink to={`luong`} className="nav-link">
              Xem lương
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("xemlichlamvieccanhan")}>
            <NavLink
              to={`xemlichlamvieccanhan/${maNhanVien}`}
              className="nav-link"
            >
              Xem lịch làm
            </NavLink>
          </CNavItem>

          <CNavItem active={isActive("luong")}>
            <NavLink to={`luong`} className="nav-link">
              Xem lương
            </NavLink>
          </CNavItem>
          <CNavItem active={isActive("quanly-congviec")}>
                      <NavLink to="quanly-congviec" className="nav-link">
                        Chi tiết công việc
                      </NavLink>
                    </CNavItem>

          {/* ✅ Giao tiếp */}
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

          <CNavTitle>Tài khoản</CNavTitle>
          <CNavItem>
            <NavLink to="/" className="nav-link">
              Đăng xuất
            </NavLink>
          </CNavItem>
        </CSidebarNav>
      </CSidebar>

      <div style={{ flex: 1, padding: "1rem" }}>
        <div className="d-md-none mb-2">
          <CButton onClick={() => setSidebarVisible(!sidebarVisible)}>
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

export default TrNhanVien;
