# Payment Service

Payment Service is a FastAPI service for course purchases in demo mode or through VNPAY Sandbox. It stores transaction metadata in its own PostgreSQL database (`payment_db`) and verifies the shared RS256 access tokens. Any test card data is entered on VNPAY's hosted checkout.

## API

All `/api` routes require `Authorization: Bearer <access_token>` unless noted. A newly created payment belongs to the authenticated user; the client cannot choose its price, owner, or initial status.

| Method and path | Purpose |
| --- | --- |
| `POST /api/payments` | Create a payment in `PENDING` state. Requires `Idempotency-Key: <UUID>` and JSON `{"course_id": 2}`. A VNPAY payment includes a signed `payment_url`. |
| `GET /api/payments/{id}` | Read a transaction owned by the caller; admins may read any transaction. |
| `GET /api/payments/my-transactions` | List the caller's transaction history. |
| `GET /api/payments/vnpay/ipn` | Public VNPAY notification endpoint. A valid signed notification is required to settle a VNPAY order. |
| `GET /api/payments/vnpay/return` | Public browser return endpoint. Redirects to the payment details in OELP after validating the signed response. |
| `GET /health` | Liveness check; does not claim that PostgreSQL is ready. |
| `GET /ready` | Readiness check, including a database connection. Used by Compose health checks. |
| `POST /api/payments/{id}/simulate-result` | Demo-only, admin-only result simulation; JSON `{"scenario":"success"}` or `{"scenario":"failure"}`. |

Create response example:

```json
{
  "transaction": {
    "id": "<payment UUID>",
    "course_id": 2,
    "amount": 149000,
    "currency": "VND",
    "status": "PENDING"
  },
  "replayed": false
}
```

The server asks Course Service for the current course price and enrollment status. Free courses and courses the user already owns cannot be purchased. A repeated idempotency key for the same user and course returns the original transaction; reusing it for a different course is rejected.

## Demo QR với VNPAY Sandbox

1. Đăng ký thông tin kết nối trên trang [VNPAY Sandbox](https://pay.vnpaytest.vn/dev-registration) để lấy mã merchant và khóa ký sandbox. Bản demo gửi người dùng sang `https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html`. Đặt các biến sau trong `.env` của môi trường demo.

   ```dotenv
   VNPAY_SANDBOX_ENABLED=true
   VNPAY_TMN_CODE=<mã merchant sandbox>
   VNPAY_HASH_SECRET=<khóa ký sandbox>
   VNPAY_PUBLIC_APP_URL=https://oelp-demo.vercel.app
   VNPAY_BANK_CODE=
   ```

2. Khai báo IPN URL của merchant là `https://oelp-demo.vercel.app/api/payments/vnpay/ipn`. VNPAY gửi kết quả đến URL này từ máy chủ của họ. URL quay lại trình duyệt là `https://oelp-demo.vercel.app/api/payments/vnpay/return`. Dùng cùng tên miền cho hai URL và đặt `VNPAY_PUBLIC_APP_URL` thành gốc HTTPS của bản demo.
3. Build lại `payment-service` và `frontend` trong cấu hình Compose đang dùng. Migration tự bổ sung cột `provider` và giữ nguyên dữ liệu giao dịch cũ.
4. Đăng nhập bằng học viên chưa sở hữu một khóa trả phí. Tạo thanh toán rồi chọn **Ứng dụng thanh toán hỗ trợ VNPAYQR** nếu merchant sandbox có bật phương thức này. Khi cần thử kịch bản thành công hoặc thất bại bằng thẻ mẫu, chọn **Thẻ nội địa và tài khoản ngân hàng**, rồi dùng dữ liệu trên [trang demo VNPAY](https://sandbox.vnpaytest.vn/apis/vnpay-demo/). Đặt `VNPAY_BANK_CODE=VNPAYQR` để vào thẳng phương thức QR. Giá trị trống cho phép chọn cả QR và thẻ test.
5. Khi quay lại OELP, bấm **Kiểm tra trạng thái** nếu IPN chưa đến. Kịch bản thành công hiển thị quyền vào khóa học sau khi Course Service xác nhận. Kịch bản thất bại hiển thị nút thử lại. Liên kết checkout hết hạn sau 15 phút. Có thể tạo giao dịch mới nếu link đã hết hạn.

VNPAY Sandbox dùng dữ liệu thử nghiệm. Tài liệu VNPAY cung cấp thẻ thành công và thẻ không đủ số dư, cùng các kịch bản khác. Khả năng quét QR cần được xác minh trực tiếp với phương thức thử nghiệm được bật cho merchant.

Payment Service kiểm tra chữ ký HMAC-SHA512, mã merchant, mã giao dịch và số tiền trước khi ghi nhận IPN. Việc mở URL quay lại chỉ điều hướng trình duyệt. IPN hợp lệ có thể được gửi lại nếu Course Service chưa cấp quyền. Giao dịch VNPAY không nhận kết quả qua API `simulate-result`.

## Transaction states and course access

New transactions start as `PENDING`. In demo mode, an administrator can set the terminal state to `SUCCESS` or `FAILED`. A failed transaction does not grant access. On success, Payment Service persists `SUCCESS` first, then sends an authenticated, idempotent confirmation to Course Service. Course Service validates the course price and currency before recording the receipt and enrollment. Access is reported as granted only after that confirmation succeeds. If Course Service is unavailable, the payment remains `SUCCESS` with confirmation pending; retry the same success simulation to safely redeliver the callback.

## Email xác nhận thanh toán

Đặt `PAYMENT_RECEIPT_EMAIL_ENABLED=true` trong `.env` và dùng chung cấu hình Gmail SMTP đã có ở `docker-compose.smtp.yml`. `USER_PUBLIC_APP_URL` phải là URL của bản đang chạy để liên kết trong thư mở đúng trang chi tiết giao dịch. Khởi động lại hai service với cả hai file Compose:

```bash
docker compose -f docker-compose.yml -f docker-compose.smtp.yml up -d --build --no-deps user-service payment-service
```

Mỗi giao dịch mới chuyển sang `SUCCESS` được đưa vào hàng đợi gửi thư. User Service lấy địa chỉ của học viên từ dữ liệu tài khoản và gửi tên khóa học, số tiền, mã giao dịch cùng liên kết xem chi tiết. Lỗi SMTP được thử lại theo hàng đợi, còn việc xác nhận thanh toán và cấp quyền học xử lý độc lập. Giao dịch cũ đã hoàn tất trước khi bật tính năng và giao dịch `FAILED` không được thêm vào hàng đợi.

## Environment and security

Compose supplies these settings to the container:

| Variable | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Payment database connection; Compose sets the database name to `payment_db`. |
| `JWT_PUBLIC_KEY_PATH` | Path to the shared public RS256 key mounted as a Docker secret. |
| `JWT_ISSUER`, `JWT_AUDIENCE` | Must match the values used by User Service when it signs access tokens. |
| `PAYMENT_SERVICE_TOKEN` | Shared secret for authenticated Payment Service to Course Service calls. |
| `COURSE_SERVICE_URL` | Internal Docker URL for Course Service; defaults to `http://course-service:8000`. |
| `ROOT_PATH` | Public diagnostic prefix used by Nginx, set to `/services/payments`. |
| `DEMO_MODE` | Enables result simulation only when set to `true`. |

The repository `.env` contains PostgreSQL credentials, service-to-service tokens, demo account credentials, gateway binding, and `OELP_SECRET_DIR`. Do not commit it. Generate it and the RSA key pair from the repository root with `bash scripts/setup-env.sh`. Compose mounts the same public key into User, Course, Quiz, and Payment Services; only User Service receives the private signing key. Keep both key files under the ignored `.secrets/` directory.

## Run and verify

From the repository root:

```sh
bash scripts/setup-env.sh
# On EC2, edit .env: NGINX_BIND_ADDRESS=0.0.0.0
docker compose up -d --build
docker compose ps
python3 scripts/test-payment-flow.py
```

The flow script creates throwaway learner accounts, checks the gateway and service health endpoints, confirms a successful payment unlocks a paid course, and confirms a failed payment does not unlock access. It saves a redacted sample result to `docs/payment-flow-sample.json` by default. It requires a seeded demo catalog, `DEMO_MODE=true`, and working demo admin credentials in `.env`.
