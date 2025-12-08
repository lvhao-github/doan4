import React, { useEffect, useState, useRef } from "react";
import axios from "axios";
import {
  CCard,
  CCardHeader,
  CCardBody,
  CButton,
  CModal,
  CModalHeader,
  CModalBody,
  CModalFooter,
  CForm,
  CFormInput,
  CFormTextarea,
  CFormSelect,
  CRow,
  CCol,
  CBadge,
  CSpinner,
  CListGroup,
  CListGroupItem,
  CTooltip,
  CFormCheck,
} from "@coreui/react";
import { io } from "socket.io-client";
import { toast, ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import Swal from "sweetalert2";

// ====== FIX DATE: loại bỏ .000Z trước khi gửi backend ======
function toMySQLDatetime(input) {
  if (!input) return null;

  // Nếu là input từ <input type="datetime-local">
  // dạng: 2025-12-01T14:22
  if (typeof input === "string" && input.includes("T") && input.length === 16) {
    return input.replace("T", " ") + ":00";
  }

  // Nếu bị dính ISO: 2025-12-01T14:22:00.000Z
  if (typeof input === "string" && input.includes("Z")) {
    const d = new Date(input);
    const YYYY = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, "0");
    const DD = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
  }

  // Nếu đã đúng định dạng MySQL thì trả luôn
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(input)) {
    return input.length === 16 ? input + ":00" : input;
  }

  // Trường hợp còn lại: ép Date
  const d = new Date(input);
  if (isNaN(d.getTime())) return null;

  const YYYY = d.getFullYear();
  const MM = String(d.getMonth() + 1).padStart(2, "0");
  const DD = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");

  return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
}

const STATUS_ORDER = [
  "Chưa bắt đầu",
  "Đang thực hiện",
  "Tạm dừng",
  "Hoàn thành",
  "Quá hạn",
];

const formatFullName = (ho, ten) => {
  const h = (ho || "").trim();
  const t = (ten || "").trim();

  if (h && t) return `${h} ${t}`; // Đủ họ + tên
  if (t) return t; // Chỉ có tên
  if (h) return h; // Chỉ có họ
  return ""; // Không có gì
};

const QL_CongViec = () => {
  const user = JSON.parse(localStorage.getItem("user")) || {};
  const role = (user?.role || "").toLowerCase();
  const isAdmin = role === "admin";
  const isManager = role.includes("quan ly");
  const isEmployee = role === "nhan_vien";

  // ---- NEW: permission helpers ----
  // quản lý và admin có quyền quản lý task (sửa/gán/xóa/đổi trạng thái)
  const canManageTask = isAdmin || isManager;
  // task bị khóa với nhân viên khi ở 1 trong các trạng thái này
  const isLockedForEmployee = (t) =>
    ["Tạm dừng", "Hoàn thành", "Quá hạn"].includes(t.trang_thai);

  // kiểm tra task có cùng phòng ban với user hay không
  const isSameDepartment = (task) => {
    if (!task) return false;
    if (!user || !user.ma_phongban) return false;

    // 1) check creator's department (existing field)
    if (
      task.ma_phongban_nguoi_tao &&
      String(task.ma_phongban_nguoi_tao) === String(user.ma_phongban)
    ) {
      return true;
    }

    // 2) check assignees (ds_ma_nguoi_duoc_giao => comma list of ma_nhanvien)
    const ds = String(task.ds_ma_nguoi_duoc_giao || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (ds.length === 0) return false;

    // check employees list loaded in state
    for (const ma of ds) {
      const found = employees.find((e) => String(e.ma_nhanvien) === String(ma));
      if (found && String(found.ma_phongban) === String(user.ma_phongban))
        return true;
    }

    return false;
  };

  const [tasks, setTasks] = useState([]);
  const [pageKey, setPageKey] = useState(0); //  dùng để force remount
  const [employees, setEmployees] = useState([]);
  const [phongBanList, setPhongBanList] = useState([]);
  const [loading, setLoading] = useState(false);

  // ===== Toggle hiển thị assignees trong từng task =====
  const [showAssigneesMap, setShowAssigneesMap] = useState({});

  const toggleAssignees = (taskId) => {
    setShowAssigneesMap((prev) => ({
      ...prev,
      [taskId]: !prev[taskId],
    }));
  };

  // NEW states for search-select
  const [selectedDept, setSelectedDept] = useState("");
  const [keyword, setKeyword] = useState("");
  const [suggestions, setSuggestions] = useState([]);

  const [showDetail, setShowDetail] = useState(false);
  const [detailData, setDetailData] = useState(null);

  // modals
  const [showAdd, setShowAdd] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);

  // set default axios headers
  useEffect(() => {
    if (user) {
      axios.defaults.headers.common["x-user"] = user.ma_nhanvien || "";
      axios.defaults.headers.common["x-role"] = user.role
        .replace(" ", "_")
        .toLowerCase();
      axios.defaults.headers.common["x-phongban"] = user.ma_phongban;
    }
  }, []);

  // view detail
  const viewDetail = async (taskId) => {
    try {
      const res = await axios.get(`http://localhost:5017/congviec/${taskId}`);
      setDetailData(res.data);
      setShowDetail(true);
    } catch (err) {
      toast.error("Lỗi lấy chi tiết công việc");
    }
  };

  // new task form
  const [newTask, setNewTask] = useState({
    ten_cong_viec: "",
    mo_ta: "",
    ngay_bat_dau: "",
    ngay_ket_thuc: "",
    priority: "Medium",
    category: "Task",
    nguoi_duoc_giao: [], // array of { ma_nhanvien, la_chu_nhiem, ho, ten, ma_phongban }
  });

  const notifiedRef = useRef(new Set());
  const socketRef = useRef(null);

  // fetch employees
  const fetchEmployees = async () => {
    try {
      const res = await axios.get("http://localhost:5017/dsnhanvien", {
        params: {
          role: user.role,
          phong_ban: user.ma_phongban,
          ma_nhanvien: user.ma_nhanvien,
        },
      });

      const list = (res.data || []).map((nv) => {
        const ho = nv.ho?.trim() || "";
        const ten = nv.ten?.trim() || "";

        const fullName = [ho, ten].filter(Boolean).join(" ");
        const displayName =
          nv.ma_nhanvien + " - " + (fullName || nv.ma_nhanvien);

        return {
          ...nv,
          hoten: displayName,
        };
      });

      setEmployees(list);

      // extract distinct phongban list from employees for select
      const pbRes = await axios.get("http://localhost:5017/dsphongban");

      const pbList = pbRes.data.map((p) => ({
        ma_phongban: p.ma_phongban,
        ten_phongban: `${p.ma_phongban} - ${p.ten_phongban}`,
      }));

      setPhongBanList(pbList);
    } catch (err) {
      console.error(err);
      toast.error("Lỗi lấy danh sách nhân viên");
    }
  };

  // fetch tasks
  const fetchTasks = async () => {
    setLoading(true);
    try {
      const res = await axios.get("http://localhost:5017/congviec", {
        params: {
          role: user.role,
          ma_nhanvien: user.ma_nhanvien,
          phong_ban: user.ma_phongban,
        },
      });
      const rows = res.data || [];
      setTasks(rows);
      setPageKey(Date.now()); //  ép React render lại toàn view

      // optionally show due warnings
      const now = new Date();
      rows.forEach((t) => {
        if (!t.ngay_ket_thuc || t.trang_thai === "Hoàn thành") return;
        const end = new Date(t.ngay_ket_thuc);
        const diffHours = (end - now) / (1000 * 60 * 60);
        if (!notifiedRef.current.has(t.id)) {
          if (diffHours < 0) {
            toast.error(`Công việc "${t.ten_cong_viec}" đã quá hạn!`);
            notifiedRef.current.add(t.id);
          } else if (diffHours <= 48) {
            toast.warn(
              `Công việc "${t.ten_cong_viec}" sắp đến hạn (${Math.floor(
                diffHours
              )} giờ)!`
            );
            notifiedRef.current.add(t.id);
          }
        }
      });
    } catch (err) {
      console.error(err);
      toast.error("Không thể lấy danh sách công việc");
    } finally {
      setLoading(false);
    }
  };

  // initialize
  useEffect(() => {
    fetchEmployees();
    fetchTasks();

    // socket
    socketRef.current = io("http://localhost:5017");
    socketRef.current.emit("registerUser", { ma_nhanvien: user.ma_nhanvien });

    // NEW TASK
    socketRef.current.on("newTask", async (d) => {
      // d: { message, taskId, sameDepartment }
      if (d.sameDepartment === true) {
        toast.success(`${d.message}`);
      } else if (d.sameDepartment === false) {
        toast.warn(` Ngoài phòng: ${d.message}`);
      } else {
        // unknown -> soft info
        toast.info(d.message || "Bạn có task mới");
      }

      await fetchTasks();
    });

    // TASK COMPLETED
    socketRef.current.on("taskCompleted", async (d) => {
      if (d.sameDepartment === true) {
        toast.success(d.message || "Task hoàn thành");
      } else if (d.sameDepartment === false) {
        toast.warn(` Task phòng khác đã hoàn thành: ${d.message || ""}`);
      } else {
        toast.info(d.message || "Task hoàn thành");
      }

      await fetchTasks();
    });

    // TASK STATUS CHANGED
    socketRef.current.on("taskStatusChanged", async (d) => {
      // d may contain sameDepartment, taskId, trang_thai
      if (d && d.sameDepartment === true) {
        toast.info(` Trạng thái task ${d.taskId} đã cập nhật`);
      } else if (d && d.sameDepartment === false) {
        toast.warn(` Task phòng khác vừa đổi trạng thái`);
      } else {
        // fallback
        toast.info("Có thay đổi trạng thái task");
      }

      await fetchTasks();
    });

    // ASSIGNED TO TASK
    socketRef.current.on("assignedToTask", async (d) => {
      // server may or may not send sameDepartment
      if (d && d.sameDepartment === false) {
        toast.warn(` ${d.message || "Bạn được giao task (ngoài phòng)"}`);
      } else {
        toast.info(d.message || "Bạn được giao task");
      }

      await fetchTasks();
    });

    return () => {
      socketRef.current?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // SEARCH suggestions effect (for create modal). Debounce simple
  useEffect(() => {
    const cancelTokenSource = axios.CancelToken.source();

    if (!keyword || keyword.length < 2) {
      setSuggestions([]);
      return () => cancelTokenSource.cancel();
    }

    const timer = setTimeout(() => {
      axios
        .get("http://localhost:5017/nhanvien/search", {
          params: {
            keyword,
            ma_phongban: selectedDept || undefined,
          },
          cancelToken: cancelTokenSource.token,
        })
        .then((res) => {
          const list = (res.data || []).map((nv) => {
            const ho = nv.ho?.trim() || "";
            const ten = nv.ten?.trim() || "";
            const fullName = [ho, ten].filter(Boolean).join(" ");

            return {
              ...nv,
              hoten: nv.ma_nhanvien + " - " + (fullName || nv.ma_nhanvien), // ✅ luôn hiện "MÃ - TÊN"
            };
          });
          setSuggestions(list);
        })

        .catch((err) => {
          if (!axios.isCancel(err)) {
            setSuggestions([]);
          }
        });
    }, 250);

    return () => {
      clearTimeout(timer);
      cancelTokenSource.cancel();
    };
  }, [keyword, selectedDept]);

  // utilities
  const groupByStatus = () => {
    const map = {};
    STATUS_ORDER.forEach((s) => (map[s] = []));
    tasks.forEach((t) => {
      const s = t.trang_thai || "Chưa bắt đầu";
      if (!map[s]) map[s] = [];
      map[s].push(t);
    });
    return map;
  };

  const formatDate = (d) => {
    if (!d) return "—";
    try {
      return new Date(d).toLocaleString("vi-VN", { hour12: false });
    } catch {
      return d;
    }
  };

  const badgeForStatus = (status) => {
    switch (status) {
      case "Đang thực hiện":
        return <CBadge color="warning">Đang thực hiện</CBadge>;
      case "Hoàn thành":
        return <CBadge color="success">Hoàn thành</CBadge>;
      case "Tạm dừng":
        return <CBadge color="secondary">Tạm dừng</CBadge>;
      case "Quá hạn":
        return <CBadge color="danger">Quá hạn</CBadge>;
      default:
        return <CBadge color="primary">Chưa bắt đầu</CBadge>;
    }
  };

  // ICON CHO TIMELINE LOG
  const actionIcon = (type) => {
    const map = {
      create_task: "✅",
      assign: "📌",
      unassign: "❌",
      update_task: "✏️",
      update_status: "🔄",
      assignee_status: "👤",
      delete_task: "🗑",
    };

    return map[type] || "🕒";
  };

  // Drag & drop handlers (HTML5)
  const onDragStart = (ev, taskId) => {
    ev.dataTransfer.setData("text/plain", taskId);
    ev.dataTransfer.effectAllowed = "move";
  };

  const onDragOverColumn = (ev) => {
    ev.preventDefault();
  };

  const confirmAction = async (message) => {
    const rs = await Swal.fire({
      title: "Xác nhận thao tác",
      text: message,
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Đồng ý",
      cancelButtonText: "Huỷ",
    });

    return rs.isConfirmed;
  };

  const onDropToStatus = async (ev, targetStatus) => {
    ev.preventDefault();

    const id = ev.dataTransfer.getData("text/plain");
    if (!id) return;

    const task = tasks.find((t) => String(t.id) === String(id));
    if (!task) return;

    // ---- UPDATED: only block employees from changing when task is locked ----
    if (!canManageTask && isLockedForEmployee(task)) {
      toast.warn("Task đã kết thúc hoặc bị khóa — bạn không thể thao tác.");
      return;
    }

    // ✅ CHẶN KÉO NGƯỢC: "Đang thực hiện" → "Chưa bắt đầu"
    if (
      task.trang_thai === "Đang thực hiện" &&
      targetStatus === "Chưa bắt đầu"
    ) {
      toast.warn(
        "Không thể chuyển công việc đang thực hiện về 'Chưa bắt đầu'."
      );
      return;
    }

    if (task.trang_thai === targetStatus) return;

    // Không set thủ công quá hạn
    if (targetStatus === "Quá hạn") {
      toast.info("Trạng thái 'Quá hạn' được cập nhật tự động.");
      return;
    }

    // ✅ CONFIRM
    const ok = await confirmAction(
      `Bạn có chắc muốn chuyển trạng thái công việc "${task.ten_cong_viec}" sang "${targetStatus}" không?`
    );
    if (!ok) return;

    try {
      await axios.put(`http://localhost:5017/congviec/${id}/status`, {
        trang_thai: targetStatus,
        actor: user.ma_nhanvien,
      });

      toast.success("Đã cập nhật trạng thái");
      fetchTasks();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Không thể cập nhật trạng thái");
    }
  };

  // Create task
  const handleCreate = async () => {
    if (!newTask.ten_cong_viec || newTask.nguoi_duoc_giao.length === 0) {
      toast.warn("Vui lòng nhập tên và chọn ít nhất một người được giao.");
      return;
    }
    setActionLoading(true);
    // prepare nguoi_duoc_giao array: [{ ma_nhanvien, la_chu_nhiem }]
    const payload = {
      ...newTask,
      ngay_bat_dau: toMySQLDatetime(newTask.ngay_bat_dau),
      ngay_ket_thuc: toMySQLDatetime(newTask.ngay_ket_thuc),
      nguoi_tao: user.ma_nhanvien,
      nguoi_duoc_giao: newTask.nguoi_duoc_giao.map((m) =>
        typeof m === "object"
          ? { ma_nhanvien: m.ma_nhanvien, la_chu_nhiem: m.la_chu_nhiem ? 1 : 0 }
          : { ma_nhanvien: m, la_chu_nhiem: 0 }
      ),
    };

    try {
      await axios.post("http://localhost:5017/congviec", payload);
      toast.success("Tạo công việc thành công");
      setShowAdd(false);
      setNewTask({
        ten_cong_viec: "",
        mo_ta: "",
        ngay_bat_dau: "",
        ngay_ket_thuc: "",
        priority: "Medium",
        category: "Task",
        nguoi_duoc_giao: [],
      });
      // reset search states
      setKeyword("");
      setSuggestions([]);
      setSelectedDept("");
      fetchTasks();
      fetchEmployees();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Lỗi tạo công việc");
    } finally {
      setActionLoading(false);
    }
  };

  // Delete
  const handleDelete = async (task) => {
    // ---- UPDATED: only block employees from deleting when task is locked ----
    if (!canManageTask && isLockedForEmployee(task)) {
      toast.warn("Task đang bị khóa — bạn không thể xóa.");
      return;
    }

    const confirm = await Swal.fire({
      title: `Xóa công việc`,
      text: `Bạn có chắc muốn xóa "${task.ten_cong_viec}"?`,
      icon: "warning",
      showCancelButton: true,
    });

    if (!confirm.isConfirmed) return;

    try {
      await axios.delete(`http://localhost:5017/congviec/${task.id}`, {
        data: { actor: user.ma_nhanvien },
      });

      toast.success("Đã xóa");
      fetchTasks();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Lỗi xóa công việc");
    }
  };

  // Open edit modal
  const openEdit = (t) => {
    // prepare selectedTask; keep ds_ma_nguoi_duoc_giao for display; we will not edit assignees here
    setSelectedTask({
      ...t,
      ngay_bat_dau: t.ngay_bat_dau ? t.ngay_bat_dau.replace(" ", "T") : "",
      ngay_ket_thuc: t.ngay_ket_thuc ? t.ngay_ket_thuc.replace(" ", "T") : "",
    });
    // reset search states for edit modal
    setKeyword("");
    setSuggestions([]);
    setSelectedDept("");
    setShowEdit(true);
  };

  // Save edit
  const handleSaveEdit = async () => {
    const task = tasks.find((t) => String(t.id) === String(selectedTask.id));

    // ---- UPDATED: only block employees from editing when task is locked ----
    if (!canManageTask && isLockedForEmployee(task)) {
      toast.warn("Task đã bị khóa — bạn không thể chỉnh sửa.");
      setActionLoading(false);
      return;
    }

    const ok = await confirmAction("Bạn chắc chắn muốn lưu chỉnh sửa task?");
    if (!ok) {
      setActionLoading(false);
      return;
    }

    if (!selectedTask) return;
    setActionLoading(true);
    const payload = {
      ten_cong_viec: selectedTask.ten_cong_viec,
      mo_ta: selectedTask.mo_ta,
      ngay_bat_dau: toMySQLDatetime(selectedTask.ngay_bat_dau),
      ngay_ket_thuc: toMySQLDatetime(selectedTask.ngay_ket_thuc),
      priority: selectedTask.priority,
      category: selectedTask.category,
      trang_thai: selectedTask.trang_thai,
      actor: user.ma_nhanvien,
    };

    try {
      await axios.put(
        `http://localhost:5017/congviec/${selectedTask.id}`,
        payload
      );
      toast.success("Cập nhật thành công");
      setShowEdit(false);
      fetchTasks();
    } catch (err) {
      console.error(err);
      toast.error("Lỗi cập nhật");
    } finally {
      setActionLoading(false);
    }
  };

  // Assign / unassign user via API (for edit modal & card actions)
  const assignUser = async (id_congviec, ma_nhanvien, la_chu_nhiem = 0) => {
    const task = tasks.find((t) => String(t.id) === String(id_congviec));

    // ---- UPDATED: only block employees from assigning when task is locked ----
    if (!canManageTask && isLockedForEmployee(task)) {
      toast.warn("Task đang bị khóa — không thể gán người mới.");
      return;
    }

    const ok = await confirmAction(
      `Bạn có chắc muốn gán nhân viên ${ma_nhanvien} vào task "${task.ten_cong_viec}"?`
    );
    if (!ok) return;

    try {
      await axios.post("http://localhost:5017/congviec/assign", {
        id_congviec,
        ma_nhanvien,
        la_chu_nhiem,
        action: "assign",
        actor: user.ma_nhanvien,
      });

      toast.success("Đã gán");
      fetchTasks();
      fetchEmployees();
    } catch (err) {
      console.error(err);
      toast.error(err.response?.data?.error || "Lỗi gán");
    }
  };

  const unassignUser = async (id_congviec, ma_nhanvien) => {
    const task = tasks.find((t) => String(t.id) === String(id_congviec));

    // ---- UPDATED: only block employees from unassigning when task is locked ----
    if (!canManageTask && isLockedForEmployee(task)) {
      toast.warn("Task đang bị khóa — không thể bỏ gán.");
      return;
    }

    const ok = await confirmAction(
      `Bạn có chắc chắn muốn BỎ GÁN ${ma_nhanvien} khỏi task "${task.ten_cong_viec}"?`
    );
    if (!ok) return;

    try {
      await axios.post("http://localhost:5017/congviec/assign", {
        id_congviec,
        ma_nhanvien,
        action: "unassign",
        actor: user.ma_nhanvien,
      });

      toast.success("Đã bỏ gán");
      fetchTasks();
      fetchEmployees();
    } catch (err) {
      console.error(err);
      toast.error("Lỗi bỏ gán");
    }
  };

  // Assignee update personal status
  const updateAssigneeStatus = async (
    id_congviec,
    ma_nhanvien,
    trang_thai_nhanvien
  ) => {
    const ok = await confirmAction(
      `Bạn có chắc muốn cập nhật trạng thái của bạn sang "${trang_thai_nhanvien}" không?`
    );

    if (!ok) return;

    try {
      const task = tasks.find((t) => String(t.id) === String(id_congviec));

      // ---- UPDATED: block employee personal status changes when task locked ----
      if (isEmployee && isLockedForEmployee(task)) {
        toast.warn(
          "Công việc đang bị khóa — không thể cập nhật trạng thái cá nhân."
        );
        return;
      }

      await axios.put(
        `http://localhost:5017/congviec/${id_congviec}/assignee/${ma_nhanvien}/status`,
        {
          trang_thai_nhanvien,
          actor: ma_nhanvien,
        }
      );

      toast.success("Cập nhật trạng thái thành công");
      fetchTasks();
    } catch (err) {
      console.error(err);
      toast.error(
        err.response?.data?.error || "Lỗi cập nhật trạng thái cá nhân"
      );
    }
  };

  // helper parse thong_tin_nguoi_duoc_giao (backend returns a string)
  const parseAssigneesString = (s) => {
    if (!s) return [];

    return s
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
      .map((item) => {
        // item dạng: "Ho Ten (NV01)" hoặc có thể lỗi: " (NV01)" / "Nguyen  (NV01)"
        const m = item.match(/^(.*)\s\((.*)\)$/);
        if (!m) {
          return { hoten: item || "", ma_nhanvien: "" };
        }

        let rawName = (m[1] || "").trim(); // "Ho Ten"
        let ma = (m[2] || "").trim(); // "NV01"

        // Làm sạch tên: tách + bỏ khoảng trắng dư
        const nameParts = rawName.split(" ").filter(Boolean);
        let cleanedName = nameParts.join(" ");

        // Nếu tên bị trống hoàn toàn → fallback bằng mã NV
        if (!cleanedName) cleanedName = ma;

        return {
          hoten: cleanedName, // chỉ tên sạch
          ma_nhanvien: ma, // mã NV
        };
      });
  };

  // ===== New helper: add/remove assignee in create modal state =====
  const addNguoiToNewTask = (nv) => {
    if (!nv || !nv.ma_nhanvien) return;
    // avoid duplicate
    if (newTask.nguoi_duoc_giao.some((x) => x.ma_nhanvien === nv.ma_nhanvien))
      return;

    // ensure same department constraint on frontend (server will enforce too)
    if (newTask.nguoi_duoc_giao.length > 0) {
      const pb = newTask.nguoi_duoc_giao[0].ma_phongban;
      if (pb && nv.ma_phongban && pb !== nv.ma_phongban) {
        toast.error("Một task chỉ được chứa nhân viên cùng 1 phòng ban");
        return;
      }
    }

    setNewTask((prev) => ({
      ...prev,
      nguoi_duoc_giao: [
        ...prev.nguoi_duoc_giao,
        {
          ma_nhanvien: nv.ma_nhanvien,
          la_chu_nhiem: 0,
          ho: nv.ho,
          ten: nv.ten,
          ma_phongban: nv.ma_phongban,
        },
      ],
    }));

    setKeyword("");
    setSuggestions([]);
  };

  const removeNguoiFromNewTask = (ma) => {
    setNewTask((prev) => ({
      ...prev,
      nguoi_duoc_giao: prev.nguoi_duoc_giao.filter((x) => x.ma_nhanvien !== ma),
    }));
  };

  const toggleLeader = (ma) => {
    setNewTask((prev) => ({
      ...prev,
      nguoi_duoc_giao: prev.nguoi_duoc_giao.map((x) => ({
        ...x,
        // chỉ cho phép 1 leader duy nhất
        la_chu_nhiem: x.ma_nhanvien === ma ? 1 : 0,
      })),
    }));
  };

  // ===== New helper: search-add in Edit modal (calls assignUser) =====
  const addNguoiInEditModal = async (nv) => {
    if (!selectedTask) return;

    // ===============================
    // ✅ CHẶN GÁN TRÙNG FRONTEND
    // ===============================
    const exists = (selectedTask.ds_ma_nguoi_duoc_giao || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .includes(nv.ma_nhanvien);

    if (exists) {
      toast.warn("Nhân viên đã có trong công việc này.");
      return;
    }

    // ===============================
    // Giữ nguyên logic cũ
    // ===============================

    // server will check same-department constraint; still check quick on frontend if possible
    const ds = (selectedTask.ds_ma_nguoi_duoc_giao || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (ds.length > 0 && nv.ma_phongban) {
      // try to fetch first assignee's pb - but we might not have pb;
      // let server enforce; here we just call assignUser and let server return error if any
    }

    await assignUser(selectedTask.id, nv.ma_nhanvien, 0);

    // after assign, refresh suggestions and selectedTask details
    setKeyword("");
    setSuggestions([]);
    fetchTasks();
    viewDetail(selectedTask.id);
  };

  // small card UI
  const TaskCard = ({ t }) => {
    const assignees = (t.ds_ma_nguoi_duoc_giao || "")
      .split(",")
      .map((ma) => {
        const emp = employees.find(
          (e) => String(e.ma_nhanvien) === String(ma.trim())
        );

        return {
          ma_nhanvien: ma.trim(),
          hoten: emp?.hoten || emp?.ten || ma.trim(), // fallback nếu thiếu tên
        };
      })
      .filter((a) => a.ma_nhanvien);

    return (
      <CListGroupItem
        // ---- UPDATED: draggable only for managers/admin OR when task not locked for employees ----
        draggable={canManageTask ? true : !isLockedForEmployee(t)}
        onDragStart={(e) => onDragStart(e, t.id)}
        className="mb-3 shadow-sm border-0"
        style={{
          cursor: canManageTask
            ? "grab"
            : !isLockedForEmployee(t)
            ? "grab"
            : "not-allowed",
          borderRadius: 10,
          background: "#ffffff",
        }}
      >
        {/* HEADER */}
        <div className="d-flex justify-content-between align-items-start mb-2">
          <div>
            <div style={{ fontWeight: 600, fontSize: 15 }}>
              {t.ten_cong_viec}
            </div>

            {/* BADGE: Cùng phòng / Ngoài phòng */}
            <div className="mt-1">
              {isSameDepartment(t) ? (
                <CBadge color="success" className="me-1">
                  Cùng phòng
                </CBadge>
              ) : (
                <CBadge color="danger" className="me-1">
                  Ngoài phòng ban
                </CBadge>
              )}
            </div>
          </div>

          {badgeForStatus(t.trang_thai)}
        </div>

        {/* META */}
        <div style={{ fontSize: 12, color: "#6c757d" }} className="mb-2">
          {t.category} • {t.priority} • {t.tien_do ?? 0}% tiến độ
        </div>

        {/* DESCRIPTION */}
        <div style={{ fontSize: 13 }} className="mb-2 text-muted">
          {t.mo_ta ? t.mo_ta.substring(0, 100) : "Không có mô tả"}
        </div>

        {/* DATES */}
        <div style={{ fontSize: 12 }} className="mb-2">
          <div>
            <strong>Bắt đầu:</strong> {formatDate(t.ngay_bat_dau)}
          </div>
          <div>
            <strong>Kết thúc:</strong> {formatDate(t.ngay_ket_thuc)}
          </div>
        </div>

        {/* ASSIGNEES */}
        {/* ASSIGNEES TOGGLE */}
        <div className="mb-2">
          <CButton
            size="sm"
            color="secondary"
            variant="outline"
            onClick={() => toggleAssignees(t.id)}
          >
            {showAssigneesMap[t.id]
              ? "Ẩn danh sách nhân viên"
              : `Xem nhân viên (${assignees.length})`}
          </CButton>

          {showAssigneesMap[t.id] && (
            <div className="mt-2">
              {assignees.map((a) => (
                <span
                  key={a.ma_nhanvien}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    padding: "4px 8px",
                    marginRight: 6,
                    marginBottom: 6,
                    background: "#f0f2f5",
                    borderRadius: 6,
                    fontSize: 13,
                    border: "1px solid #ddd",
                  }}
                >
                  {a.hoten} ({a.ma_nhanvien})
                  {(isAdmin || isManager) && (
                    <span
                      title="Bỏ gán khỏi task"
                      style={{
                        cursor: "pointer",
                        color: "red",
                        marginLeft: 8,
                        fontWeight: "bold",
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        unassignUser(t.id, a.ma_nhanvien);
                      }}
                    >
                      ✕
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* ACTIONS */}
        <div className="d-flex flex-wrap gap-1 mt-2">
          {(isAdmin || isManager) && (
            <CButton
              size="sm"
              color="info"
              variant="outline"
              // ---- UPDATED: disable only for employees when task locked ----
              disabled={!canManageTask && isLockedForEmployee(t)}
              onClick={() => openEdit(t)}
            >
              Sửa
            </CButton>
          )}

          <CButton
            size="sm"
            color="secondary"
            variant="outline"
            onClick={() => viewDetail(t.id)}
          >
            Chi tiết
          </CButton>

          {(isAdmin || isManager) && (
            <CButton
              size="sm"
              color="danger"
              variant="outline"
              disabled={!canManageTask && isLockedForEmployee(t)}
              onClick={() => handleDelete(t)}
            >
              Xóa
            </CButton>
          )}
        </div>

        {/* PERSONAL STATUS */}
        {String(t.ds_ma_nguoi_duoc_giao || "")
          .split(",")
          .includes(user.ma_nhanvien) &&
          // ---- UPDATED: personal status buttons only show if employee can act ----
          (!isEmployee || !isLockedForEmployee(t)) && (
            <div
              className="mt-3 p-2"
              style={{
                background: "#f8f9fa",
                borderRadius: 8,
                fontSize: 12,
              }}
            >
              <div className="mb-1 text-muted">Trạng thái của bạn:</div>
              <div className="d-flex gap-1">
                <CButton
                  size="sm"
                  color="light"
                  onClick={() =>
                    updateAssigneeStatus(t.id, user.ma_nhanvien, "Chưa làm")
                  }
                >
                  Chưa làm
                </CButton>
                <CButton
                  size="sm"
                  color="warning"
                  onClick={() =>
                    updateAssigneeStatus(t.id, user.ma_nhanvien, "Đang làm")
                  }
                >
                  Đang làm
                </CButton>
                <CButton
                  size="sm"
                  color="success"
                  onClick={() =>
                    updateAssigneeStatus(t.id, user.ma_nhanvien, "Hoàn thành")
                  }
                >
                  Hoàn thành
                </CButton>
              </div>
            </div>
          )}
      </CListGroupItem>
    );
  };

  const columns = groupByStatus();

  const dropdownStyle = {
    border: "1px solid #ddd",
    background: "#fff",
    maxHeight: 240,
    overflowY: "auto",
    borderRadius: 8,
    boxShadow: "0 4px 10px rgba(0,0,0,0.08)",
    marginTop: 4,
  };

  const itemStyle = {
    padding: "10px 12px",
    cursor: "pointer",
    borderBottom: "1px solid #eee",
  };

  const selectedUserStyle = {
    display: "flex",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
    padding: "6px 8px",
    background: "#f1f3f5",
    borderRadius: 6,
  };

  return (
    <>
      <ToastContainer position="top-right" autoClose={3000} />

      <CCard
        key={pageKey}
        className="h-100 border-0 shadow-sm"
        style={{
          borderRadius: 14,
          background: "#f8f9fa",
        }}
      >
        <CCardHeader
          className="d-flex justify-content-between align-items-center"
          style={{
            background: "#ffffff",
            borderBottom: "1px solid #e9ecef",
            fontWeight: 600,
          }}
        >
          <div>
            <h5 className="mb-0 text-white fw-bold">Quản lý công việc</h5>
          </div>
          <div className="d-flex gap-2">
            {(isAdmin || isManager) && (
              <CButton color="info" onClick={() => setShowAdd(true)}>
                Tạo công việc
              </CButton>
            )}
            <CButton
              color="secondary"
              variant="outline"
              onClick={() => {
                fetchTasks();
                fetchEmployees();
              }}
            >
              Làm mới
            </CButton>
          </div>
        </CCardHeader>

        <CCardBody>
          {loading ? (
            <div className="text-center">
              <CSpinner />
            </div>
          ) : (
            <>
              <CRow>
                {STATUS_ORDER.map((status) => (
                  <CCol
                    key={status}
                    xs={12}
                    md={6}
                    lg={4}
                    xl={3}
                    className="mb-3"
                  >
                    <CCard className="h-100">
                      <CCardHeader className="d-flex justify-content-between align-items-center">
                        <div>
                          <strong>{status}</strong>
                          <div style={{ fontSize: 12, color: "#666" }}>
                            {columns[status]?.length || 0} tasks
                          </div>
                        </div>
                        <div>{badgeForStatus(status)}</div>
                      </CCardHeader>
                      <CCardBody
                        onDragOver={onDragOverColumn}
                        onDrop={(e) => onDropToStatus(e, status)}
                        style={{
                          minHeight: 200,
                          maxHeight: 720,
                          overflowY: "auto",
                          background: "#f8f9fa",
                          padding: 10,
                        }}
                      >
                        <CListGroup flush>
                          {columns[status] && columns[status].length > 0 ? (
                            columns[status].map((t) => (
                              <TaskCard key={t.id} t={t} />
                            ))
                          ) : (
                            <div className="text-center text-muted">
                              Không có
                            </div>
                          )}
                        </CListGroup>
                      </CCardBody>
                    </CCard>
                  </CCol>
                ))}
              </CRow>
            </>
          )}
        </CCardBody>
      </CCard>

      {/* Modal: Add Task */}
      <CModal visible={showAdd} onClose={() => setShowAdd(false)}>
        <CModalHeader>Thêm công việc</CModalHeader>
        <CModalBody>
          <CForm>
            <CFormInput
              label="Tên công việc"
              value={newTask.ten_cong_viec}
              onChange={(e) =>
                setNewTask({ ...newTask, ten_cong_viec: e.target.value })
              }
              className="mb-3 shadow-sm"
            />
            <CFormTextarea
              label="Mô tả"
              value={newTask.mo_ta}
              onChange={(e) =>
                setNewTask({ ...newTask, mo_ta: e.target.value })
              }
              className="mb-2"
            />
            <CFormSelect
              label="Độ ưu tiên"
              value={newTask.priority}
              onChange={(e) =>
                setNewTask({ ...newTask, priority: e.target.value })
              }
              className="mb-3 shadow-sm"
            >
              <option>Low</option>
              <option>Medium</option>
              <option>High</option>
              <option>Urgent</option>
            </CFormSelect>

            <CRow className="mb-2">
              <CCol>
                <CFormInput
                  type="datetime-local"
                  label="Bắt đầu"
                  value={newTask.ngay_bat_dau}
                  onChange={(e) =>
                    setNewTask({ ...newTask, ngay_bat_dau: e.target.value })
                  }
                />
              </CCol>
              <CCol>
                <CFormInput
                  type="datetime-local"
                  label="Kết thúc"
                  value={newTask.ngay_ket_thuc}
                  onChange={(e) =>
                    setNewTask({ ...newTask, ngay_ket_thuc: e.target.value })
                  }
                />
              </CCol>
            </CRow>

            {/* NEW: choose department (optional) */}
            <div className="mb-2">
              <label className="form-label">Chọn phòng ban (tùy chọn)</label>
              <CFormSelect
                value={selectedDept}
                onChange={(e) => setSelectedDept(e.target.value)}
              >
                <option value="">-- Tất cả phòng ban --</option>

                {phongBanList.map((pb) => (
                  <option key={pb.ma_phongban} value={pb.ma_phongban}>
                    {pb.ten_phongban}
                  </option>
                ))}
              </CFormSelect>
            </div>

            {/* NEW: search input */}
            <div className="mb-2">
              <label className="form-label">Tìm kiếm nhân viên</label>
              <CFormInput
                placeholder="Tìm theo: Mã NV - Họ tên"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />

              {suggestions.length > 0 && (
                <div style={dropdownStyle}>
                  {suggestions.map((nv) => (
                    <div
                      key={nv.ma_nhanvien}
                      style={itemStyle}
                      onClick={() => addNguoiToNewTask(nv)}
                    >
                      <div style={{ fontWeight: 600 }}>{nv.hoten}</div>
                      <small className="text-muted">
                        Phòng: {nv.ma_phongban || "—"}
                      </small>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Selected assignees list */}
            <div className="mb-2">
              <label className="form-label">Người được giao</label>
              <div style={{ padding: 8 }}>
                {newTask.nguoi_duoc_giao.length === 0 ? (
                  <div className="text-muted">Chưa chọn người nào</div>
                ) : (
                  newTask.nguoi_duoc_giao.map((nv) => (
                    <div key={nv.ma_nhanvien} style={selectedUserStyle}>
                      <div style={{ flex: 1 }}>
                        <strong>
                          {nv.ma_nhanvien} - {formatFullName(nv.ho, nv.ten)}
                        </strong>

                        {nv.ma_phongban && (
                          <small style={{ color: "#666", marginLeft: 8 }}>
                            [{nv.ma_phongban}]
                          </small>
                        )}
                      </div>
                      {/* CHECKBOX TRƯỞNG NHÓM */}
                      <CFormCheck
                        label="Trưởng nhóm"
                        checked={nv.la_chu_nhiem === 1}
                        onChange={(e) => toggleLeader(nv.ma_nhanvien)}
                        className="me-2"
                      />
                      <CButton
                        size="sm"
                        color="danger"
                        variant="ghost"
                        onClick={() => removeNguoiFromNewTask(nv.ma_nhanvien)}
                      >
                        ✕
                      </CButton>
                    </div>
                  ))
                )}
              </div>
            </div>
          </CForm>
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" onClick={() => setShowAdd(false)}>
            Hủy
          </CButton>
          <CButton
            color="primary"
            onClick={handleCreate}
            disabled={actionLoading}
          >
            {actionLoading ? <CSpinner size="sm" /> : "Tạo"}
          </CButton>
        </CModalFooter>
      </CModal>

      {/* Modal: Edit Task */}
      <CModal visible={showEdit} onClose={() => setShowEdit(false)}>
        <CModalHeader>Chỉnh sửa công việc</CModalHeader>
        <CModalBody>
          {selectedTask ? (
            <CForm>
              <CFormInput
                label="Tên công việc"
                value={selectedTask.ten_cong_viec}
                onChange={(e) =>
                  setSelectedTask({
                    ...selectedTask,
                    ten_cong_viec: e.target.value,
                  })
                }
                className="mb-2"
              />
              <CFormTextarea
                label="Mô tả"
                value={selectedTask.mo_ta}
                onChange={(e) =>
                  setSelectedTask({ ...selectedTask, mo_ta: e.target.value })
                }
                className="mb-2"
              />
              <CFormSelect
                label="Độ ưu tiên"
                value={selectedTask.priority || "Medium"}
                onChange={(e) =>
                  setSelectedTask({ ...selectedTask, priority: e.target.value })
                }
                className="mb-2"
              >
                <option>Low</option>
                <option>Medium</option>
                <option>High</option>
                <option>Urgent</option>
              </CFormSelect>

              <CRow className="mb-2">
                <CCol>
                  <CFormInput
                    type="datetime-local"
                    label="Bắt đầu"
                    value={selectedTask.ngay_bat_dau || ""}
                    onChange={(e) =>
                      setSelectedTask({
                        ...selectedTask,
                        ngay_bat_dau: e.target.value,
                      })
                    }
                  />
                </CCol>
                <CCol>
                  <CFormInput
                    type="datetime-local"
                    label="Kết thúc"
                    value={selectedTask.ngay_ket_thuc || ""}
                    onChange={(e) =>
                      setSelectedTask({
                        ...selectedTask,
                        ngay_ket_thuc: e.target.value,
                      })
                    }
                  />
                </CCol>
              </CRow>

              <CFormSelect
                label="Trạng thái"
                value={selectedTask.trang_thai}
                onChange={(e) =>
                  setSelectedTask({
                    ...selectedTask,
                    trang_thai: e.target.value,
                  })
                }
                className="mb-2"
              >
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </CFormSelect>

              <div className="mb-2">
                <label className="form-label">Người được giao (quản lý)</label>
                <div style={{ border: "1px solid #e9ecef", padding: 8 }}>
                  {(selectedTask.thong_tin_nguoi_duoc_giao
                    ? parseAssigneesString(
                        selectedTask.thong_tin_nguoi_duoc_giao
                      )
                    : []
                  ).map((a) => (
                    <div
                      key={a.ma_nhanvien}
                      className="d-flex align-items-center justify-content-between mb-1"
                    >
                      <div>
                        {a.hoten} ({a.ma_nhanvien})
                      </div>
                      <div>
                        <CButton
                          size="sm"
                          color="danger"
                          onClick={() =>
                            unassignUser(selectedTask.id, a.ma_nhanvien)
                          }
                          disabled={
                            !canManageTask && isLockedForEmployee(selectedTask)
                          }
                        >
                          Bỏ gán
                        </CButton>
                      </div>
                    </div>
                  ))}

                  {/* Search & add in edit modal */}
                  <div className="mt-2">
                    <small>Gán thêm (tìm kiếm)</small>
                    <CFormInput
                      placeholder="Tìm tên hoặc mã nhân viên..."
                      value={keyword}
                      onChange={(e) => setKeyword(e.target.value)}
                      className="mt-1"
                    />
                    {suggestions.length > 0 && (
                      <div style={dropdownStyle} className="mt-1">
                        {suggestions.map((nv) => (
                          <div
                            key={nv.ma_nhanvien}
                            style={itemStyle}
                            onClick={() => addNguoiInEditModal(nv)}
                          >
                            {nv.ma_nhanvien} - {formatFullName(nv.ho, nv.ten)}
                            {nv.ma_phongban ? (
                              <span style={{ float: "right", color: "#888" }}>
                                {nv.ma_phongban}
                              </span>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </CForm>
          ) : (
            <div>Không có dữ liệu</div>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" onClick={() => setShowEdit(false)}>
            Hủy
          </CButton>
          <CButton
            color="primary"
            onClick={handleSaveEdit}
            disabled={
              actionLoading ||
              (!canManageTask && isLockedForEmployee(selectedTask || {}))
            }
          >
            {actionLoading ? <CSpinner size="sm" /> : "Lưu"}
          </CButton>
        </CModalFooter>
      </CModal>

      {/* Modal: Task Detail */}
      <CModal
        visible={showDetail}
        onClose={() => setShowDetail(false)}
        size="lg"
      >
        <CModalHeader>Chi tiết công việc</CModalHeader>
        <CModalBody>
          {detailData ? (
            <>
              <h5>{detailData.task.ten_cong_viec}</h5>
              <p>
                <strong>Mô tả:</strong> {detailData.task.mo_ta}
              </p>
              <p>
                <strong>Bắt đầu:</strong>{" "}
                {formatDate(detailData.task.ngay_bat_dau)}
              </p>
              <p>
                <strong>Kết thúc:</strong>{" "}
                {formatDate(detailData.task.ngay_ket_thuc)}
              </p>
              <p>
                <strong>Trạng thái:</strong>{" "}
                {badgeForStatus(detailData.task.trang_thai)}
              </p>

              <hr />
              <h6>👥 Danh sách người được giao</h6>
              {detailData.assignees.map((a) => (
                <div key={a.id} className="mb-1">
                  <strong>
                    {a.ma_nhanvien} - {a.ho_ten || a.ma_nhanvien}
                  </strong>
                  – {a.trang_thai_nhanvien}
                  {a.la_chu_nhiem ? (
                    <CBadge color="warning" className="ms-2">
                      Leader
                    </CBadge>
                  ) : null}
                </div>
              ))}

              <hr />
              <h6 className="mt-3">Lịch sử hoạt động</h6>

              <CListGroup flush>
                {detailData.logs.map((l, idx) => (
                  <CListGroupItem key={idx} className="border-0">
                    <div style={{ fontSize: 13, marginBottom: 3 }}>
                      {actionIcon(l.action_type)}{" "}
                      <b>{formatDate(l.created_at)}</b>
                    </div>

                    <div>
                      <b style={{ color: "#000" }}>
                        {l.actor || "Hệ thống"}
                        {(() => {
                          const name = (l.ho_ten || "").trim();
                          return name ? ` - ${name}` : "";
                        })()}
                      </b>
                    </div>

                    <div style={{ color: "#555" }}>{l.detail}</div>
                  </CListGroupItem>
                ))}
              </CListGroup>
            </>
          ) : (
            <CSpinner />
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" onClick={() => setShowDetail(false)}>
            Đóng
          </CButton>
        </CModalFooter>
      </CModal>
    </>
  );
};

export default QL_CongViec;
