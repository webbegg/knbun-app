# Vocabulary

Words for knbun's own interface: labels, titles, descriptions, placeholders, toasts and command names in `layers/*/app`. Content the user or an agent writes (issue titles, documents, activities) is not covered.

Allowed even when they look technical, because they are the thing itself: identifiers (`ENG-42`), the "API token" an owner copies, MCP in agent settings.

A lint rule (`knbun-design/vocabulary`) reports each "Never say" term as a whole word. When a term is right in one place, waive it: `// vocabulary: <reason>` on the line above in scripts, or `<!-- vocabulary: <reason> -->` before the element in templates.

| Never say | Say |
| --- | --- |
| ticket | issue |
| task | issue |
| kanban | board |
| sign in | log in |
| login | log in |
| please | (nothing: ask directly) |
| successfully | (nothing: say what happened) |
| click here | (name the action) |
| oops | (say what went wrong) |
| an error occurred | (say what could not be done) |
| failed to | could not |
| invalid | (say what to fix) |
| submit | (name the action: Save, Create, Send) |
