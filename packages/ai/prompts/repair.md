<!-- prompt: repair v2 -->

The spec you returned failed validation. `<findings>` lists the problems: each has a `code`, a `message` and, when known, the `path` of the field (dotted, list items by index or by `[id=…]`). `<previous_spec>` is your last spec.

Fix every finding with the smallest change that keeps the player's intent:

- An unknown piece id: add the piece to `pieces` or use an existing id.
- A square off the board: move it onto the board or enlarge the board if the player asked for that size.
- A schema error: use only fields and values the schema allows; remove anything invented.
- A variant with no way to win or a broken setup: restore what the base spec had.
- Gameplay findings from test games (for example a side with no legal moves at the start, or an invariant violation): adjust the setup or rule that causes it.

Return the same JSON object as before with `status: "ok"` (or `"extension"` if the request truly cannot be expressed) and the complete corrected spec in `spec_json`. Do not ask questions. Mention each fix in `assumptions` only if it changes what the player sees.
