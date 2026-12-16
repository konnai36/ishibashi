# ISHIBASHI development instructions

- Keep root index.html and compose.preview.yml intact: these are the separate project introduction.
- Runtime is app/; OMV Docker, Node 22 built-in HTTP and SQLite, no dependencies.
- Never commit actual invite passwords, LINE secrets, test keys, or personal data.
- Keep production and development compose project names and volumes distinct; never expose development via public tunnel.
- All room access and administrator permissions must be validated server-side.
- LINE API acceptance does not prove delivery. Respect watch opt-out, signed webhooks and retry keys.
- Run cd app && npm test before release. Validate real LINE login and messaging on the target environment.
- Do not use destructive Docker volume removal or modify unrelated OMV services.
- See docs/requirements.md and docs/deployment.md.
