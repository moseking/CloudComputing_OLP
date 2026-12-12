const sandboxOrigins = new Set(['https://sandbox.vnpaytest.vn', 'https://sandbox.vnpayment.vn']);
const sandboxCheckoutPath = '/paymentv2/vpcpay.html';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isPaymentId(value) {
  return typeof value === 'string' && uuid.test(value);
}

export function sandboxCheckoutUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (!sandboxOrigins.has(url.origin) || url.pathname !== sandboxCheckoutPath
      || url.username || url.password || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function paymentDetailsPath(id) {
  return '/payments?' + new URLSearchParams({ transaction: id });
}

export function checkoutAttemptSlot(userId, courseId) {
  return `oelp.checkout.${userId}.${courseId}`;
}
