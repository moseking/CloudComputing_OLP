-- Additive User-owned features. No Course/Quiz/Payment database references.
CREATE TABLE user_recent_lessons (
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 lesson_id BIGINT NOT NULL CHECK (lesson_id > 0), course_id BIGINT CHECK (course_id > 0),
 lesson_title VARCHAR(200) NOT NULL, course_title VARCHAR(200),
 accessed_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY(user_id,lesson_id)
);
CREATE INDEX user_recent_order ON user_recent_lessons(user_id,accessed_at DESC,lesson_id);
CREATE TABLE user_learning_sessions (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 lesson_id BIGINT CHECK (lesson_id > 0), started_at TIMESTAMPTZ NOT NULL,
 last_heartbeat_at TIMESTAMPTZ NOT NULL, ended_at TIMESTAMPTZ,
 active_seconds INTEGER NOT NULL DEFAULT 0 CHECK (active_seconds >= 0 AND active_seconds <= 28800),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_one_active_learning_session ON user_learning_sessions(user_id) WHERE ended_at IS NULL;
CREATE INDEX user_learning_owner ON user_learning_sessions(user_id,started_at DESC);
CREATE TABLE user_activity_daily (
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, activity_date DATE NOT NULL,
 active_seconds INTEGER NOT NULL DEFAULT 0 CHECK (active_seconds BETWEEN 0 AND 86400),
 PRIMARY KEY(user_id,activity_date)
);
CREATE INDEX user_activity_date ON user_activity_daily(activity_date,user_id);
CREATE TABLE user_public_preferences (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 leaderboard_visible BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE user_auth_sessions (
 id UUID PRIMARY KEY, family_id UUID NOT NULL UNIQUE, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 csrf_hash CHAR(64) NOT NULL, user_agent VARCHAR(200) NOT NULL DEFAULT '',
 created_at TIMESTAMPTZ NOT NULL, last_used_at TIMESTAMPTZ NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ
);
CREATE INDEX user_auth_owner ON user_auth_sessions(user_id,created_at DESC);
CREATE TABLE user_refresh_tokens (
 token_hash CHAR(64) PRIMARY KEY, session_id UUID NOT NULL REFERENCES user_auth_sessions(id) ON DELETE CASCADE,
 created_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
 used_at TIMESTAMPTZ, revoked_at TIMESTAMPTZ
);
CREATE INDEX user_refresh_session ON user_refresh_tokens(session_id);
CREATE TABLE user_action_tokens (
 token_hash CHAR(64) PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 purpose VARCHAR(20) NOT NULL CHECK (purpose IN ('email_change','password_reset')),
 new_email VARCHAR(254), created_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ
);
CREATE INDEX user_action_owner ON user_action_tokens(user_id,purpose,created_at DESC);
CREATE TABLE user_notifications (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 title VARCHAR(150) NOT NULL, message VARCHAR(1000) NOT NULL,
 notification_type VARCHAR(50) NOT NULL, is_read BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL, read_at TIMESTAMPTZ
);
CREATE INDEX user_notifications_order ON user_notifications(user_id,created_at DESC,id);
CREATE INDEX user_notifications_unread ON user_notifications(user_id) WHERE NOT is_read;
CREATE TABLE user_avatars (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, id UUID NOT NULL UNIQUE,
 content BYTEA NOT NULL CHECK (octet_length(content) <= 2097152),
 content_type VARCHAR(20) NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
 updated_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE user_rate_limits (
 bucket_key CHAR(64) PRIMARY KEY, bucket_started TIMESTAMPTZ NOT NULL, count INTEGER NOT NULL
);
CREATE TABLE user_subscriptions (
 user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 plan VARCHAR(20) NOT NULL DEFAULT 'FREE' CHECK (plan IN ('FREE','PLUS')),
 status VARCHAR(20) NOT NULL DEFAULT 'NOT_SUBSCRIBED' CHECK (status IN ('NOT_SUBSCRIBED','ACTIVE','EXPIRED','CANCELED')),
 started_at TIMESTAMPTZ, expires_at TIMESTAMPTZ, renews BOOLEAN NOT NULL DEFAULT false
);
