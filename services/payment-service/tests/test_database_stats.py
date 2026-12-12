"""Run with RUN_DB_TESTS=1 against PostgreSQL. Fixtures use connection-local temporary tables."""
from contextlib import nullcontext
from datetime import datetime
from os import getenv
from uuid import uuid4

import pytest
from fastapi import Response

from app import main
from app.database import connect


@pytest.mark.skipif(not getenv('RUN_DB_TESTS'), reason='Set RUN_DB_TESTS=1 for the PostgreSQL query test.')
def test_admin_dashboard_aggregates_statuses_and_counts_distinct_buyers(monkeypatch):
    with connect() as db:
        db.execute('CREATE TEMP TABLE transactions (LIKE public.transactions INCLUDING ALL)')
        db.execute('CREATE TEMP TABLE payment_events (LIKE public.payment_events INCLUDING ALL)')
        monkeypatch.setattr(main, 'connect', lambda: nullcontext(db))
        assert main.admin_stats({}, Response(), 'all')['statuses'] == {'SUCCESS': 0, 'PENDING': 0, 'FAILED': 0}

        buyer, other = uuid4(), uuid4()
        for user, course, title, amount, status, days_before in [
            (buyer, 1, 'Prior title', 150000, 'SUCCESS', 2),
            (buyer, 1, 'Current title', 150000, 'SUCCESS', 1),
            (buyer, 2, 'Speaking', 70000, 'SUCCESS', 1),
            (other, 2, 'Speaking', 70000, 'SUCCESS', 0),
            (other, 3, 'An older sale', 40000, 'SUCCESS', 100),
            (other, 4, 'Pending only', 70000, 'PENDING', 1),
            (other, 4, 'Failed only', 70000, 'FAILED', 1),
        ]:
            payment = uuid4()
            db.execute('''
                INSERT INTO transactions (id, user_id, course_id, course_title, amount, currency,
                                          status, idempotency_key, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, 'VND', %s, %s, now() - %s * interval '1 day', now())
            ''', (payment, user, course, title, amount, status, uuid4(), days_before))
            if status != 'PENDING':
                db.execute('''
                    INSERT INTO payment_events (payment_id, event_type, created_at)
                    VALUES (%s, %s, now() - %s * interval '1 day')
                ''', (payment, status, days_before))

        recent = main.admin_stats({}, Response(), '7d')
        assert recent['statuses'] == {'SUCCESS': 4, 'PENDING': 1, 'FAILED': 1}
        assert recent['totals'] == {'successful_orders': 4, 'buyers': 2, 'sales_vnd': '440000'}
        assert recent['courses'] == [
            {'course_id': 1, 'course_title': 'Current title', 'successful_orders': 2, 'buyers': 1, 'sales_vnd': '300000'},
            {'course_id': 2, 'course_title': 'Speaking', 'successful_orders': 2, 'buyers': 2, 'sales_vnd': '140000'},
        ]
        history = main.admin_stats({}, Response(), 'all')
        assert history['totals'] == {'successful_orders': 5, 'buyers': 2, 'sales_vnd': '480000'}


@pytest.mark.skipif(not getenv('RUN_DB_TESTS'), reason='Set RUN_DB_TESTS=1 for the PostgreSQL query test.')
def test_monthly_revenue_uses_vietnam_year_boundaries_and_success_date(monkeypatch):
    with connect() as db:
        db.execute('CREATE TEMP TABLE transactions (LIKE public.transactions INCLUDING ALL)')
        db.execute('CREATE TEMP TABLE payment_events (LIKE public.payment_events INCLUDING ALL)')
        monkeypatch.setattr(main, 'connect', lambda: nullcontext(db))

        buyer = uuid4()
        for amount, status, paid_at, updated_at in [
            (100000, 'SUCCESS', '2025-12-31T16:59:59+00:00', '2026-01-01T04:00:00+00:00'),
            (200000, 'SUCCESS', '2025-12-31T17:00:00+00:00', '2026-02-01T00:00:00+00:00'),
            (300000, 'SUCCESS', '2026-01-31T17:00:00+00:00', '2026-02-01T00:00:00+00:00'),
            (400000, 'SUCCESS', None, '2026-11-01T12:00:00+00:00'),
            (500000, 'FAILED', '2026-02-01T12:00:00+00:00', '2026-02-01T12:01:00+00:00'),
            (600000, 'PENDING', None, '2026-02-01T12:00:00+00:00'),
            (700000, 'SUCCESS', '2026-12-31T17:00:00+00:00', '2027-01-01T04:00:00+00:00'),
        ]:
            payment = uuid4()
            db.execute('''
                INSERT INTO transactions (id, user_id, course_id, course_title, amount, currency,
                                          status, idempotency_key, updated_at)
                VALUES (%s, %s, 1, 'Monthly sale', %s, 'VND', %s, %s, %s)
            ''', (payment, buyer, amount, status, uuid4(), datetime.fromisoformat(updated_at)))
            if paid_at:
                db.execute('''
                    INSERT INTO payment_events (payment_id, event_type, created_at)
                    VALUES (%s, %s, %s)
                ''', (payment, status, datetime.fromisoformat(paid_at)))

        for year, expected in [
            (2025, {12: '100000'}),
            (2026, {1: '200000', 2: '300000', 11: '400000'}),
            (2027, {1: '700000'}),
            (2028, {}),
        ]:
            response = Response()
            data = main.admin_revenue({}, response, year)
            assert data == {
                'year': year,
                'months': [{'month': month, 'sales_vnd': expected.get(month, '0')} for month in range(1, 13)],
            }
            assert response.headers['cache-control'] == 'no-store'
