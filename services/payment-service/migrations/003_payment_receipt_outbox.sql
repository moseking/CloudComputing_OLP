CREATE TABLE payment_receipt_outbox (
    payment_id UUID PRIMARY KEY REFERENCES transactions(id),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX payment_receipt_outbox_ready_idx
    ON payment_receipt_outbox (next_attempt_at, payment_id)
    WHERE completed_at IS NULL;
