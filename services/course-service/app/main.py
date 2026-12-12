"""Course catalog, access rights and idempotent progress/payment confirmation."""
import os
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, Path, Response
from fastapi.security import HTTPAuthorizationCredentials
import httpx
from psycopg.errors import UniqueViolation
from psycopg.types.json import Jsonb
from pydantic import Field

from .core import Actor, Admin, InputModel, Learner, Level, Name, bearer, create_app, current_user, fail, service_guard
from .database import connect
from .seed import seed

app = create_app('course-service', seed)
PositiveId = Annotated[int, Path(gt=0)]
OptionalCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]
payment_guard = service_guard('PAYMENT_SERVICE_TOKEN')
quiz_guard = service_guard('QUIZ_SERVICE_TOKEN')


class CourseRequest(InputModel):
    language_code: str = Field(min_length=2,max_length=12)
    level: Level
    title: Name
    description: str = Field(min_length=1,max_length=5000)
    price: int = Field(ge=0,le=1_000_000_000)
    currency: str = Field(default='VND',pattern='^VND$')
    prerequisites: str = Field(default='',max_length=2000)
    learning_goals: str = Field(default='',max_length=2000)


class Vocabulary(InputModel):
    term: Name
    ipa: str = Field(default='',max_length=200)
    meaning: str = Field(min_length=1,max_length=1000)
    example: str = Field(min_length=1,max_length=1000)


class Grammar(InputModel):
    pattern: str = Field(min_length=1,max_length=500)
    explanation: str = Field(min_length=1,max_length=2000)
    examples: list[str] = Field(min_length=1,max_length=20)


class Practice(InputModel):
    prompt: str = Field(min_length=1,max_length=2000)
    example: str = Field(default='',max_length=2000)


class LessonRequest(InputModel):
    title: Name
    position: int = Field(gt=0)
    theory: str = Field(min_length=1,max_length=20000)
    vocabulary: list[Vocabulary] = Field(default_factory=list,max_length=100)
    grammar: list[Grammar] = Field(default_factory=list,max_length=30)
    practice: list[Practice] = Field(default_factory=list,max_length=30)
    quiz_id: int | None = Field(default=None,gt=0)


class EnrollmentRequest(InputModel):
    course_id: int = Field(gt=0)


class PaymentConfirmation(InputModel):
    payment_id: UUID
    user_id: UUID
    course_id: int = Field(gt=0)
    amount: int = Field(gt=0,le=1_000_000_000)
    currency: str = Field(pattern='^VND$')


def course_not_found():
    fail(404, 'course_not_found', 'Không tìm thấy khóa học.')


def lesson_not_found():
    fail(404, 'lesson_not_found', 'Không tìm thấy bài học.')


def active_quiz_ids(course_id):
    def unavailable():
        fail(503, 'quiz_service_unavailable', 'Không thể kiểm tra danh sách bài kiểm tra. Vui lòng thử lại.')

    token = os.getenv('QUIZ_SERVICE_TOKEN', '')
    if not token or token.startswith('CHANGE_ME'):
        unavailable()
    base = os.getenv('QUIZ_SERVICE_URL', 'http://quiz-service:8000').rstrip('/')
    try:
        with httpx.Client(timeout=3, trust_env=False) as client:
            response = client.get(f'{base}/internal/courses/{course_id}/quizzes', headers={'X-Service-Token': token})
            response.raise_for_status()
            return set(response.json()['quiz_ids'])
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        unavailable()


def validate_quiz_link(course_id, quiz_id):
    if quiz_id is not None and quiz_id not in active_quiz_ids(course_id):
        fail(422, 'quiz_course_mismatch', 'Chọn bài kiểm tra đang có trong khóa học này.')


def hide_unavailable_quizzes(course_id, lessons):
    if not any(lesson['quiz_id'] for lesson in lessons):
        return
    try:
        available = active_quiz_ids(course_id)
    except HTTPException:
        # The reading material and progress remain available during a Quiz Service outage.
        available = set()
    for lesson in lessons:
        if lesson['quiz_id'] not in available:
            lesson['quiz_id'] = None


def get_course(db, course_id, *, lock=''):
    course = db.execute('''SELECT c.*,l.name AS language FROM courses c JOIN languages l
                           ON l.code=c.language_code WHERE c.id=%s''' + lock, (course_id,)).fetchone()
    if not course:
        course_not_found()
    return course


def public_course(course):
    del course['archived_at'], course['edited_at']
    course['is_free'] = course['price'] == 0
    return course


def has_enrollment(db, user_id, course_id):
    return db.execute('SELECT 1 FROM enrollments WHERE user_id=%s AND course_id=%s', (user_id, course_id)).fetchone() is not None


def readable_course(db, course_id, credentials, response):
    course = get_course(db, course_id)
    if course['archived_at']:
        if credentials is None:
            course_not_found()
        actor = current_user(credentials)
        if actor['role'] != 'admin' and not has_enrollment(db, actor['id'], course_id):
            course_not_found()
        response.headers['Cache-Control'] = 'private, no-store'
    return course


def course_fields(db, body):
    if not db.execute('SELECT code FROM languages WHERE code=%s', (body.language_code,)).fetchone():
        fail(422, 'unknown_language', 'Ngôn ngữ chưa có trong danh mục.')
    return (body.language_code, body.level, body.title, body.description, body.price,
            body.currency, body.prerequisites, body.learning_goals)


def ensure_access(db, course_id, actor):
    if actor['role'] == 'admin':
        return
    if not has_enrollment(db, actor['id'], course_id):
        fail(403, 'enrollment_required', 'Bạn cần đăng ký khóa học trước khi truy cập nội dung.')


def enrollment(db, user_id, course_id, source, payment_id=None):
    db.execute('''INSERT INTO enrollments(id,user_id,course_id,source,payment_id) VALUES (%s,%s,%s,%s,%s)
                  ON CONFLICT(user_id,course_id) DO NOTHING''', (uuid4(),user_id,course_id,source,payment_id))
    return db.execute('SELECT * FROM enrollments WHERE user_id=%s AND course_id=%s', (user_id,course_id)).fetchone()


@app.get('/api/languages')
def languages():
    with connect() as db:
        return {'items':db.execute('SELECT code,name FROM languages ORDER BY name').fetchall()}


@app.get('/api/courses')
def courses(level: Level | None = None, language_code: str | None = None):
    with connect() as db:
        rows = db.execute('''SELECT c.*,l.name AS language FROM courses c JOIN languages l ON l.code=c.language_code
                             WHERE archived_at IS NULL AND (%s::text IS NULL OR level=%s)
                               AND (%s::text IS NULL OR language_code=%s)
                             ORDER BY c.id''', (level,level,language_code,language_code)).fetchall()
    return {'items': [public_course(row) for row in rows], 'total': len(rows)}


@app.get('/api/courses/admin/stats')
def admin_stats(_actor: Admin, response: Response):
    response.headers['Cache-Control'] = 'no-store'
    with connect() as db:
        return db.execute('''
            WITH by_course AS (
                SELECT c.id AS course_id, c.title AS course_title, count(*) AS enrollments
                FROM enrollments e JOIN courses c ON c.id = e.course_id
                GROUP BY c.id
            ), leading_courses AS (
                SELECT * FROM by_course ORDER BY enrollments DESC, course_id LIMIT 5
            )
            SELECT coalesce(sum(enrollments), 0)::bigint AS enrollments,
                   (SELECT count(*) FROM courses WHERE archived_at IS NULL) AS active_courses,
                   (SELECT count(*) FROM courses c
                    WHERE c.archived_at IS NULL AND c.id IN (SELECT course_id FROM by_course)) AS active_courses_with_enrollments,
                   (SELECT coalesce(json_agg(leading_courses ORDER BY enrollments DESC, course_id), '[]'::json)
                    FROM leading_courses) AS leading_courses
            FROM by_course
        ''').fetchone()


@app.get('/api/courses/{course_id}')
def course_detail(course_id: PositiveId, credentials: OptionalCredentials, response: Response):
    with connect() as db:
        return {'course': public_course(readable_course(db, course_id, credentials, response))}


@app.post('/api/courses',status_code=201)
def create_course(body: CourseRequest, _actor: Admin):
    with connect() as db:
        row = db.execute('''INSERT INTO courses(language_code,level,title,description,price,currency,prerequisites,learning_goals)
                             VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id''',
                         course_fields(db, body)).fetchone()
        return {'course': public_course(get_course(db, row['id']))}


@app.put('/api/courses/{course_id}')
def update_course(course_id: PositiveId, body: CourseRequest, _actor: Admin):
    with connect() as db:
        previous = get_course(db, course_id, lock=' FOR UPDATE OF c')
        if previous['archived_at']:
            course_not_found()
        fields = course_fields(db, body)
        if previous['price'] > 0 and previous['price'] != body.price:
            # An already-created transaction keeps the amount quoted by Course Service.
            db.execute('INSERT INTO course_previous_prices(course_id,price) VALUES (%s,%s) ON CONFLICT DO NOTHING',
                       (course_id, previous['price']))
        db.execute('''UPDATE courses SET language_code=%s,level=%s,title=%s,description=%s,price=%s,
                       currency=%s,prerequisites=%s,learning_goals=%s,edited_at=now() WHERE id=%s''',
                   (*fields, course_id))
        return {'course': public_course(get_course(db, course_id))}


@app.delete('/api/courses/{course_id}', status_code=204)
def delete_course(course_id: PositiveId, _actor: Admin):
    with connect() as db:
        row = db.execute('''UPDATE courses SET archived_at=COALESCE(archived_at,now())
                            WHERE id=%s RETURNING id''', (course_id,)).fetchone()
        if not row:
            course_not_found()


@app.get('/api/courses/{course_id}/lessons')
def course_lessons(course_id: PositiveId, credentials: OptionalCredentials, response: Response):
    with connect() as db:
        readable_course(db, course_id, credentials, response)
        rows = db.execute('''SELECT id,course_id,title,position,quiz_id FROM lessons
                             WHERE course_id=%s AND archived_at IS NULL ORDER BY position''', (course_id,)).fetchall()
    if any(row['quiz_id'] for row in rows):
        response.headers['Cache-Control'] = 'private, no-store'
    hide_unavailable_quizzes(course_id, rows)
    return {'items': rows}


@app.post('/api/courses/{course_id}/lessons',status_code=201)
def create_lesson(course_id: PositiveId, body: LessonRequest, _actor: Admin):
    try:
        with connect() as db:
            if get_course(db, course_id, lock=' FOR SHARE OF c')['archived_at']:
                course_not_found()
            validate_quiz_link(course_id, body.quiz_id)
            row = db.execute('''INSERT INTO lessons(course_id,title,position,theory,vocabulary,grammar,practice,quiz_id)
                                 VALUES (%s,%s,%s,%s,%s,%s,%s,%s) RETURNING id,course_id,title,position,quiz_id''',
                             (course_id,body.title,body.position,body.theory,Jsonb([x.model_dump() for x in body.vocabulary]),
                              Jsonb([x.model_dump() for x in body.grammar]),Jsonb([x.model_dump() for x in body.practice]),body.quiz_id)).fetchone()
    except UniqueViolation:
        fail(409,'lesson_position_exists','Vị trí bài học đã được sử dụng trong khóa học.')
    return {'lesson':row}


@app.get('/api/lessons/{lesson_id}')
def lesson_detail(lesson_id: PositiveId, actor: Actor, response: Response):
    with connect() as db:
        lesson = db.execute('''SELECT id,course_id,title,position,theory,vocabulary,grammar,practice,quiz_id
                               FROM lessons WHERE id=%s AND archived_at IS NULL''', (lesson_id,)).fetchone()
        if not lesson:
            lesson_not_found()
        ensure_access(db,lesson['course_id'],actor)
        lesson['completed'] = bool(db.execute('SELECT 1 FROM lesson_progress WHERE user_id=%s AND lesson_id=%s',(actor['id'],lesson_id)).fetchone())
    response.headers['Cache-Control'] = 'private, no-store'
    if actor['role'] == 'admin':
        lesson['saved_quiz_id'] = lesson['quiz_id']
    hide_unavailable_quizzes(lesson['course_id'], [lesson])
    return {'lesson': lesson}


@app.put('/api/lessons/{lesson_id}')
def update_lesson(lesson_id: PositiveId,body: LessonRequest,_actor: Admin):
    try:
        with connect() as db:
            lesson = db.execute('''SELECT l.course_id,c.archived_at AS course_archived FROM lessons l JOIN courses c ON c.id=l.course_id
                                   WHERE l.id=%s AND l.archived_at IS NULL FOR SHARE OF c''', (lesson_id,)).fetchone()
            if not lesson or lesson['course_archived']:
                lesson_not_found()
            validate_quiz_link(lesson['course_id'], body.quiz_id)
            row = db.execute('''UPDATE lessons SET title=%s,position=%s,theory=%s,vocabulary=%s,grammar=%s,practice=%s,quiz_id=%s,edited_at=now()
                                WHERE id=%s AND archived_at IS NULL RETURNING id,course_id,title,position,quiz_id''',
                             (body.title,body.position,body.theory,Jsonb([x.model_dump() for x in body.vocabulary]),
                              Jsonb([x.model_dump() for x in body.grammar]),Jsonb([x.model_dump() for x in body.practice]),body.quiz_id,lesson_id)).fetchone()
            if not row:
                lesson_not_found()
    except UniqueViolation:
        fail(409,'lesson_position_exists','Vị trí bài học đã được sử dụng trong khóa học.')
    return {'lesson':row}


@app.delete('/api/lessons/{lesson_id}', status_code=204)
def delete_lesson(lesson_id: PositiveId, _actor: Admin):
    with connect() as db:
        row = db.execute('''UPDATE lessons SET archived_at=COALESCE(archived_at,now()) WHERE id=%s RETURNING id''',
                         (lesson_id,)).fetchone()
        if not row:
            lesson_not_found()


@app.post('/api/enrollments',status_code=201)
def enroll(body: EnrollmentRequest, actor: Learner):
    with connect() as db:
        course = get_course(db, body.course_id, lock=' FOR SHARE OF c')
        if course['archived_at'] or course['price'] > 0:
            previous = db.execute('SELECT * FROM enrollments WHERE user_id=%s AND course_id=%s',
                                  (actor['id'], body.course_id)).fetchone()
            if previous:
                return {'enrollment': previous}
            if course['archived_at']:
                course_not_found()
            fail(402,'payment_required','Khóa học trả phí cần giao dịch thanh toán được xác nhận.')
        return {'enrollment':enrollment(db,actor['id'],body.course_id,'free')}


@app.get('/api/enrollments/my-courses')
def my_courses(actor: Actor):
    with connect() as db:
        rows = db.execute('''SELECT e.*,c.title,c.language_code,c.level,c.price,c.currency,
                                  count(l.id)::integer AS total_lessons,
                                  count(p.lesson_id)::integer AS completed_lessons
                             FROM enrollments e JOIN courses c ON c.id=e.course_id
                             LEFT JOIN lessons l ON l.course_id=c.id AND l.archived_at IS NULL
                             LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
                             WHERE e.user_id=%s GROUP BY e.id,c.id ORDER BY e.created_at DESC''',(actor['id'],)).fetchall()
    for row in rows:
        row['progress_percent'] = round(100*row['completed_lessons']/row['total_lessons'],2) if row['total_lessons'] else 0
    return {'items':rows}


@app.post('/api/lessons/{lesson_id}/complete')
def complete_lesson(lesson_id: PositiveId, actor: Learner):
    with connect() as db:
        lesson = db.execute('SELECT course_id FROM lessons WHERE id=%s AND archived_at IS NULL FOR SHARE', (lesson_id,)).fetchone()
        if not lesson:
            lesson_not_found()
        ensure_access(db,lesson['course_id'],actor)
        db.execute('INSERT INTO lesson_progress(user_id,lesson_id) VALUES (%s,%s) ON CONFLICT DO NOTHING',(actor['id'],lesson_id))
        return {'progress':db.execute('SELECT lesson_id,completed_at FROM lesson_progress WHERE user_id=%s AND lesson_id=%s',(actor['id'],lesson_id)).fetchone()}


@app.get('/internal/courses/{course_id}/purchase',dependencies=[Depends(payment_guard)])
def purchase_quote(course_id: PositiveId,user_id: UUID):
    with connect() as db:
        row = get_course(db, course_id)
        if row['archived_at']:
            course_not_found()
        enrolled = has_enrollment(db, user_id, course_id)
        return {'id':row['id'],'title':row['title'],'price':row['price'],'currency':row['currency'],
                'is_free':row['price'] == 0,'enrolled':enrolled}


@app.get('/internal/courses/{course_id}/access',dependencies=[Depends(quiz_guard)])
def quiz_access(course_id: PositiveId,user_id: UUID):
    with connect() as db:
        course = get_course(db,course_id)
        enrolled = has_enrollment(db, user_id, course_id)
        lessons = db.execute('SELECT id FROM lessons WHERE course_id=%s AND archived_at IS NULL', (course_id,)).fetchall()
        return {'course_id': course['id'], 'enrolled': enrolled, 'archived': bool(course['archived_at']),
                'lesson_ids': [row['id'] for row in lessons]}


@app.post('/internal/enrollments/confirm-payment',dependencies=[Depends(payment_guard)])
def confirm_payment(body: PaymentConfirmation):
    with connect() as db:
        # Serialize duplicate notifications for one payment without relying on process memory.
        db.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s,0))',(str(body.payment_id),))
        previous = db.execute('SELECT * FROM payment_receipts WHERE payment_id=%s',(body.payment_id,)).fetchone()
        if previous:
            if any(previous[key] != getattr(body,key) for key in ('user_id','course_id','amount','currency')):
                fail(409,'payment_conflict','Mã giao dịch đã được dùng với thông tin khác.')
            return {'enrollment':enrollment(db,body.user_id,body.course_id,'payment',body.payment_id),'replayed':True}
        course = get_course(db, body.course_id, lock=' FOR SHARE OF c')
        valid_amount = body.amount == course['price'] or db.execute(
            'SELECT 1 FROM course_previous_prices WHERE course_id=%s AND price=%s',
            (body.course_id, body.amount),
        ).fetchone()
        if not valid_amount or body.currency != course['currency']:
            fail(409,'payment_mismatch','Số tiền hoặc tiền tệ không khớp khóa học.')
        db.execute('INSERT INTO payment_receipts(payment_id,user_id,course_id,amount,currency) VALUES (%s,%s,%s,%s,%s)',
                   (body.payment_id,body.user_id,body.course_id,body.amount,body.currency))
        return {'enrollment':enrollment(db,body.user_id,body.course_id,'payment',body.payment_id),'replayed':False}
