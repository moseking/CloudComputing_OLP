"""Real PostgreSQL + real SMTP sink. Isolated database required, outer rollback per test."""
from contextlib import contextmanager
from datetime import timedelta
from email import policy
from email.parser import BytesParser
from io import BytesIO
from pathlib import Path
from uuid import uuid4
import os,re,time
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from app import main,database,feature_core as f
from app.security import verify_password

pytestmark=pytest.mark.skipif(os.getenv('OELP_USER_FEATURE_TESTS')!='1',reason='Requires isolated User database and loopback SMTP sink')

@pytest.fixture
def real(monkeypatch):
    assert os.environ['DB_NAME'].startswith('oelp_user1_'),'Never run write fixtures on the demo database'
    with database.connect() as db:
        with db.transaction(force_rollback=True):
            schema='fixture_'+uuid4().hex
            db.execute('CREATE SCHEMA '+schema)
            db.execute('SET LOCAL search_path TO '+schema)
            for migration in sorted(Path('/app/migrations').glob('*.sql')):
                db.execute(migration.read_text(),prepare=False)
            @contextmanager
            def transaction():
                with db.transaction():yield db
            monkeypatch.setattr(main,'connect',transaction);monkeypatch.setattr(f,'connect',transaction)
            yield TestClient(main.app),db

def account(client):
    email=f'feature-fixture-{uuid4().hex}@example.test';password='fixture-password-A1!'
    created=client.post('/api/users/register',json={'email':email,'password':password,'display_name':'Feature fixture'})
    assert created.status_code==201
    login=client.post('/api/users/login',json={'email':email,'password':password});assert login.status_code==200
    return {'id':created.json()['user']['id'],'email':email,'password':password,'token':login.json()['access_token'],'headers':{'Authorization':'Bearer '+login.json()['access_token']}}

def mail_token(email,kind):
    matches=[]
    for path in Path('/tmp/oelp-user-test-mail').glob('*.eml'):
        mail=BytesParser(policy=policy.default).parsebytes(path.read_bytes())
        if email in mail['To'] and kind in mail.get_body(preferencelist=('plain',)).get_content():matches.append(path)
    assert matches,'SMTP sink must receive a real message'
    mail=BytesParser(policy=policy.default).parsebytes(max(matches,key=lambda p:p.stat().st_mtime_ns).read_bytes())
    return re.search(r'token=([A-Za-z0-9_-]+)',mail.get_body(preferencelist=('plain',)).get_content()).group(1)

def test_recent_upsert_sort_limit_delete_and_isolation(real):
    client,db=real;user=account(client);other=account(client);h=user['headers']
    for identity in [7,8,7]:assert client.post('/api/users/me/recent-lessons',headers=h,json={'lesson_id':identity,'lesson_title':f'Actual fixture lesson {identity}','course_id':4,'course_title':'Fixture course'}).status_code==200
    rows=client.get('/api/users/me/recent-lessons?limit=1',headers=h).json()['items'];assert [r['lesson_id'] for r in rows]==[7]
    assert db.execute('SELECT count(*) AS n FROM user_recent_lessons WHERE user_id=%s',(user['id'],)).fetchone()['n']==2
    assert client.get('/api/users/me/recent-lessons',headers=other['headers']).json()['items']==[]
    assert client.post('/api/users/me/recent-lessons',headers=h,json={'user_id':other['id'],'lesson_id':7,'lesson_title':'Injected'}).status_code==422
    assert client.post('/api/users/me/recent-lessons',headers=h,json={'lesson_id':-1,'lesson_title':''}).status_code==422
    assert client.get('/api/users/me/recent-lessons?limit=1000',headers=h).status_code==422
    assert client.delete('/api/users/me/recent-lessons/7',headers=other['headers']).status_code==200
    assert len(client.get('/api/users/me/recent-lessons',headers=h).json()['items'])==2
    assert client.delete('/api/users/me/recent-lessons/7',headers=h).status_code==200
    assert len(client.get('/api/users/me/recent-lessons',headers=h).json()['items'])==1

def backdate(db,identity,seconds):db.execute('UPDATE user_learning_sessions SET last_heartbeat_at=%s WHERE id=%s',(f.now()-timedelta(seconds=seconds),identity))
def start(client,h):
    response=client.post('/api/users/me/learning-sessions',headers=h,json={'lesson_id':41});assert response.status_code==201;return response.json()['session_id']

def test_learning_heartbeat_end_cap_duplicate_and_user_isolation(real):
    client,db=real;user=account(client);other=account(client);h=user['headers'];identity=start(client,h)
    assert client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=other['headers']).status_code==404
    assert client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h).status_code==429
    backdate(db,identity,20);response=client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h)
    assert response.status_code==200 and 20<=response.json()['active_seconds']<=21
    assert client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h).status_code==429
    backdate(db,identity,90);before=response.json()['active_seconds'];response=client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h)
    assert response.json()['active_seconds']==before # stale gap is not credited
    ended=client.post(f'/api/users/me/learning-sessions/{identity}/end',headers=h);assert ended.status_code==200
    duplicate=client.post(f'/api/users/me/learning-sessions/{identity}/end',headers=h);assert duplicate.json()['active_seconds']==ended.json()['active_seconds']
    assert client.post(f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h).status_code==409

def test_superseded_and_expired_learning_sessions_cannot_add_time(real):
    client,db=real;h=account(client)['headers'];old=start(client,h);latest=start(client,h)
    assert client.post(f'/api/users/me/learning-sessions/{old}/heartbeat',headers=h).status_code==409
    backdate(db,latest,121);assert client.post(f'/api/users/me/learning-sessions/{latest}/heartbeat',headers=h).status_code==409
    assert db.execute('SELECT ended_at FROM user_learning_sessions WHERE id=%s',(latest,)).fetchone()['ended_at'] is not None
    assert client.post('/api/users/me/learning-sessions',headers=h,json={'active_seconds':999999}).status_code==422

def test_daily_weekly_streak_and_leaderboard_privacy(real):
    client,db=real;user=account(client);other=account(client);today=f.now().astimezone(__import__('app.user_activity',fromlist=['VN']).VN).date()
    for owner in [user,other]:
        for ago in [0,1,2]:db.execute('INSERT INTO user_activity_daily(user_id,activity_date,active_seconds) VALUES (%s,%s,300)',(owner['id'],today-timedelta(days=ago)))
    summary=client.get('/api/users/me/learning-activity/summary',headers=user['headers']).json();assert summary['today_seconds']==300 and summary['current_streak']==3 and summary['longest_streak']==3
    daily=client.get('/api/users/me/learning-activity/daily',headers=user['headers']).json();assert len(daily['items'])==7 and daily['timezone']=='Asia/Ho_Chi_Minh'
    assert client.get('/api/users/leaderboard',headers=user['headers']).json()['items']==[]
    db.execute('UPDATE user_activity_daily SET active_seconds=1800 WHERE user_id=%s',(other['id'],))
    client.put('/api/users/me/leaderboard-preference',headers=user['headers'],json={'leaderboard_visible':True})
    visible=client.get('/api/users/leaderboard',headers=user['headers']).json()['items']
    assert len(visible)==1 and visible[0]['rank']==1 # private users never affect public ranks
    db.execute('UPDATE user_activity_daily SET active_seconds=300 WHERE user_id=%s',(other['id'],))
    for owner in [user,other]:assert client.put('/api/users/me/leaderboard-preference',headers=owner['headers'],json={'leaderboard_visible':True}).status_code==200
    for period in ['weekly','monthly','all-time']:
        rows=client.get('/api/users/leaderboard?period='+period,headers=user['headers']).json()['items'];assert len(rows)==2 and rows[0]['rank']==rows[1]['rank']==1
        for row in rows:assert set(row)=={'rank','display_name','seconds','avatar_url'}
    assert len(client.get('/api/users/leaderboard?limit=1&offset=1',headers=user['headers']).json()['items'])==1

def image_bytes():
    buffer=BytesIO();Image.new('RGB',(64,64),'orange').save(buffer,format='PNG');return buffer.getvalue()

def test_avatar_upload_signature_size_public_filename_remove_isolation(real):
    client,db=real;user=account(client);other=account(client);h=user['headers']
    assert client.post('/api/users/me/avatar',content=image_bytes(),headers={'Content-Type':'image/png'}).status_code==401
    response=client.post('/api/users/me/avatar',headers={**h,'Content-Type':'image/png','X-Filename':'../../evil.html'},content=image_bytes());assert response.status_code==200
    url=response.json()['avatar_url'];assert user['id'] not in url and '..' not in url
    fetched=client.get(url);assert fetched.status_code==200 and fetched.headers['content-type']=='image/webp' and fetched.headers['x-content-type-options']=='nosniff'
    assert client.get('/api/users/me/avatar',headers=other['headers']).status_code==404
    assert client.delete('/api/users/me/avatar',headers=other['headers']).status_code==200 and client.get(url).status_code==200
    for value,mime in [(b'<svg/>','image/svg+xml'),(b'<html>','image/png'),(b'\x89PNG\r\n\x1a\nfake','image/png')]:assert client.post('/api/users/me/avatar',headers={**h,'Content-Type':mime},content=value).status_code==415
    assert client.post('/api/users/me/avatar',headers={**h,'Content-Type':'image/jpeg'},content=b'x'*(2*1024*1024+1)).status_code==413
    assert client.delete('/api/users/me/avatar',headers=h).status_code==200 and client.get(url).status_code==404

def test_email_change_requires_password_generic_duplicate_and_single_use(real):
    client,db=real;user=account(client);other=account(client);h=user['headers'];target='changed-'+uuid4().hex+'@example.test'
    assert client.post('/api/users/me/email-change',headers=h,json={'new_email':target,'current_password':'wrong'}).status_code==400
    generic=client.post('/api/users/me/email-change',headers=h,json={'new_email':other['email'],'current_password':user['password']});assert generic.status_code==202
    pending=client.post('/api/users/me/email-change',headers=h,json={'new_email':target,'current_password':user['password']});assert pending.status_code==202 and pending.json()==generic.json()
    assert client.get('/api/users/me',headers=h).json()['user']['email']==user['email']
    token=mail_token(target,'verify-email');stored=db.execute('SELECT token_hash FROM user_action_tokens WHERE user_id=%s AND used_at IS NULL',(user['id'],)).fetchone()['token_hash'];assert stored==f.digest(token) and stored!=token
    result=client.post('/api/users/verify-email',json={'token':token});assert result.status_code==200
    assert db.execute('SELECT email FROM users WHERE id=%s',(user['id'],)).fetchone()['email']==target
    assert client.post('/api/users/verify-email',json={'token':token}).status_code==400
    assert client.get('/api/users/me',headers=h).status_code==401

def test_action_tokens_expire_and_invalid_tokens_do_not_modify_account(real):
    client,db=real;user=account(client)
    client.post('/api/users/forgot-password',json={'email':user['email']});token=mail_token(user['email'],'reset-password')
    db.execute('UPDATE user_action_tokens SET expires_at=%s WHERE token_hash=%s',(f.now()-timedelta(seconds=1),f.digest(token)))
    assert client.post('/api/users/reset-password',json={'token':token,'new_password':'new-password-123'}).status_code==400
    assert client.post('/api/users/verify-email',json={'token':'invalid-token-'+uuid4().hex}).status_code==400
    assert verify_password(db.execute('SELECT password_hash FROM users WHERE id=%s',(user['id'],)).fetchone()['password_hash'],user['password'])

def test_password_reset_smtp_generic_argon2_and_revoke(real):
    client,db=real;user=account(client)
    unknown=client.post('/api/users/forgot-password',json={'email':'unknown-'+uuid4().hex+'@example.test'});known=client.post('/api/users/forgot-password',json={'email':user['email']})
    assert unknown.status_code==known.status_code==202 and unknown.json()==known.json()
    token=mail_token(user['email'],'reset-password');assert token not in known.text
    reset=client.post('/api/users/reset-password',json={'token':token,'new_password':'New-fixture-password-123!'});assert reset.status_code==200
    encoded=db.execute('SELECT password_hash FROM users WHERE id=%s',(user['id'],)).fetchone()['password_hash'];assert encoded.startswith('$argon2id$') and verify_password(encoded,'New-fixture-password-123!')
    assert client.post('/api/users/login',json={'email':user['email'],'password':user['password']}).status_code==401
    assert client.post('/api/users/login',json={'email':user['email'],'password':'New-fixture-password-123!'}).status_code==200
    assert client.post('/api/users/reset-password',json={'token':token,'new_password':'another-password'}).status_code==400
    assert client.get('/api/users/me',headers=user['headers']).status_code==401

def test_refresh_rotation_hash_cookies_reuse_detection(real):
    client,db=real;user=account(client);refresh=client.cookies.get(f.REFRESH_COOKIE);csrf=client.cookies.get(f.CSRF_COOKIE)
    assert refresh and db.execute('SELECT token_hash FROM user_refresh_tokens WHERE token_hash=%s',(f.digest(refresh),)).fetchone()
    rotated=client.post('/api/users/refresh',headers={'X-CSRF-Token':csrf});assert rotated.status_code==200 and 'refresh_token' not in rotated.json()
    assert client.cookies.get(f.REFRESH_COOKIE)!=refresh
    assert 'httponly' in rotated.headers.get_list('set-cookie')[0].lower()
    # Replay the old token+CSRF: must revoke the entire family, committed to SQL.
    replay=client.post('/api/users/refresh',headers={'X-CSRF-Token':csrf,'Cookie':f'{f.REFRESH_COOKIE}={refresh}; {f.CSRF_COOKIE}={csrf}'})
    assert replay.status_code==401
    token=rotated.json()['access_token'];assert client.get('/api/users/me',headers={'Authorization':'Bearer '+token}).status_code==401
    assert db.execute('SELECT count(*) AS n FROM user_auth_sessions WHERE user_id=%s AND revoked_at IS NOT NULL',(user['id'],)).fetchone()['n']==1

def test_refresh_csrf_origin_expiry_and_logout(real):
    client,db=real;user=account(client);csrf=client.cookies.get(f.CSRF_COOKIE)
    assert client.post('/api/users/refresh').status_code==403
    assert client.post('/api/users/refresh',headers={'X-CSRF-Token':csrf,'Origin':'https://evil.example'}).status_code==403
    assert client.post('/api/users/logout',headers={'X-CSRF-Token':csrf}).status_code==200
    assert client.get('/api/users/me',headers=user['headers']).status_code==401
    user=account(client);csrf=client.cookies.get(f.CSRF_COOKIE);db.execute('UPDATE user_refresh_tokens SET expires_at=%s WHERE token_hash=%s',(f.now()-timedelta(seconds=1),f.digest(client.cookies.get(f.REFRESH_COOKIE))))
    assert client.post('/api/users/refresh',headers={'X-CSRF-Token':csrf}).status_code==401

def test_sessions_notifications_privacy_and_read_all(real):
    client,db=real;user=account(client);other=account(client)
    sessions=client.get('/api/users/me/sessions',headers=user['headers']).json()['items'];assert len(sessions)==1 and sessions[0]['current']
    assert client.delete('/api/users/me/sessions/'+sessions[0]['id'],headers=other['headers']).status_code==404
    with f.connect() as conn:f.notify(conn,user['id'],'test_event','<script>alert(1)</script>','Plain text <img src=x>')
    items=client.get('/api/users/me/notifications',headers=user['headers']).json()['items'];identity=items[0]['id']
    assert client.get('/api/users/me/notifications',headers=other['headers']).json()['items']==[]
    assert client.patch('/api/users/me/notifications/'+identity+'/read',headers=other['headers']).status_code==404
    assert client.delete('/api/users/me/notifications/'+identity,headers=other['headers']).status_code==404
    assert client.get('/api/users/me/notifications/unread-count',headers=user['headers']).json()['count']==1
    assert client.patch('/api/users/me/notifications/'+identity+'/read',headers=user['headers']).status_code==200
    assert client.get('/api/users/me/notifications/unread-count',headers=user['headers']).json()['count']==0
    assert client.patch('/api/users/me/notifications/read-all',headers=user['headers']).status_code==200
    assert client.delete('/api/users/me/notifications/'+identity,headers=user['headers']).status_code==200
    assert client.post('/api/users/me/sessions/revoke-all',headers=user['headers']).status_code==200

def test_subscription_read_only_real_states_no_client_activation(real):
    client,db=real;user=account(client);h=user['headers']
    initial=client.get('/api/users/me/subscription',headers=h).json();assert initial['subscription']['status']=='NOT_SUBSCRIBED' and not initial['upgrade_available'] and initial['pricing'] is None
    assert client.put('/api/users/me/subscription',headers=h,json={'status':'ACTIVE'}).status_code==405
    db.execute('INSERT INTO user_subscriptions(user_id,plan,status,started_at,expires_at) VALUES (%s,%s,%s,%s,%s)',(user['id'],'PLUS','ACTIVE',f.now(),f.now()+timedelta(days=3)))
    assert client.get('/api/users/me/subscription',headers=h).json()['subscription']['status']=='ACTIVE'
    db.execute('UPDATE user_subscriptions SET expires_at=%s WHERE user_id=%s',(f.now()-timedelta(seconds=1),user['id']))
    assert client.get('/api/users/me/subscription',headers=h).json()['subscription']['status']=='EXPIRED'

def test_invalid_reset_requests_are_rate_limited_even_when_rejected(real):
    client,db=real
    for _ in range(30):assert client.post('/api/users/reset-password',json={'token':'invalid-token-'+uuid4().hex,'new_password':'new-password-123'}).status_code==400
    assert client.post('/api/users/reset-password',json={'token':'invalid-token-'+uuid4().hex,'new_password':'new-password-123'}).status_code==429
