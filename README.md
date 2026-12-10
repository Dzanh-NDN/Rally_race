# 🏎️ Rally Race 3D

Game đua xe 3D phong cách **Low Poly** chạy trực tiếp trên trình duyệt web, hỗ trợ chơi mạng nhiều người theo thời gian thực (Multiplayer 3–5 người/phòng), hệ thống vật lý hộp số chân thực và kho bản đồ đa dạng.

🌐 **Chơi trực tuyến:** [rally-race.vercel.app](https://rally-race.vercel.app)

---

## ✨ Tính năng nổi bật

- **Đồ họa Low Poly tối ưu:** Dựng hình hoàn toàn bằng Three.js (`flatShading: true`), không sử dụng texture nặng giúp tải trang tức thì và giữ khung hình mượt mà trên mọi thiết bị.
- **Hệ thống Vật lý & Hộp số:** Mô phỏng lực kéo theo từng cấp số, hỗ trợ chuyển đổi linh hoạt giữa **Số sàn (Manual)** và **Số tự động (Automatic)** cùng 2 chế độ điều khiển **Bàn phím** hoặc **Chuột**.
- **Chơi mạng thời gian thực (Multiplayer):**
  - Danh sách phòng trực tiếp (Live Lobby) hiển thị trạng thái, bản đồ và số lượng người chơi.
  - Hỗ trợ 2 chế độ: **Lái tự do (`FREE_ROAM`)** và **Đua tính giờ (`RACE`)**.
  - **Chế độ Khán giả (Spectate POV):** Tự động ẩn xe người đã về đích, chuyển sang góc nhìn theo dõi các tay đua còn lại và kích hoạt đồng hồ đếm ngược 20 giây chốt kết quả.
- **Kho Bản Đồ (3 Maps):**
  1. **Đường đèo Rally (`mountain`):** Địa hình đồi núi dốc quanh co nhiều thử thách.
  2. **Trường đua phẳng (`circuit`):** Đường đua kỹ thuật khép kín tốc độ cao.
  3. **Đường đua thẳng (`drag`):** Đường thẳng dài 3000m chuyên thử thách tốc độ tối đa.
- **Tùy chỉnh cá nhân hóa:**
  - **Garage:** Tùy chỉnh màu sơn, phụ kiện ngoại thất và tinh chỉnh hiệu năng xe (lưu qua `localStorage`).
  - **Settings & Keybinding:** Tùy chỉnh toàn bộ phím điều khiển, độ nhạy vô lăng và âm lượng.
- **Âm thanh tổng hợp 0 KB:** Tái tạo tiếng động cơ theo vòng tua (RPM), tiếng lốp trượt và hiệu ứng hoàn toàn bằng **Web Audio API**.

---