# Session actions in the sidebar (#678)

Reserve a place beside the text for Pause or Resume when available and the shared ⋯ disclosure.
The buttons keep that space when hidden so crossing a row or tabbing into it never moves the
text, changes the row height or puts a new target under the pointer. The disclosure keeps the
session bar's focus handling. It opens toward the larger free space inside the scrolling list.
Share joins Organize, Duplicate, Edit and Delete there to preserve another button's width for
the title, especially on nested rows.

The previous overlay preserved the full idle title but covered the very text needed to check
which session an action affected. Reserving all six targets would bring back #179, leaving only
a few characters even at rest. Adding another line on hover would move subsequent rows under
the pointer. Touch and drawer users already have a separate line of actions on selection
(#675), so they keep their existing order and direct access.
