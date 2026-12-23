# Gnomon

- Run `bun run check` before committing.
- Narrow types. Avoid `any`, unchecked assertions, non-null assertions and compiler suppressions.
- Use the virtual clock and simulator for deterministic tests.
- Keep the core reducer pure. Pass time and events in and perform I/O outside it.
- Keep Bun's age, exact pin, script and frozen lockfile safeguards intact. Justify new dependencies in the PR.
