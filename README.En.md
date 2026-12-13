English | [简体中文](README.md)


# dsh-session-tool

Session management for the workspace sidebar: export any session to a Markdown
file you choose, and delete archived sessions to the Recycle Bin.

## Where to find it

Open the **...** menu of any Session row in the workspace sidebar (the same menu
as Pin, Rename, Fork, Copy Session ID, Archive).

- **Export session as Markdown** — always available, for archived and active
  sessions alike.
- **Delete archived session…** — appears only when that Session is archived,
  styled as a destructive action and kept last in the menu.

The same two rows also appear in the session menu on the conversation header,
because both menus use the same Session menu target.

## Export

1. Choose **Export session as Markdown**.
2. The dialog proposes the Session's working directory and a file name built
   from the row title. Edit either field, or use **Browse…** to pick a folder.
   The dialog shows the final file name the Harness will write.
3. Choose **Export**. The Harness reads the stored session log and writes one
   `.md` file atomically.

If the target file already exists, the dialog says so and offers
**Overwrite and export**; editing either field clears that confirmation, so an
overwrite is never armed for a name you did not confirm. The success state shows
the exact absolute path that was written.

The transcript is the Harness's own Markdown rendering of the conversation: the
latest title as a heading, user turns as blockquotes, final assistant replies as
ordinary Markdown, and earlier assistant/tool activity folded into collapsible
sections. Reasoning, system/developer messages, and runtime records are not part
of that transcript (the raw log is the complete artifact). Only the selected
session is exported; sub-sessions are not.

## Delete

1. Archive the Session first, if it is not archived yet.
2. Choose **Delete archived session…** and confirm.

The whole per-session folder moves to the platform trash (Windows Recycle Bin,
the macOS `~/.Trash` folder, or the FreeDesktop trash through `gio`). The
Session's archive flag and workspace records are released only after the folder
is confirmed gone, so a failed move changes nothing and can be retried. On
Windows the helper also verifies that the Recycle Bin holds an entry for the
folder and reports a warning when it cannot confirm that.

The action is refused when the Session is not archived, when a live Session or
Agent still holds it, or when the stored location is not a per-session folder.
On Windows it is also refused when the Harness has no interactive desktop,
because the shell API would silently delete permanently in that case.

Nothing is erased permanently on Windows: the folder stays restorable in the
Recycle Bin. Restore the folder from the trash, and its log is intact.

## Limitations

- Export needs the Harness's Session Markdown reader (`/api/session.markdown`,
  part of the Web bundle's `@deepseek-ai/dsh-session-log-export` package). If
  that package is disabled, export reports that the transcript could not be read
  instead of writing a partial file.
- Export writes only the selected Session; it does not bundle attachments, and
  the Markdown is transferred through the browser before the Host writes it, so
  a very large session (over 64 MiB of transcript) is refused.
- Deletion is recoverable only through the platform trash. Clearing the trash
  afterwards is permanent.
- The plugin adds no tools, prompts, session events, or network calls: all work
  is local to this Harness.
