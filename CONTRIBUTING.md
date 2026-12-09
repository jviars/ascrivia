# Contributing to Ascrivia

Contributions are welcome: bug fixes, improvements, docs and ideas. Open a pull request against
`main`. For a bigger change, it can help to open an issue first and talk it through.

## Getting set up

The [README](README.md#develop) says how to run Ascrivia on your computer: Node 22 and Docker, then
`npm run dev:stack` and `npm run dev`.

Before you open a pull request, run what GitHub's Checks run on it:

```bash
npm run lint
npm run typecheck
npm test
```

## What makes a pull request easy to take

- One change per pull request, with a line or two on what it does and why.
- Tests for new behaviour, in the check suite for the part you changed (`scripts/*-check.ts`).
- A line in [CHANGELOG.md](CHANGELOG.md) under Unreleased, if people in a circle would notice the
  change.
- Database changes as a new migration in `supabase/migrations`, never an edit to a released one, and
  backwards compatible: every circle updates itself unattended, and the previous version keeps
  serving while the new one brings the database up to date. [deploy/README.md](deploy/README.md#releasing)
  says more.
- A default for any new setting, so circles keep starting without anyone adding a variable.
- The writing stays in the circle: no AI writes or changes anyone's words, no writing is given to
  an AI service, and nothing sends a circle's writing anywhere its owner didn't choose.

## License

Ascrivia is under the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only), with
the additional terms in [NOTICE](NOTICE). By opening a pull request, you agree that your contribution
is licensed under the same terms.

## Reporting bugs

Bugs and ideas: [open an issue](https://github.com/jviars/ascrivia/issues/new/choose) and choose
**Bug report** or **Feature request**. For a bug, say what you were doing, what you saw, and which
version your circle runs (**Settings → About**). In a circle, **Report a problem** and **Settings →
Inbox** can fill the bug form in for you.

Security problems: please don't open a public issue. On GitHub, open this repository's
**Security** tab and choose **Report a vulnerability**.
