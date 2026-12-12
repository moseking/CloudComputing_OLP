import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkoutAttemptSlot, isPaymentId, paymentDetailsPath, sandboxCheckoutUrl } from './checkout.js';

test('checkout keeps the signed Sandbox query when accepting the payment URL', () => {
  for (const host of ['sandbox.vnpaytest.vn', 'sandbox.vnpayment.vn']) {
    const url = `https://${host}/paymentv2/vpcpay.html?vnp_TxnRef=abc&vnp_OrderInfo=A%2BB&vnp_SecureHash=example`;
    assert.equal(sandboxCheckoutUrl(url), url);
  }
  for (const other of [
    'http://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    'http://sandbox.vnpaytest.vn/paymentv2/vpcpay.html',
    'https://sandbox.vnpaytest.vn.example.com/paymentv2/vpcpay.html',
    'https://sandbox.vnpayment.vn.example.com/paymentv2/vpcpay.html',
    'https://sandbox.vnpayment.vn@example.com/paymentv2/vpcpay.html',
    'https://example.com@sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    'https://sandbox.vnpayment.vn:8443/paymentv2/vpcpay.html',
    'https://sandbox.vnpayment.vn/other',
    'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html#other',
    'https://pay.vnpay.vn/paymentv2/vpcpay.html',
    '//sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    'javascript:alert(1)',
    null,
  ]) assert.equal(sandboxCheckoutUrl(other), null, String(other));
});

test('the result route accepts a transaction UUID and ignores provider status parameters', () => {
  const id = 'd3a76aac-76c7-454a-97df-87d75b7e0326';
  assert.equal(isPaymentId(id), true);
  assert.equal(isPaymentId(id + '&vnp_ResponseCode=00'), false);
  assert.equal(isPaymentId('../my-transactions'), false);
  assert.equal(paymentDetailsPath(id), '/payments?transaction=' + id);
  assert.notEqual(checkoutAttemptSlot('learner-a', 2), checkoutAttemptSlot('learner-b', 2));
  assert.notEqual(checkoutAttemptSlot('learner-a', 2), checkoutAttemptSlot('learner-a', 3));
});
