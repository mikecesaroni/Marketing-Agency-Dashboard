# Client Drive folders

When a client sends in the onboarding form, the CRM makes a Google Drive folder for their photos and videos. The folder is named `<Business> - Media`, under a parent folder an admin pastes on the Team page. Inside it: Logos, Job Photos, Videos, Docs.

The link is saved on the client (`clients.drive_folder_id`). The team's channel hears about it the same way it does when someone pastes a link by hand.

Anyone with the link can add files. That is the usual. An admin can switch new links to view-only on the Team page. Changing that does not rewrite folders that already exist, and it does not rewrite the message. Press **Apply link sharing** on the client to set a folder that is already linked.

## The message

The words are fixed:

```
Hey {first_name}! We set up a shared Google Drive folder for {business}: {drive_link}

Please drop in everything you've got: your logo, photos of jobs, your team and trucks, before-and-afters, and any videos (phone video is perfect). Real photos make your ads perform way better than stock.

Keep adding new job photos and videos there as you go, and we'll turn them into fresh ads and posts. Anyone with the link can add files, so no login is needed.
```

The thank-you page shows that filled in, once the folder exists. The client page has **Copy message**. Nothing is emailed or texted. The switch for sending defaults off, and this version does not send even if that switch is turned on in the database.

If link sharing is view-only, the message stays as written. Staff see a warning that the last sentence no longer holds.

## Why the service account, not a new Google sign-in

The CRM already has a service account for reading Drive (`GOOGLE_SERVICE_ACCOUNT_JSON`). Folder creation uses that same key, with a token that can write. The read functions stay read-only.

No OAuth client, no client secret, and no refresh token are added. A service account has no My Drive of its own. If Drive answers that it has no storage, put the parent folder in a Shared Drive and add the service account as a Content manager. The same key still works.

## What you do once

1. The Drive API is already on, and `GOOGLE_SERVICE_ACCOUNT_JSON` is already a secret. Do not paste the key into the repo or into chat.
2. In Drive, open **WCM Client Media** (a Shared Drive, or a folder in one). Share it with the service account as Editor, or as Content manager on a Shared Drive. The address is the `client_email` inside the existing key. The Team page shows that address once `drive-folders` is deployed. It is also in `docs/google-drive.md`.
3. Deploy the function with JWT verification off, the same way `roadmap-email` is deployed:

   `supabase functions deploy drive-folders --no-verify-jwt`

4. Run `supabase/drive-folders.sql` in the SQL editor. It is safe to run more than once. It needs `functions_url()` and `cron_key()`, which the roadmap email already uses.
5. Run `supabase/bot-link-drive.sql` if a Bot should be allowed to link a folder someone already has.
6. On the Team page, paste the parent folder id (the part of the Drive link after `/folders/`) and save it. The id is not in the repo. Leave **Anyone with the link** on **Can edit** unless you mean view-only.
7. Optional: **Count clients without a folder**, then create them. Clients who already have a link are skipped.

## What a Bot can do

`link_drive_folder` saves a `drive.google.com` folder link onto a client. It needs the **Link a Drive folder** tick, or Full access. It will not replace a folder already linked unless `replace` is true. The change is on the Team page undo list. Details: ask the door for `{"action":"guide","topic":"drive"}`.

`drive_files` and `drive_file` can read a folder this account created, because it is the same account. Those calls stay read-only.
