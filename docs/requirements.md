# ISHIBASHI v1.0 requirements

Confirmed 2026-12-16. Private members' room, not a public SNS.

- LINE Login; LINE name/photo; initial room いしばし; invite password provisioned privately.
- First successful invite and disclosure consent creates membership. No self-service leave; administrator handles removal and privacy requests. New members may view all past records.
- Opening room auto-enters; heartbeat every 30 seconds; expires after 90 seconds of no heartbeat. Multiple devices are one user. Entry is logged; exit is not.
- Same actor's entry LINE notification at most once per 30 minutes. Actual re-entry still logged.
- All members including the subject have equal state-change rights, with prior consent from subject required before live use.
- States: せいじょう / のみたい / いじょう / そのた. Optional note. Changes to note alone count; identical updates are no-op.
- Midnight JST reset to せいじょう and clear note. Only changed values are logged; no notification. Catch up after downtime.
- Watch prompt on first visit. Enable/disable freely; friend-add guidance only on watch ON. Notify other watchers on entry/status, not on ordinary comment, exit, reset, or own actions.
- Bulletin newest 50, load older, indefinite by default. Own comment deletion, no editing; admin can remove entries. All members see names, photos, presence and watch settings, not LINE IDs.
- Admin: block/unblock, remove room membership, change invite, delete posts, view notification counts/errors. Room addition is a future admin UI; schema and API are room-aware.
- Web browser on iOS/Android/PC; OMV Docker with Cloudflare Tunnel; SQLite persistent volume; no GPS/DM/media/monetization.
- Implementation limits: note 160 characters, comment 500, session 7 days, basic rate limits. These are engineering defaults.
- Production uses one container instance; Node built-in HTTP/SQLite instead of Express to reduce dependencies. Development login requires a secret and must be isolated.
