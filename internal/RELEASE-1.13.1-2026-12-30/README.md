# Release 1.13.1 — production release + maintenance evidence (2026-12-30)

**Status: 1.13.1 deployed and verified; production host is intentionally offline after the RAM diagnostic failed.** Do not restart the stack until the RAM decision is made. `.deployed-sha` remains `119c667ffbb97fe1fdde3d33027455da9ec7e20f`; tag `v1.13.1` = production merge `119c667`; branch `develop` = `711fd18` after merge-back #362 (release-record docs PR follows).

## Release path

- Dependabot: PR #357 merged `641a936` (discord.js 14.29.0), PR #358 merged `97f4947` (oxlint 1.99.0).
- Incident fix PR #359 merged `5d0a6dc` after three Codex audits: initial `adjust/high` (7 findings), re-audit `adjust/high` (6), final **`accept/high`** (2 evidence-only findings; CI pending verified separately).
- Bump PR #360 merged `71930fd` (`1.13.1`, CHANGELOG section `[1.13.1] - 2026-12-30`).
- Release PR #361 merged `119c667` into production; CI green.
- Deploy on `dee` 06:43:50Z via `dee-idleclans-deploy.service`: pre-deploy backup 184M, image `sha-119c667f`, 4/4 healthy, schema 022, snapshot 06:43:44Z, 10 commands, no recent error/fatal logs.
- Tag `v1.13.1` pushed once at `119c667`; `version guard`, `release notify`, gitleaks and tests workflows green.
- Merge-back PR #362 merged `711fd18`; this docs PR records the release and incident.

## Maintenance and findings

- Restore drills: both preserved dumps passed; counts in `restore-drills-20261230.txt`.
- Host units: canonical `deploy/*.service` and `deploy/*.timer` installed with `User=dee`; helper installed at `/usr/local/bin/dee-idleclans-stack-image.sh`; new `dee-idleclans-backup-alert.service` installed, old `dee-backup-alert.service` and drop-in removed; daemon-reload and `systemd-analyze verify` clean; backup service manual run succeeded (184M, healthcheck pinged); stack helper idempotent start test passed.
- **RAM diagnostic failed**: `memtester 6G 1` started 07:06:24Z, reported repeated `FAILURE` at offsets `0x7cdd06c8` and `0x7cdd3190` in the first loop; independent SSH monitor stopped it at 07:07:12Z. The stack service and backup/watchdog timers are now disabled and stopped, so an unexpected reboot cannot resume production writes on faulty RAM. Evidence in `memtester-6g-one-pass.log`, `memtest-monitor-20261230.log`, host `/var/lib/dee-incident/20261230-ram/`. Two Codex consults (`codex-ram-failure-decision-advice.json`, `codex-ram-failure-host-state-advice.json`): keep offline, disable stack/timers, no safe remote mitigation, physical DIMM/slot isolation and repeated error-free tests before restoration; memtester failure implicates the memory subsystem but does not prove a particular DIMM or the earlier gzip cause.
- sda: copies were attempted and their gzip verification was inconsistent; source archives 6/8 gzip-clean after cache drop, 2 fail; SMART short passed, 8 pending sectors, long test restarted ~07:10Z with ETA 08:47:23Z. See `sda-and-arm-status-20261230.txt`. Copies are not trustworthy until RAM is addressed.

## Local gates

- Disposable Postgres 16 + Redis 7 at 127.0.0.1:55433/56380: **70/70 files, 1213/1213 tests**; typecheck, typecheck:scripts, lint, format:check, build, scan-secrets, git diff --check.
- Script tests: `backup-db.test.sh` 19 cases, `deploy.failure.test.sh` 16 cases, `watchdog.test.sh` 10, `metrics-report.test.sh` 13, `dev-stack.test.sh` 6; shellcheck stable on all `scripts/*.sh`.
- Codex verdict files copied next to this README.

## Remaining owner decision

A physical RAM replacement/service visit is required; no remote remediation was applied. Production stack service and backup/watchdog timers are currently disabled and stopped. After owner-approved physical remediation and validation (reseat/swap/test each DIMM, repeated error-free memtester, DB/backup validation), re-enable explicitly: `systemctl enable --now dee-idleclans-stack.service`, verify 4/4 healthy and image `sha-119c667f`, then `systemctl enable --now dee-idleclans-backup.timer dee-idleclans-watchdog.timer` and run the backup once; post the channel recovery update. Keep the public maintenance notice active until then.
