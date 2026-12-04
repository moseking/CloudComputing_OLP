-- OFFLINE rollback only. Back up new User feature data first; stop the new app.
-- Never run this against the current demo automatically.
DROP TABLE user_subscriptions, user_rate_limits, user_avatars, user_notifications,
 user_action_tokens, user_refresh_tokens, user_auth_sessions, user_activity_daily,
 user_learning_sessions, user_recent_lessons, user_public_preferences;
DELETE FROM schema_migrations WHERE version='002_user_features.sql';
