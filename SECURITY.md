# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Email **yezawt82@gmail.com** with:

- the page, endpoint or app screen affected;
- steps to reproduce, and what you expected instead;
- anything that shows the impact (a screenshot, a request, a record).

I aim to reply within a week.

## Scope

- the web dashboard (`web/`) and its API routes;
- the Expo app (`mobile/`) and its SQLite/upload queue;
- the Supabase schema, row-level security policies and Edge Functions (`supabase/`).

## Please do not

- test against real personal data — the public site runs on seeded demo data only;
- run automated scanners or load tests that could disrupt the shared Supabase project;
- publish details of an unresolved issue before it has been answered.
