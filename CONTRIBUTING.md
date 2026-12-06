# Contributing to deepdive

Thank you for helping. deepdive is open source (AGPL-3.0) and is owned and maintained by Oceans.ai Pte Ltd.

**For now we do not accept code contributions**, not even small fixes. We do welcome everything below, and we read
every issue: a fix you describe in an issue is the best way to get it into deepdive.

## What you can contribute

| What | How |
|---|---|
| Bug reports | An issue ("Bug report" form). Steps to reproduce, what you expected, the version (Help › About). |
| Suggestions, including code changes | An issue ("Suggestion" form). Describe the change, or paste a snippet; we decide whether and how to build it. |
| Questions and ideas | GitHub Discussions. |
| Industry content: asset class profiles, defect classes, measurements, inspection types, schedules | An issue ("Industry content" form), or a pull request that changes only `profiles/library/`. |
| Help article fixes | A pull request that changes only `help/articles/`, or an issue pointing at the article. |
| Translations | An issue ("Suggestion" form) first. The app is in English only today; we will agree with you how a translation fits. |
| Security problems | Never in a public issue. Use "Report a vulnerability" on the Security tab (see [SECURITY.md](SECURITY.md)). |

## Pull requests: content only

A pull request is accepted only when **every** file it changes is under `profiles/library/` or `help/articles/`.
A check closes the door on anything else, so please do not spend time on code changes: open an issue instead.

- **Profiles** (`profiles/library/*.json`): keep the shape of the existing files. Say which standards or practice the
  change is informed by. Do not copy text from paid standards; describe, do not reproduce.
- **Help articles** (`help/articles/*.md`): follow [help/README.md](help/README.md). Keep the plain style: short
  sentences, the screen's own words. Write the brand in lower case: deepdive.

We may edit, combine or decline a contribution, and we may take its idea and build it differently.

## The contributor agreement

Before your first pull request is merged, you sign the [Contributor Licence Agreement](CLA.md) once; a bot asks you
in the pull request. If you contribute for your employer, the employer signs the [Entity agreement](CLA-entity.md)
instead. You keep ownership of your work; the agreement licenses it to Oceans.ai so the same code can ship in the open
edition and in the paid editions.

Content you post in an issue or discussion for us to use (a profile, a defect list, a suggested fix) is covered by the
same terms: the issue forms ask you to confirm that.

## What we will not merge

Features of the Professional and Enterprise editions belong to Oceans.ai's commercial module and are not built in
the open code. See [docs/EDITIONS.md](docs/EDITIONS.md) for which features those are. You are free, under the AGPL, to
change your own copy, but changes to those areas will not be merged here, and a changed copy may not be called
deepdive.

## Later

We plan to open up code contributions once we can review them properly. Watch Discussions for the announcement.
