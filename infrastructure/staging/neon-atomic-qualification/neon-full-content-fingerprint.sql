SET TIME ZONE 'UTC';
SET datestyle TO 'ISO, YMD';
SET intervalstyle TO 'postgres';
SET extra_float_digits TO 3;
SET bytea_output TO 'hex';
CREATE TEMP TABLE nasj_content_hashes (name text, signature text);
DO $$
DECLARE item record;
BEGIN
    FOR item IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' LOOP
        EXECUTE format(
            'INSERT INTO nasj_content_hashes
             SELECT %L, count(*)::text || '':'' ||
                    md5(coalesce(string_agg(digest, '','' ORDER BY digest COLLATE "C"), ''''))
             FROM (SELECT md5(row_to_json(row_value)::text) AS digest FROM %I.%I row_value) AS hashes',
            item.schemaname || '.' || item.tablename, item.schemaname, item.tablename
        );
    END LOOP;
END $$;
SELECT 'NASJ_CONTENT:' || count(*)::text || ':' ||
        md5(string_agg(name || ':' || signature, ',' ORDER BY name COLLATE "C")) FROM nasj_content_hashes;
