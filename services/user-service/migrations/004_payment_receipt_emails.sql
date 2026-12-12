CREATE TABLE user_payment_receipt_emails (
    payment_id UUID PRIMARY KEY,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
