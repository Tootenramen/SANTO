# Nightly verification — 2026-09-12_1544

## VERDICT: RED — 2 failed, 12 passed

### Passed
- build (up to date), 0 errors
- api SELFTEST PASS | 4 checks | 0 fail
- billing SELFTEST PASS | 52 checks | 12 plans | 6 tiers
- billing test wrote the database 0 times
- auth SELFTEST PASS | 21 checks | 10 flows | 4 roles
- auth test wrote the database 0 times
- auth.log: errors=0 warnings=0 fatal=0
- billing.log: errors=0 warnings=0 fatal=0
- api.log: errors=0 warnings=0 fatal=0
- SUITES GREEN - 6 / 6 suites
- 6 stills captured
- working tree clean at 37b71e09 ignore build output

### FAILED
- **worker SELFTEST did not pass - see worker.log**
- **worker.log: errors=0 warnings=0 fatal=2**


Evidence: `<EVIDENCE_DIR>\nightly\2026-09-12_1544`
