Logos for the services Ascrivia's apps talk to, shown in Settings → Apps (components/settings/apps/app-icon.tsx) to say which service an app is
for. They are trademarks of their owners, used here only to name the service. Each sits on a white tile, so it reads the same in the light and
dark themes. Which logo each app uses is in components/settings/apps/app-logos.ts.

Slack, Telegram, Discord, Google Calendar, Microsoft Outlook and Amazon Web Services (aws.svg, the dark-lettered version made for light
backgrounds) come from svgl.app (MIT), in their own colours.

Resend, RSS, LanguageTool, Backblaze, Cloudflare, Wasabi and MinIO are Simple Icons 16.36.0 (CC0). Simple Icons draws each as one shape, so the
fill is set to the brand's colour: Resend 000000, RSS FFA500, LanguageTool 45A1FC, Backblaze E21E29, Cloudflare F38020, Wasabi 01CD3E and
MinIO C72E49.

Some apps have no file here:

- Calendar draws today's weekday and date itself, like the calendar on a phone. The same tile stands in for Apple Calendar on the "Add to Apple
  Calendar" button.
- Send to Kindle keeps a glyph. Neither source has a Kindle logo.
- Email me, Sunday recap, Phone and browser notifications, Backups and Word lookup are Ascrivia's own, so each is a glyph from Lucide on a
  bookcloth tile. Backups lists the storage services above (Backblaze, Cloudflare, Amazon S3, Wasabi and MinIO) beside their names.
- Chat shows Discord, Slack and Telegram together, and each saved chat shows its own service. A plain JSON web hook has no logo, so it gets a
  glyph.

scripts/app-icons-check.ts checks that every app has a picture, that every file named in app-logos.ts is here, and that no file here has a
script, an event handler or a link to anywhere else. Add a logo by putting its file here and naming it in app-logos.ts.
