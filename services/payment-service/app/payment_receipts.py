"""Deliver queued payment confirmations through the internal User Service."""
import logging
import os

import httpx
import psycopg

from .core import enabled
from .database import connect


logger = logging.getLogger('payment-service')


def enqueue(db, payment_id):
    if enabled('PAYMENT_RECEIPT_EMAIL_ENABLED'):
        db.execute('''
            INSERT INTO payment_receipt_outbox(payment_id) VALUES (%s)
            ON CONFLICT DO NOTHING
        ''', (payment_id,))


def deliver_one(client):
    with connect() as db:
        row = db.execute('''
            SELECT q.payment_id, q.attempts, t.user_id, t.course_title, t.amount, t.currency, t.provider
            FROM payment_receipt_outbox q JOIN transactions t ON t.id = q.payment_id
            WHERE q.completed_at IS NULL AND q.next_attempt_at <= now()
            ORDER BY q.next_attempt_at, q.payment_id
            LIMIT 1 FOR UPDATE OF q SKIP LOCKED
        ''').fetchone()
        if not row:
            return False
        payload = {key: row[key] for key in ('course_title', 'amount', 'currency', 'provider')}
        payload.update(payment_id=str(row['payment_id']), user_id=str(row['user_id']))
        try:
            response = client.post('/internal/users/payment-receipts', json=payload)
            response.raise_for_status()
        except httpx.HTTPError:
            delay = min(15 * 2 ** min(row['attempts'], 6), 900)
            db.execute('''
                UPDATE payment_receipt_outbox
                SET attempts = attempts + 1, next_attempt_at = now() + %s * interval '1 second'
                WHERE payment_id = %s
            ''', (delay, row['payment_id']))
            logger.warning('Payment receipt will be retried')
        else:
            db.execute('UPDATE payment_receipt_outbox SET completed_at=now() WHERE payment_id=%s',
                       (row['payment_id'],))
    return True


def run(stop):
    base = os.getenv('USER_SERVICE_URL', 'http://user-service:8000')
    token = os.environ['PAYMENT_SERVICE_TOKEN']
    with httpx.Client(base_url=base, timeout=20, trust_env=False,
                      headers={'X-Service-Token': token}) as client:
        while not stop.is_set():
            try:
                if deliver_one(client):
                    continue
            except psycopg.Error:
                logger.warning('Payment receipt queue temporarily unavailable')
            stop.wait(5)
