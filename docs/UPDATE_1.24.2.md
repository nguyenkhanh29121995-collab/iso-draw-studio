# 1.24.2 — Escape interaction consistency

- Shared `useEscapeLayer` registry with popup priorities; custom Select outranks date picker and other menus. Escape closes one layer per key press; key repeat is consumed. Local editing cancellation is preserved.
- Escape with a focused ordinary field releases focus; live changes already applied remain. Numeric input discards incomplete draft. Modal input Escape releases focus before closing modal; command palette and canvas inline editors retain their direct cancel behavior.
- Top-bar menus, context menus/submenus, date and arrangement pickers, page list, notification/presence, share suggestions, selected Admin/account forms use shared registry.
- Existing canvas Escape command cancels active gesture, exits Present, returns to Select or deselects. Persistent panels remain open intentionally.
- Verification: TypeScript transpile diagnostics for 174 source files reported zero errors; isolated dispatcher checks passed with mocked event/element objects. Full typecheck/build and browser E2E not run successfully because dependencies are unavailable (`vite/client` missing). Vitest regression file supplied for normal development environment.
- Native browser-managed pickers and every individual UI interaction require browser UAT. No database migration.
