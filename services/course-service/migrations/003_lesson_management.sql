ALTER TABLE lessons ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE lessons ADD COLUMN edited_at TIMESTAMPTZ;
ALTER TABLE lessons DROP CONSTRAINT lessons_course_id_position_key;
CREATE UNIQUE INDEX active_lessons_course_position ON lessons(course_id, position) WHERE archived_at IS NULL;
