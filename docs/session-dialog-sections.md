# Session dialog sections (#693)

New and Edit use the same disclosure and keep its fields mounted. Removing them on collapse
would discard the repository picker's unsubmitted URL and branch. The picker reports whether
it found a connected provider, avoiding a second lookup or treating a configured provider
as a connected one. A manual choice wins even if the lookup finishes later.

The preference belongs to a user in this browser. An unqualified storage key would carry
one person's preference to the next account. No session payload or server setting changes.
If storage is unavailable, the current dialog still remembers the choice.

Reopening for a validation failure is temporary. Persisting it would change future dialogs
because of a typing mistake. The API returns text for validation failures, so the disclosure
matches known field descriptions and leaves unrelated errors in the dialog's alert.
