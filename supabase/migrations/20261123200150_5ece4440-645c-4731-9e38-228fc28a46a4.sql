DO $migration$
DECLARE
  target record;
  job_row record;
  changed_command text;
  header_pattern constant text := $pattern$'Authorization'\s*,\s*'Bearer [^']+'$pattern$;
  replacement constant text := $replacement$'apikey', public.get_service_role_key()$replacement$;
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE (jobid, jobname) IN (
    (69, 'dao-hat-eligibility-daily'),
    (70, 'dao-proposal-tally-10min'),
    (71, 'dao-timelock-sweep-15min'),
    (72, 'mint-liability-receipt')
  )) <> 4 THEN
    RAISE EXCEPTION 'Scheduler repair aborted: expected four matching job IDs and names';
  END IF;

  FOR target IN SELECT * FROM (VALUES
    (69::bigint, 'dao-hat-eligibility-daily'::text),
    (70::bigint, 'dao-proposal-tally-10min'::text),
    (71::bigint, 'dao-timelock-sweep-15min'::text),
    (72::bigint, 'mint-liability-receipt'::text)
  ) AS targets(job_id, job_name)
  LOOP
    SELECT jobid, jobname, command, schedule, active INTO STRICT job_row
      FROM cron.job WHERE jobid = target.job_id AND jobname = target.job_name;

    IF job_row.command ~ header_pattern THEN
      changed_command := regexp_replace(job_row.command, header_pattern, replacement, 'g');
      IF changed_command = job_row.command OR changed_command ~ header_pattern
         OR position(replacement IN changed_command) = 0 THEN
        RAISE EXCEPTION 'Scheduler repair aborted: header replacement failed for job %', target.job_id;
      END IF;
      PERFORM cron.alter_job(job_id := target.job_id, command := changed_command);
    ELSIF position(replacement IN job_row.command) > 0
          AND position('Authorization' IN job_row.command) = 0 THEN
      changed_command := job_row.command;
    ELSE
      RAISE EXCEPTION 'Scheduler repair aborted: unexpected header for job %', target.job_id;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM cron.job
      WHERE jobid = target.job_id AND jobname = target.job_name
        AND command = changed_command
        AND schedule = job_row.schedule AND active = job_row.active
        AND position(replacement IN command) > 0
        AND position('Authorization' IN command) = 0
    ) THEN
      RAISE EXCEPTION 'Scheduler repair verification failed for job %', target.job_id;
    END IF;
  END LOOP;
END
$migration$;