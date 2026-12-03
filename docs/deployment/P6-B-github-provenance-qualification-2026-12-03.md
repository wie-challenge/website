# P6-B actual GitHub provenance qualification — 2026-12-03

**Result: FAIL — actual GitHub provenance qualification was not completed.**

This result records the authenticated attempt after P6.1 installation and the
accepted AI-P2 evidence. It does not change those earlier results. Production
deployment remains unauthorized.

## Attempt and artifact

- Disposable guest: preserved Ubuntu 24.04.5 QEMU qualification guest, using
  restricted user networking and host-mediated HTTPS CONNECT proxy.
- D5 provenance verifier: unchanged guest verifier SHA-256
  `cb7b36580098a43b82092f941ed525faa61d33ea615bfa40521cecc239207cde`.
- Selected artifact: `production-release-2`, artifact ID `15754670358`, run
  `47144351505`, attempt 2.
- Source: `wie-challenge/website`, `main`, SHA
  `2593906e7a122e4b55ae67f4ebcb4c9b1c79c488`.
- Expected GitHub artifact ZIP digest:
  `sha256:52ab6c12d362b84735bf27ed77b313278e1cc9f05824726052c3cd17e454dcc0`.
- Previously observed artifact expiration: `2026-12-10T17:20:32Z`; it was
  within its validity window at the attempt time. The authenticated metadata
  preflight also checked the artifact ID, name, digest, source branch and SHA,
  and non-expired status before requesting the ZIP.

## Execution result

The credential file metadata check passed: numeric owner/group `0:0` and mode
`0600`. Its contents were not displayed, placed in arguments, or written to
the evidence. The authenticated artifact API returned a redirect to
`productionresultssa8.blob.core.windows.net:443`. The configured proxy allows
only `api.github.com`, `tuf-repo.github.com`,
`tuf-repo-cdn.sigstore.dev`, and `tmaproduction.blob.core.windows.net`, so the
redirect was rejected by the default-deny destination check. The host differs
from the allowed TUF blob hostname. No allowlist expansion or direct network
fallback was attempted.

The runner stopped before downloading any artifact bytes. Therefore the ZIP
digest was not independently computed; the inner release bundle was not
extracted; actual Sigstore/GitHub attestation verification did not run; and
D5 attested blue-green activation, replay verification, and release-pointer
updates were not attempted. Artifact metadata validation is not a substitute
for artifact binding or signature verification. This is a failed qualification
attempt, not a verifier PASS.

## Post-attempt state and cleanup

After the failed attempt, guest checks showed:

- Credential file absent (the runner's exit cleanup removed it).
- D5 pending transaction absent.
- Active route remained blue at
  `/etc/nasj/blue-green/routes/routes.blue.conf`.
- `/srv/nasj` and D5 current pointer remained on legacy release
  `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`; current digest remained
  `3c44e44339bd48e1224bc3e7caf7ca4f2ff176912c3fdec9d01895cae7aec684`.
- Blue API, web, singleton worker, and Nginx remained active; green API, web,
  and worker remained inactive.
- Public HTTPS readiness returned HTTP 200.

The disposable guest was powered off, QEMU (including its temporary
`guestfwd` proxy) was stopped, the temporary SSH known-hosts file was removed,
and the qualification lock was released. The proxy source and sanitized
evidence were retained locally for audit; no proxy process remains. The
preserved earlier P6.1 and 103-file P6.2 evidence were not altered.

## Evidence and next action

Sanitized output, runner source, proxy policy, and cleanup record are retained
under the local qualification evidence directory
`.qualification.Do1qD0/p6.2-lifecycle-20261203/evidence/P6.2-continuation-20261203C/`.
The output records only the blocked destination hostname, stage results, and
post-attempt service state; it contains no token or signed redirect URL.

To resume P6-B, an operator must explicitly authorize the additional exact
CONNECT destination `productionresultssa8.blob.core.windows.net:443` for this
isolated qualification, or provide an artifact delivery path that stays
within the existing allowlist. The proxy policy must remain default-deny and
must not allow broad Azure blob domains. After authorization, recheck artifact
expiry and rerun the full actual verification. No credential is currently
installed in the powered-off guest.
