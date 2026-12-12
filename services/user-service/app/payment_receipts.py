"""Send a payment confirmation to the buyer's email stored by User Service."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import Field

from . import feature_core as features, user_mail
from .core import InputModel, Name, enabled, fail, service_guard
from .database import connect


router = APIRouter()


class PaymentReceipt(InputModel):
    payment_id: UUID
    user_id: UUID
    course_title: Name
    amount: int = Field(gt=0, le=9_223_372_036_854_775_807)
    currency: Literal['VND']
    provider: Literal['demo', 'vnpay_sandbox']


@router.post('/internal/users/payment-receipts', status_code=204,
             dependencies=[Depends(service_guard('PAYMENT_SERVICE_TOKEN'))])
def payment_receipt(body: PaymentReceipt):
    if not enabled('PAYMENT_RECEIPT_EMAIL_ENABLED') or not user_mail.configured():
        fail(503, 'receipt_email_unavailable', 'Email xác nhận thanh toán chưa sẵn sàng.')
    with connect() as db:
        buyer = db.execute('SELECT email FROM users WHERE id=%s AND role=%s',
                           (body.user_id, 'learner')).fetchone()
        if buyer is None:
            return Response(status_code=204)
        # Reserve this payment ID until SMTP accepts the email. A failure rolls
        # back the marker so the payment worker can retry the same receipt.
        first_delivery = db.execute('''
            INSERT INTO user_payment_receipt_emails(payment_id) VALUES (%s)
            ON CONFLICT DO NOTHING RETURNING payment_id
        ''', (body.payment_id,)).fetchone()
        if first_delivery:
            send_receipt(buyer['email'], body)
    return Response(status_code=204)


def send_receipt(recipient, payment):
    base_url = features.setting('public_app_url', 'http://localhost:8080').rstrip('/')
    method = 'VNPAY Sandbox' if payment.provider == 'vnpay_sandbox' else 'Thanh toán mô phỏng'
    amount = f'{payment.amount:,}'.replace(',', '.')
    text = (
        'OELP đã ghi nhận giao dịch thanh toán thành công.\n\n'
        f'Khóa học: {payment.course_title}\n'
        f'Số tiền giao dịch: {amount} {payment.currency}\n'
        f'Phương thức: {method}\n'
        f'Mã giao dịch: {payment.payment_id}\n\n'
        f'Xem chi tiết: {base_url}/#/payments?transaction={payment.payment_id}\n'
    )
    if not user_mail.send(recipient, 'OELP: Xác nhận thanh toán thành công', text):
        fail(503, 'receipt_email_unavailable', 'Email xác nhận thanh toán chưa gửi được.')
