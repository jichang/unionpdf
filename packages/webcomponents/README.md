# @unionpdf/webcomponents

Framework-agnostic Web Components for rendering and editing PDF files in the browser. This package provides the same features as `@unionpdf/react` but uses native Custom Elements, making it usable with any framework or vanilla JavaScript.

## Features

- **PDF Viewing** – Render PDF pages with canvas, text selection, and annotations
- **Navigation** – Page navigation, bookmarks, thumbnails
- **Search** – Full-text search with match flags
- **Metadata** – View PDF metadata
- **Attachments** – List and download PDF attachments
- **Signatures** – View PDF signatures
- **Editor** – Edit annotations, stamps, and forms
- **Toolbar** – Configurable toolbar with plugin toggle buttons
- **Download / Print** – Save and print PDF documents
- **Theming** – CSS custom properties for styling
- **No framework dependency** – Works with vanilla JS, React, Vue, Angular, Svelte, etc.

## Installation

```bash
npm install @unionpdf/webcomponents @unionpdf/models @unionpdf/engines
```

## Usage

```html
<script type="module">
  import '@unionpdf/webcomponents';
  import { PdfiumEngine } from '@unionpdf/engines';

  const engine = new PdfiumEngine(/* ... */);
  const app = document.querySelector('pdf-application');
  app.engine = engine;
  app.file = { name: 'sample.pdf', content: arrayBuffer };
  app.password = '';
</script>

<pdf-application>
  <pdf-toolbar slot="toolbar"></pdf-toolbar>
  <pdf-pages slot="content">
    <template data-layer="canvas"></template>
    <template data-layer="text"></template>
    <template data-layer="annotations"></template>
  </pdf-pages>
  <pdf-thumbnails slot="sidebar"></pdf-thumbnails>
  <pdf-bookmarks slot="sidebar"></pdf-bookmarks>
  <pdf-search slot="sidebar"></pdf-search>
  <pdf-metadata slot="sidebar"></pdf-metadata>
  <pdf-attachments slot="sidebar"></pdf-attachments>
  <pdf-signatures slot="sidebar"></pdf-signatures>
  <pdf-downloader></pdf-downloader>
  <pdf-printer></pdf-printer>
</pdf-application>
```

## Responsive layout

Components adapt to their container width, including narrow embedded viewers:
toolbar side controls collapse into Tools and Actions dropdowns at container
widths up to 48rem, leaving navigation, zoom, and rotation visible. Wider toolbars
show their controls inline. Dropdowns support Escape and outside-click dismissal;
customize their labels with the optional `toolbarTools` and `toolbarActions`
strings. Editor controls wrap, table values wrap, thumbnail columns shrink,
and download/print dialogs stay within the viewport with scrollable content.
PDF pages keep their selected zoom and scroll inside `<pdf-pages>` rather than
stretching the surrounding layout.

The toolbar follows the React toolbar's view/edit layout: edit mode shows
Annotation, Fill Form, Extract, and Add Stamp under Tools, with Commit and Exit
under Actions. Zoom, rotation, navigation, and plugin visibility updates preserve
the existing controls and focus. Zoom and page inputs apply as you type, matching
React's `onChange`. Disabled plugins are omitted.

The toolbar and `<pdf-editor>` share `element.ctx.editor` state. Custom editing
layers can queue typed `Operation` objects with `editor.exec(operation)`, inspect
pending operations with `queryByPageIndex`, and use `undo`, `redo`, or `discard`.
Tool selection uses `setTool` / `toggleTool`; toggling the current tool returns to
Annotation. Exit prompts to commit or discard pending edits; Cancel and Escape
keep them. Commit awaits engine results before leaving edit mode. Failures show
an alert and emit `pdf-toolbar-editor-error` with `{ error }`, retaining unapplied
operations for retry. Successful actions emit `pdf-toolbar-commit-editor`,
`pdf-toolbar-discard-editor`, and `pdf-toolbar-exit-editor`.

`<pdf-editor>` displays tool-specific controls rather than repeating the main
toolbar's tool buttons:

- **Annotation**: choose Selection to move, resize, or remove annotations, or
  Pencil to draw ink directly on a page. Undo and Redo operate on pending edits.
- **Fill Form**: edit highlighted text, checkbox/radio, and choice fields on the
  page. Read-only fields remain disabled; pages without editable fields show a
  message.
- **Extract**: select pages and download either a PDF or extracted text.
- **Add Stamp**: draw a stamp, choose Create Stamp, then click a page to place it.

Page editing layers are enabled automatically in edit mode, independently of
the configured viewing layers. Pending annotations and form values are previewed
before Commit; Discard restores the document's original state. Editor errors are
displayed in the panel and emit `pdf-editor-error`.

Set a width and height on your viewer layout. Flex/grid wrappers around
`<pdf-pages>` should use `min-width: 0` and `min-height: 0`. Sidebar placement is
controlled by the host application; the demo stacks it above the pages on
screens up to 600px wide.

## Custom Elements

| Element             | Description                                                          |
| ------------------- | -------------------------------------------------------------------- |
| `<pdf-application>` | Root container, provides engine, document, and configuration context |
| `<pdf-pages>`       | Renders PDF pages with configurable layers                           |
| `<pdf-toolbar>`     | Toolbar with plugin toggles, navigation, and file actions            |
| `<pdf-thumbnails>`  | Page thumbnail panel                                                 |
| `<pdf-bookmarks>`   | Bookmark tree panel                                                  |
| `<pdf-search>`      | Search panel                                                         |
| `<pdf-metadata>`    | Metadata panel                                                       |
| `<pdf-attachments>` | Attachments panel                                                    |
| `<pdf-signatures>`  | Signatures panel                                                     |
| `<pdf-downloader>`  | Download dialog                                                      |
| `<pdf-printer>`     | Print dialog                                                         |
| `<pdf-editor>`      | Editor panel                                                         |

## Testing

Run commands from the repository root:

```bash
npm run build --workspace=@unionpdf/webcomponents
npm run test --workspace=@unionpdf/webcomponents
npx playwright install
npm run e2e --workspace=@unionpdf/webcomponents
```

Jest discovers unit tests under `src`; Playwright runs browser tests under
`tests`.

Playwright browser binaries are installed separately from npm dependencies. For
Firefox-only testing, run `npx playwright install firefox` followed by
`npm run e2e --workspace=@unionpdf/webcomponents -- --project=firefox`.

The build also syntax-checks the generated ESM and CommonJS entry points, catching invalid
bundles such as duplicate exports before publishing.

## License

MIT
