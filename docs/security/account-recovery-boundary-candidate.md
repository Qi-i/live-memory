# Account recovery security candidate (not released)
Base: actual deployed Live Memory c45b2b458e36cb70d7026d3463d17655afb08690. Separate candidate only. No live migrations, account changes, session revocations, token issuance or real recovery attempts performed.

## Changes
- 029 replaces the obsolete recovery routines with inert invoker boolean stubs and removes the execute privileges from ordinary roles and service_role. Legacy callers never receive identity-dependent responses and cannot change credentials. Existing passwords, sessions, account identity, normal sign-in and GitHub sign-in are unchanged. Preserve existing recovery metadata as contact info.
- Client's legacy recovery helper immediately returns the same unavailable error without a request; visible login page explicitly says self-service recovery is unavailable. Current standard password and GitHub account-login paths retain their behavior. No unsupported alternative recovery channel is advertised.
- Historical migration 007 preserved for audit; new account deployment must apply through 029 (not stop at 007). Current setup/support documentation and historical design record are annotated.

## Verification
In an isolated candidate copy use pinned @electric-sql/pglite@0.6.4 only for synthetic verification. Run `node --test tests/account-recovery-boundary.test.mjs`. The fixture checks actual PostgreSQL-compatible privilege revocation, invoker stubs, identical response regardless of synthetic arguments, repeat migration, account/session row invariants, and static client contract. It is not a production auth-provider or device test.
Before release additionally run ordinary build, current stored-session/login and multi-user isolation tests, verify the live role ACL/function definitions by catalog only, and verify ordinary recovery UI consistency. Do not probe real recovery credentials.

## Release block and rollback
No evidence of verified recipient-mailbox control delivery/ownership exists. Current username login uses an internal identity; contact email alone cannot serve as recovery verification. Independent recovery and independently authenticated owner step-up are separate unfinished work, required before enabling the personal-device binding system.

Obtain explicit owner approval for disabling obsolete recovery (a security-related functional change). Preflight nonsecret migration/function dependency inventory; keep ordinary password/GitHub login untouched. Apply 029 transaction once during staged release, confirm both stubs and ACLs, then release matching Web copy. If Web artifact fails, rollback UI/application bundle only after verifying the old helper cannot access retired functions. Never roll back migration by restoring insecure account recovery. Replacement requires independently verified control of recovery channel, short-lived single-use approval, bounded attempts, no identity disclosure, scoped old-session revocation and synthetic end-to-end acceptance. Existing account sessions should not be globally revoked by this repair.
