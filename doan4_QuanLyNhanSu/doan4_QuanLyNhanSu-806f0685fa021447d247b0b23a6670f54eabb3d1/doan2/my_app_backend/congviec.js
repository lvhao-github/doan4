// congviec.js (FULL) - ĐÃ CHỈNH THEO YÊU CẦU
const express = require("express");
const cors = require("cors");
const connectDB = require("./db"); // phải trả về mysql2/promise pool
const cron = require("node-cron");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

let connectedUsers = {}; // { ma_nhanvien: socketId }

// Socket.IO
io.on("connection", (socket) => {
  console.log("🟢 Client connected:", socket.id);

  socket.on("registerUser", (user) => {
    if (user?.ma_nhanvien) {
      connectedUsers[user.ma_nhanvien] = socket.id;
      console.log(" Registered user:", user.ma_nhanvien);
    }
  });

  socket.on("disconnect", () => {
    for (const id in connectedUsers) {
      if (connectedUsers[id] === socket.id) delete connectedUsers[id];
    }
    console.log("🔴 Client disconnected:", socket.id);
  });
});

function normalizeDateForMySQL(input) {
  if (!input) return null;
  try {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(input)) {
      const s = input.trim();
      return s.length === 16 ? s + ":00" : s.slice(0, 19);
    }
    const d = new Date(input);
    if (isNaN(d.getTime())) return null;
    const YYYY = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, "0");
    const DD = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    return `${YYYY}-${MM}-${DD} ${hh}:${mm}:${ss}`;
  } catch (e) {
    return null;
  }
}

async function startServer() {
  try {
    const db = await connectDB();

    await db.execute("SET SESSION time_zone = '+07:00'");
    await db.execute("SET SESSION group_concat_max_len = 1000000");

    // ---------- Tạo bảng nếu chưa có (tiện dev) ----------
    async function ensureTables(reset = false) {
      if (reset) {
        console.log("[DB] RESET_DB=true -> xóa bảng cũ (nếu có) ...");
        await db.execute(`DROP TABLE IF EXISTS task_attachments`);
        await db.execute(`DROP TABLE IF EXISTS task_comments`);
        await db.execute(`DROP TABLE IF EXISTS task_checklist`);
        await db.execute(`DROP TABLE IF EXISTS task_logs`);
        await db.execute(`DROP TABLE IF EXISTS congviec_nguoi_duoc_giao`);
        await db.execute(`DROP TABLE IF EXISTS congviec`);
      }

      // --- replace existing congviec CREATE TABLE block with this ---
      await db.execute(`
  CREATE TABLE IF NOT EXISTS congviec (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ten_cong_viec VARCHAR(255) NOT NULL,
    mo_ta TEXT,
    ngay_bat_dau DATETIME NULL,
    ngay_ket_thuc DATETIME NULL,
    ngay_cap_nhat TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    trang_thai ENUM('Chưa bắt đầu','Đang thực hiện','Chờ duyệt','Tạm dừng','Hoàn thành','Huỷ','Quá hạn') DEFAULT 'Chưa bắt đầu',
    trang_thai_manual TINYINT(1) DEFAULT 0, -- <-- mới: 0 = auto, 1 = set thủ công
    priority ENUM('Low','Medium','High','Urgent') DEFAULT 'Medium',
    category VARCHAR(50) DEFAULT 'Task',
    tien_do INT DEFAULT 0,
    nguoi_tao VARCHAR(30),
    INDEX (nguoi_tao)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
`);

      await db.execute(`
    CREATE TABLE IF NOT EXISTS congviec_nguoi_duoc_giao (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_congviec INT NOT NULL,
      ma_nhanvien VARCHAR(30) NOT NULL,
      la_chu_nhiem TINYINT(1) DEFAULT 0,
      ngay_giao DATETIME DEFAULT CURRENT_TIMESTAMP,
      trang_thai_nhanvien ENUM('Chưa làm','Đang làm','Tạm dừng','Hoàn thành') DEFAULT 'Chưa làm',
      FOREIGN KEY (id_congviec) REFERENCES congviec(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
  `);

      await db.execute(`
    CREATE TABLE IF NOT EXISTS task_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_congviec INT,
      actor VARCHAR(30),
      action_type VARCHAR(50),
      detail TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (id_congviec) REFERENCES congviec(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
  `);

      await db.execute(`
    CREATE TABLE IF NOT EXISTS task_checklist (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_congviec INT,
      noi_dung VARCHAR(255),
      hoan_thanh TINYINT(1) DEFAULT 0,
      FOREIGN KEY (id_congviec) REFERENCES congviec(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
  `);

      await db.execute(`
    CREATE TABLE IF NOT EXISTS task_comments (
      id INT AUTO_INCREMENT PRIMARY KEY,
      id_congviec INT,
      ma_nhanvien VARCHAR(30),
      message TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (id_congviec) REFERENCES congviec(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
  `);
    }

    const doReset = process.env.RESET_DB === "true";
    await ensureTables(doReset);
    // ensure trang_thai_manual exists (safe alter)
    try {
      await db.execute(
        `ALTER TABLE congviec ADD COLUMN IF NOT EXISTS trang_thai_manual TINYINT(1) DEFAULT 0`
      );
    } catch (e) {
      // MySQL older versions may not support IF NOT EXISTS — fallback: try add, ignore error
      try {
        await db.execute(
          `ALTER TABLE congviec ADD COLUMN trang_thai_manual TINYINT(1) DEFAULT 0`
        );
      } catch (err) {
        // nếu cột đã tồn tại hoặc lỗi, bỏ qua
        if (!/Duplicate column name|already exists/i.test(err.message || "")) {
          console.warn(
            "ALTER TABLE trang_thai_manual failed:",
            err.message || err
          );
        }
      }
    }

    // ---------- Helper: lấy thông tin user từ request hoặc DB ----------
    // Returns { ma_nhanvien, role, ma_phongban } or null
    async function resolveUserFromRequest(req) {
      // priority: headers x-user/x-role, then body.actor/nguoi_tao, then query.ma_nhanvien
      const headerRole = (req.headers["x-role"] || req.headers["x_role"] || "")
        .toString()
        .trim()
        .toLowerCase();
      const headerUser = (req.headers["x-user"] || req.headers["x_user"] || "")
        .toString()
        .trim();

      let ma =
        headerUser ||
        (req.body && req.body.actor) ||
        (req.body && req.body.nguoi_tao) ||
        req.query.ma_nhanvien ||
        req.query.ma;
      ma = ma ? ma.toString().trim() : null;

      // if we have both header role & user -> use them (fast path)
      if (ma) {
        try {
          const [rows] = await db.execute(
            `SELECT ma_nhanvien, LOWer(COALESCE(role,'')) AS role, ma_phongban 
       FROM nhanvien 
       WHERE ma_nhanvien = ?
       LIMIT 1`,
            [ma]
          );

          if (rows && rows[0]) {
            return {
              ma_nhanvien: rows[0].ma_nhanvien,
              role: rows[0].role || headerRole,
              ma_phongban: rows[0].ma_phongban,
            };
          }
        } catch (err) {
          console.error("resolveUserFromRequest:", err.message || err);
        }
      }

      // otherwise, try to lookup in DB using ma
      if (ma) {
        try {
          const [rows] = await db.execute(
            `SELECT ma_nhanvien, LOWER(COALESCE(role, '')) AS role, ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
            [ma]
          );
          if (rows && rows[0]) {
            return {
              ma_nhanvien: rows[0].ma_nhanvien,
              role: (rows[0].role || "").toLowerCase(),
              ma_phongban: rows[0].ma_phongban || null,
            };
          }
        } catch (err) {
          console.error("resolveUserFromRequest DB error:", err.message || err);
        }
      }
    }

    // ================= MIDDLEWARE PHÂN QUYỀN =================
    // roles: array of strings e.g. ['admin','quan ly']
    // --- Thay thế: requireRole (normalize roles to use underscore) ---
    function requireRole(roles = []) {
      return async (req, res, next) => {
        try {
          const resolved = await resolveUserFromRequest(req);
          if (!resolved || !resolved.role) {
            return res.status(401).json({ error: "Thiếu thông tin đăng nhập" });
          }

          // normalized incoming role (from DB or header) -> use underscore form
          const incomingRoleRaw = resolved.role.toString().toLowerCase();
          const incomingFixed = incomingRoleRaw.replace(/\s+/g, "_"); // e.g. "quan ly" -> "quan_ly"

          // normalize allowed roles list as well
          const fixedAllowedRoles = (roles || []).map((r) =>
            String(r).toLowerCase().replace(/\s|_+/g, "_")
          );

          // check allowed
          const allowed = fixedAllowedRoles.includes(incomingFixed);
          if (!allowed) {
            return res.status(403).json({ error: "Không có quyền thực hiện" });
          }

          // set req.user with normalized role and ma_phongban (prefer header if provided)
          req.user = {
            role: incomingFixed,
            ma_nhanvien: resolved.ma_nhanvien || null,
            ma_phongban:
              resolved.ma_phongban || req.headers["x-phongban"] || null,
          };

          // If role is manager, ensure we have ma_phongban
          if (req.user.role === "quan_ly" && !req.user.ma_phongban) {
            return res
              .status(403)
              .json({ error: "Không xác định được phòng ban của quản lý" });
          }

          next();
        } catch (err) {
          console.error("requireRole error:", err);
          res.status(500).json({ error: "Lỗi phân quyền" });
        }
      };
    }
    // ---------- Helper: cập nhật trạng thái tự động (cron) ----------
    async function updateStatusesInDB() {
      try {
        // ---- CHƯA BẮT ĐẦU ----
        await db.execute(
          `UPDATE congviec
     SET trang_thai = 'Chưa bắt đầu'
     WHERE trang_thai NOT IN ('Hoàn thành','Huỷ','Tạm dừng','Quá hạn')
       AND trang_thai_manual = 0
       AND ngay_bat_dau IS NOT NULL
       AND NOW() < ngay_bat_dau`
        );

        // ---- ĐANG THỰC HIỆN ----
        await db.execute(
          `UPDATE congviec
     SET trang_thai = 'Đang thực hiện'
     WHERE trang_thai NOT IN ('Hoàn thành','Huỷ','Tạm dừng','Quá hạn')
       AND trang_thai_manual = 0
       AND (
            ngay_bat_dau IS NULL
            OR NOW() >= ngay_bat_dau
          )
       AND (
            ngay_ket_thuc IS NULL
            OR NOW() <= ngay_ket_thuc
          )`
        );

        // ---- QUÁ HẠN (PHẢI ĐẶT CUỐI) ----
        // 1) Lấy danh sách id sẽ bị mark Quá hạn (để emit socket sau khi update)
        const [rowsToOverdue] = await db.execute(
          `SELECT id FROM congviec
   WHERE trang_thai NOT IN ('Hoàn thành','Huỷ','Tạm dừng')
     AND trang_thai_manual = 0
     AND ngay_ket_thuc IS NOT NULL
     AND NOW() > ngay_ket_thuc`
        );

        const overdueIds = (rowsToOverdue || []).map((r) => r.id);

        // 2) Thực hiện UPDATE Quá hạn
        if (overdueIds.length > 0) {
          await db.execute(
            `UPDATE congviec
       SET trang_thai = 'Quá hạn'
       WHERE id IN (${overdueIds.map(() => "?").join(",")})`,
            overdueIds
          );

          // 3) Emit socket cho từng assignee của các task bị quá hạn
          for (const tid of overdueIds) {
            try {
              const [ass] = await db.execute(
                `SELECT ma_nhanvien FROM congviec_nguoi_duoc_giao WHERE id_congviec = ?`,
                [tid]
              );

              // get creator's department for sameDepartment check
              let creatorPb = null;
              try {
                const [trows] = await db.execute(
                  `SELECT nv.ma_phongban
             FROM congviec c
             JOIN nhanvien nv ON c.nguoi_tao = nv.ma_nhanvien
             WHERE c.id = ? LIMIT 1`,
                  [tid]
                );
                if (trows && trows[0]) creatorPb = trows[0].ma_phongban;
              } catch (e) {
                creatorPb = null;
              }

              for (const a of ass) {
                const sid = connectedUsers[a.ma_nhanvien];
                if (!sid) continue;

                let sameDepartment = false;
                try {
                  const [assNv] = await db.execute(
                    `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                    [a.ma_nhanvien]
                  );
                  if (assNv && assNv[0] && creatorPb) {
                    sameDepartment = assNv[0].ma_phongban === creatorPb;
                  }
                } catch (e) {
                  sameDepartment = false;
                }

                io.to(sid).emit("taskStatusChanged", {
                  taskId: tid,
                  trang_thai: "Quá hạn",
                  sameDepartment,
                });
              }
            } catch (e) {
              console.warn(
                "[Cron] Emit quá hạn error for task",
                tid,
                e.message || e
              );
            }
          }
        }

        // ✅ ---- THOÁT KHỎI QUÁ HẠN KHI GIA HẠN DEADLINE (THÊM DUY NHẤT PHẦN NÀY) ----
        await db.execute(`
      UPDATE congviec
      SET trang_thai =
        CASE
          WHEN ngay_bat_dau IS NOT NULL
               AND NOW() < ngay_bat_dau
          THEN 'Chưa bắt đầu'
          ELSE 'Đang thực hiện'
        END
      WHERE trang_thai = 'Quá hạn'
        AND trang_thai_manual = 0
        AND (
             ngay_ket_thuc IS NULL
             OR NOW() <= ngay_ket_thuc
        )
    `);

        // ---- UPDATE TIẾN ĐỘ – GIỮ NGUYÊN ----
        await db.execute(
          `UPDATE congviec c
     JOIN (
       SELECT id_congviec, 
         SUM(trang_thai_nhanvien = 'Hoàn thành') AS done_count,
         COUNT(*) AS total_count
       FROM congviec_nguoi_duoc_giao
       GROUP BY id_congviec
     ) t ON c.id = t.id_congviec
     SET c.tien_do = FLOOR(t.done_count / t.total_count * 100)
     WHERE t.total_count > 0`
        );

        console.log(
          "[Cron] Cập nhật trạng thái & tiến độ tự động (respect manual/tạm dừng). Overdue emitted to sockets for tasks:",
          overdueIds
        );
      } catch (err) {
        console.error("Lỗi updateStatusesInDB:", err.message || err);
        throw err;
      }
    }

    // Cron chạy mỗi 2 phút
    cron.schedule("*/5 * * * * *", async () => {
      try {
        await updateStatusesInDB();
      } catch (e) {}
    });

    // ---------- Utility: ghi task_log ----------
    async function writeLog(connOrDb, id_congviec, actor, action_type, detail) {
      const executor = connOrDb && connOrDb.execute ? connOrDb : db;
      try {
        await executor.execute(
          `INSERT INTO task_logs (id_congviec, actor, action_type, detail) VALUES (?, ?, ?, ?)`,
          [
            id_congviec || null,
            actor || null,
            action_type || null,
            detail || null,
          ]
        );
      } catch (err) {
        console.error("Lỗi writeLog:", err.message || err);
      }
    }

    // ========================= API =========================

    // GET: Lấy danh sách tasks
    app.get("/congviec", async (req, res) => {
      const { role, ma_nhanvien, phongban, trang_thai, priority, category } =
        req.query;
      const params = [];
      try {
        const resolved = await resolveUserFromRequest(req);
        let effectivePhongban = phongban;
        if (resolved && resolved.role && resolved.role.includes("quan")) {
          effectivePhongban = resolved.ma_phongban || phongban;
        }

        let sql = `
SELECT 
  c.*,
c.trang_thai,
  IFNULL(gv.ho,'') AS nguoi_giao_ho,
  IFNULL(gv.ten,'') AS nguoi_giao_ten,
  gv.ma_phongban AS ma_phongban_nguoi_tao,
  (SELECT GROUP_CONCAT(CONCAT(nv.ho, ' ', nv.ten, ' (', nv.ma_nhanvien, ')') SEPARATOR ', ')
   FROM congviec_nguoi_duoc_giao cg
   JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
   WHERE cg.id_congviec = c.id) AS thong_tin_nguoi_duoc_giao,
  (SELECT GROUP_CONCAT(ma_nhanvien) 
   FROM congviec_nguoi_duoc_giao cg2 
   WHERE cg2.id_congviec = c.id) AS ds_ma_nguoi_duoc_giao

FROM congviec c
LEFT JOIN nhanvien gv ON c.nguoi_tao = gv.ma_nhanvien
WHERE 1=1
`;

        if (trang_thai) {
          sql += " AND c.trang_thai = ?";
          params.push(trang_thai);
        }

        if (priority) {
          sql += " AND c.priority = ?";
          params.push(priority);
        }

        if (category) {
          sql += " AND c.category = ?";
          params.push(category);
        }

        const qRole = (role || "").toString().toLowerCase();
        const qMa = (ma_nhanvien || "").toString();

        if (qRole === "nhan_vien") {
          if (qMa) {
            sql += ` AND EXISTS (
          SELECT 1 FROM congviec_nguoi_duoc_giao cg 
          WHERE cg.id_congviec = c.id AND cg.ma_nhanvien = ?
        )`;
            params.push(qMa);
          }
        }

        if (qRole === "quan_ly" && effectivePhongban) {
          sql += `
AND (
   c.nguoi_tao IN (SELECT ma_nhanvien FROM nhanvien WHERE ma_phongban = ?)
   OR EXISTS (
     SELECT 1
     FROM congviec_nguoi_duoc_giao cg
     JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
     WHERE cg.id_congviec = c.id AND nv.ma_phongban = ?
   )
)
`;
          params.push(effectivePhongban, effectivePhongban);
        }

        sql += " ORDER BY c.ngay_cap_nhat DESC, c.id DESC";

        const [rows] = await db.execute(sql, params);
        res.json(rows);
      } catch (err) {
        console.error("Lỗi GET /congviec:", err.message || err);
        res.status(500).json({ error: "Không thể lấy danh sách công việc" });
      }
    });

    // GET: chi tiết task (kèm danh sách assignees và logs)
    app.get(
      "/congviec/:id",
      requireRole(["admin", "quan_ly", "nhan_vien"]),
      async (req, res) => {
        const { id } = req.params;
        const viewer = req.user.ma_nhanvien;

        try {
          // ====================================
          // 🔎 LOAD TASK
          // ====================================
          const [taskRows] = await db.execute(
            `SELECT * FROM congviec WHERE id = ? LIMIT 1`,
            [id]
          );

          if (!taskRows.length) {
            return res.status(404).json({ error: "Không tìm thấy công việc" });
          }

          const task = taskRows[0];

          // ====================================
          // 🔐 CHECK QUYỀN XEM TASK
          //
          // ✅ Creator
          // ✅ Assignee
          // ✅ Admin (toàn hệ thống)
          // ✅ Quan_ly cùng phòng ban
          // ====================================

          let canView = false;

          // CREATOR
          if (task.nguoi_tao === viewer) canView = true;

          // ASSIGNEE
          if (!canView) {
            const [assCheck] = await db.execute(
              `
            SELECT 1
            FROM congviec_nguoi_duoc_giao
            WHERE id_congviec = ? AND ma_nhanvien = ?
            LIMIT 1
          `,
              [id, viewer]
            );

            if (assCheck.length) canView = true;
          }

          // ADMIN: được xem toàn bộ
          if (!canView && req.user.role === "admin") {
            canView = true;
          }

          // QUẢN LÝ: chỉ xem nếu cùng phòng với người tạo
          if (!canView && req.user.role === "quan_ly") {
            const [chk] = await db.execute(
              `
    SELECT 1
    FROM congviec_nguoi_duoc_giao cg
    JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
    WHERE cg.id_congviec = ?
      AND nv.ma_phongban = ?
    LIMIT 1
  `,
              [id, req.user.ma_phongban]
            );

            if (chk.length) canView = true;
          }

          // ❌ KHÔNG CÓ QUYỀN
          if (!canView) {
            return res.status(403).json({
              error: "Bạn không có quyền xem chi tiết công việc này",
            });
          }

          // ====================================
          // LẤY ASSIGNEES
          // ====================================
          const [assignees] = await db.execute(
            `
SELECT 
    cg.id,
    cg.ma_nhanvien,
    CONCAT(IFNULL(nv.ho,''),' ',IFNULL(nv.ten,'')) AS ho_ten,
    cg.la_chu_nhiem,
    cg.ngay_giao,
    cg.trang_thai_nhanvien
FROM congviec_nguoi_duoc_giao cg
LEFT JOIN nhanvien nv 
       ON cg.ma_nhanvien = nv.ma_nhanvien
WHERE cg.id_congviec = ?

        `,
            [id]
          );

          // ====================================
          //  LẤY LOGS
          // ====================================
          const [logs] = await db.execute(
            `
SELECT 
   l.actor,
   CONCAT(IFNULL(nv.ho,''),' ',IFNULL(nv.ten,'')) AS ho_ten,
   l.action_type,
   l.detail,
   l.created_at
FROM task_logs l
LEFT JOIN nhanvien nv
       ON l.actor = nv.ma_nhanvien
WHERE l.id_congviec = ?
ORDER BY l.created_at DESC
LIMIT 200

      `,
            [id]
          );

          return res.json({ task, assignees, logs });
        } catch (err) {
          console.error("Lỗi GET /congviec/:id:", err.message || err);
          return res.status(500).json({ error: "Lỗi lấy chi tiết công việc" });
        }
      }
    );

    // POST: tạo task (multi-assignees)
    app.post(
      "/congviec",
      requireRole(["admin", "quan_ly"]),
      async (req, res) => {
        const {
          ten_cong_viec,
          mo_ta,
          ngay_bat_dau,
          ngay_ket_thuc,
          priority = "Medium",
          category = "Task",
          nguoi_tao,
          nguoi_duoc_giao = [],
        } = req.body;

        const creator = (req.user && req.user.ma_nhanvien) || nguoi_tao || null;

        if (
          !ten_cong_viec ||
          !creator ||
          !Array.isArray(nguoi_duoc_giao) ||
          nguoi_duoc_giao.length === 0
        ) {
          return res.status(400).json({
            error:
              "Thiếu thông tin bắt buộc: ten_cong_viec, nguoi_tao, nguoi_duoc_giao",
          });
        }

        const conn = await db.getConnection();

        try {
          await conn.beginTransaction();

          // ================================
          //  QUAN TRỌNG: Check phòng ban trước khi tạo
          //  - Nếu quản lý: tất cả assignees phải cùng phòng với quản lý
          //  - Nếu admin: assignees có thể thuộc bất kỳ phòng nào, nhưng *TẤT CẢ ASSIGNEES PHẢI THUỘC CÙNG 1 PHÒNG*
          // ================================
          let phongBanTask = null; // sẽ giữ phòng ban chung của tất cả assignees

          for (const a of nguoi_duoc_giao) {
            const [nv] = await conn.execute(
              `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
              [a.ma_nhanvien]
            );

            if (!nv[0]) {
              await conn.rollback();
              return res
                .status(404)
                .json({ error: `Không tồn tại nhân viên ${a.ma_nhanvien}` });
            }

            const thisPb = nv[0].ma_phongban;

            if (!phongBanTask) {
              phongBanTask = thisPb;
            } else {
              if (phongBanTask !== thisPb) {
                await conn.rollback();
                return res.status(403).json({
                  error: `❌ Một Task không được chứa nhân viên thuộc nhiều phòng ban khác nhau.`,
                });
              }
            }

            // Nếu là quản lý: assignee phải cùng phòng của quản lý
            if (
              req.user.role === "quan_ly" &&
              thisPb !== req.user.ma_phongban
            ) {
              await conn.rollback();
              return res.status(403).json({
                error: `⛔ Quản lý chỉ được giao nhân viên cùng phòng (${req.user.ma_phongban}).`,
              });
            }
          }

          // ================================
          // ✔ Insert task sau khi đã check quyền
          // ================================
          const nb = normalizeDateForMySQL(ngay_bat_dau);
          const nk = normalizeDateForMySQL(ngay_ket_thuc);

          const [r] = await conn.execute(
            `INSERT INTO congviec (ten_cong_viec, mo_ta, ngay_bat_dau, ngay_ket_thuc, priority, category, nguoi_tao)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [ten_cong_viec, mo_ta || "", nb, nk, priority, category, creator]
          );

          const id_congviec = r.insertId;

          // ================================
          // ✔ Insert assignees
          // ================================
          for (const a of nguoi_duoc_giao) {
            await conn.execute(
              `INSERT INTO congviec_nguoi_duoc_giao (id_congviec, ma_nhanvien, la_chu_nhiem)
     VALUES (?, ?, ?)`,
              [id_congviec, a.ma_nhanvien, a.la_chu_nhiem ? 1 : 0]
            );

            // notify realtime with sameDepartment flag
            const sid = connectedUsers[a.ma_nhanvien];

            // get ma_phongban of assignee and creator's ma_phongban
            let sameDepartment = false;
            try {
              const [assNv] = await conn.execute(
                `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                [a.ma_nhanvien]
              );
              const [creatorNv] = await conn.execute(
                `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                [creator]
              );
              const assPb = assNv && assNv[0] ? assNv[0].ma_phongban : null;
              const creatorPb =
                creatorNv && creatorNv[0] ? creatorNv[0].ma_phongban : null;
              sameDepartment = assPb && creatorPb && assPb === creatorPb;
            } catch (e) {
              sameDepartment = false;
            }

            if (sid) {
              io.to(sid).emit("newTask", {
                message: `Bạn được giao công việc: ${ten_cong_viec}`,
                taskId: id_congviec,
                sameDepartment,
              });
            }
          }

          await writeLog(
            conn,
            id_congviec,
            creator,
            "create_task",
            `Tạo công việc: ${ten_cong_viec}`
          );

          await conn.commit();

          res.json({ success: true, id: id_congviec });
        } catch (err) {
          await conn.rollback();
          console.error("Lỗi POST /congviec:", err.message || err);
          res.status(500).json({ error: "Không thể tạo công việc" });
        } finally {
          conn.release();
        }
      }
    );

    // PUT: cập nhật task (meta)
    app.put(
      "/congviec/:id",
      requireRole(["admin", "quan_ly"]),
      async (req, res) => {
        const { id } = req.params;
        const {
          ten_cong_viec,
          mo_ta,
          ngay_bat_dau,
          ngay_ket_thuc,
          priority,
          category,
          tien_do,
          trang_thai,
          actor,
        } = req.body;

        try {
          // ---------------------------
          // 1) Load task trước
          // ---------------------------
          const [taskRows] = await db.execute(
            `SELECT * FROM congviec WHERE id = ?`,
            [id]
          );
          if (!taskRows || taskRows.length === 0)
            return res.status(404).json({ error: "Không tìm thấy công việc" });

          // ---------------------------
          // 2) Check quyền phòng ban TRƯỚC KHI UPDATE
          // ---------------------------
          if (req.user.role === "quan_ly") {
            const [chk] = await db.execute(
              `
  SELECT 1
  FROM congviec_nguoi_duoc_giao cg
  JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
  WHERE cg.id_congviec = ?
    AND nv.ma_phongban = ?
  LIMIT 1
`,
              [id, req.user.ma_phongban]
            );

            if (!chk.length) {
              return res.status(403).json({
                error:
                  "🚫 Bạn không có quyền thao tác công việc thuộc phòng ban khác",
              });
            }
          }

          // ---------------------------
          // 3) Chuẩn bị dữ liệu update
          // ---------------------------
          const fields = [];
          const params = [];

          if (ten_cong_viec !== undefined) {
            fields.push("ten_cong_viec = ?");
            params.push(ten_cong_viec);
          }
          if (mo_ta !== undefined) {
            fields.push("mo_ta = ?");
            params.push(mo_ta);
          }
          if (ngay_bat_dau !== undefined) {
            fields.push("ngay_bat_dau = ?");
            params.push(
              ngay_bat_dau ? normalizeDateForMySQL(ngay_bat_dau) : null
            );
          }
          if (ngay_ket_thuc !== undefined) {
            fields.push("ngay_ket_thuc = ?");
            params.push(
              ngay_ket_thuc ? normalizeDateForMySQL(ngay_ket_thuc) : null
            );
          }
          if (priority !== undefined) {
            fields.push("priority = ?");
            params.push(priority);
          }
          if (category !== undefined) {
            fields.push("category = ?");
            params.push(category);
          }
          if (tien_do !== undefined) {
            fields.push("tien_do = ?");
            params.push(Number(tien_do));
          }
          if (trang_thai !== undefined) {
            fields.push("trang_thai = ?");
            params.push(trang_thai);

            // ✅ chỉ set manual cho các trạng thái "kết thúc"
            const manualStatuses = ["Tạm dừng", "Hoàn thành", "Huỷ"];

            fields.push("trang_thai_manual = ?");
            params.push(manualStatuses.includes(trang_thai) ? 1 : 0);
          }

          if (fields.length === 0)
            return res
              .status(400)
              .json({ error: "Không có trường để cập nhật" });

          params.push(id);

          // ---------------------------
          // 4) UPDATE hợp lệ
          // ---------------------------
          const sql = `UPDATE congviec SET ${fields.join(", ")} WHERE id = ?`;
          await db.execute(sql, params);

          // log
          await writeLog(
            db,
            id,
            actor || req.user.ma_nhanvien,
            "update_task",
            "Cập nhật thông tin công việc"
          );

          if (trang_thai === undefined) {
            try {
              await updateStatusesInDB();
            } catch (e) {}
          }

          return res.json({ success: true });
        } catch (err) {
          console.error("Lỗi PUT /congviec/:id:", err.message || err);
          res.status(500).json({ error: "Không thể cập nhật công việc" });
        }
      }
    );

    // DELETE: xóa task
    app.delete(
      "/congviec/:id",
      requireRole(["admin", "quan_ly"]),
      async (req, res) => {
        const { id } = req.params;
        const { actor } = req.body;
        try {
          await writeLog(
            db,
            id,
            actor || req.user.ma_nhanvien,
            "delete_task",
            "Xóa công việc"
          );

          // ✅ QUẢN LÝ: ĐƯỢC XÓA TASK THUỘC PHÒNG BAN MÌNH
          if (req.user.role === "quan_ly") {
            const [chk] = await db.execute(
              `
    SELECT 1
    FROM congviec_nguoi_duoc_giao cg
    JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
    WHERE cg.id_congviec = ?
      AND nv.ma_phongban = ?
    LIMIT 1
    `,
              [id, req.user.ma_phongban]
            );

            if (chk.length === 0) {
              return res.status(403).json({
                error:
                  "Bạn không có quyền thao tác công việc thuộc phòng ban khác",
              });
            }
          }

          const [r] = await db.execute(`DELETE FROM congviec WHERE id = ?`, [
            id,
          ]);
          if (r.affectedRows === 0)
            return res.status(404).json({ error: "Không tìm thấy công việc" });

          res.json({ success: true });
        } catch (err) {
          console.error("Lỗi DELETE /congviec/:id:", err.message || err);
          res.status(500).json({ error: "Không thể xóa công việc" });
        }
      }
    );

    // POST: assign / unassign người được giao
    app.post(
      "/congviec/assign",
      requireRole(["admin", "quan_ly"]),
      async (req, res) => {
        const {
          id_congviec,
          ma_nhanvien,
          la_chu_nhiem = 0,
          action,
          actor,
        } = req.body;

        if (!id_congviec || !ma_nhanvien || !action)
          return res.status(400).json({ error: "Thiếu tham số" });

        const conn = await db.getConnection();
        try {
          await conn.beginTransaction();

          // ===============================
          // Kiểm tra phòng ban & ràng buộc task một phòng
          // ===============================

          // Lấy phòng ban của nhân viên mới gán
          const [nvAdd] = await conn.execute(
            `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
            [ma_nhanvien]
          );

          if (!nvAdd.length)
            return res.status(404).json({ error: "Không tồn tại nhân viên" });

          const assigneePB = nvAdd[0].ma_phongban;

          // Nếu user là quản lý → assignee phải cùng phòng ban
          if (
            req.user.role === "quan_ly" &&
            assigneePB !== req.user.ma_phongban
          ) {
            await conn.rollback();
            return res.status(403).json({
              error: "⛔ Quản lý chỉ được gán nhân viên cùng phòng ban.",
            });
          }

          // Lấy phòng ban đã tồn tại trong task (nếu có)
          const [existingPB] = await conn.execute(
            `
        SELECT nv.ma_phongban
        FROM congviec_nguoi_duoc_giao cg
        JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
        WHERE cg.id_congviec = ?
        LIMIT 1
      `,
            [id_congviec]
          );

          // Nếu task đã có người → phải cùng phòng ban
          if (existingPB.length && existingPB[0].ma_phongban !== assigneePB) {
            await conn.rollback();
            return res.status(403).json({
              error:
                "❌ Task chỉ được chứa nhân viên của 1 phòng ban duy nhất.",
            });
          }

          // ===============================
          // ✅ CHẶN GÁN TRÙNG NHÂN VIÊN
          // ===============================
          if (action === "assign") {
            const [exist] = await conn.execute(
              `SELECT 1 FROM congviec_nguoi_duoc_giao
           WHERE id_congviec = ? AND ma_nhanvien = ?
           LIMIT 1`,
              [id_congviec, ma_nhanvien]
            );

            if (exist.length) {
              await conn.rollback();
              return res.status(400).json({
                error: "Nhân viên đã được gán vào công việc này rồi.",
              });
            }
          }

          // ===============================
          // ✔ XỬ LÝ ASSIGN
          // ===============================
          if (action === "assign") {
            await conn.execute(
              `INSERT INTO congviec_nguoi_duoc_giao
   (id_congviec, ma_nhanvien, la_chu_nhiem)
   VALUES (?, ?, ?)`,
              [id_congviec, ma_nhanvien, la_chu_nhiem ? 1 : 0]
            );

            // lấy họ tên nhân viên (dùng conn để nằm trong cùng transaction)
            let tenNhanVien = "";
            try {
              const [nvRows] = await conn.execute(
                `SELECT CONCAT(TRIM(IFNULL(ho,'')), ' ', TRIM(IFNULL(ten,''))) AS ho_ten
     FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                [ma_nhanvien]
              );
              tenNhanVien =
                nvRows && nvRows[0] ? (nvRows[0].ho_ten || "").trim() : "";
            } catch (e) {
              tenNhanVien = "";
            }

            // ghi log với tên đầy đủ nếu có
            const detailAssign = tenNhanVien
              ? `Giao cho ${ma_nhanvien} - ${tenNhanVien} (${
                  la_chu_nhiem ? "Chủ nhiệm" : "Thành viên"
                })`
              : `Giao cho ${ma_nhanvien} (${
                  la_chu_nhiem ? "Chủ nhiệm" : "Thành viên"
                })`;

            await writeLog(
              conn,
              id_congviec,
              actor || req.user.ma_nhanvien,
              "assign",
              detailAssign
            );

            const socketId = connectedUsers[ma_nhanvien];
            if (socketId) {
              io.to(socketId).emit("assignedToTask", {
                taskId: id_congviec,
                message: "Bạn được giao công việc.",
              });
            }
          }

          // ===============================
          // ✔ XỬ LÝ UNASSIGN
          // ===============================
          else if (action === "unassign") {
            await conn.execute(
              `DELETE FROM congviec_nguoi_duoc_giao
   WHERE id_congviec = ? AND ma_nhanvien = ?`,
              [id_congviec, ma_nhanvien]
            );

            // lấy họ tên nhân viên (dùng conn)
            let tenNhanVienUn = "";
            try {
              const [nvRowsUn] = await conn.execute(
                `SELECT CONCAT(TRIM(IFNULL(ho,'')), ' ', TRIM(IFNULL(ten,''))) AS ho_ten
     FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                [ma_nhanvien]
              );
              tenNhanVienUn =
                nvRowsUn && nvRowsUn[0]
                  ? (nvRowsUn[0].ho_ten || "").trim()
                  : "";
            } catch (e) {
              tenNhanVienUn = "";
            }

            const detailUnassign = tenNhanVienUn
              ? `Bỏ giao ${ma_nhanvien} - ${tenNhanVienUn}`
              : `Bỏ giao ${ma_nhanvien}`;

            await writeLog(
              conn,
              id_congviec,
              actor || req.user.ma_nhanvien,
              "unassign",
              detailUnassign
            );
          } else {
            throw new Error("action phải là 'assign' hoặc 'unassign'");
          }

          await conn.commit();

          try {
            await updateStatusesInDB();
          } catch (e) {}

          return res.json({ success: true });
        } catch (err) {
          await conn.rollback();
          console.error("Lỗi POST /congviec/assign:", err.message || err);
          return res.status(500).json({ error: "Lỗi khi gán/huỷ gán" });
        } finally {
          conn.release();
        }
      }
    );

    // PUT: cập nhật trạng thái tổng của task (admin/quan ly)
    app.put(
      "/congviec/:id/status",
      requireRole(["admin", "quan_ly"]),
      async (req, res) => {
        const { id } = req.params;
        const { trang_thai, actor } = req.body;

        if (!trang_thai) {
          return res.status(400).json({ error: "Thiếu trang_thai" });
        }

        try {
          // ====================================
          // 🔎 LẤY TRẠNG THÁI HIỆN TẠI
          // ====================================
          const [taskRows] = await db.execute(
            `SELECT trang_thai FROM congviec WHERE id = ? LIMIT 1`,
            [id]
          );

          if (!taskRows.length) {
            return res.status(404).json({ error: "Không tìm thấy công việc" });
          }

          const oldStatus = taskRows[0].trang_thai;

          // ====================================
          // ⛔ BLOCK KÉO THẢ TASK QUÁ HẠN
          // ====================================
          if (oldStatus === "Quá hạn") {
            return res.status(403).json({
              error:
                "⛔ Công việc đang QUÁ HẠN.\nVui lòng chỉnh hạn trong form thay vì kéo thả.",
            });
          }

          // ====================================
          // ✅ CHECK QUYỀN PHÒNG BAN
          // ====================================
          // ✅ CHECK QUYỀN PHÒNG BAN
          // ✅ CHECK QUYỀN PHÒNG BAN (ĐÚNG LOGIC)
          if (req.user.role === "quan_ly") {
            const [chk] = await db.execute(
              `
    SELECT 1
    FROM congviec_nguoi_duoc_giao cg
    JOIN nhanvien nv ON cg.ma_nhanvien = nv.ma_nhanvien
    WHERE cg.id_congviec = ?
      AND nv.ma_phongban = ?
    LIMIT 1
  `,
              [id, req.user.ma_phongban]
            );

            if (!chk.length) {
              return res.status(403).json({
                error:
                  "🚫 Bạn không có quyền thao tác công việc thuộc phòng ban khác",
              });
            }
          }

          // ====================================
          // ✅ UPDATE TASK + SET MANUAL FLAG
          // ====================================
          await db.execute(
            `
          UPDATE congviec
          SET trang_thai = ?, trang_thai_manual = 1
          WHERE id = ?
        `,
            [trang_thai, id]
          );

          // ====================================
          // ✅ GHI LOG
          // ====================================
          await writeLog(
            db,
            id,
            actor || req.user.ma_nhanvien,
            "update_status",
            `Cập nhật trạng thái công việc → ${trang_thai}`
          );

          // ====================================
          // ✅ LẤY ASSIGNEES
          // ====================================
          const [ass] = await db.execute(
            `SELECT ma_nhanvien FROM congviec_nguoi_duoc_giao WHERE id_congviec = ?`,
            [id]
          );

          // ====================================
          // ✅ LẤY PHÒNG BAN NGƯỜI TẠO
          // ====================================
          let creatorPb = null;

          try {
            const [trows] = await db.execute(
              `
            SELECT nv.ma_phongban
            FROM congviec c
            JOIN nhanvien nv ON c.nguoi_tao = nv.ma_nhanvien
            WHERE c.id = ?
            LIMIT 1
          `,
              [id]
            );

            if (trows[0]) creatorPb = trows[0].ma_phongban;
          } catch (e) {
            creatorPb = null;
          }

          // ====================================
          //  SOCKET EMIT
          // ====================================
          for (const a of ass) {
            const sid = connectedUsers[a.ma_nhanvien];
            if (!sid) continue;

            let sameDepartment = false;

            try {
              const [assNv] = await db.execute(
                `SELECT ma_phongban FROM nhanvien WHERE ma_nhanvien = ? LIMIT 1`,
                [a.ma_nhanvien]
              );

              if (assNv[0] && creatorPb) {
                sameDepartment = assNv[0].ma_phongban === creatorPb;
              }
            } catch (e) {
              sameDepartment = false;
            }

            io.to(sid).emit("taskStatusChanged", {
              taskId: id,
              trang_thai,
              sameDepartment,
            });
          }

          res.json({ success: true });
        } catch (err) {
          console.error("Lỗi PUT /congviec/:id/status:", err.message || err);
          res.status(500).json({ error: "Không thể cập nhật trạng thái" });
        }
      }
    );

    // PUT: cập nhật trạng thái theo từng người (assignee)
    app.put(
      "/congviec/:id/assignee/:ma/status",
      requireRole(["admin", "quan_ly", "nhan_vien"]),
      async (req, res) => {
        const { id, ma } = req.params;
        const { trang_thai_nhanvien, actor } = req.body;

        if (!trang_thai_nhanvien) {
          return res.status(400).json({ error: "Thiếu trang_thai_nhanvien" });
        }

        try {
          // ====================================
          //  LẤY TRẠNG THÁI TASK CHA
          // ====================================
          const [taskRows] = await db.execute(
            `SELECT trang_thai FROM congviec WHERE id = ? LIMIT 1`,
            [id]
          );

          if (!taskRows.length) {
            return res.status(404).json({ error: "Không tìm thấy công việc" });
          }

          const trangThaiTask = taskRows[0].trang_thai;

          // ====================================
          //  CHẶN TASK: TẠM DỪNG + QUÁ HẠN
          // ====================================
          if (trangThaiTask === "Tạm dừng" || trangThaiTask === "Quá hạn") {
            return res.status(403).json({
              error:
                " Công việc đang bị KHÓA (Tạm dừng / Quá hạn). Không thể cập nhật trạng thái cá nhân.",
            });
          }

          // ====================================
          // 🔒 CHECK PHÒNG BAN (QUẢN LÝ)
          // ====================================
          if (req.user.role === "quan_ly") {
            const [chk] = await db.execute(
              `
            SELECT 1
            FROM congviec c
            JOIN nhanvien nv ON c.nguoi_tao = nv.ma_nhanvien
            WHERE c.id = ? 
            AND nv.ma_phongban = ?
            LIMIT 1
          `,
              [id, req.user.ma_phongban]
            );

            if (!chk.length) {
              return res.status(403).json({
                error:
                  " Bạn không có quyền thao tác công việc thuộc phòng ban khác",
              });
            }
          }

          // ====================================
          //  NHÂN VIÊN CHỈ SỬA CHÍNH MÌNH
          // ====================================
          if (req.user.role === "nhan_vien" && req.user.ma_nhanvien !== ma) {
            return res.status(403).json({
              error: "Bạn chỉ được đổi trạng thái của CHÍNH BẠN",
            });
          }

          // ====================================
          //  UPDATE THỰC SỰ
          // ====================================
          await db.execute(
            `
          UPDATE congviec_nguoi_duoc_giao
          SET trang_thai_nhanvien = ?
          WHERE id_congviec = ? AND ma_nhanvien = ?
        `,
            [trang_thai_nhanvien, id, ma]
          );

          // ====================================
          //  GHI LOG
          // ====================================
          await writeLog(
            db,
            id,
            actor || ma,
            "assignee_status",
            `Cập nhật trạng thái cá nhân → ${trang_thai_nhanvien}`
          );

          try {
            await updateStatusesInDB();
          } catch (e) {}

          return res.json({ success: true });
          return res.json({ success: true });
        } catch (err) {
          console.error("PUT /assignee/status error:", err);
          return res
            .status(500)
            .json({ error: "Không thể cập nhật trạng thái nhân viên" });
        }
      }
    );

    // GET: logs
    app.get("/congviec/logs", async (req, res) => {
      const { id_congviec } = req.query;
      try {
        let sql = `SELECT id, id_congviec, actor, action_type, detail, created_at FROM task_logs`;
        const params = [];
        if (id_congviec) {
          sql += " WHERE id_congviec = ?";
          params.push(id_congviec);
        }
        sql += " ORDER BY created_at DESC LIMIT 1000";
        const [rows] = await db.execute(sql, params);
        res.json(rows);
      } catch (err) {
        console.error("Lỗi GET /congviec/logs:", err.message || err);
        res.status(500).json({ error: "Không thể lấy logs" });
      }
    });

    // API: lấy danh sách nhân viên
    // GET: danh sách nhân viên (có hỗ trợ filter theo role/phong_ban/ma_nhanvien)
    // Lưu ý: nếu caller là 'quan_ly' (manager), server sẽ chỉ trả nhân viên trong phòng của họ
    app.get("/dsnhanvien", async (req, res) => {
      try {
        const { role, phong_ban, ma_nhanvien } = req.query;

        // Resolve caller to enforce manager-only view
        const caller = await resolveUserFromRequest(req);

        // cơ bản: lấy những cột cần thiết
        let sql = `SELECT ma_nhanvien, ho, ten, ma_phongban, ma_chucvu, role FROM nhanvien`;
        const params = [];
        const where = [];

        // if caller is manager -> force filter by their department
        if (caller && caller.role && caller.role.includes("quan")) {
          // enforce manager's department regardless of provided phong_ban param
          where.push("ma_phongban = ?");
          params.push(caller.ma_phongban);
        } else {
          // nếu client muốn chỉ lấy 1 nhân viên (nhân viên) -> trả đúng 1
          // trường hợp nhân viên -> chỉ cho xem chính mình
          if (role && role.toString().toLowerCase() === "nhan_vien") {
            if (ma_nhanvien) {
              where.push("ma_nhanvien = ?");
              params.push(ma_nhanvien);
            }
          }

          // nếu là quản lý (khi caller khác) -> trả nhân viên trong phòng ban của quản lý (phong_ban param)
          if (role && role.toString().toLowerCase().includes("quan")) {
            if (phong_ban) {
              where.push("ma_phongban = ?");
              params.push(phong_ban);
            }
            // nếu không có phong_ban param, giữ default (trả tất cả) — caller manager đã bị xử lý ở trên
          }
        }

        // thêm where nếu có
        if (where.length) {
          sql += " WHERE " + where.join(" AND ");
        }

        sql += " ORDER BY ten ASC";

        const [rows] = await db.execute(sql, params);
        res.json(rows);
      } catch (err) {
        console.error("Lỗi GET /dsnhanvien:", err.message || err);
        res.status(500).json({ error: "Không thể lấy danh sách nhân viên" });
      }
    });

    // ====================================================
    // SEARCH NHÂN VIÊN (PHỤC VỤ CHỌN NGƯỜI GIAO TASK)
    // - Admin   : search tất cả
    // - Quản lý : chỉ search cùng phòng ban
    // ====================================================
    // ====================================================
    // SEARCH NHÂN VIÊN - PHỤC VỤ FE SEARCH + SELECT
    // - Admin   : search toàn hệ thống
    // - Quản lý : search trong phòng ban của mình
    // ====================================================
    // ====================================================
    // SEARCH NHÂN VIÊN + LẤY PHÒNG BAN
    // Admin: search toàn hệ thống
    // Quản lý: chỉ search trong phòng ban của mình
    // ====================================================
    // =========================
    // SEARCH EMPLOYEE API
    // =========================
    app.get("/nhanvien/search", async (req, res) => {
      const { keyword = "", ma_phongban } = req.query;

      try {
        const kw = `%${keyword}%`;
        let sql = `
      SELECT
        ma_nhanvien,
        ho,
        ten,
        ma_phongban
      FROM nhanvien
      WHERE
        (ma_nhanvien LIKE ?
         OR CONCAT(IFNULL(ho,''),' ',IFNULL(ten,'')) LIKE ?)
    `;
        const params = [kw, kw];

        // lọc phòng ban nếu có
        if (ma_phongban) {
          sql += " AND ma_phongban = ?";
          params.push(ma_phongban);
        }

        sql += " ORDER BY ma_nhanvien LIMIT 20";

        const [rows] = await db.execute(sql, params);
        res.json(rows);
      } catch (err) {
        console.error("SEARCH STAFF ERROR:", err);
        res.status(500).json({ error: "Lỗi tìm kiếm nhân viên" });
      }
    });

    // thêm vào backend (congviec.js)
    app.get("/dsphongban", async (req, res) => {
      try {
        const [rows] = await db.execute(
          "SELECT ma_phongban, ten_phongban FROM phongban ORDER BY ten_phongban"
        );
        res.json(rows);
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Không thể lấy danh sách phòng ban" });
      }
    });

    // Start server
    const PORT = process.env.PORT || 5017;
    server.listen(PORT, () =>
      console.log(`API + Socket.IO chạy tại http://localhost:${PORT}`)
    );
  } catch (err) {
    console.error("Lỗi khởi động server:", err.message || err);
    process.exit(1);
  }
}

startServer();
