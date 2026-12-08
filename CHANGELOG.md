# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed
- Setting up a new circle no longer asks for a setup code: the first person to open it sets it up, so open your circle's address as soon as it's running. `ASCRIVIA_SETUP_CODE` does nothing now and can be deleted.

## [0.1.2] - 2026-12-07

### Added
- Library → Your books: add an EPUB or a PDF of your own and read it in the circle, on any device you sign in on. EPUBs open in the e-reader, PDFs page by page, and only you can see them.
- On Railway, images and books are kept in a bucket of the circle's own, made by itself once Railway is connected (or by the template), so they don't fill the database's disk.
- The Backups app copies the bucket's files too, and a restored circle gets them back from the backup as they're opened.

### Changed
- Settings → Usage → Storage shows books, says where images and books are kept, and has a button to make the bucket now.

## [0.1.1] - 2026-12-07

### Changed
- How paying for your circle works has Railway's December 2026 prices: after the trial, Railway's Free plan ($5 of usage a month, no card) covers a quiet circle, and Hobby adds your own address, more room and a circle that stays on.
- Railway's prices in Settings → Usage say when they were checked, with a link to Railway's pricing page for what's current. A circle on the Free plan is warned only when a month is heading past its $5.
- The docs say a stopped trial's data is deleted 30 days after it ends, that Railway blocks mail servers on the Free plan too, and what Railway's own volume backups can and can't do.

## [0.1.0] - 2026-12-06

### Added
- Ascrivia for circles: a writing app for a small circle of friends, run by the circle. One deployment is one circle.
- Set it up on Railway with the one-click template or `.railway/railway.ts`, or anywhere Docker runs with `npm run instance`.

### Changed
- Writing, images and sign-ins live in the circle's own database, on the owner's own account. The README says what's inside, and docs/deploying.md covers running a circle.
- Settings → Apps has an Automations group for Email me and Sunday recap, and every app that works through another says which on its card and page.
