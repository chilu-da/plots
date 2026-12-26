# chilu.dev D1 release runbook (Plot)

This is a fail-closed migration. Keep the old Worker, URL, and database unchanged.

1. In the **destination account**, independently confirm active chilu.dev zone ownership, intended D1 resource ID and exact name, intended Worker identity and all routes, bindings and subdomain settings. Only then populate repository Actions variables (not secrets):

- `CHILU_VERIFIED_ACCOUNT_ID`
- `CHILU_VERIFIED_STORAGE_ID`
- `CHILU_VERIFIED_STORAGE_NAME`
- `CHILU_VERIFIED_WORKER_ID`: immutable ID of the intended existing Worker; exact literal `NEW` only if the intended Worker name and hostname were independently verified vacant.
- `CHILU_VERIFIED_WORKSPACE_ID`: intended Plot workspace ID, verified against the destination and the owner's intended data.

The protected token `CHILU_DEPLOY_TOKEN` must be new-account scoped (Workers Script access, Workers Routes access to the intended zone, Zone Read, DNS Read, D1 Write). Configure it through an approved secure credential setting. Never put it in Git, dispatch inputs, or logs. Broad account credentials are unnecessary. Review any remaining scope error rather than reusing the legacy token.

2. Dispatch **Deploy to chilu.dev**, operation **preflight** (default), on main. This runs a read-only API preflight plus Wrangler local dry run. It stops if any paginated result cannot prove completeness, the DNS/route/Worker identity or D1 binding is ambiguous, an existing alternate alias/subdomain/dependency may be changed, or the repository's independently-verified values are absent. It does not automatically resolve conflicts or delete routes. If current API fields are missing, review manually before changing automation.
3. Review the expected schema and the exact intended D1 contents. Dispatch **migrate** against the independently confirmed destination D1 only. The workflow validates again immediately before mutation and records a Time Travel recovery bookmark before schema application, then bootstraps only the pinned workspace via INSERT OR IGNORE. No Worker publish is performed. Do not restore a database automatically.
4. Dispatch **publish** against the same values. The workflow refuses pending or unknown migration names and verifies destination ownership again immediately before deploy. It publishes without a D1 mutation. Smoke checks compare the home title, JS module and favicon bytes with the local build. The auth status and anonymous API rejection are checked automatically, but the owner must separately configure/verify the intended Cloudflare Access/OAuth/Firebase domain, log in as the owner on the new origin, confirm the expected owner session/workspace (/api/session), and confirm known existing data with read-only app operations (/api/changes). Configure secrets in the new environment; `--keep-vars` on the destination cannot transfer them from the legacy account. Until this manual check succeeds, the release is **not complete**.
5. Update links only after all acceptance checks for the app pass. After a NEW Worker has been created, any later execution must re-pin its new immutable ID. For any existing DNS or alias conflict, coordinate manual, non-destructive review rather than relaxing the checks.

Regression tests: `node --test tests/chilu-deploy-workflow.test.mjs` executes the workflow's real preflight and public smoke scripts against a synthetic API. No Cloudflare network calls and no real secrets are used.

Reference: [Cloudflare Worker Domains](https://developers.cloudflare.com/api/workers/domains/methods/list/), [Workers list](https://developers.cloudflare.com/api/workers/methods/list/), [DNS records list](https://developers.cloudflare.com/api/dns/records/methods/list/), [Worker routes](https://developers.cloudflare.com/api/workers/routes/methods/list/), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/).
