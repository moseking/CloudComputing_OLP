"""Integration tests that use a real PostgreSQL database.

They are skipped by default so `pytest` still works without a database.
Run them against a throwaway database only (see services/course-service/README.md):

    RUN_DB_TESTS=1 DB_HOST=127.0.0.1 DB_PORT=55432 DB_NAME=course_db \
    DB_USER=courses_app DB_PASSWORD=... python -m pytest tests/test_database_flow.py -v
"""
import os
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from app import core, database, main
from app.main import app
from app.seed import seed

pytestmark = pytest.mark.skipif(not os.getenv('RUN_DB_TESTS'), reason='Set RUN_DB_TESTS=1 with a test database.')

client = TestClient(app)
FREE_COURSE, PAID_COURSE = 1, 2          # seeded: A1 free, A2 149000 VND
FREE_LESSON, PAID_LESSON = 11, 21
SERVICE_HEADERS = {'X-Service-Token': 'test-payment-token-not-a-secret'}


@pytest.fixture(scope='module', autouse=True)
def prepared_database():
    database.migrate()
    seed()


@pytest.fixture(autouse=True)
def service_token(monkeypatch):
    monkeypatch.setenv('PAYMENT_SERVICE_TOKEN', SERVICE_HEADERS['X-Service-Token'])


@pytest.fixture(autouse=True)
def clear_overrides():
    yield
    app.dependency_overrides.clear()


def login_as(role='learner'):
    identity = uuid4()
    app.dependency_overrides[core.current_user] = lambda: {'id': identity, 'role': role}
    return identity


# ---------- Catalog ----------
def test_admin_enrollment_stats_rank_courses_and_include_historical_enrollments(monkeypatch):
    route = '/api/courses/admin/stats'
    login_as()
    assert client.get(route).status_code == 403
    with database.connect() as db:
        db.execute('CREATE TEMP TABLE courses (id integer PRIMARY KEY, title text, archived_at timestamptz)')
        db.execute('CREATE TEMP TABLE enrollments (course_id integer REFERENCES courses(id))')
        monkeypatch.setattr(main, 'connect', lambda: nullcontext(db))
        login_as('admin')
        assert client.get(route).json() == {
            'enrollments': 0, 'active_courses': 0, 'active_courses_with_enrollments': 0, 'leading_courses': [],
        }

        db.execute("INSERT INTO courses SELECT id, 'Course ' || id, CASE WHEN id = 7 THEN now() END FROM generate_series(1, 7) AS id")
        db.execute('INSERT INTO enrollments SELECT id FROM courses CROSS JOIN generate_series(1, id - 1)')
        response = client.get(route)
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'no-store'
        assert response.json() == {
            'enrollments': 21,
            'active_courses': 6,
            'active_courses_with_enrollments': 5,
            'leading_courses': [
                {'course_id': id, 'course_title': f'Course {id}', 'enrollments': id - 1}
                for id in (7, 6, 5, 4, 3)
            ],
        }


def test_list_courses_returns_seeded_catalog_with_free_flag():
    body = client.get('/api/courses').json()
    assert body['total'] >= 8 and len(body['items']) == body['total']
    by_id = {row['id']: row for row in body['items']}
    assert by_id[FREE_COURSE]['is_free'] is True
    assert by_id[PAID_COURSE]['is_free'] is False and by_id[PAID_COURSE]['price'] == 149000


def test_filter_courses_by_level_and_language():
    items = client.get('/api/courses?level=A2').json()['items']
    assert items and all(row['level'] == 'A2' for row in items)
    assert client.get('/api/courses?language_code=xx').json()['total'] == 0


def test_course_detail_and_not_found():
    assert client.get(f'/api/courses/{FREE_COURSE}').json()['course']['title'] == 'English First Steps'
    response = client.get('/api/courses/999999')
    assert response.status_code == 404 and response.json()['error']['code'] == 'course_not_found'


def test_lessons_of_course_are_ordered():
    items = client.get(f'/api/courses/{FREE_COURSE}/lessons').json()['items']
    assert [row['position'] for row in items] == sorted(row['position'] for row in items) and len(items) >= 2
    assert 'theory' not in items[0]   # content is only returned by the protected lesson endpoint


# ---------- Enrollment ----------
def test_enroll_free_course_is_idempotent():
    login_as()
    first = client.post('/api/enrollments', json={'course_id': FREE_COURSE})
    second = client.post('/api/enrollments', json={'course_id': FREE_COURSE})
    assert first.status_code == second.status_code == 201
    assert first.json()['enrollment']['id'] == second.json()['enrollment']['id']
    assert first.json()['enrollment']['source'] == 'free'


def test_paid_course_cannot_be_enrolled_without_payment():
    login_as()
    response = client.post('/api/enrollments', json={'course_id': PAID_COURSE})
    assert response.status_code == 402 and response.json()['error']['code'] == 'payment_required'


def test_enroll_unknown_course_and_invalid_body():
    login_as()
    assert client.post('/api/enrollments', json={'course_id': 999999}).status_code == 404
    assert client.post('/api/enrollments', json={'course_id': 0}).status_code == 422
    assert client.post('/api/enrollments', json={}).status_code == 422


# ---------- Access rule + progress ----------
def test_lesson_requires_enrollment_but_admin_bypasses():
    login_as()
    response = client.get(f'/api/lessons/{FREE_LESSON}')
    assert response.status_code == 403 and response.json()['error']['code'] == 'enrollment_required'
    login_as('admin')
    assert client.get(f'/api/lessons/{FREE_LESSON}').status_code == 200


def test_enrolled_learner_reads_lesson_and_progress_is_tracked():
    login_as()
    client.post('/api/enrollments', json={'course_id': FREE_COURSE})
    lesson = client.get(f'/api/lessons/{FREE_LESSON}').json()['lesson']
    assert all(key in lesson for key in ('theory', 'vocabulary', 'grammar', 'practice')) and lesson['completed'] is False
    assert client.post(f'/api/lessons/{FREE_LESSON}/complete').status_code == 200
    assert client.post(f'/api/lessons/{FREE_LESSON}/complete').status_code == 200   # idempotent
    mine = {row['course_id']: row for row in client.get('/api/enrollments/my-courses').json()['items']}
    assert mine[FREE_COURSE]['completed_lessons'] == 1
    assert 0 < mine[FREE_COURSE]['progress_percent'] <= 100


def test_progress_is_private_per_user():
    login_as()
    client.post('/api/enrollments', json={'course_id': FREE_COURSE})
    client.post(f'/api/lessons/{FREE_LESSON}/complete')
    login_as()   # another user
    client.post('/api/enrollments', json={'course_id': FREE_COURSE})
    mine = {row['course_id']: row for row in client.get('/api/enrollments/my-courses').json()['items']}
    assert mine[FREE_COURSE]['completed_lessons'] == 0


def test_unknown_lesson_returns_404():
    login_as()
    assert client.get('/api/lessons/999999').status_code == 404
    assert client.post('/api/lessons/999999/complete').status_code == 404


# ---------- Payment -> enrollment (called by Payment Service) ----------
def payment_body(user, **changes):
    return {'payment_id': str(uuid4()), 'user_id': str(user), 'course_id': PAID_COURSE,
            'amount': 149000, 'currency': 'VND', **changes}


def test_confirmed_payment_unlocks_paid_course_and_is_replay_safe():
    user = login_as()
    assert client.get(f'/api/lessons/{PAID_LESSON}').status_code == 403
    body = payment_body(user)
    first = client.post('/internal/enrollments/confirm-payment', headers=SERVICE_HEADERS, json=body)
    again = client.post('/internal/enrollments/confirm-payment', headers=SERVICE_HEADERS, json=body)
    assert first.status_code == again.status_code == 200
    assert first.json()['replayed'] is False and again.json()['replayed'] is True
    assert client.get(f'/api/lessons/{PAID_LESSON}').status_code == 200


def test_payment_with_wrong_amount_or_reused_id_is_rejected():
    user = login_as()
    bad = client.post('/internal/enrollments/confirm-payment', headers=SERVICE_HEADERS,
                      json=payment_body(user, amount=1))
    assert bad.status_code == 409 and bad.json()['error']['code'] == 'payment_mismatch'
    assert client.get(f'/api/lessons/{PAID_LESSON}').status_code == 403   # still locked
    good = payment_body(user)
    client.post('/internal/enrollments/confirm-payment', headers=SERVICE_HEADERS, json=good)
    conflict = client.post('/internal/enrollments/confirm-payment', headers=SERVICE_HEADERS,
                           json={**good, 'user_id': str(uuid4())})
    assert conflict.status_code == 409 and conflict.json()['error']['code'] == 'payment_conflict'


def test_admin_can_create_course_but_learner_cannot():
    body = {'language_code': 'en', 'level': 'B2', 'title': f'Test {uuid4().hex[:6]}', 'description': 'x', 'price': 0}
    login_as()
    assert client.post('/api/courses', json=body).status_code == 403
    login_as('admin')
    created = client.post('/api/courses', json=body)
    assert created.status_code == 201 and created.json()['course']['id'] >= 100
    assert client.post('/api/courses', json={**body, 'language_code': 'zz'}).status_code == 422


@pytest.fixture
def course_session(tmp_path, monkeypatch):
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    public = tmp_path / 'public.pem'
    public.write_bytes(private.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
    ))
    monkeypatch.setenv('JWT_PUBLIC_KEY_PATH', str(public))

    def authorize(role='learner', user_id=None):
        now = datetime.now(timezone.utc)
        token = jwt.encode({
            'sub': str(user_id or uuid4()), 'role': role, 'iat': now, 'nbf': now,
            'exp': now + timedelta(minutes=5), 'iss': os.getenv('JWT_ISSUER', 'oelp-users'),
            'aud': os.getenv('JWT_AUDIENCE', 'oelp'),
        }, private, algorithm='RS256')
        return {'Authorization': f'Bearer {token}'}

    return authorize


def new_managed_course(admin, price=0):
    body = {'language_code': 'en', 'level': 'A1', 'title': f'Managed {uuid4()}',
            'description': 'Original', 'price': price, 'prerequisites': '', 'learning_goals': ''}
    created = client.post('/api/courses', json=body, headers=admin)
    assert created.status_code == 201
    return f"/api/courses/{created.json()['course']['id']}", body


def test_edit_archive_course_preserves_existing_learning(course_session, monkeypatch):
    learner_id = uuid4()
    admin = course_session('admin')
    learner = course_session(user_id=learner_id)
    visitor = course_session()
    path, body = new_managed_course(admin)
    course_id = int(path.rsplit('/', 1)[1])
    edited = {**body, 'title': 'Edited course', 'level': 'A2', 'description': 'Updated description',
              'prerequisites': 'Basic English', 'learning_goals': 'Complete a conversation'}
    assert client.put(path, headers=admin, json={**edited, 'language_code': 'zz'}).status_code == 422
    assert client.get(path).json()['course']['title'] == body['title']
    assert client.put(path, headers=admin, json=edited).status_code == 200
    assert all(client.get(path).json()['course'][key] == value for key, value in edited.items())
    lesson = client.post(f'{path}/lessons', headers=admin,
                         json={'title': 'First lesson', 'position': 1, 'theory': 'Practice a greeting.'})
    assert lesson.status_code == 201
    lesson_id = lesson.json()['lesson']['id']
    enrolled = client.post('/api/enrollments', json={'course_id': course_id}, headers=learner)
    assert enrolled.status_code == 201
    assert client.post(f'/api/lessons/{lesson_id}/complete', headers=learner).status_code == 200
    assert client.put(path, headers=admin, json={**edited, 'price': 50000}).status_code == 200
    assert client.post('/api/enrollments', json={'course_id': course_id}, headers=learner).json() == enrolled.json()

    assert client.delete(path, headers=admin).status_code == 204
    assert client.delete(path, headers=admin).status_code == 204
    assert client.put(path, headers=admin, json=edited).status_code == 404
    assert client.delete('/api/courses/999999', headers=admin).status_code == 404
    assert course_id not in {item['id'] for item in client.get('/api/courses').json()['items']}
    assert client.get(path).status_code == 404
    assert client.get(f'{path}/lessons', headers=visitor).status_code == 404
    assert client.post('/api/enrollments', json={'course_id': course_id}, headers=visitor).status_code == 404
    assert client.get(f'/internal/courses/{course_id}/purchase', headers=SERVICE_HEADERS,
                      params={'user_id': str(uuid4())}).status_code == 404

    assert client.get(path, headers=learner).headers['Cache-Control'] == 'private, no-store'
    assert client.get(f'{path}/lessons', headers=learner).json()['items'][0]['id'] == lesson_id
    assert client.get(f'/api/lessons/{lesson_id}', headers=learner).json()['lesson']['completed'] is True
    assert client.post('/api/enrollments', json={'course_id': course_id}, headers=learner).json() == enrolled.json()
    mine = client.get('/api/enrollments/my-courses', headers=learner).json()['items']
    assert next(item for item in mine if item['course_id'] == course_id)['progress_percent'] == 100

    quiz_token = 'test-quiz-token-not-a-secret'
    monkeypatch.setenv('QUIZ_SERVICE_TOKEN', quiz_token)
    permission = client.get(f'/internal/courses/{course_id}/access', headers={'X-Service-Token': quiz_token},
                            params={'user_id': str(learner_id)})
    assert permission.json() == {'course_id': course_id, 'enrolled': True, 'archived': True, 'lesson_ids': [lesson_id]}


def test_pending_payment_can_confirm_original_quote_after_price_change_and_archive(course_session):
    admin, learner_id = course_session('admin'), uuid4()
    path, body = new_managed_course(admin, price=120000)
    course_id = int(path.rsplit('/', 1)[1])
    quote_path = f'/internal/courses/{course_id}/purchase'
    query = {'user_id': str(learner_id)}
    original_quote = client.get(quote_path, headers=SERVICE_HEADERS, params=query).json()
    assert original_quote['price'] == 120000
    assert client.put(path, headers=admin, json={**body, 'price': 140000}).status_code == 200
    assert client.get(quote_path, headers=SERVICE_HEADERS, params=query).json()['price'] == 140000
    assert client.delete(path, headers=admin).status_code == 204
    assert client.get(quote_path, headers=SERVICE_HEADERS, params=query).status_code == 404

    confirmation = '/internal/enrollments/confirm-payment'
    pending = payment_body(learner_id, course_id=course_id, amount=original_quote['price'])
    invalid = client.post(confirmation, headers=SERVICE_HEADERS, json={**pending, 'amount': 123})
    assert invalid.status_code == 409 and invalid.json()['error']['code'] == 'payment_mismatch'
    confirmed = client.post(confirmation, headers=SERVICE_HEADERS, json=pending)
    assert confirmed.status_code == 200 and confirmed.json()['enrollment']['source'] == 'payment'
    assert client.post(confirmation, headers=SERVICE_HEADERS, json=pending).json()['replayed'] is True


def test_archived_lesson_leaves_outline_and_preserves_completion(course_session):
    learner_id = uuid4()
    admin = course_session('admin')
    learner = course_session(user_id=learner_id)
    path, _ = new_managed_course(admin)
    course_id = int(path.rsplit('/', 1)[1])
    body = {'title': 'Test lesson', 'position': 1, 'theory': 'Practice a greeting.'}
    created = client.post(path + '/lessons', headers=admin, json=body)
    assert created.status_code == 201
    lesson_id = created.json()['lesson']['id']
    lesson = f'/api/lessons/{lesson_id}'
    assert client.put(lesson, headers=admin, json={**body, 'title': 'Updated'}).status_code == 200
    assert client.post('/api/enrollments', json={'course_id': course_id}, headers=learner).status_code == 201
    assert client.post(lesson + '/complete', headers=learner).status_code == 200
    assert client.delete(lesson, headers=learner).status_code == 403
    assert client.delete(lesson, headers=admin).status_code == 204
    assert client.delete(lesson, headers=admin).status_code == 204
    assert client.get(path + '/lessons').json() == {'items': []}
    assert client.get(lesson, headers=learner).status_code == 404
    assert client.post(lesson + '/complete', headers=learner).status_code == 404
    assert client.put(lesson, headers=admin, json=body).status_code == 404
    assert client.post(path + '/lessons', headers=admin, json=body).status_code == 201
    mine = client.get('/api/enrollments/my-courses', headers=learner).json()['items']
    assert next(item for item in mine if item['course_id'] == course_id)['completed_lessons'] == 0
    with database.connect() as db:
        assert db.execute('SELECT 1 FROM lesson_progress WHERE lesson_id=%s AND user_id=%s', (lesson_id, learner_id)).fetchone()
