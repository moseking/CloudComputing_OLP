ALTER TABLE courses ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE courses ADD COLUMN edited_at TIMESTAMPTZ;

CREATE TABLE course_previous_prices (
    course_id INTEGER NOT NULL REFERENCES courses(id),
    price BIGINT NOT NULL CHECK (price > 0),
    PRIMARY KEY (course_id, price)
);
