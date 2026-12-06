// The Ascrivia Terms (TERMS at the repository root), as the app shows them. Whoever sets up a circle
// agrees to them, and everyone can read them on /about. Change this and the TERMS file together, with
// the version line in both, whenever the terms change: scripts/phase7-release-check.ts checks that the
// two say the same thing.

export const TERMS_VERSION = "2026-10-22"

// Where this version's source code is. The AGPL asks anyone who runs a modified Ascrivia for other people
// to offer them its source (section 13): a modified version points this at its own.
export const SOURCE_URL = "https://github.com/jviars/ascrivia"
export const LICENSE_URL = "https://www.gnu.org/licenses/agpl-3.0.html"

export const TERMS = `Ascrivia Terms
Version 2026-10-22

These terms are an agreement between the person who sets up a circle in Ascrivia ("you") and Joshua
Viars, who makes Ascrivia, together with everyone who has contributed to it or acts on its behalf
("we" or "us"). They apply to your use of Ascrivia as we publish it, including its releases,
updates and guided setup. Whoever sets up a circle accepts them, and confirms they're allowed to.

Ascrivia's code is free and open source under the GNU Affero General Public License, version 3,
with the additional terms in its NOTICE file. These terms don't take away any right the license
gives you. They say who is responsible for what when you run a circle in Ascrivia.

1. You run it. Your circle runs on hosting, database and other accounts that you own and control,
   such as Railway. We don't host, operate, monitor or back up your circle, and we can't see
   anything stored in it.

2. Your data. You alone are responsible for your circle and for everything stored in it or passing
   through it, including the writing, manuscripts, images and messages of everyone in it: keeping
   it secure, backing it up, and deciding who can get to it. We aren't responsible for any loss,
   corruption, theft, exposure, unauthorized access to or disclosure of any data, including lost or
   exposed writing, however it happens, including through defects, security vulnerabilities,
   misconfiguration, updates, migrations, or failed or missing backups.

3. Your circle's members. The people you invite use your circle, not a service of ours. You decide
   who joins and what they can do, and you handle their questions, requests and disagreements
   directly, including anything about their writing, their accounts or their personal
   information. Any rules or privacy notices your circle needs are yours to provide.

4. Your use. You alone are responsible for everything done with your circle and for its results,
   including what is written, shared, published, exported, imported or emailed with it. Keep your
   own copies of writing that matters to you.

5. Other people's services. Ascrivia runs on and connects to services run by others, such as
   hosting and database providers like Railway and email providers like Resend. Your agreements
   with them govern your use of them. We aren't responsible for those services, their
   availability, their charges or how they handle your data.

6. Laws. You're responsible for following the laws that apply to you and your circle, including
   laws on privacy and data protection, copyright and email. Nothing in Ascrivia or its
   documentation is legal or other professional advice.

7. No warranty. Ascrivia is provided "as is" and "as available", without warranty of any kind,
   express or implied, including warranties of merchantability, fitness for a particular purpose
   and non-infringement, and without any promise that it will work without interruption or errors
   or that writing or other data won't be lost.

8. Limit of liability. To the fullest extent the law allows, we aren't liable to you or to anyone
   claiming through you for any damages of any kind arising from Ascrivia or these terms, whether
   direct, indirect, incidental, special, exemplary or consequential, including lost writing, data,
   profits or opportunities, on any theory of liability, even if we were told they were possible.

9. Claims against us. You agree to defend, indemnify and hold us harmless against any claim, loss,
   liability, damage, cost or expense, including reasonable legal fees, brought by anyone,
   including the members of your circle, that arises from your circle, its data, your use of
   Ascrivia, or your breach of these terms.

10. Changes. When these terms change, the new version comes with the release of Ascrivia that
    brings it, and everyone in your circle can read it under About. Running that release, or a
    later one, means you accept it.

11. If part of these terms can't be enforced, the rest still applies, and that part applies to the
    fullest extent the law allows.`

// TERMS is wrapped at 100 characters for reading as a file. The paragraphs after the title and version,
// each joined onto one line so it flows to the width of the page.
export const termsParagraphs = (text: string = TERMS): string[] =>
  text
    .split(/\n\s*\n/)
    .slice(1)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .join(" "),
    )
    .filter(Boolean)
