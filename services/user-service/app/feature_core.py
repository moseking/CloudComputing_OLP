"""User-only persistence/security helpers. No cross-service writes."""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4
import hmac
import json
import os
import secrets

from pydantic import StringConstraints
from typing import Annotated
from .database import connect
from .core import fail

Email = Annotated[str, StringConstraints(strip_whitespace=True,to_lower=True,min_length=3,max_length=254,pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$')]
REFRESH_COOKIE='oelp_refresh'
CSRF_COOKIE='oelp_csrf'
def now(): return datetime.now(timezone.utc)
def digest(value): return sha256(value.encode()).hexdigest()
def secret(): return secrets.token_urlsafe(32)

def setting(name, default=None):
    value=os.getenv('USER_'+name.upper())
    if value is not None: return value
    # Optional User-owned runtime configuration; not a shared env/Compose file.
    path=Path(os.getenv('USER_CONFIG_FILE','/tmp/oelp-user-settings.json'))
    if path.exists():
        return json.loads(path.read_text(encoding='utf8')).get(name,default)
    return default

def same_origin(request):
    origin=request.headers.get('origin')
    if not origin: return  # Non-browser API clients must still provide CSRF on cookie mutations.
    public=setting('public_app_url','http://localhost:8088').rstrip('/')
    parts=urlsplit(str(request.base_url))
    public_parts=urlsplit(public)
    allowed={f'{public_parts.scheme}://{public_parts.netloc}', f'{parts.scheme}://{parts.netloc}'}
    configured=setting('allowed_origins',[])
    if isinstance(configured,str): configured=configured.split(',')
    allowed.update(configured)
    if origin not in allowed: fail(403,'csrf_failed','Yêu cầu không cùng nguồn.')

def csrf(request):
    same_origin(request)
    header=request.headers.get('x-csrf-token','')
    cookie=request.cookies.get(CSRF_COOKIE,'')
    if not header or not cookie or not hmac.compare_digest(header,cookie):
        fail(403,'csrf_failed','Không xác minh được yêu cầu. Vui lòng tải lại trang.')
    return header

def set_cookies(response,request,refresh,csrf_value):
    secure=(str(setting('public_app_url','')).startswith('https://') or request.url.scheme=='https' or request.headers.get('x-forwarded-proto')=='https')
    response.set_cookie(REFRESH_COOKIE,refresh,max_age=7*86400,httponly=True,secure=secure,samesite='strict',path='/api/users')
    response.set_cookie(CSRF_COOKIE,csrf_value,max_age=30*86400,httponly=False,secure=secure,samesite='strict',path='/')
    response.headers['Cache-Control']='no-store'

def clear_cookies(response):
    response.delete_cookie(REFRESH_COOKIE,path='/api/users',samesite='strict')
    response.delete_cookie(CSRF_COOKIE,path='/',samesite='strict')
    response.headers['Cache-Control']='no-store'

def notify(db,user_id,kind,title,message):
    db.execute('INSERT INTO user_notifications(id,user_id,notification_type,title,message,created_at) VALUES (%s,%s,%s,%s,%s,%s)',(uuid4(),user_id,kind,title,message,now()))

def rate_limit(db,key,limit=10,seconds=600):
    timestamp=now();cutoff=timestamp-timedelta(seconds=seconds)
    row=db.execute('''INSERT INTO user_rate_limits(bucket_key,bucket_started,count) VALUES (%s,%s,1)
      ON CONFLICT(bucket_key) DO UPDATE SET count=CASE WHEN user_rate_limits.bucket_started<=%s THEN 1 ELSE user_rate_limits.count+1 END,
      bucket_started=CASE WHEN user_rate_limits.bucket_started<=%s THEN EXCLUDED.bucket_started ELSE user_rate_limits.bucket_started END RETURNING count''',(digest(key),timestamp,cutoff,cutoff)).fetchone()
    db.execute('DELETE FROM user_rate_limits WHERE bucket_started<%s',(timestamp-timedelta(days=2),))
    if row['count']>limit: fail(429,'rate_limited','Bạn thao tác quá nhanh. Vui lòng thử lại sau.')

def client_key(request):
    # Do not trust a user-supplied X-Forwarded-For as an identity/rate-limit bypass.
    return request.client.host if request.client else 'api'

def throttle(key,limit=10,seconds=600):
    # Separate committed counter so rejected business requests also count.
    with connect() as db: rate_limit(db,key,limit,seconds)

def revoke_sessions(db,user_id,session_id=None):
    if session_id:
        db.execute('UPDATE user_auth_sessions SET revoked_at=COALESCE(revoked_at,%s) WHERE user_id=%s AND id=%s',(now(),user_id,session_id))
    else:
        db.execute('UPDATE user_auth_sessions SET revoked_at=COALESCE(revoked_at,%s) WHERE user_id=%s',(now(),user_id))
    db.execute('''UPDATE user_refresh_tokens r SET revoked_at=COALESCE(r.revoked_at,%s) FROM user_auth_sessions s
       WHERE r.session_id=s.id AND s.user_id=%s AND s.revoked_at IS NOT NULL''',(now(),user_id))

def check_access_session(user_id,session_id):
    with connect() as db:
        row=db.execute('SELECT 1 FROM user_auth_sessions WHERE id=%s AND user_id=%s AND revoked_at IS NULL AND expires_at>%s',(session_id,user_id,now())).fetchone()
    if not row: fail(401,'invalid_token','Phiên đăng nhập không hợp lệ hoặc đã hết hạn.')
