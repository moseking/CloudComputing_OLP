ALTER TABLE transactions
    ADD COLUMN provider VARCHAR(20) NOT NULL DEFAULT 'demo'
        CHECK (provider IN ('demo', 'vnpay_sandbox'));
