# Quiz Service

Quiz Service dùng FastAPI để cung cấp đề, chấm bài và lưu lịch sử làm bài. Service sở hữu database `quiz_db` và kết nối bằng role `quizzes_app`.

## Chạy cùng OELP

Tạo cấu hình theo [README gốc](../../README.md), rồi chạy `docker compose up -d --build --wait` tại thư mục gốc. Với cổng Nginx mặc định 8080, mở Swagger ở [trang API Quiz](http://localhost:8080/services/quizzes/docs).

- `GET /services/quizzes/health` kiểm tra tiến trình.
- `GET /services/quizzes/ready` kiểm tra kết nối PostgreSQL.

Service chạy migration khi khởi động và nạp dữ liệu demo khi cả `DEMO_MODE` và `SEED_DEMO` là `true`.

## API qua Nginx

Gửi header `Authorization: Bearer <access_token>` cho các API nghiệp vụ. User Service phát hành JWT RS256. Khi xem đề, nộp bài hoặc xem kết quả theo quiz, Quiz Service hỏi Course Service qua API nội bộ để xác nhận người học đã đăng ký khóa tương ứng. Nếu Course Service không phản hồi, Quiz Service trả `503`.

| Phương thức | Đường dẫn | Chức năng |
| --- | --- | --- |
| GET | `/api/quizzes/{quiz_id}` | Lấy đề cùng các lựa chọn. Payload chỉ chứa dữ liệu làm bài. |
| POST | `/api/quizzes/{quiz_id}/submit` | Gửi đáp án. Server chấm điểm và trả kết quả. |
| GET | `/api/quizzes/{quiz_id}/results` | Xem lịch sử làm quiz của chính người gọi. |
| GET | `/api/quizzes/my-results` | Liệt kê các lần làm bài của người gọi. |
| POST | `/api/quizzes` | Tạo quiz và câu hỏi. Yêu cầu quyền admin. |
| GET | `/api/quizzes/admin?course_id={id}` | Liệt kê các bài kiểm tra đang mở theo khóa. Yêu cầu quyền admin. |
| GET | `/api/quizzes/admin/{quiz_id}` | Mở đề và đáp án trong trình biên soạn. Yêu cầu quyền admin. |
| PUT | `/api/quizzes/{quiz_id}` | Sửa tiêu đề, câu hỏi và đáp án trong cùng khóa. Yêu cầu quyền admin. |
| DELETE | `/api/quizzes/{quiz_id}` | Gỡ đề và ngừng nhận lượt làm mới (`204`). Yêu cầu quyền admin. |

Điểm, câu trả lời và nội dung câu hỏi của các lượt đã nộp được giữ khi sửa hoặc gỡ đề. Khi gửi kèm `version` từ lần tải đề, API trả `409 quiz_changed` nếu nội dung đã thay đổi. Course Service gọi `GET /internal/courses/{course_id}/quizzes` qua mạng nội bộ để lọc danh sách bài kiểm tra đang mở.

Ví dụ nộp bài cho quiz demo số 1, sau khi đã đăng ký khóa miễn phí số 1:

```json
{"answers":{"11":"a","12":"from"}}
```

## Biến môi trường

| Biến | Công dụng |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Kết nối `quiz_db` bằng role `quizzes_app`. |
| `JWT_PUBLIC_KEY_PATH`, `JWT_ISSUER`, `JWT_AUDIENCE` | Xác minh JWT do User Service ký. |
| `COURSE_SERVICE_URL`, `QUIZ_SERVICE_TOKEN` | Gọi Course Service để kiểm tra quyền học. Giá trị token phải khớp ở hai service. |
| `ROOT_PATH` | Tiền tố tài liệu API sau Nginx, mặc định Compose đặt `/services/quizzes`. |
| `DEMO_MODE`, `SEED_DEMO` | Bật dữ liệu demo khi cả hai biến là `true`. |

## Kiểm thử

Từ thư mục `services/quiz-service`, cài dependency bằng `python -m pip install -r requirements-dev.txt` và chạy `python -m pytest -q`. Các bài dùng DB thật mặc định được bỏ qua.

Sau khi tạo [PostgreSQL riêng cho kiểm thử](../../docs/course-quiz-design.md#7-postgresql-riêng-cho-kiểm-thử), chạy:

```bash
RUN_DB_TESTS=1 DB_HOST=127.0.0.1 DB_PORT=55432 DB_NAME=quiz_db \
DB_USER=quizzes_app DB_PASSWORD=oelp-test-only python -m pytest tests/test_database_flow.py -v
```

Bộ test này giả lập phản hồi Course Service và ghi kết quả vào DB kiểm thử. Để kiểm tra Quiz với Course thật qua Nginx, chạy `python scripts/acceptance_test.py` từ thư mục gốc sau khi bật stack demo.
