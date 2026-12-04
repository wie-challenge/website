# NASJ acceptance matrix methodology

Recorded on 2026-12-01 before the affected acceptance trials.

- Use the original 300-second measurement window. Three independent release-bound
  backups on the isolated Neon endpoint completed in 134.628, 118.105, and
  137.953 seconds. This leaves 162.047 seconds before the original window ends,
  or at least 152.047 seconds with backup startup scheduled ten seconds into the
  workload. The condition for adopting 600 seconds does not apply.
- Keep 36 scheduled user requests per second, the six fixed actors and route mix,
  the existing warmup and deadlines, and 0.5 assistant streams per second in the
  assistant scenarios. Restore the approved fixed PG16 fixture before each trial.
- Keep five repetitions in each of the four scenarios. Match by replicate and
  assistant load. Reuse the five steady website and four steady assistant
  controls retained at 300 seconds. Their fixture, website and assistant inputs,
  workload and comparison metric match. The only new workload code handles
  operation accounting and input preparation. Retain the successful 600-second
  matched pair as independent evidence.
- Derive the window from the workload driver's measured start. Require the
  backup and deployment lifecycle to complete within it. Capture backup completion
  concurrently with the workload and match each new archive, backup ID, release,
  evidence and database receipt. Every deployment uses a newly built identity and
  an exact-pair allowlist entry from separately checked synthetic provenance.
- Use scheduled-arrival-to-completion website p95 across the entire interval.
  Require each deployment's p95 to be at most 110% of its matched control p95.
  Preserve zero unexpected errors, drops, cancellations, failed readiness and
  PostgreSQL probes, and all expected assistant completions. Record aligned
  five-second cutover observations for diagnosis.
- Retain every failed and successful trial, independent PG16 recovery evidence
  and exact-revision hosted CI. Launch trials only after the independent recovery
  check passes. A failed acceptance gate stops the campaign for diagnosis.
