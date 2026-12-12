"""User Service: authoritative identities, RS256 access tokens and learner profiles."""
from uuid import uuid4
from typing import Annotated

from fastapi import BackgroundTasks, Body, Query, Request, Response
from . import feature_core as features, user_sessions, user_activity, user_mail, user_recovery, user_resources
from . import payment_receipts
from psycopg.errors import UniqueViolation
from pydantic import Field, SecretStr, StringConstraints, field_validator

from .core import Actor, Admin, InputModel, Level, Name, create_app, fail
from .database import connect
from .security import dummy_hash, hasher, issue_token, verify_password
from .seed import seed

app = create_app('user-service', seed)
for router in (user_sessions.router, user_activity.router, user_recovery.router, user_resources.router,
               payment_receipts.router):
    app.include_router(router)
from fastapi.middleware.cors import CORSMiddleware
origins = features.setting('allowed_origins', [])
if isinstance(origins, str): origins = [item.strip() for item in origins.split(',') if item.strip()]
if origins:
    app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=True, allow_methods=['GET','POST','PUT','PATCH','DELETE'], allow_headers=['Authorization','Content-Type','X-CSRF-Token'])
@app.middleware('http')
async def private_user_responses(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith('/api/users'):
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
    return response

Email = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=3,
                                        max_length=254, pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$')]


class RegisterRequest(InputModel):
    email: Email
    password: SecretStr = Field(min_length=8, max_length=128)
    display_name: Name


class LoginRequest(InputModel):
    email: Email
    password: SecretStr = Field(min_length=1, max_length=128)


class LanguagePreference(InputModel):
    language_code: str = Field(pattern=r'^[a-z]{2}(?:-[A-Z]{2})?$')
    level: Level


class ProfileRequest(InputModel):
    display_name: Name
    bio: str = Field(default='', max_length=500)
    self_assessed_level: Level | None = None
    language_preferences: list[LanguagePreference] = Field(default_factory=list, max_length=20)

    @field_validator('language_preferences')
    @classmethod
    def unique_languages(cls, values):
        if len({v.language_code for v in values}) != len(values):
            raise ValueError('Mỗi ngôn ngữ chỉ được khai báo một lần.')
        return values


def profile(identity):
    with connect() as db:
        row = db.execute('''SELECT u.id,u.email,u.role,u.created_at,p.display_name,p.bio,p.self_assessed_level,a.id AS avatar_id
                            FROM users u JOIN user_profiles p ON p.user_id=u.id LEFT JOIN user_avatars a ON a.user_id=u.id WHERE u.id=%s''', (identity,)).fetchone()
        if not row:
            fail(401, 'user_not_found', 'Tài khoản không còn tồn tại.')
        row['language_preferences'] = db.execute(
            'SELECT language_code,level FROM user_language_preferences WHERE user_id=%s ORDER BY language_code', (identity,)).fetchall()
    avatar = row.pop('avatar_id')
    row['avatar_url'] = f'/api/users/avatars/{avatar}' if avatar else None
    return row


@app.post('/api/users/register', status_code=201)
def register(body: RegisterRequest, request: Request, background_tasks: BackgroundTasks):
    features.same_origin(request)
    features.throttle("register:" + features.client_key(request), 30, 600)
    require_verification = str(features.setting('require_email_verification', 'false')).lower() == 'true'
    if require_verification and not user_mail.configured():
        fail(503, 'email_not_configured', 'Dịch vụ email chưa được cấu hình.')
    identity = uuid4()
    token = None
    try:
        with connect() as db:
            db.execute('''INSERT INTO users(id,email,password_hash,role,email_verification_required)
                          VALUES (%s,%s,%s,%s,%s)''',
                       (identity,body.email,hasher.hash(body.password.get_secret_value()),'learner',require_verification))
            db.execute('INSERT INTO user_profiles(user_id,display_name) VALUES (%s,%s)', (identity,body.display_name))
            if require_verification:
                token = user_recovery.issue(db, identity, 'signup_email', body.email)
    except UniqueViolation:
        fail(409, 'email_exists', 'Email đã được đăng ký.')
    if token:
        user_recovery.send_signup_verification(background_tasks, body.email, token)
    return {'user': profile(identity), 'email_verification_required': require_verification}


@app.post('/api/users/login')
def login(body: LoginRequest, request: Request, response: Response):
    features.same_origin(request)
    features.throttle("login-ip:" + features.client_key(request), 100, 300)
    features.throttle("login-email:" + body.email, 30, 300)
    with connect() as db:
        row = db.execute('''SELECT id,role,password_hash,email_verification_required,email_verified_at
                            FROM users WHERE email=%s''', (body.email,)).fetchone()
        valid = verify_password(row['password_hash'] if row else dummy_hash, body.password.get_secret_value())
        if not row or not valid:
            fail(401, 'invalid_credentials', 'Email hoặc mật khẩu chưa đúng.')
        if row.get('email_verification_required') and not row.get('email_verified_at'):
            fail(403, 'email_verification_required', 'Vui lòng xác minh email trước khi đăng nhập.')
        if hasher.check_needs_rehash(row['password_hash']):
            db.execute('UPDATE users SET password_hash=%s WHERE id=%s', (hasher.hash(body.password.get_secret_value()),row['id']))
    token, lifetime = user_sessions.create_session(row, request, response)
    return {'access_token': token, 'token_type': 'bearer', 'expires_in': lifetime, 'user': profile(row['id'])}


@app.get('/api/users/admin/stats')
def admin_stats(_actor: Admin):
    with connect() as db:
        return db.execute('''
            SELECT count(*) AS learner_accounts,
                   count(*) FILTER (WHERE created_at BETWEEN
                       ((date_trunc('day', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') - interval '29 days')
                        AT TIME ZONE 'Asia/Ho_Chi_Minh') AND now()
                   ) AS new_learners_30d,
                   count(*) FILTER (WHERE EXISTS (
                       SELECT 1 FROM user_activity_daily activity
                       WHERE activity.user_id = users.id AND activity.active_seconds > 0
                   )) AS learners_with_activity
            FROM users WHERE role = 'learner'
        ''').fetchone()


@app.get('/api/users/admin/learners')
def admin_learners(
    _actor: Admin,
    limit: Annotated[int, Query(ge=1, le=50)] = 8,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    with connect() as db:
        rows = db.execute('''
            SELECT u.id, u.created_at, p.display_name, p.self_assessed_level
            FROM users u
            LEFT JOIN user_profiles p ON p.user_id = u.id
            WHERE u.role = 'learner'
            ORDER BY u.created_at DESC, u.id DESC
            LIMIT %s OFFSET %s
        ''', (limit + 1, offset)).fetchall()
    return {'items': rows[:limit], 'has_more': len(rows) > limit}


@app.get('/api/users/me')
def me(actor: Actor):
    return {'user': profile(actor['id'])}


@app.put('/api/users/me')
def update_profile(body: ProfileRequest, actor: Actor):
    with connect() as db:
        updated = db.execute('UPDATE user_profiles SET display_name=%s,bio=%s,self_assessed_level=%s WHERE user_id=%s RETURNING user_id',
                             (body.display_name,body.bio,body.self_assessed_level,actor['id'])).fetchone()
        if not updated:
            fail(401, 'user_not_found', 'Tài khoản không còn tồn tại.')
        db.execute('DELETE FROM user_language_preferences WHERE user_id=%s', (actor['id'],))
        for preference in body.language_preferences:
            db.execute('INSERT INTO user_language_preferences(user_id,language_code,level) VALUES (%s,%s,%s)',
                       (actor['id'],preference.language_code,preference.level))
    return {'user': profile(actor['id'])}
