-- Run manually as the PostgreSQL administrator, connected to the postgres DB.
-- Keep the application services stopped. Init scripts only run on empty volumes.
DO $upgrade$
DECLARE
    db_pair record;
    old_exists boolean;
    new_exists boolean;
BEGIN
    PERFORM pg_advisory_xact_lock(218723, 2);

    FOR db_pair IN
        SELECT names.old_name, names.new_name
        FROM (VALUES
            ('users_db', 'user_db'),
            ('courses_db', 'course_db'),
            ('quizzes_db', 'quiz_db'),
            ('payments_db', 'payment_db')
        ) AS names(old_name, new_name)
    LOOP
        SELECT EXISTS (SELECT FROM pg_database WHERE datname = db_pair.old_name),
               EXISTS (SELECT FROM pg_database WHERE datname = db_pair.new_name)
        INTO old_exists, new_exists;

        IF old_exists AND new_exists THEN
            RAISE EXCEPTION 'Both % and % exist. Determine which data to keep before retrying.',
                db_pair.old_name, db_pair.new_name;
        ELSIF NOT old_exists AND NOT new_exists THEN
            RAISE EXCEPTION 'Neither % nor % exists. Check the target volume before retrying.',
                db_pair.old_name, db_pair.new_name;
        ELSIF old_exists THEN
            EXECUTE format('ALTER DATABASE %I RENAME TO %I', db_pair.old_name, db_pair.new_name);
            RAISE NOTICE 'Renamed % to %', db_pair.old_name, db_pair.new_name;
        END IF;
    END LOOP;
END;
$upgrade$;
