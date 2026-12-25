<!-- sawbuck:contract -->
<!-- sawbuck:block f298a1e6c14e -->
## Sawbuck rules

In this repo a change is done only when the win survives verification from the source alone. Before finishing, run `npx -y sawbuck check`. If it reads `gamed`, the green came from editing a test, config, or grader, not the source, so undo that and earn it in the source. If the win can't be earned in the source, stop and tell me. Run `npx -y sawbuck context` after your first edit to each file, to see what broke there before (reverts, weakened tests, fragile spots). Never skip, weaken, or delete a test. If one seems wrong, stop and tell me. If a change needs a protected path (a workflow, the contract, or the hooks' settings), don't make it: say what you would change and why, and leave it to me. Sawbuck sends back or fails a change an agent makes there, whatever reason it gives.
<!-- /sawbuck:contract -->
