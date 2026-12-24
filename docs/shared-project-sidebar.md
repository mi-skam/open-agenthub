# Grouping incoming shares

The project that granted access can differ from a session's current project. Direct shares
may have no granting project at all. The recipient list therefore joins the current project
by both ID and owner in the existing query. Looking up projects individually would make
each refresh more expensive as the list grows. The owner project picker stays separate,
so grouping never grants a creation or management action.

Partition by project ID before nesting children. Equal names from different owners stay
separate and children outside a parent's project remain findable in their own group.
Group IDs, without names or session content, persist in browser storage. A search opens
matching groups temporarily so clearing the filter restores the previous layout.
