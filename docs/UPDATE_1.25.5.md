# 1.25.5 — Admin workspace

## Usage
- Admin → Users: browse the 25-row paginated directory; Manage opens an independent editor. Select the Account & security, Limits, Features, Shapes, Templates, Signed-in devices or Personal data tab. Changes to access settings and limits are saved together with the existing Save user features, shapes & limits action. Back returns to the previous directory filters/page.
- Sign-in & connectors: Configure opens one provider at a time. LDAP has separate configuration and cleanup tabs. Provider forms are mounted on demand and retain state while navigating providers; use the existing top-level Save changes action.
- Customize layout: enter edit mode using the toolbar above the page. Drag outlined cards using the grip area or focus a card and use Alt+arrow keys. Same-lane drops insert; cross-lane drops swap. Done arranging or Escape leaves edit mode. Reset layout clears preferences for the current screen. Preferences are browser-local and account-specific. Cards can be rearranged only within their group; data tables, headings and full-width forms stay fixed.

## Validation
The standalone masonry controller is type-checked and Chromium regression scripts cover representative card layouts and reorder behavior. Full React build and backend E2E require installed project dependencies.
