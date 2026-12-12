"""Hosted VNPAY Sandbox checkout and signed callback protocol."""
from dataclasses import dataclass, field
from datetime import timedelta, timezone
import hmac
from ipaddress import ip_address
import os
import re
from urllib.parse import urlencode, urlsplit
from uuid import UUID


CHECKOUT_URL = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
VIETNAM_TIMEZONE = timezone(timedelta(hours=7))
CHECKOUT_DURATION = timedelta(minutes=15)
SIGNATURE_FIELDS = {'vnp_SecureHash', 'vnp_SecureHashType'}


class CallbackError(ValueError):
    pass


def encoded_params(params):
    return urlencode(sorted(params.items())).replace('~', '%7E')


def signature(params, secret):
    return hmac.digest(secret.encode(), encoded_params(params).encode(), 'sha512').hex()


def client_ip(request):
    # Nginx overwrites X-Real-IP before forwarding to payment-service.
    address = request.headers.get('x-real-ip') or (request.client.host if request.client else '')
    try:
        return str(ip_address(address))
    except ValueError:
        return '127.0.0.1'


def expires_at(row):
    return row['created_at'] + CHECKOUT_DURATION


@dataclass(frozen=True)
class Sandbox:
    merchant: str
    secret: str = field(repr=False)
    app_url: str
    bank_code: str

    @classmethod
    def from_environment(cls):
        merchant = os.getenv('VNPAY_TMN_CODE', '').strip()
        secret = os.getenv('VNPAY_HASH_SECRET', '').strip()
        app_url = os.getenv('VNPAY_PUBLIC_APP_URL', '').strip().rstrip('/')
        bank_code = os.getenv('VNPAY_BANK_CODE', '').strip()
        origin = urlsplit(app_url)
        if (not re.fullmatch(r'[A-Za-z0-9]{8}', merchant) or not secret
            or secret.startswith('CHANGE_ME') or origin.scheme != 'https'
            or not origin.hostname or origin.username or origin.password
            or origin.path or origin.query or origin.fragment
            or bank_code not in ('', 'VNPAYQR')):
            raise ValueError('Invalid VNPAY Sandbox configuration.')
        return cls(merchant, secret, app_url, bank_code)

    def checkout_url(self, row, address):
        params = {
            'vnp_Version': '2.1.0',
            'vnp_Command': 'pay',
            'vnp_TmnCode': self.merchant,
            'vnp_Amount': str(row['amount'] * 100),
            'vnp_CurrCode': 'VND',
            'vnp_TxnRef': row['id'].hex,
            'vnp_OrderInfo': f"Thanh toan khoa hoc {row['course_id']}",
            'vnp_OrderType': 'other',
            'vnp_Locale': 'vn',
            'vnp_ReturnUrl': self.app_url + '/api/payments/vnpay/return',
            'vnp_IpAddr': address,
            'vnp_CreateDate': row['created_at'].astimezone(VIETNAM_TIMEZONE).strftime('%Y%m%d%H%M%S'),
            'vnp_ExpireDate': expires_at(row).astimezone(VIETNAM_TIMEZONE).strftime('%Y%m%d%H%M%S'),
        }
        if self.bank_code:
            params['vnp_BankCode'] = self.bank_code
        return CHECKOUT_URL + '?' + encoded_params(params) + '&vnp_SecureHash=' + signature(params, self.secret)

    def verify_callback(self, query):
        params = {}
        for key, value in query.multi_items():
            if not key.startswith('vnp_'):
                continue
            if key in params:
                raise CallbackError('Duplicate callback parameter.')
            params[key] = value
        supplied = params.get('vnp_SecureHash', '')
        signed = {key: value for key, value in params.items() if key not in SIGNATURE_FIELDS}
        if (not re.fullmatch(r'[0-9a-fA-F]{128}', supplied)
            or not hmac.compare_digest(supplied.lower(), signature(signed, self.secret))
            or signed.get('vnp_TmnCode') != self.merchant):
            raise CallbackError('Invalid callback signature or merchant.')
        return signed


def payment_id(params):
    reference = params.get('vnp_TxnRef', '')
    if not re.fullmatch(r'[0-9a-f]{32}', reference):
        raise CallbackError('Invalid order reference.')
    return UUID(hex=reference)


def callback_amount(params):
    amount = params.get('vnp_Amount', '')
    if not re.fullmatch(r'[0-9]{1,12}', amount):
        raise CallbackError('Invalid callback amount.')
    return int(amount)


def payment_result(params):
    response = params.get('vnp_ResponseCode', '')
    status = params.get('vnp_TransactionStatus', '')
    if not re.fullmatch(r'[0-9]{2}', response) or not re.fullmatch(r'[0-9]{2}', status):
        raise CallbackError('Invalid callback status.')
    if response == status == '00':
        return 'SUCCESS'
    if response == '00' and status == '01':
        raise CallbackError('The gateway has not completed this payment.')
    return 'FAILED'
