ALTER TABLE quizzes ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE quizzes ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE questions ADD COLUMN retired_at TIMESTAMPTZ;
ALTER TABLE questions DROP CONSTRAINT questions_quiz_id_position_key;
CREATE UNIQUE INDEX active_questions_quiz_position ON questions(quiz_id, position) WHERE retired_at IS NULL;
