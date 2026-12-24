# Chợ Cãi Lộn

Game ghép trận 1vs1 đến 4vs4: chửi nhau bằng tin nhắn hoặc mic. Đầu hàng hoặc im 60 giây là bị loại, cả đội bị loại hết là thua.

## Chạy

Cần Node.js 20 trở lên.

```bash
npm install
npm start
```

Mở http://localhost:3000. Chạy test: `npm test`.

## Đưa lên mạng

Chạy trên hosting Node.js có HTTPS (thiếu HTTPS thì trình duyệt không cho bật mic). Trên Render: tạo Web Service từ repo này, build command `npm install`, start command `npm start`.
