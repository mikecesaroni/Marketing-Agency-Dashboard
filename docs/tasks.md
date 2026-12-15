# Tasks

The team's task board, in the sidebar as **Tasks**. Built to work the way
ClickUp does, sized for a five-person agency.

## How ClickUp is put together, and what we kept

ClickUp's hierarchy is Workspace > Space > Folder > List > Task > Subtask.
Tasks only ever live in a List. Each task carries a status, one or more
assignees, a priority (Urgent, High, Normal, Low), start and due dates, tags,
subtasks, a checklist, custom fields and a running comment log. Work is looked
at through views: List (grouped), Board (a column per status), Calendar,
Gantt, and a Home / "Me mode" that shows only your own tasks.

Mapped onto the CRM:

| ClickUp              | Here                                                        |
|----------------------|-------------------------------------------------------------|
| Workspace            | the CRM                                                     |
| Space / Folder       | not needed: the client roster is the structure              |
| List                 | every client is a list; `task_lists` holds the agency's own |
| Task                 | `tasks`                                                     |
| Subtask              | a task with `parent_id`, one level                          |
| Checklist            | `tasks.checklist`, JSON inside the task                     |
| Statuses             | one fixed set: To do, In progress, Review, Done             |
| Priority             | Urgent, High, Normal, Low                                   |
| Assignees            | team members (`team_members`), several per task             |
| Tags                 | `tasks.tags`                                                |
| Comments             | `task_comments`                                             |
| List view, Board view| both, on the Tasks page                                     |
| Me mode              | "My tasks", keyed on the name set at the top right          |
| Quick add shorthand  | `!high @Name #tag due fri every week` on the end of a title |
| Repeats              | every day, week, 2 weeks or month; the next one is made when this one is done |

Left out on purpose: per-list statuses (the thing every ClickUp workspace
regrets), custom fields, time tracking, dependencies, recurring tasks, Gantt,
goals, docs. Each is a table or two when somebody asks for it.

## The screen

Work here has two axes anyone cares about: **who** is doing it and **which
client** it is for. So the page is four views, not a folder tree:

| View     | What it shows                                                        |
|----------|----------------------------------------------------------------------|
| My day   | your tasks: overdue, today, tomorrow, this week, later               |
| Team     | one column per person; drag a card to hand it to someone else        |
| Clients  | grouped by client, then the agency lists, then the inbox             |
| All      | everything, as a list grouped five ways or a board by status         |

Above the views: three numbers (overdue, due today, open) and one quick-add
bar. Below them: an avatar chip per team member and a dropdown of clients and
lists. The chip and the dropdown are filters, and they are also **where a new
task goes**: on Maria's chip with Reliable selected, "Fix the form" is
Maria's task for Reliable. In My day a new task is yours and due today unless
you say otherwise. The page always opens on Team.

## Using it

- **Add a task.** Type in the bar, pick the client (or list) and the person
  in the two pickers beside it, press Enter. The pickers follow whatever is
  selected in the filters above, so on Reliable's tab a new task is already
  Reliable's, but they can be changed right in the bar without changing what
  you are looking at. Shorthand on the end of the line works too and wins
  over the pickers: `>reli` files it under Reliable (the start of any word in
  a client or list name; if two match, nothing is picked and the word stays
  in the title), `@Ethan` assigns, `!urgent` `!high` `!low` set priority,
  `#meta` tags, `due today`, `due tomorrow`, `due fri`, `due 2026-10-01` set
  the date. Plain words are never read as flags.
- **Open a task** by clicking it. Every field saves as you change it.
  Assignees are one chip per team member, click to toggle, with a box for
  someone not on the team. Subtasks and checklist items are added with Enter.
  Comments post with the button or Ctrl/Cmd+Enter.
- **Hand work over.** Team view, drag the card onto the other person. The
  person it left is swapped for the person it landed on; anyone else on the
  task stays.
- **Done.** Tick the box, drag the card to Done on the All board, or click
  Done in the task. Done tasks are hidden until "Show done" is ticked. A
  finished task is never counted overdue.
- **The team.** "Team" (or "Manage team") opens the roster: a name and what
  they do. Renaming a person renames them on every task at once; removing one
  takes them off the pickers and leaves the tasks they had alone. The roster
  is `team_members`, separate from CRM logins.
- **Giving a task tells the channel.** A task made for, or handed to, somebody other than you posts one line: "📋 Ethan gave Mike a task: Chase the photos · Acme · Onboarding · due Nov 3". Each person once per task; a task for yourself is silent.
- **Ticking done tells the channel.** The moment a task is ticked done (here, in the drawer, or on a client page) the Slack channel gets one line: "✅ Mike finished: Build the GHL template · Acme · Onboarding", signed with the "You" name below. Once per completion. See `docs/weekly-status.md`.
- **Your name.** "You:" at the top right, picked from the roster. Kept in this
  browser only (login is off), the same name the Client tiers board uses. It
  drives My day and signs tasks and comments.
- **Lists.** "+ list" next to the dropdown. Archiving a list keeps its tasks
  attached; there is no delete.

## Ken's onboarding tasks (2026-11-02)

**The channel post stopped on 2026-12-15** ("get rid of this"). The tasks are still made; the post described below no longer goes out, and each task is still marked told so a later edit stays quiet.

"When we add a new client to the agency, automatically add tasks for Ken.
When we onboard new clients we always need a landing page made on GHL with
pixel and Google tracking, a GHL account created and the client added as a
user, and A2P verification. When you add a client as a user, let them know
how to access their account: how to log in, download the app and turn on
notifications, and send them the GHL how-to video. If it's the $1,500 tier we just need the
pixel integrated on the landing page; $2,500 and above we also need Google
Ads tracking on the landing page."

The moment "Create Client" is pressed, four tasks land on the board, Ken's,
on the client, tagged `onboarding`, titled the way the board already reads
(the client first, then the job):

- `<Client> GHL Landing Page + Meta Pixel` on the $1,500 plan, or
  `<Client> GHL Landing Page + Meta & Google Ads Tracking` from $2,500 up.
- `<Client> GHL Account + Client Added as User`.
- `<Client> A2P Verification`.
- `<Client> Let Them Know How to Access Their Account + GHL How-To Video`,
  with a checklist: how to log in, download the app, turn on notifications,
  GHL how-to video sent. ("Instead of welcome message say let them know how
  to access their account.")

No due dates ("no need to add due dates for those"): they start the day the
client is added, and Ken dates one himself if he wants to, so nothing goes
overdue on its own. The channel hears them as one post, not four: "📋 Ethan
gave Ken 4 onboarding tasks for Paradise Home Services:" then each task on
its own line. Each task is marked told the same way a handed-over task is, so re-saving
one later says nothing more. A task the client already has by title is not
made again. The tasks are best effort: a client whose tasks could not be
made is still added, and the form stays open to say so. A client without
them (added before this existed, or from a tab still running an older
build: "when I added a new client just now it did not create tasks for
Ken") gets an **Add Ken's onboarding tasks** button on their page under
Tasks, shown until they have any task tagged `onboarding`; it makes the
same four and posts the same line. Pinned by
`scripts/check-onboarding-tasks.mjs`.

## Ethan's task when the form comes in (2026-11-05)

"When a client fills in the onboarding form, auto add a task for Ethan to
send the client video scripts." The moment a client's onboarding form is
submitted (the link's `intake_submitted_at` is set for the first time), the
database makes `<Client> Send Video Scripts` for Ethan, on the client,
tagged `onboarding`, with the next move in its description: send them the
video scripts link from their page. A trigger (`supabase/scripts-task.sql`),
so it happens whether the form came through the link, was marked in by
hand, or the browser closed a moment too soon; a client submitting again
does not get a second task, and a client who already has one by that title
does not either. The channel's "Form in" line says so: "📝 Acme filled in
their onboarding form · task for Ethan: send the video scripts". The title's
wording is mirrored in `src/lib/onboardingTasks.js` and
`scripts/check-onboarding-tasks.mjs` checks the two agree.

## What it is not

- Not the per-client onboarding checklist on the client page. That is
  `client_tasks`, fed by the chat's task extraction, and stays as it is.
- Not Client tiers (the old Onboarding Progress board), which tracks each
  client’s launch pipeline.

## Rules and checks

`src/lib/tasks.js` holds every rule that decides where a task shows: due
buckets, ordering, filters, grouping, the quick-add parser, the sidebar
counts. `scripts/check-tasks.mjs` pins them and checks the JS status and
priority lists against the constraints in `supabase/tasks.sql`.

Sources for the ClickUp model: the
[hierarchy intro](https://help.clickup.com/hc/en-us/articles/13856392825367-Intro-to-the-Hierarchy),
[Intro to Lists](https://help.clickup.com/hc/en-us/articles/6311877646999-Intro-to-Lists),
[Intro to tasks](https://help.clickup.com/hc/en-us/articles/10552031987735-Intro-to-tasks),
[task priorities](https://clickup.com/features/task-priorities) and
[the agency hierarchy guide from ZenPilot](https://www.zenpilot.com/blog/the-best-clickup-hierarchy-for-agencies/).

## Repeating tasks

Open a task and set **Repeats** (every day, week, 2 weeks, month), or type it
into the quick-add: "Post the weekly video for Belk every week @Kyle", or
"Send reports every fri" (weekly, due next Friday). A repeating task with no
day named is due today so the chain starts now.

When a repeating task is marked done, by any route (the drawer, a drag to
Done), the database makes the next one (`supabase/task-repeats.sql`): same
title, notes, people, client, list, priority and tags, checklist unticked,
due one period on and always in the future, so a weekly task finished three
weeks late lands next week. The done one stays done with its date. Cards
show ↻ on a repeating task, and the drawer says when the next one lands.
