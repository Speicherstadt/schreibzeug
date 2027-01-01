# Security

## Reporting a vulnerability

How to report a problem depends on how severe it is. Please never open a public issue.

- **Report severe problems privately:**
  [Security → Report a vulnerability](https://github.com/Speicherstadt/schreibzeug/security/advisories/new).
  Severe means: the problem is exploitable without signing in; exposes, changes or deletes other
  people's data; exposes secrets or grants permissions you don't have; runs an attacker's code
  (including in someone else's browser); or redirects money. A finished fix with a test helps most,
  for example as a patch in the report.
- **For everything else, please send the fix:** an ordinary pull request with a test and the fix.
  Title and description state the new behaviour, not how the attack works.
- **Not sure, or can't fix it yourself?** Report it privately and we'll work out how to proceed.

In a private report, say what an attacker can do, what they need for it (an account, a share, a link, a file they made),
and how to reproduce it, ideally with the smallest request or file that shows it. The answer comes in the advisory.

## Supported versions

Only the latest release gets security fixes: the newest image `tristanteu/schreibzeug:latest`
(also `ghcr.io/speicherstadt/schreibzeug`) and the desktop app of the newest
[release](https://github.com/Speicherstadt/schreibzeug/releases). Update to it before reporting
([updates](https://schreibzeug.app/installation.html#updates)).
