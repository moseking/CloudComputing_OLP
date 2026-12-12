"""Opt-in real SQL integration. All writes belong to an outer force_rollback transaction.

No lifespan is entered: no migrations or seeds run. Only the connection factory is
scoped to this transaction; handlers, SQL, hashing and token validation are real.
Run in the User container with OELP_USER_TRANSACTION_TESTS=1 and existing DB/key env.
"""
import os
from contextlib import contextmanager
from datetime import timedelta
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app import main, database, feature_core

pytestmark=pytest.mark.skipif(os.getenv('OELP_USER_TRANSACTION_TESTS')!='1',reason='Requires opt-in User PostgreSQL and signing configuration')

@pytest.fixture
def actual_user_api(monkeypatch):
    with database.connect() as conn:
        with conn.transaction(force_rollback=True):
            @contextmanager
            def same_transaction():
                with conn.transaction(): yield conn
            monkeypatch.setattr(main,'connect',same_transaction)
            monkeypatch.setattr(feature_core,'connect',same_transaction)
            # No context-manager startup: do not run application migrations/seeding.
            yield TestClient(main.app),conn

def register(client):
    body={'email':f'user1-fixture-{uuid4().hex}@example.test','password':'fixture-passphrase-with-spaces ','display_name':'  Fixture Learner  '}
    result=client.post('/api/users/register',json=body)
    assert result.status_code==201
    return body,result.json()['user']


def test_admin_dashboard_counts_new_learners_from_vietnam_day_boundary(actual_user_api):
    _, db = actual_user_api
    db.execute('CREATE TEMP TABLE users (id uuid PRIMARY KEY, role text, created_at timestamptz)')
    db.execute('CREATE TEMP TABLE user_activity_daily (user_id uuid, active_seconds integer)')
    boundary = db.execute("""
        SELECT ((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 29)::timestamp
               AT TIME ZONE 'Asia/Ho_Chi_Minh' AS age_limit
    """).fetchone()['age_limit']
    active = uuid4()
    for user_id, role, created_at in [
        (active, 'learner', boundary),
        (uuid4(), 'learner', boundary - timedelta(seconds=1)),
        (uuid4(), 'learner', boundary + timedelta(days=10)),
        (uuid4(), 'admin', boundary + timedelta(days=10)),
    ]:
        db.execute('INSERT INTO users VALUES (%s, %s, %s)', (user_id, role, created_at))
    db.execute('INSERT INTO user_activity_daily VALUES (%s, 90)', (active,))
    assert main.admin_stats({'role': 'admin'}) == {
        'learner_accounts': 3, 'new_learners_30d': 2, 'learners_with_activity': 1,
    }

def test_registration_login_and_duplicate_are_real_sql(actual_user_api):
    client,conn=actual_user_api;body,user=register(client)
    assert user['role']=='learner' and user['display_name']=='Fixture Learner' and 'password_hash' not in user
    stored=conn.execute('SELECT password_hash FROM users WHERE id=%s',(user['id'],)).fetchone()['password_hash']
    assert stored.startswith('$argon2id$') and stored!=body['password']
    assert client.post('/api/users/register',json={**body,'email':body['email'].upper()}).status_code==409
    assert client.post('/api/users/login',json={'email':body['email'],'password':'wrong'}).status_code==401
    response=client.post('/api/users/login',json={'email':body['email'].upper(),'password':body['password']})
    assert response.status_code==200 and response.json()['user']['id']==user['id']
    assert response.json()['token_type']=='bearer'

def test_profile_roundtrip_and_account_isolation(actual_user_api):
    client,conn=actual_user_api;body,user=register(client);_,other=register(client)
    login=client.post('/api/users/login',json={'email':body['email'],'password':body['password']}).json()
    headers={'Authorization':'Bearer '+login['access_token']}
    before_other=conn.execute('SELECT display_name,bio,self_assessed_level FROM user_profiles WHERE user_id=%s',(other['id'],)).fetchone()
    for level in ['A1','A2','B1','B2','C1',None]:
        payload={'display_name':'  Updated fixture  ','bio':'Bilingual fixture — thử nghiệm','self_assessed_level':level,'language_preferences':[{'language_code':'en','level':'B2'}]}
        updated=client.put('/api/users/me',json=payload,headers=headers)
        assert updated.status_code==200
        current=client.get('/api/users/me',headers=headers)
        assert current.status_code==200
        actual=current.json()['user']
        assert actual['display_name']=='Updated fixture' and actual['bio']==payload['bio'] and actual['self_assessed_level']==level
        assert actual['language_preferences']==payload['language_preferences'] and actual['email']==body['email'] and actual['role']=='learner'
    assert conn.execute('SELECT display_name,bio,self_assessed_level FROM user_profiles WHERE user_id=%s',(other['id'],)).fetchone()==before_other
    bad=client.put('/api/users/me',json={**payload,'role':'admin'},headers=headers)
    assert bad.status_code==422 and client.get('/api/users/me',headers=headers).json()['user']['role']=='learner'
    cleared=client.put('/api/users/me',json={**payload,'language_preferences':[]},headers=headers)
    assert cleared.status_code==200 and cleared.json()['user']['language_preferences']==[]
