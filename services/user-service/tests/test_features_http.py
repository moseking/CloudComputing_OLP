"""Concurrency through the actual running User HTTP API, isolated User DB only."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4
import os
import httpx
import pytest
from app import database,feature_core as f

pytestmark=pytest.mark.skipif(os.getenv('OELP_USER_FEATURE_TESTS')!='1',reason='Requires real isolated User HTTP service')

def test_real_http_concurrent_heartbeats_and_refresh_rotation():
    assert os.environ['DB_NAME'].startswith('oelp_user1_')
    base='http://127.0.0.1:8000';email='http-fixture-'+uuid4().hex+'@example.test';password='http-fixture-password'
    with httpx.Client(base_url=base,trust_env=False) as client:
        created=client.post('/api/users/register',json={'email':email,'password':password,'display_name':'HTTP fixture'});assert created.status_code==201
        login=client.post('/api/users/login',json={'email':email,'password':password});assert login.status_code==200
        h={'Authorization':'Bearer '+login.json()['access_token']};user=created.json()['user']
        def start(_):return httpx.post(base+'/api/users/me/learning-sessions',headers=h,json={'lesson_id':41},trust_env=False)
        with ThreadPoolExecutor(max_workers=2) as pool:started=list(pool.map(start,range(2)))
        assert [r.status_code for r in started]==[201,201]
        with database.connect() as db:
            rows=db.execute('SELECT id FROM user_learning_sessions WHERE user_id=%s AND ended_at IS NULL',(user['id'],)).fetchall();assert len(rows)==1
            identity=rows[0]['id'];db.execute('UPDATE user_learning_sessions SET last_heartbeat_at=%s WHERE id=%s',(f.now()-timedelta(seconds=20),identity))
        def beat(_):return httpx.post(base+f'/api/users/me/learning-sessions/{identity}/heartbeat',headers=h,trust_env=False)
        with ThreadPoolExecutor(max_workers=2) as pool:beaten=list(pool.map(beat,range(2)))
        assert sorted(r.status_code for r in beaten)==[200,429]
        with database.connect() as db:
            total=db.execute('SELECT active_seconds FROM user_learning_sessions WHERE id=%s',(identity,)).fetchone()['active_seconds'];assert 20<=total<=22
        refresh=client.cookies.get(f.REFRESH_COOKIE);csrf=client.cookies.get(f.CSRF_COOKIE)
        cookie=f'{f.REFRESH_COOKIE}={refresh}; {f.CSRF_COOKIE}={csrf}'
        def rotate(_):return httpx.post(base+'/api/users/refresh',headers={'Cookie':cookie,'X-CSRF-Token':csrf},trust_env=False)
        with ThreadPoolExecutor(max_workers=2) as pool:rotated=list(pool.map(rotate,range(2)))
        assert sorted(r.status_code for r in rotated)==[200,401]
        token=next(r.json()['access_token'] for r in rotated if r.status_code==200)
        assert client.get('/api/users/me',headers={'Authorization':'Bearer '+token}).status_code==401
