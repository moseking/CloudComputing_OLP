import os
from pathlib import Path
from uuid import uuid4
import pytest
from app import database

@pytest.mark.skipif(os.getenv('OELP_USER_FEATURE_TESTS')!='1',reason='Requires isolated PostgreSQL')
def test_additive_migration_and_rollback_preserve_existing_users():
    assert os.environ['DB_NAME'].startswith('oelp_user1_')
    root=Path(__file__).resolve().parents[1]
    # In-container test copies have a different directory; actual migration is /app/migrations.
    migrations=root/'migrations'
    if not migrations.exists():migrations=Path('/app/migrations')
    with database.connect() as db:
        with db.transaction(force_rollback=True):
            schema='fixture_'+uuid4().hex
            db.execute('CREATE SCHEMA '+schema);db.execute('SET LOCAL search_path TO '+schema)
            db.execute((migrations/'001_initial.sql').read_text(),prepare=False)
            identity=uuid4();db.execute('INSERT INTO users(id,email,password_hash) VALUES (%s,%s,%s)',(identity,'migration-fixture@example.test','fixture-not-used-for-login'))
            before=db.execute('SELECT * FROM users').fetchall()
            db.execute('CREATE TABLE schema_migrations(version text PRIMARY KEY)')
            db.execute((migrations/'002_user_features.sql').read_text(),prepare=False)
            assert db.execute('SELECT * FROM users').fetchall()==before
            db.execute('INSERT INTO user_recent_lessons(user_id,lesson_id,lesson_title) VALUES (%s,1,%s)',(identity,'Fixture'))
            # Real down SQL copied separately; no rollback is run against public/demo tables.
            rollback=Path('/tmp/user1-rollback.sql') if Path('/tmp/user1-rollback.sql').exists() else root/'rollback/002_user_features.sql'
            db.execute(rollback.read_text(),prepare=False)
            assert db.execute('SELECT * FROM users').fetchall()==before
            assert db.execute("SELECT to_regclass('user_recent_lessons') AS found").fetchone()['found'] is None


@pytest.mark.skipif(os.getenv('OELP_USER_FEATURE_TESTS')!='1',reason='Requires isolated PostgreSQL')
def test_migration_runner_is_idempotent():
    assert os.environ['DB_NAME'].startswith('oelp_user1_')
    with database.connect() as db:before=db.execute('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version').fetchall()
    database.migrate();database.migrate()
    with database.connect() as db:after=db.execute('SELECT version,checksum,applied_at FROM schema_migrations ORDER BY version').fetchall()
    assert before==after
