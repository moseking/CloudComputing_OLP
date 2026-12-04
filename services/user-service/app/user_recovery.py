from datetime import timedelta
from uuid import uuid4
from fastapi import APIRouter,Request,BackgroundTasks
from psycopg.errors import UniqueViolation
from pydantic import SecretStr,Field
from .core import Actor,InputModel,fail
from .security import hasher,verify_password
from . import feature_core as f,user_mail

router=APIRouter(prefix='/api/users')
GENERIC={'message':'Nếu thông tin phù hợp, hướng dẫn xác minh sẽ được gửi qua email.'}
class Forgot(InputModel):email:f.Email
class ChangeEmail(InputModel):
    new_email:f.Email
    current_password:SecretStr=Field(min_length=1,max_length=128)
class Token(InputModel):token:SecretStr=Field(min_length=20,max_length=200)
class Reset(Token):new_password:SecretStr=Field(min_length=8,max_length=128)

def issue(db,user_id,purpose,new_email=None):
    value=f.secret();timestamp=f.now()
    db.execute('UPDATE user_action_tokens SET used_at=%s WHERE user_id=%s AND purpose=%s AND used_at IS NULL',(timestamp,user_id,purpose))
    db.execute('''INSERT INTO user_action_tokens(token_hash,user_id,purpose,new_email,created_at,expires_at)
      VALUES (%s,%s,%s,%s,%s,%s)''',(f.digest(value),user_id,purpose,new_email,timestamp,timestamp+timedelta(minutes=20)))
    return value

@router.post('/me/email-change',status_code=202)
def change_email(body:ChangeEmail,actor:Actor,request:Request,background_tasks:BackgroundTasks):
    f.same_origin(request)
    if not user_mail.configured():fail(503,'email_not_configured','Dịch vụ email chưa được cấu hình.')
    features_key='email-change:'+str(actor['id']);f.throttle(features_key,5,600)
    target=body.new_email;token=None
    with f.connect() as db:
        user=db.execute('SELECT email,password_hash FROM users WHERE id=%s FOR UPDATE',(actor['id'],)).fetchone()
        if not user or not verify_password(user['password_hash'],body.current_password.get_secret_value()):fail(400,'invalid_credentials','Email hoặc mật khẩu chưa đúng.')
        occupied=db.execute('SELECT id FROM users WHERE email=%s',(target,)).fetchone()
        if not occupied and target!=user['email']:
            token=issue(db,actor['id'],'email_change',target)
            f.notify(db,actor['id'],'email_change_requested','Yêu cầu đổi email','Một yêu cầu đổi email đang chờ xác minh. Email hiện tại chưa thay đổi.')
    # Same accepted response for occupied/new addresses. Never expose the token.
    if token:background_tasks.add_task(user_mail.send,target,'OELP: Verify email change',f.setting('public_app_url','http://localhost:8088').rstrip('/')+'/#/verify-email?token='+token)
    return GENERIC

@router.post('/verify-email')
def verify_email(body:Token,request:Request):
    f.same_origin(request)
    f.throttle('verify-email:'+f.client_key(request),30,600)
    try:
        with f.connect() as db:
            row=db.execute('SELECT * FROM user_action_tokens WHERE token_hash=%s AND purpose=%s FOR UPDATE',(f.digest(body.token.get_secret_value()),'email_change')).fetchone()
            if not row or row['used_at'] or row['expires_at']<=f.now():fail(400,'invalid_action_token','Liên kết không hợp lệ hoặc đã hết hạn.')
            db.execute('UPDATE users SET email=%s WHERE id=%s',(row['new_email'],row['user_id']))
            db.execute('UPDATE user_action_tokens SET used_at=%s WHERE token_hash=%s',(f.now(),row['token_hash']))
            f.revoke_sessions(db,row['user_id'])
            f.notify(db,row['user_id'],'email_verified','Email đã được xác minh','Email đăng nhập của bạn đã được cập nhật. Các phiên đăng nhập đã được thu hồi.')
    except UniqueViolation:fail(400,'invalid_action_token','Liên kết không hợp lệ hoặc đã hết hạn.')
    return {'verified':True}

@router.post('/forgot-password',status_code=202)
def forgot(body:Forgot,request:Request,background_tasks:BackgroundTasks):
    f.same_origin(request)
    if not user_mail.configured():fail(503,'email_not_configured','Dịch vụ email chưa được cấu hình.')
    f.throttle('forgot-ip:'+f.client_key(request),30,600)
    f.throttle('forgot-email:'+body.email,5,600)
    token=None
    with f.connect() as db:
        user=db.execute('SELECT id FROM users WHERE email=%s',(body.email,)).fetchone()
        if user:token=issue(db,user['id'],'password_reset')
    if token:background_tasks.add_task(user_mail.send,body.email,'OELP: Reset password',f.setting('public_app_url','http://localhost:8088').rstrip('/')+'/#/reset-password?token='+token)
    return GENERIC

@router.post('/reset-password')
def reset(body:Reset,request:Request):
    f.same_origin(request)
    f.throttle('reset-ip:'+f.client_key(request),30,600)
    with f.connect() as db:
        row=db.execute('SELECT * FROM user_action_tokens WHERE token_hash=%s AND purpose=%s FOR UPDATE',(f.digest(body.token.get_secret_value()),'password_reset')).fetchone()
        if not row or row['used_at'] or row['expires_at']<=f.now():fail(400,'invalid_action_token','Liên kết không hợp lệ hoặc đã hết hạn.')
        db.execute('UPDATE users SET password_hash=%s WHERE id=%s',(hasher.hash(body.new_password.get_secret_value()),row['user_id']))
        db.execute('UPDATE user_action_tokens SET used_at=%s WHERE user_id=%s AND purpose=%s AND used_at IS NULL',(f.now(),row['user_id'],'password_reset'))
        f.revoke_sessions(db,row['user_id'])
        f.notify(db,row['user_id'],'password_changed','Mật khẩu đã được đổi','Mật khẩu của bạn đã được đổi. Các phiên đăng nhập đã được thu hồi.')
    return {'reset':True}
