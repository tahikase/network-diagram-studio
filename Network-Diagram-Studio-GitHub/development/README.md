# Production development

This is the editable source of the parent **main production project**.
It does not require or update the separate demo/testing project. The parent
folder can be copied or renamed; all build and publication paths are relative
to this project. Opening the installed app still requires no development tools.

## Setup and preview

Install Node.js 22.12 or later. From this `development` folder:

```powershell
npm ci
npx playwright install chromium
npm run dev
```

Open the loopback URL printed by Vite. The preview includes the production
sidecars, artwork, vendor icons, capture hooks and feedback controls. It does
not replace the installed parent `index.html`. Internet is needed to install
dependencies/browsers; the packaged editor continues to work offline.

## Maintained files

| Location | Purpose |
| --- | --- |
| `src` | Editable React/TypeScript application, icons, localization and history |
| `package` | Editable runtime sidecars, launcher, notices and root documentation templates |
| `scripts` | Standalone build, release validation, publication and optional icon authoring |
| `releases` | Required release classifications and development-only archives of authorized withdrawals; never bundled into the app |
| `test-*.cjs` | Release and browser regression checks |
| `src\version.ts` | Single application version |
| `.release` | Local candidates, test logs, acceptance records and publication backups; do not share |

The `src\demo` name is historical: these are production UI components too.
Normal builds use `src\icons\icon-sprite.svg` and `manifest.ts`, which are
included. To deliberately regenerate icons, obtain the licensed Azure V24
Icons directory and run `npm run build:icons -- "C:\path\to\Icons"`. That is an
explicit source change requiring review; it is never part of a normal build.

Edit `package` rather than generated root files. The launcher and both readme
templates use `{{VERSION}}`, filled from `src\version.ts` during the build.
The publisher preserves BAT CRLF, launch paths and unchanged asset bytes.

## Shape geometry and text

Resource names, including group headers, wrap without an ellipsis or a line
limit. Unbroken identifiers wrap within the available width. Group property
chips stay to the right of the name and wrap within that area when necessary;
notes and layout clearance use
the same header measurements. Double-click renaming and stored names are unchanged.

The Shapes catalogue has 26 tiles. Users and Office building follow Database,
which remains after the brick wall. Both presets use mostly white artwork
with thin neutral dark outlines in the palette and newly created native
inline-PNG image shapes. Users has three outlined people; Office building has
outlined buildings, windows and a door, without a circular badge. Both keep
transparent backgrounds and white interiors for readability in either theme.
The artwork is included in JSON, recovery, clipboard and exports; no external
asset request or icon-library import is required. Previously saved image shapes
retain their embedded artwork. Image shapes do not use text-formatting controls.
Database's native `kind: 'rect', geom: 'database'` uses a closed cylinder outline
and separate stroke-only tier seams, shared by the thumbnail and canvas.
The older `cylinder` geometry and its saved dimensions remain unchanged.

Connected shapes remain selectable from their interiors after arrow edits.
React Flow's invisible `shapeAnchor` nodes exist only for edge routing.
ShapeOverlay accepts resource boxes only for authoritative `diagram.nodes`
IDs, so rounded helper measurements cannot cut selection holes or overwrite
native shape binding geometry. Keep real-resource click-through holes and
the invisible routing adapters themselves intact.

All rect-backed shapes, including Actor, open geometry and pasted images,
use a full-box native SVG hit target independently of their visible artwork.
Nested selection tests the actual SVG hit regions, including rotated bodies
and curved arrows, rather than treating an arrow's empty bounding box as ink.
Resource holes use intersected clips so overlapping holes never cancel out;
rotated shapes transform those holes into their local coordinates. Connection
targets shrink with small shapes to leave a draggable centre.

Right-click opens the object picker when an object is under the pointer.
An explicit choice temporarily prioritizes its native hit target and selection
without rewriting shape/node order, parenting, geometry or undo history.
Changing selection, tool or tab clears that preference. Keep native body drags,
container cargo, Ctrl/Cmd frame-only dragging and right-button panning intact.
The picker also reaches completely covered connectors for editing.

Shape text uses the same paragraph layout for editing, rendering, fitting and
caption hit regions. Optional formatting fields preserve centered legacy text.
Indent is 0-8 steps of 1.5 em; paragraph spacing is 0-48 pixels at the chosen
font size and scales with fitted text. Line spacing is 1-3, default 1.25.
Each explicit newline starts a paragraph; automatic wrapping does not.
Formatting applies to all text in a shape, never only its selected characters.
The shared `SHAPE_TEXT_SIZES` list supplies both shape-text size selectors,
including 48, 56, 64, 72, 96 and 128px. Keep default sizes and existing
auto-fitting unchanged; imported non-preset sizes remain valid and selected.
The inline size control accommodates three-digit values without truncation.
Enter and Shift+Enter insert a paragraph without committing the draft.
Ctrl/Cmd+Enter or clicking outside finishes editing; Escape cancels text edits.
Single-line resource names, group properties and spacing inputs keep their
existing Enter behavior.

## ARM import help

Import ARM accepts one or several resource-group exports into one new diagram,
with separate resource-group containers. Each template card has its own required
group name, optional subscription GUID and Change/Remove controls. Add another
template preserves existing selections and values. Only explicit file-selection
buttons open the native picker; cancellation keeps the dialog and selections.
Export Steps stay visible above the template cards. Detailed file and connection
guidance and the combined import limits are in expandable Help & limits. Concise
controls and a local-processing footer support all eight languages, narrow screens
and both themes. Processing stays local; no deployment occurs.

Parameters, variables and unscoped identities stay isolated per template.
Cross-template matching requires an exact exported ID or the resource group's
explicitly supplied name and subscription. Subscriptions discovered in references
are display-only. Multi-template summaries and unresolved references travel in
Notes. Duplicate scopes, conflicting IDs or invalid files stop the whole import
before it creates a tab. Cancellation and layout rollback preserve existing work.
The limits apply to the complete import: 10 templates, 10 MiB JSON, 2,000
declarations including embedded resources and 300 rendered nodes including groups.

## Workspace controls

File contains New, Load JSON and Import ARM. Undo, Redo and Save JSON stay
visible; Export contains full-diagram PNG/SVG downloads and the separate
Screenshot-to-Notes capture. Feedback sits beside browser save status and Settings.
View groups Fit diagram, Fullscreen, Blank/Dots/Grid backgrounds and Lock layout
in one flat menu. Find stays visible; Focus selection appears for a selection.
Background is a browser-only view preference, not diagram or undo data; it
does not change snapping. Grid is the initial default; saved background choices
remain unchanged. Settings retains the Guide and keyboard shortcuts without a
demo-video player or bundled movie.

Grid spacing stays at 18 CSS pixels, with a major line every 90 pixels.
Dots stay 30 pixels apart and 2 pixels across. Native canvas zoom, pan, Fit
and diagram recovery keep those screen sizes; browser zoom still scales the
whole page normally. These backgrounds do not define diagram snapping.

Dots and Grid use quieter patterns, solid resource-card surfaces, clearer
card outlines and field labels, and stronger default grey connectors. Light
mode uses white cards; dark mode uses solid dark cards with brighter text.
The same appearance is captured in Screenshot and full-diagram exports.
Blank retains its previous appearance. Custom connector colors, text sizes,
resource geometry, selection and diagram data are unchanged.

Find searches resource names, subtitles, IPs, field values and editable shape
text in the active diagram, without an external request. Matching ignores case
and treats line breaks as spaces. Shape results show the first text line and
the matching line when different; image contents are not read with OCR. A result
selects and centers its resource or shape at the current zoom without changing
content or undo history. Focus selection frames selected resources, shapes and
connectors, including the endpoints, using native camera controls without moving
objects. Focus becomes Back to previous view, restoring the exact earlier zoom
and canvas position even after panning, zooming or clearing selection. The return
point is session-only, resets on tab changes or loading a diagram, and never
changes diagram, undo or JSON data. View controls wrap into the available space
and move below the drawing toolbar when necessary.

View contains Lock layout. The visible Layout locked button unlocks
it, with on-screen Hand (V), scroll and +/- guidance. Lock protects manual moves,
resize, rotation and connector adjustments in both native interactions and the
geometry mutation actions. Selection, Find, Focus, Hand pan and zoom still work.
Content/style editing and adding or removing objects remain available; this is
layout protection, not a read-only document or a security boundary. Undo/redo is
paused while locked so it cannot restore different geometry. The lock is
session-only and is not written to JSON, recovery data or undo history.

Microsoft Docs sits beside Export. An explicit keyword submission initializes
the official public Microsoft Learn MCP service, discovers its documentation
search tool and calls that tool over Streamable HTTP. The read-only adapter
supports JSON and streaming SSE responses, cancellation, a 25-second deadline and
bounded responses; it does not require an additional backend, sign-in or package.
Azure-focused keywords search all official Microsoft Learn documentation,
including guides, troubleshooting, CLI, SDK/API references and Microsoft Entra.
Only HTTPS links on `learn.microsoft.com` are displayed, in the service's
relevance order, with duplicate article fragments merged. The app retains all
valid returned results within its bounded response limit rather than imposing
a ten-result cutoff. Version query parameters remain intact so stable and
preview SDK/API references do not collapse into the same link.
Related non-Azure Microsoft Learn articles may also appear;
the service's index and ranking determine which documents a search returns.
Results contain titles and links, not generated answers.
Search needs internet; only entered keywords and MCP application/protocol metadata
are sent, never diagram, Notes or customer-resource data. Opening the dialog does
not send a request. Clear loading, empty and failure states leave the offline
editor usable. Service reference:
https://learn.microsoft.com/training/support/mcp-developer-reference.

`node test-workspace-ui.cjs "<entry HTML or loopback URL>" --navigation` runs
the focused navigation, localization and Docs checks. The regular workspace
suite and release gate include them. Deterministic Docs checks mock only the
official endpoint, so release verification does not need internet access.
Use `--search` instead of `--navigation` for focused shape-text search and Docs
protocol/scope checks.

## Connector styles

Select a connection to choose Line, Arrow or Both in Connector. Both adds
arrowheads at both ends of one connection with Straight or Bent routing.
Choices apply to newly drawn connections for the current session and are
saved per connection in JSON. Existing diagrams retain their connector styles.

## Screenshot editor

The compact annotation toolbar includes separate 8-512px Text size controls for
selected callouts, text and step labels. Font-only changes preserve the callout
body, pointer, border and step circle. S/M/L restores the original presets.
Callouts and step labels continue to fit inside their shapes; their saved font
size remains the preferred size, even when fitting requires smaller text.

Selecting or editing a callout or text label shows the same floating text toolbar
as the main canvas: size, bold, indent, left/center/right alignment and text colors.
These settings apply to the whole annotation, not selected characters. The toolbar
follows the image while zooming or panning and never appears in PNG/Copy output.
Existing callouts remain centered and text labels left-aligned unless changed.
Step numbers keep the separate numeric size controls.

Fit / Ctrl+0 shows the whole image; 100% / Ctrl+1 uses actual image pixels.
Use +/- or Ctrl+wheel to zoom, Space+drag or middle-drag to pan, Ctrl/Cmd+D to
duplicate, and arrow keys to move a selection by one source pixel (Shift: ten).
Ctrl/Cmd+Z, Shift+Z or Y undo/redo; Ctrl/Cmd+S saves PNG and Ctrl/Cmd+C copies PNG
when not typing. Text-tool clicks and double-clicks re-edit labels. Enter finishes,
Shift+Enter adds a line, and Escape cancels. Unsaved edits require confirmation
before dismissal. PNG/Copy use the same renderer as the preview; Notes and JSON
retain editable text settings. Blur is pixelation, not secure redaction.

## Release workflow

1. Bump `src\version.ts` and prepend a dated classification to
   `releases\release-records.json`. Choose `ui` or `functionality` and describe
   the concrete `userImpact` only for a new product feature or genuine product
   enhancement. Restoring broken or expected behavior is a bug fix, not a
   product update: choose `fix` with a `reason` for bug-fix-only releases.
   Choose `internal` with a `reason` for
   development, packaging, CI, test, documentation or release-policy maintenance.
2. Only product-update `ui`/`functionality` releases get an entry in
   `src\updates\release-history.json`, all seven translations in
   `src\i18n\strings-updates.json` and real reviewed before/after PNGs in
   `src\updates\release-images`. Use synthetic diagrams, never customer data.
   Only New feature, Appearance, Usability and Performance categories are
   permitted. Fix is archive-only. Bug-fix and internal releases need none of
   these public artifacts and must not appear in What's new. Mixed releases
   describe only the new product update, never accompanying fixes. Do not
   relabel a bug fix as a feature or enhancement to pass the gate.
3. Keep the common `UpdatesDialog.tsx` / `updates.css` presentation and genuine
   older product entries. Do not add per-release styles or manufacture an
   announcement for fixes or internal work. Content and product impact require review.
4. Run the following from this folder:

```powershell
npm run typecheck
npm run lint
npm run release:seal
npm run build
```

The build checks the seal before producing output, stages the full package in
`.release\builds\<id>\package`, and prints its `index.html` path. **It never
changes the installed app.** Open and review that candidate, then run:

```powershell
npm run release:verify
npm run release:publish
```

The audience check is enforced by Vite and the release validator: missing or
unknown classifications, blank product impact, public Fix categories, public
entries classified as `fix` or `internal`, missing product entries and nonpublic
PNGs in the public image folder are errors. Bundle checks reject archived
nonpublic copy/images. Categories enforce the declared policy, not the meaning
of prose; authors must never disguise a bug fix as a product enhancement.
The application's version may be newer than the latest public history entry.
The dialog header, version selector and New badge follow product updates only;
bug-fix-only and internal builds do not create a badge.

At startup, an unread product update previews the existing What's new dialog
once per browser for five visible seconds. Clicking, scrolling or using the
keyboard keeps it open until dismissed; hidden-tab time does not count.
Manual viewing has no timer. Preference-storage errors are reported, and
another open dialog is never interrupted. Diagram data and editing state are
unchanged by the preview.

If the user explicitly authorizes withdrawing a previously published bug-fix or internal
announcement, preserve its original `entry.json`, `strings.json` and PNGs under
`releases\archive\<version>`. Change its classification to `fix` or `internal`,
as appropriate, and record `withdrawnIn` as the new correction version. Remove
its public entry and unshared translations/images, not the application fix.
Original entry/image hashes remain sealed; never edit the lock or silently
remove a genuine product update.

For an explicitly authorized correction to a genuine product announcement,
preserve its original `entry.json`, `strings.json` and PNGs under
`releases\archive\<version>` and set `correctedIn` on its product classification
to a newer fix/internal release. Keep the public product version/category and
correct only its approved copy/images. The release tool preserves the original
published hashes and separately seals the corrected entry, images and
translations. Corrected after images can identify an actual later app version
up to the correction release. This maintenance creates no new feature
announcement or unread badge; do not hand-edit the lock.

`release:verify` runs release-history, runtime, launcher, offline app, history,
All Icons, Settings, group header editing, shape text formatting, Database shapes and the supplied image-shape artwork,
connected-shape and overlapping-object selection, tab order, transparent controls, workspace menus/backgrounds, Save/Load JSON, screenshot,
retired-video absence and canvas-motion checks. Logs and `accepted.json` stay beside the
candidate. The individual `test:*` commands normally target the installed app;
most test files also accept an explicit entry HTML argument.

`release:publish` accepts only that exact verified candidate and source. It
refuses installed files changed since the build, backs up changed files, updates
the parent package, checks the installed app, and advances the release lock.
Failure restores only files still matching this publication's own writes;
concurrent edits are retained and reported. Backup/report files remain under
the candidate directory. Do not delete those records until the release is
accepted.

If an unpublished input changes, review it, re-seal, rebuild and re-verify.
Published source, entries and images cannot be silently re-sealed under the
same version. A new version is required. Never edit the lock to bypass this.
If `.release\operation.lock` survives an interrupted process, inspect its PID
and confirm that process has stopped before deleting just that lock.

## Sharing or moving the project

Copy the whole parent project, including this folder, `package`, `releases`, the source,
lockfile, tests, notices and license files. Exclude `node_modules`, `.release`
and temporary test artifacts. On the recipient's computer, run the setup
commands above. No machine-specific path, original folder name, original Azure
icon download, original source tree or sibling demo is needed for a normal
build. Runtime-only recipients can omit `development`; they can run the app
but do not have its editable source or release gates.

Production and demo versions may differ. Never synchronize the demo or publish
to a remote repository unless the user explicitly requests it.
