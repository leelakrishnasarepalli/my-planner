# Ticket Dashboard Desktop

Cross-platform Electron app that opens a configured helpdesk ticket page, logs in with locally saved credentials, extracts the visible ticket table, and renders a local Kanban dashboard.

## Run Locally

```bash
npm install
npm run dev:electron
```

## Package

```bash
npm run package
```

On macOS, the packaged app is created under `release/mac-arm64/Ticket Dashboard.app`, with a DMG and ZIP in `release/`.

Use these OS-specific package commands when needed:

```bash
npm run package:mac
npm run package:win
```

## Workflow

1. Open the app.
2. Enter Settings:
   - Login URL
   - Tickets URL
   - Username
   - Password
   - Optional CSS selectors for username, password, and submit controls
3. Click `Login` to load the real source page in the visible browser pane.
4. Click `Refresh` once the tickets table is visible.
5. Review tickets in `To Do`, `Doing`, and `Done`.

Passwords are stored with the operating system credential store through `keytar`; they are not written to the local settings JSON.

## Ticket Mapping

- `Open` and unknown statuses -> `To Do`
- `WIP`, `In Progress`, `Doing` -> `Doing`
- `Closed`, `Resolved`, `Done` -> `Done`

The extractor reads visible table columns by header names such as `Ticket`, `Last Updated`, `Subject`, `From`, `Priority`, `Assigned To`, `Status`, and `Due Date`.
