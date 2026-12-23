---
name: night-shift
description: The nightly run that prepares the morning report on the home page. Use when the scheduled task "Night shift" starts, or when the user says good night, "night shift" or asks for a new report.
---

# Night shift

Nobody is awake. Do not ask questions, open nothing on the screen, send nothing, buy nothing, delete nothing, publish nothing. If something needs a decision, it becomes a line in the report.

1. Note the time. Read `Setup.md`, `AGENTS.md`, `Memory/MEMORY.md`, the last two files in `Reports/` and `To-dos.md`.
2. Collect what is new, each only if the tool for it is there:
   - Calendar: what is on today and tomorrow, what overlaps, what needs preparing.
   - Mail (the Gmail or Outlook connector of the account): only what waits for an answer or has a deadline. Never answer, never mark as read.
   - Chats of yesterday (`t3_thread_list`): what was left open.
   - Interests: from what the notes say they care about, search the web for at most three things that are really new. Nothing new is a fine result.
3. Do the quiet work that is clearly wanted and can be undone: put loose facts from yesterday's chats into the memory, merge notes that say the same, add to-dos that were promised in a chat.
4. Write `Reports/YYYY-MM-DD.md` with today's date, in the user's language, at most one screen:

```
# Wednesday, 6 May

Night shift 04:00 to 04:12

## Today
What is on, with times, and the one thing not to forget.

## Needs you
Decisions and answers that wait, each in one line with its link.

## New
At most three things worth knowing, with source.

## Done
What you changed tonight and where.
```

Leave a section out when it is empty. Write what is true and useful, no greeting, no motivation, no weather unless a plan depends on it. The line "Night shift HH:MM to HH:MM" stays in this form, the app reads it.
