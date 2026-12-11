ALTER TABLE users
    ADD COLUMN email_verification_required BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN email_verified_at TIMESTAMPTZ;

ALTER TABLE user_action_tokens DROP CONSTRAINT user_action_tokens_purpose_check;
ALTER TABLE user_action_tokens ADD CONSTRAINT user_action_tokens_purpose_check
    CHECK (purpose IN ('email_change', 'password_reset', 'signup_email'));
