import { PdfTask } from '@unionpdf/models';
import { PdfBaseElement } from '../core/base-element';
import {
  PdfApplicatinPluginKey,
  PdfApplicationMode,
} from '../core/application.configuration';
import { PdfAnnotationTool, PdfEditorTool } from '../core/editor';
import { PANEL_STYLES } from '../core/styles';
export { PdfAnnotationTool, PdfEditorTool } from '../core/editor';

const STYLES = `
${PANEL_STYLES}
:host { display: block; }
[hidden] { display: none !important; }
.pdf__editor__panel { padding: 8px; max-height: 35vh; overflow: auto; }
.pdf__editor__controls { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
button { padding: 4px 8px; border: 1px solid #ccc; background: #fff; border-radius: 3px; cursor: pointer; }
button.active { background: #0078d4; color: #fff; }
button:disabled { cursor: default; opacity: .5; }
p { margin: 4px 0; }
.pdf__editor__extractor__pages { display: flex; flex-wrap: wrap; gap: 8px; max-height: 12rem; overflow: auto; padding: 8px 0; }
.pdf__editor__stamp__drawing { display: block; width: 320px; max-width: 100%; height: auto; border: 1px solid #ccc; touch-action: none; background: #fff; }
[role="alert"] { color: #b00; }
`;

/** Tool-specific controls; the main toolbar owns the tool selector. */
export class PdfEditorElement extends PdfBaseElement {
  private _shadow = this.attachShadow({ mode: 'open' });
  private _panel: HTMLDivElement | null = null;
  private _content: HTMLDivElement | null = null;
  private _alert: HTMLParagraphElement | null = null;
  private _selectedPages = new Set<number>();
  private _urls = new Set<string>();
  private _extracting = false;
  private _tool: PdfEditorTool | null = null;
  private _stampHasInk = false;

  protected onContextReady() {
    this._shadow.innerHTML = '';
    const style = document.createElement('style');
    style.textContent = STYLES;
    this._panel = document.createElement('div');
    this._panel.className = 'pdf__editor__panel';
    this._content = document.createElement('div');
    this._alert = document.createElement('p');
    this._alert.setAttribute('role', 'alert');
    this._alert.hidden = true;
    this._panel.append(this._content, this._alert);
    this._shadow.append(style, this._panel);
    this.listen('plugins', () => this.updateVisibility());
    this.listen('mode', () => this.updateVisibility());
    this.listen('editorTool', () => this.renderContent());
    this.listen('editor', () => this.updateControls());
    this.listen('editorSelection', () => this.updateControls());
    this.listen('editorError', () => this.showError());
    this.listen('editorFormFields', () => this.updateFormHint());
    this.listen('currPageIndex', () => this.updateFormHint());
    this.listen('strings', () => this.renderContent(true));
    this.listen('doc', () => {
      this._selectedPages.clear();
      this.renderContent(true);
    });
    document.addEventListener('keydown', this.handleKey);
    this.renderContent();
    this.updateVisibility();
  }

  disconnectedCallback() {
    document.removeEventListener('keydown', this.handleKey);
    for (const url of this._urls) URL.revokeObjectURL(url);
    this._urls.clear();
    super.disconnectedCallback();
  }

  private handleKey = (event: KeyboardEvent) => {
    const ctx = this._ctx;
    if (
      !ctx ||
      ctx.mode !== PdfApplicationMode.Edit ||
      ctx.editor.isCommitting ||
      !this.parentElement ||
      !event.composedPath().includes(this.parentElement)
    )
      return;
    const target = event.composedPath()[0];
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    )
      return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) ctx.editor.redo();
        else ctx.editor.undo();
      } else if (event.key.toLowerCase() === 'y') {
        event.preventDefault();
        ctx.editor.redo();
      }
    }
  };

  private addButton(
    label: string,
    action: string,
    onClick: () => void,
    root: HTMLElement,
  ) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.action = action;
    button.addEventListener('click', onClick);
    root.appendChild(button);
    return button;
  }

  private renderContent(force = false) {
    const ctx = this._ctx;
    if (!ctx || !this._content) return;
    if (!force && this._tool === ctx.editor.tool) {
      this.updateControls();
      return;
    }
    this._tool = ctx.editor.tool;
    this._content.innerHTML = '';
    const title = document.createElement('h3');
    const controls = document.createElement('div');
    controls.className = 'pdf__editor__controls';
    this._content.append(title, controls);
    switch (ctx.editor.tool) {
      case PdfEditorTool.Annotation:
        title.textContent = ctx.strings.annotation;
        this.addButton(
          ctx.strings.selection,
          'selection',
          () => ctx.editor.setAnnotationTool(PdfAnnotationTool.Selection),
          controls,
        );
        this.addButton(
          ctx.strings.pencil,
          'pencil',
          () => ctx.editor.setAnnotationTool(PdfAnnotationTool.Pencil),
          controls,
        );
        this.addButton(
          ctx.strings.remove,
          'remove',
          () => {
            const selection = ctx.editor.selection;
            const page = ctx.doc?.pages.find(
              (page) => page.index === selection?.pageIndex,
            );
            if (!selection || !page) return;
            // The page layer handles the selected annotation's current geometry.
            this.dispatchEvent(
              new CustomEvent('pdf-editor-remove-selection', {
                bubbles: true,
                composed: true,
              }),
            );
            ctx.notify('editorRemoveSelection');
          },
          controls,
        );
        this.addHistoryButtons(controls);
        const hint = document.createElement('p');
        hint.className = 'pdf__editor__hint';
        this._content.appendChild(hint);
        break;
      case PdfEditorTool.FillForm:
        title.textContent = ctx.strings.fillForm;
        const formHint = document.createElement('p');
        formHint.className = 'pdf__editor__hint';
        this._content.appendChild(formHint);
        this.addHistoryButtons(controls);
        this.updateFormHint();
        break;
      case PdfEditorTool.Extract:
        title.textContent = ctx.strings.extract;
        this.renderExtractor(controls);
        break;
      case PdfEditorTool.Stamp:
        title.textContent = ctx.strings.stamps;
        this.renderStamp(controls);
        break;
    }
    this.updateControls();
  }

  private addHistoryButtons(root: HTMLElement) {
    const ctx = this._ctx!;
    this.addButton(
      ctx.strings.undo ?? 'Undo',
      'undo',
      () => ctx.editor.undo(),
      root,
    );
    this.addButton(
      ctx.strings.redo ?? 'Redo',
      'redo',
      () => ctx.editor.redo(),
      root,
    );
  }

  private renderExtractor(controls: HTMLElement) {
    const ctx = this._ctx!;
    const pages = document.createElement('div');
    pages.className = 'pdf__editor__extractor__pages';
    for (const page of ctx.doc?.pages ?? []) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = this._selectedPages.has(page.index);
      input.addEventListener('change', () => {
        if (input.checked) this._selectedPages.add(page.index);
        else this._selectedPages.delete(page.index);
        this.updateControls();
      });
      label.append(
        input,
        `${ctx.strings.editorPage ?? 'Page'} ${page.index + 1}`,
      );
      pages.appendChild(label);
    }
    this._content!.appendChild(pages);
    this.addButton(
      ctx.strings.extractPages,
      'extract-pages',
      () => this.extract(false),
      controls,
    );
    this.addButton(
      ctx.strings.extractText,
      'extract-text',
      () => this.extract(true),
      controls,
    );
  }

  private extract(text: boolean) {
    const ctx = this._ctx;
    if (
      !ctx?.engine ||
      !ctx.doc ||
      !this._selectedPages.size ||
      this._extracting
    )
      return;
    const doc = ctx.doc;
    const indexes = [...this._selectedPages].sort((a, b) => a - b);
    this._extracting = true;
    this.updateControls();
    const finish = () => {
      this._extracting = false;
      this.updateControls();
    };
    const success = (result: string | ArrayBuffer) => {
      finish();
      if (this._ctx !== ctx || ctx.doc !== doc) return;
      ctx.editor.clearError();
      const url = URL.createObjectURL(
        new Blob([result], { type: text ? 'text/plain' : 'application/pdf' }),
      );
      this._urls.add(url);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${doc.name.replace(/\.pdf$/i, '')}-extracted.${text ? 'txt' : 'pdf'}`;
      link.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        this._urls.delete(url);
      }, 0);
    };
    const failure = (error: unknown) => {
      finish();
      ctx.editor.reportError('extract', error);
    };
    const task: PdfTask<string> | PdfTask<ArrayBuffer> = text
      ? ctx.engine.extractText(doc, indexes)
      : ctx.engine.extractPages(doc, indexes);
    task.wait(success, failure);
  }

  private renderStamp(controls: HTMLElement) {
    const ctx = this._ctx!;
    const hint = document.createElement('p');
    hint.textContent =
      ctx.strings.editorStampHint ??
      'Draw a stamp, create it, then click a page to place it.';
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf__editor__stamp__drawing';
    canvas.width = 320;
    canvas.height = 100;
    canvas.setAttribute('aria-label', ctx.strings.createStamp);
    this._stampHasInk = false;
    let pointer: number | null = null;
    const position = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) * canvas.width) / rect.width,
        y: ((event.clientY - rect.top) * canvas.height) / rect.height,
      };
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || ctx.editor.isCommitting) return;
      const context = canvas.getContext('2d');
      if (!context) {
        ctx.editor.reportError(
          'stamp',
          new Error('A 2D canvas is required to draw stamps'),
        );
        return;
      }
      pointer = event.pointerId;
      canvas.setPointerCapture(pointer);
      const point = position(event);
      context.beginPath();
      context.moveTo(point.x, point.y);
      context.lineWidth = 2;
      context.lineCap = 'round';
    });
    canvas.addEventListener('pointermove', (event) => {
      if (pointer !== event.pointerId) return;
      const point = position(event);
      const context = canvas.getContext('2d')!;
      context.lineTo(point.x, point.y);
      context.stroke();
      this._stampHasInk = true;
    });
    const stop = (event: PointerEvent) => {
      if (pointer !== event.pointerId) return;
      if (canvas.hasPointerCapture(pointer))
        canvas.releasePointerCapture(pointer);
      pointer = null;
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    this._content!.append(hint, canvas);
    if (ctx.editor.stamp) {
      const context = canvas.getContext('2d');
      if (!context) {
        ctx.editor.reportError(
          'stamp',
          new Error('A 2D canvas is required to preview stamps'),
        );
      } else {
        canvas.width = ctx.editor.stamp.width;
        canvas.height = ctx.editor.stamp.height;
        context.putImageData(ctx.editor.stamp, 0, 0);
        this._stampHasInk = true;
        canvas.style.borderColor = '#0078d4';
      }
    }
    this.addButton(
      ctx.strings.createStamp,
      'create-stamp',
      () => {
        const context = canvas.getContext('2d');
        if (!context || !this._stampHasInk) {
          ctx.editor.reportError(
            'stamp',
            new Error(
              ctx.strings.editorEmptyStamp ??
                'Draw a stamp before creating it.',
            ),
          );
          return;
        }
        ctx.editor.setStamp(
          context.getImageData(0, 0, canvas.width, canvas.height),
        );
        this.dispatchEvent(
          new CustomEvent('pdf-editor-stamp-created', {
            bubbles: true,
            composed: true,
          }),
        );
        canvas.style.borderColor = '#0078d4';
      },
      controls,
    );
    this.addButton(
      ctx.strings.remove,
      'clear-stamp',
      () => {
        const context = canvas.getContext('2d');
        if (!context) {
          ctx.editor.reportError(
            'stamp',
            new Error('A 2D canvas is required to draw stamps'),
          );
          return;
        }
        context.clearRect(0, 0, canvas.width, canvas.height);
        this._stampHasInk = false;
        canvas.style.borderColor = '';
        ctx.editor.setStamp(null);
      },
      controls,
    );
    this.addHistoryButtons(controls);
  }

  private updateFormHint() {
    const ctx = this._ctx;
    const hint = this._content?.querySelector('.pdf__editor__hint');
    if (!ctx || !hint || ctx.editor.tool !== PdfEditorTool.FillForm) return;
    hint.textContent =
      ctx.editor.formFieldCounts.get(ctx.currPageIndex) === 0
        ? (ctx.strings.editorNoForms ??
          'This page has no editable form fields.')
        : (ctx.strings.editorFormHint ??
          'Edit the highlighted form fields on the page.');
  }

  private updateControls() {
    const ctx = this._ctx;
    if (!ctx || !this._content) return;
    if (this._alert && !ctx.editor.error) {
      this._alert.hidden = true;
      this._alert.textContent = '';
    }
    for (const button of this._content.querySelectorAll<HTMLButtonElement>(
      'button[data-action]',
    )) {
      const action = button.dataset.action;
      button.disabled =
        ctx.editor.isCommitting ||
        (action === 'undo' && !ctx.editor.canUndo) ||
        (action === 'redo' && !ctx.editor.canRedo) ||
        (action === 'remove' && !ctx.editor.selection) ||
        (action?.startsWith('extract-') === true &&
          (!ctx.engine ||
            !ctx.doc ||
            !this._selectedPages.size ||
            this._extracting));
      if (action === 'selection' || action === 'pencil') {
        const active =
          ctx.editor.annotationTool ===
          (action === 'selection'
            ? PdfAnnotationTool.Selection
            : PdfAnnotationTool.Pencil);
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      }
    }
    if (ctx.editor.tool === PdfEditorTool.Annotation) {
      const hint = this._content.querySelector('.pdf__editor__hint')!;
      hint.textContent =
        ctx.editor.annotationTool === PdfAnnotationTool.Pencil
          ? (ctx.strings.editorPencilHint ??
            'Draw on a page to add an ink annotation.')
          : (ctx.strings.editorSelectionHint ??
            'Select an annotation to move, resize, or remove it.');
    }
  }

  private showError() {
    if (!this._alert || !this._ctx) return;
    this._alert.hidden = !this._ctx.editor.error;
    this._alert.textContent = this._ctx.editor.error;
    if (!this._ctx.editor.error) return;
    this.dispatchEvent(
      new CustomEvent('pdf-editor-error', {
        detail: { message: this._ctx.editor.error },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private updateVisibility() {
    if (!this._panel || !this._ctx) return;
    const config = this._ctx.plugins[PdfApplicatinPluginKey.Editor];
    this._panel.hidden =
      !config.isEnabled ||
      !config.isVisible ||
      this._ctx.mode !== PdfApplicationMode.Edit;
  }
}

customElements.define('pdf-editor', PdfEditorElement);
