from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
import hmac
import os
from urllib.parse import parse_qs, urlencode, urlsplit
from uuid import UUID, uuid4

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

from app import core, main, vnpay
from app.database import connect


TEST_SECRET = 'test-only-sandbox-key'
PUBLIC_APP = 'https://oelp.example.test'
TEST_MERCHANT = 'DEMO1234'


@pytest.fixture
def sandbox(monkeypatch):
    monkeypatch.setenv('VNPAY_SANDBOX_ENABLED', 'true')
    monkeypatch.setenv('VNPAY_TMN_CODE', TEST_MERCHANT)
    monkeypatch.setenv('VNPAY_HASH_SECRET', TEST_SECRET)
    monkeypatch.setenv('VNPAY_PUBLIC_APP_URL', PUBLIC_APP)
    monkeypatch.setenv('VNPAY_BANK_CODE', '')
    return vnpay.Sandbox.from_environment()


def callback(payment, **changes):
    params = {
        'vnp_TmnCode': TEST_MERCHANT, 'vnp_TxnRef': payment.hex,
        'vnp_Amount': '14900000', 'vnp_ResponseCode': '00',
        'vnp_TransactionStatus': '00', 'vnp_BankCode': 'NCB',
        **changes,
    }
    data = urlencode(sorted(params.items())).encode()
    return {**params, 'vnp_SecureHash': hmac.new(TEST_SECRET.encode(), data, 'sha512').hexdigest()}


def test_checkout_url_and_expiry(monkeypatch, sandbox):
    payment = uuid4()
    created_at = datetime(2026, 12, 14, 2, tzinfo=timezone.utc)
    row = {'id': payment, 'course_id': 2, 'amount': 149000, 'created_at': created_at,
           'provider': 'vnpay_sandbox', 'status': 'PENDING'}
    monkeypatch.setenv('VNPAY_BANK_CODE', 'VNPAYQR')
    url = urlsplit(vnpay.Sandbox.from_environment().checkout_url(row, '127.0.0.1'))
    params = {key: values[0] for key, values in parse_qs(url.query).items()}
    signature = params.pop('vnp_SecureHash')
    expected = hmac.new(TEST_SECRET.encode(), urlencode(sorted(params.items())).encode(), 'sha512').hexdigest()
    assert (url.scheme, url.netloc, url.path) == ('https', 'sandbox.vnpayment.vn', '/paymentv2/vpcpay.html')
    assert params['vnp_BankCode'] == 'VNPAYQR'
    assert params['vnp_Amount'] == '14900000'
    assert params['vnp_ReturnUrl'] == PUBLIC_APP + '/api/payments/vnpay/return'
    assert params['vnp_CreateDate'] == '20261214090000'
    assert params['vnp_ExpireDate'] == '20261214091500'
    assert signature == expected
    row['created_at'] = datetime.now(timezone.utc) - timedelta(minutes=16)
    assert main.checkout_response(row, None, sandbox) == {'transaction': row, 'checkout_expired': True}


def test_return_does_not_touch_database_and_ipn_rejects_forged_notifications(sandbox, monkeypatch):
    def unexpected_db():
        pytest.fail('The browser return or an unauthenticated callback reached PostgreSQL.')

    monkeypatch.setattr(main, 'connect', unexpected_db)
    client = TestClient(main.app)
    payment = uuid4()
    signed = callback(payment)
    response = client.get('/api/payments/vnpay/return', params=signed, follow_redirects=False)
    assert response.status_code == 303
    assert response.headers['location'] == f'{PUBLIC_APP}/#/payments?transaction={payment}'
    for query in (
        {**signed, 'vnp_Amount': '1'},
        callback(payment, vnp_TmnCode='OTHER123'),
        [*signed.items(), ('vnp_Amount', '14900000')],
    ):
        assert client.get('/api/payments/vnpay/ipn', params=query).json()['RspCode'] == '97'


@pytest.mark.skipif(not os.getenv('RUN_DB_TESTS'), reason='Requires an isolated PostgreSQL database.')
def test_signed_ipn_checks_order_and_retries_enrollment(monkeypatch, sandbox):
    learner = uuid4()
    actor = {'id': learner, 'role': 'learner'}
    monkeypatch.setitem(main.app.dependency_overrides, core.current_user, lambda: actor)
    monkeypatch.setenv('DEMO_MODE', 'true')
    client = TestClient(main.app)
    grants = []

    def call_course(path, _token, **kwargs):
        if path.endswith('/purchase'):
            return {'title': 'Demo course', 'price': 149000, 'currency': 'VND', 'is_free': False}
        assert path == '/internal/enrollments/confirm-payment'
        grants.append(kwargs['body'])
        if len(grants) == 1:
            raise HTTPException(503)

    monkeypatch.setattr(main, 'call_course', call_course)
    with connect() as db:
        db.execute('CREATE TEMP TABLE transactions (LIKE public.transactions INCLUDING ALL)')
        db.execute('CREATE TEMP TABLE payment_events (LIKE public.payment_events INCLUDING ALL)')
        monkeypatch.setattr(main, 'connect', lambda: nullcontext(db))

        def create(key):
            return client.post('/api/payments', json={'course_id': 2}, headers={'Idempotency-Key': str(key)})

        key = uuid4()
        created = create(key)
        assert created.status_code == 201
        order = created.json()
        assert order['payment_url'].startswith(vnpay.CHECKOUT_URL)
        payment = UUID(order['transaction']['id'])
        replayed = create(key)
        assert replayed.status_code == 200
        assert replayed.json() == {**order, 'replayed': True}
        failed_payment = UUID(create(uuid4()).json()['transaction']['id'])

        actor['role'] = 'admin'
        route = f'/api/payments/{payment}'
        simulated = client.post(route + '/simulate-result', json={'scenario': 'success'})
        assert simulated.status_code == 409
        assert simulated.json()['error']['code'] == 'gateway_payment'

        ipn = '/api/payments/vnpay/ipn'
        assert client.get(ipn, params=callback(payment, vnp_Amount='100')).json()['RspCode'] == '04'
        assert client.get(ipn, params=callback(uuid4())).json()['RspCode'] == '01'
        assert client.get(route).json()['transaction']['status'] == 'PENDING'

        failed = callback(failed_payment, vnp_ResponseCode='51', vnp_TransactionStatus='02')
        assert client.get(ipn, params=failed).json()['RspCode'] == '00'
        order = client.get(f'/api/payments/{failed_payment}').json()['transaction']
        assert order['status'] == 'FAILED' and not order['enrollment_confirmed']
        assert not grants

        signed = callback(payment)
        assert client.get(ipn, params=signed).json()['RspCode'] == '99'
        order = client.get(route).json()['transaction']
        assert order['status'] == 'SUCCESS' and not order['enrollment_confirmed']
        assert client.get(ipn, params=signed).json()['RspCode'] == '00'
        assert client.get(ipn, params=signed).json()['RspCode'] == '02'
        assert client.get(route).json()['transaction']['enrollment_confirmed'] is True
        assert [grant['payment_id'] for grant in grants] == [str(payment), str(payment)]
