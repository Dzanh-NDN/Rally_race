# 🏎️ Rally Race 3D — Multiplayer Low Poly Web Game

Một tựa game đua xe Rally 3D phong cách **Low Poly** (`flatShading: true`) chạy trực tiếp trên trình duyệt web, hỗ trợ chơi mạng thời gian thực từ **3–5 người/phòng** mà không cần cài đặt hay tải tài nguyên nặng.

---

## ✨ Tính năng nổi bật

* **Đồ họa 3D Low Poly siêu nhẹ:** Sử dụng màu khối đa giác thô, không dùng texture nặng, tối ưu tốc độ tải trang và khung hình mượt mà trên nhiều cấu hình máy.
* **Hệ thống Vật lý & Hộp số chân thực:** Mô phỏng lực bám đường đèo, vật lý leo dốc, hỗ trợ chuyển đổi linh hoạt giữa **Hộp số Tự động (AT)** và **Hộp số Sàn (MT)**.
* **Tùy biến & Độ xe (Garage):** Tùy chỉnh màu sắc, ngoại hình xe Rally và lưu cấu hình cá nhân tự động qua `localStorage`.
* **Chế độ chơi Multiplayer đa dạng:**
  * **Chạy tự do (FREE_ROAM):** Vào map ngay lập tức để luyện tập và giao lưu cùng bạn bè.
  * **Đua tranh hạng (RACE):** Hệ thống phòng chờ (Lobby), xếp lưới xuất phát so le, đếm ngược `3 - 2 - 1 - GO!`, tính thứ hạng trực tiếp (`1st` – `5th`), đo thời gian về đích chuẩn xác từ Server (`mm:ss.ms` hoặc `DNF`) và bảng tổng kết cuối trận.
* **Quản lý phòng thông minh:** Hỗ trợ tạo phòng bằng mã riêng, tự động chuyển quyền chủ phòng (Host) khi người tạo thoát, nút rời phòng nhanh và bảng thông báo người chơi vào/ra theo thời gian thực.
* **Âm thanh Web Audio API (0 KB):** Tự động tổng hợp tiếng gầm động cơ theo vòng tua (RPM), tiếng lốp rít khi phanh/drift và hiệu ứng đếm ngược trực tiếp bằng trình duyệt mà không cần tải file `.mp3`.
* **Bảng Cài đặt cá nhân (Settings):** Cho phép tùy chỉnh độ nhạy lái, chế độ điều khiển (Bàn phím / Chuột), góc nhìn Camera (FOV), chất lượng hiển thị (Pixel Ratio), đổ bóng và âm lượng.

---

## 🛠️ Công nghệ sử dụng

* **Client (`client/`):** Vite, Vanilla JavaScript, Three.js, Socket.io-client, Web Audio API (Deploy trên **Vercel**).
* **Server (`server/`):** Node.js, Express, Socket.io — lưu trữ trạng thái phòng chơi trực tiếp trên RAM để tối ưu độ trễ (Deploy trên **Render**).

---

## 📂 Cấu trúc thư mục

```text
Rally_race/
├── client/                 # Mã nguồn Frontend (Three.js + UI)
│   ├── index.html          # Giao diện chính, Lobby, Garage & Settings
│   ├── package.json
│   └── src/
│       ├── main.js         # Vòng lặp game chính & khởi tạo Scene
│       ├── car.js          # Tạo hình xe Rally 3D & vật lý di chuyển
│       ├── world.js        # Môi trường đường đèo, vạch đích & vật cản
│       ├── controls.js     # Xử lý điều khiển Bàn phím / Chuột & Hộp số
│       ├── garage.js       # Hệ thống độ xe & lưu trữ localStorage
│       ├── audio.js        # Bộ tổng hợp âm thanh Web Audio API
│       ├── network.js      # Kết nối & đồng bộ sự kiện Socket.io
│       └── styles/         # Giao diện CSS (HUD, Menu, Login)
├── server/                 # Mã nguồn Backend (Multiplayer Server)
│   ├── package.json
│   └── server.js           # Xử lý phòng chơi, đồng bộ tọa độ & tính giờ đua
└── .gitignore
```

---

## 🎮 Hướng dẫn điều khiển

| Phím / Thao tác | Chức năng |
| :--- | :--- |
| **`W` / `Mũi tên Lên`** | Tăng ga |
| **`S` / `Mũi tên Xuống`** | Phanh / Lùi xe |
| **`A` / `D` hoặc `Trái` / `Phải`** | Đánh lái (hoặc di chuyển **Chuột** nếu bật chế độ lái chuột) |
| **`Space`** | Phanh tay (Drift) |
| **`Shift` / `Ctrl`** (hoặc phím số) | Lên số / Xuống số (khi dùng Hộp số Sàn) |

---

## 🚀 Cài đặt & Chạy thử trên máy (Local Development)

### 1. Khởi chạy Server (Backend)
Mở cửa sổ Terminal thứ nhất tại thư mục gốc và chạy:
```bash
cd server
npm install
npm start
```
*Server sẽ chạy mặc định tại `http://localhost:3000`.*

### 2. Khởi chạy Client (Frontend)
Mở cửa sổ Terminal thứ hai tại thư mục gốc và chạy:
```bash
cd client
npm install
npm run dev
```
*Truy cập địa chỉ hiển thị trên Terminal (thường là `http://localhost:5173`) để vào game.*

---

## 🌐 Biến môi trường (Deploy)

* **Client (Vercel):** Thiết lập biến `VITE_SERVER_URL` trỏ tới đường link Server của bạn (ví dụ: `https://onrender.com`).
* **Server (Render):** Tự động nhận cổng qua `process.env.PORT || 3000`.
