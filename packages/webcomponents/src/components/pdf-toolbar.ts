import { PdfBaseElement } from '../core/base-element';
import {
  PdfApplicatinPluginKey,
  PdfApplicationMode,
} from '../core/application.configuration';
import { PdfZoomMode, Rotation } from '@unionpdf/models';
import { HOST_STYLES } from '../core/styles';
import { PdfEditorTool, StackStatus } from '../core/editor';

const STYLES = `
${HOST_STYLES}
:host {
  display: block;
}
:host([hidden]), [hidden] {
  display: none !important;
}
.pdf__toolbar__warning {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  justify-content: center;
  align-items: center;
  background: #0008;
}
.pdf__toolbar__warning__content {
  padding: 24px;
  background: #fff;
  max-width: 100%;
  max-height: 100%;
  overflow: auto;
}
.pdf__toolbar {
  container: pdf-toolbar / inline-size;
  display: flex;
  align-items: center;
  padding: 4px 8px;
  gap: 4px;
  border-bottom: 1px solid #ddd;
  background: #f8f8f8;
  flex-wrap: wrap;
}
.pdf__toolbar__item__group {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  max-width: 100%;
  align-items: center;
  gap: 4px;
}
.pdf__toolbar__item__group--left {
  flex: 1 1 auto;
}
.pdf__toolbar__item__group--center {
  flex: 0 1 auto;
}
.pdf__toolbar__item__group--right {
  flex: 1 1 auto;
  justify-content: flex-end;
}
button {
  cursor: pointer;
  padding: 4px 8px;
  border: 1px solid #ccc;
  background: #fff;
  border-radius: 3px;
  font-size: 12px;
}
button:hover {
  background: #eee;
}
button.active {
  background: #ddd;
}
select, input {
  padding: 3px 6px;
  border: 1px solid #ccc;
  border-radius: 3px;
  font-size: 12px;
}
input[type="number"] {
  width: 60px;
}
.pdf__toolbar__side {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
}
.pdf__toolbar__menu__toggle {
  display: none;
}
.pdf__toolbar__menu__items {
  display: contents;
}
@container pdf-toolbar (max-width: 48rem) {
  .pdf__toolbar__side {
    position: relative;
    flex: 0 0 auto;
    align-self: flex-start;
  }
  .pdf__toolbar__menu__toggle {
    display: block;
  }
  .pdf__toolbar__item__group--center {
    flex: 1 1 0;
  }
  .pdf__toolbar__menu__items > .pdf__toolbar__item__group {
    display: none;
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 1;
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    width: max-content;
    min-width: 10rem;
    max-width: calc(100cqw - 1rem);
    max-height: min(24rem, 60vh);
    overflow: auto;
    padding: 8px;
    border: 1px solid #ccc;
    background: #fff;
    box-shadow: 0 4px 8px #0003;
  }
  .pdf__toolbar__menu__items[data-open="true"] > .pdf__toolbar__item__group {
    display: flex;
  }
  .pdf__toolbar__side--right .pdf__toolbar__menu__items > .pdf__toolbar__item__group {
    left: auto;
    right: 0;
  }
}
`;

const PDF_NAVIGATOR_SOURCE_TOOLBAR = 'PdfToolbarPagesItemGroup';

/**
 * <pdf-toolbar> – toolbar with plugin toggles, page navigation, and file actions.
 */
export class PdfToolbarElement extends PdfBaseElement {
  private _shadow: ShadowRoot;
  private _toolbarEl: HTMLDivElement | null = null;
  private _mode: PdfApplicationMode | null = null;
  private _enabledPlugins = '';
  private _warning: HTMLDivElement | null = null;
  private _exitButton: HTMLButtonElement | null = null;

  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'open' });
  }

  protected onContextReady() {
    document.addEventListener('pointerdown', this.dismissMenus);
    document.addEventListener('keydown', this.handleEscape);
    this.render();
    this.listen('plugins', () => {
      this.updateButtons();
      this.emitEvent('pdf-toolbar-plugins-change', {
        plugins: this._ctx ? { ...this._ctx.plugins } : {},
      });
    });
    this.listen('mode', () => {
      if (this._mode !== this._ctx?.mode) this.render();
    });
    this.listen('strings', () => this.render());
    this.listen('editorTool', () => this.updateEditorButtons());
    this.listen('editor', () => this.updateEditorButtons());
    this.listen('doc', () => this.updateNavigation());
    this.listen('currPageIndex', () => this.updateNavigation());
    this.listen('scaleFactor', () => this.updateNavigation());
    this.listen('rotation', () => this.updateNavigation());
  }

  disconnectedCallback() {
    document.removeEventListener('pointerdown', this.dismissMenus);
    document.removeEventListener('keydown', this.handleEscape);
    super.disconnectedCallback();
  }

  private dismissMenus = (event: PointerEvent) => {
    if (!event.composedPath().includes(this)) {
      this.closeMenus();
    }
  };

  private handleEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (this._warning && !this._warning.hidden) {
        event.preventDefault();
        this.closeWarning();
        return;
      }
      const toggle = this._shadow.querySelector<HTMLButtonElement>(
        '.pdf__toolbar__menu__toggle[aria-expanded="true"]',
      );
      this.closeMenus();
      toggle?.focus();
    }
    if (event.key === 'Tab' && this._warning && !this._warning.hidden) {
      const buttons = [
        ...this._warning.querySelectorAll<HTMLButtonElement>(
          'button:not(:disabled)',
        ),
      ];
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && this._shadow.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && this._shadow.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
  };

  private closeMenus() {
    for (const toggle of this._shadow.querySelectorAll(
      '.pdf__toolbar__menu__toggle',
    )) {
      toggle.setAttribute('aria-expanded', 'false');
    }
    for (const items of this._shadow.querySelectorAll<HTMLElement>(
      '.pdf__toolbar__menu__items',
    )) {
      items.dataset.open = 'false';
    }
  }

  private createSide(
    group: HTMLElement,
    side: 'left' | 'right',
    label: string,
  ) {
    const container = document.createElement('div');
    container.className = `pdf__toolbar__side pdf__toolbar__side--${side}`;
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pdf__toolbar__menu__toggle';
    toggle.textContent = label;
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', `pdf-toolbar-${side}-items`);
    const items = document.createElement('div');
    items.id = `pdf-toolbar-${side}-items`;
    items.className = 'pdf__toolbar__menu__items';
    items.dataset.open = 'false';
    items.appendChild(group);
    toggle.addEventListener('click', () => {
      const isOpen = toggle.getAttribute('aria-expanded') === 'true';
      this.closeMenus();
      toggle.setAttribute('aria-expanded', String(!isOpen));
      items.dataset.open = String(!isOpen);
    });
    items.addEventListener('click', (event) => {
      if (
        event.target instanceof Element &&
        event.target.closest('button, a')
      ) {
        this.closeMenus();
      }
    });
    container.addEventListener('focusout', (event) => {
      if (
        !(event.relatedTarget instanceof Node) ||
        !container.contains(event.relatedTarget)
      ) {
        toggle.setAttribute('aria-expanded', 'false');
        items.dataset.open = 'false';
      }
    });
    container.append(toggle, items);
    return container;
  }

  private emitEvent(name: string, detail: Record<string, unknown>) {
    this.dispatchEvent(
      new CustomEvent(name, { bubbles: true, composed: true, detail }),
    );
  }

  private render() {
    const ctx = this._ctx;
    if (!ctx) return;

    this._shadow.innerHTML = '';
    this._mode = ctx.mode;
    this._enabledPlugins = this.enabledPlugins();
    this._warning = null;
    this._exitButton = null;
    this._toolbarEl = null;
    this.hidden = !ctx.plugins[PdfApplicatinPluginKey.Toolbar].isEnabled;
    if (this.hidden) return;

    const style = document.createElement('style');
    style.textContent = STYLES;
    this._shadow.appendChild(style);

    const toolbar = document.createElement('div');
    toolbar.className = 'pdf__toolbar';
    toolbar.setAttribute('role', 'toolbar');
    this._toolbarEl = toolbar;

    if (ctx.mode === PdfApplicationMode.View) {
      // Plugin toggle group (left)
      const pluginGroup = document.createElement('div');
      pluginGroup.className =
        'pdf__toolbar__item__group pdf__toolbar__item__group--left';
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Metadata,
        ctx.strings.metadata,
      );
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Bookmarks,
        ctx.strings.bookmarks,
      );
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Thumbnails,
        ctx.strings.thumbnails,
      );
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Attachments,
        ctx.strings.attchments,
      );
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Signatures,
        ctx.strings.signatures,
      );
      this.addPluginButton(
        pluginGroup,
        PdfApplicatinPluginKey.Search,
        ctx.strings.search,
      );
      toolbar.appendChild(
        this.createSide(
          pluginGroup,
          'left',
          ctx.strings.toolbarTools ?? 'Tools',
        ),
      );
    } else {
      // Editor operation group (left)
      const editorGroup = document.createElement('div');
      editorGroup.className =
        'pdf__toolbar__item__group pdf__toolbar__item__group--left';

      const tools = [
        { tool: PdfEditorTool.Annotation, label: ctx.strings.annotation },
        { tool: PdfEditorTool.FillForm, label: ctx.strings.fillForm },
        { tool: PdfEditorTool.Extract, label: ctx.strings.extract },
        { tool: PdfEditorTool.Stamp, label: ctx.strings.addStamp },
      ];
      for (const { tool, label } of tools) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.dataset.editorTool = String(tool);
        button.addEventListener('click', () => {
          if (tool === PdfEditorTool.Annotation) ctx.editor.setTool(tool);
          else ctx.editor.toggleTool(tool);
          this.dispatchEvent(
            new CustomEvent('pdf-editor-tool-change', {
              detail: ctx.editor.tool,
              bubbles: true,
              composed: true,
            }),
          );
        });
        editorGroup.appendChild(button);
      }

      toolbar.appendChild(
        this.createSide(
          editorGroup,
          'left',
          ctx.strings.toolbarTools ?? 'Tools',
        ),
      );
    }

    // Page navigation group (center)
    const navGroup = document.createElement('div');
    navGroup.className =
      'pdf__toolbar__item__group pdf__toolbar__item__group--center';

    // Rotation select
    const rotationSelect = document.createElement('select');
    rotationSelect.className = 'pdf__toolbar__rotation';
    const rotationOptions = [
      { label: ctx.strings.rotate0Deg, value: '0' },
      { label: ctx.strings.rotate90Deg, value: '1' },
      { label: ctx.strings.rotate180Deg, value: '2' },
      { label: ctx.strings.rotate270Deg, value: '3' },
    ];
    for (const opt of rotationOptions) {
      const option = document.createElement('option');
      option.value = opt.value;
      option.textContent = opt.label;
      rotationSelect.appendChild(option);
    }
    rotationSelect.value = String(ctx.rotation);
    rotationSelect.addEventListener('change', () => {
      const rotation = parseInt(rotationSelect.value, 10) as Rotation;
      ctx.setRotation(rotation);
      this.emitEvent('pdf-toolbar-rotation-change', { rotation });
    });
    navGroup.appendChild(rotationSelect);

    // Scale factor input
    const scaleInput = document.createElement('input');
    scaleInput.type = 'number';
    scaleInput.className = 'pdf__toolbar__scalefactor';
    scaleInput.min = '0.25';
    scaleInput.max = '5';
    scaleInput.step = '0.25';
    scaleInput.value = String(ctx.scaleFactor);
    scaleInput.addEventListener('input', () => {
      const scaleFactor = Number(scaleInput.value);
      ctx.setScaleFactor(scaleFactor);
      this.emitEvent('pdf-toolbar-scale-change', { scaleFactor });
    });
    navGroup.appendChild(scaleInput);

    // Page number input
    const pageInput = document.createElement('input');
    pageInput.type = 'number';
    pageInput.className = 'pdf__toolbar__page';
    pageInput.min = '1';
    if (ctx.doc) pageInput.max = String(ctx.doc.pageCount);
    pageInput.value = String(ctx.currPageIndex + 1);
    pageInput.addEventListener('input', () => {
      const pageIndex = parseInt(pageInput.value, 10) - 1;
      if (!isNaN(pageIndex)) {
        ctx.gotoPage(
          {
            destination: {
              pageIndex,
              zoom: { mode: PdfZoomMode.Unknown },
              view: [],
            },
          },
          PDF_NAVIGATOR_SOURCE_TOOLBAR,
        );
        this.emitEvent('pdf-toolbar-page-change', { pageIndex });
      }
    });
    navGroup.appendChild(pageInput);

    toolbar.appendChild(navGroup);

    if (ctx.mode === PdfApplicationMode.View) {
      // File actions group (right)
      const fileGroup = document.createElement('div');
      fileGroup.className =
        'pdf__toolbar__item__group pdf__toolbar__item__group--right';
      this.addPluginButton(
        fileGroup,
        PdfApplicatinPluginKey.Editor,
        ctx.strings.edit,
      );
      this.addPluginButton(
        fileGroup,
        PdfApplicatinPluginKey.Downloader,
        ctx.strings.saveAs,
      );
      this.addPluginButton(
        fileGroup,
        PdfApplicatinPluginKey.Printer,
        ctx.strings.print,
      );
      toolbar.appendChild(
        this.createSide(
          fileGroup,
          'right',
          ctx.strings.toolbarActions ?? 'Actions',
        ),
      );
    }

    this._shadow.appendChild(toolbar);
    if (ctx.mode === PdfApplicationMode.Edit) {
      const fileGroup = document.createElement('div');
      fileGroup.className =
        'pdf__toolbar__item__group pdf__toolbar__item__group--right';
      const commit = document.createElement('button');
      commit.type = 'button';
      commit.textContent = ctx.strings.commit;
      commit.dataset.editorAction = 'commit';
      commit.addEventListener('click', () => void this.commitEditor());
      const exit = document.createElement('button');
      exit.type = 'button';
      exit.textContent = ctx.strings.exit;
      exit.dataset.editorAction = 'exit';
      exit.addEventListener('click', () => {
        if (ctx.editor.queryStatus() === StackStatus.Pending) {
          this.openWarning();
        } else {
          this.exitEditor();
        }
      });
      this._exitButton = exit;
      fileGroup.append(commit, exit);
      toolbar.appendChild(
        this.createSide(
          fileGroup,
          'right',
          ctx.strings.toolbarActions ?? 'Actions',
        ),
      );
      this.createWarning();
      this.updateEditorButtons();
    }
  }

  private enabledPlugins() {
    return Object.values(this._ctx?.plugins ?? {})
      .map((config) => config.isEnabled)
      .join(',');
  }

  private updateEditorButtons() {
    const editor = this._ctx?.editor;
    if (!editor) return;
    for (const button of this._shadow.querySelectorAll<HTMLButtonElement>(
      'button[data-editor-tool], button[data-editor-action]',
    )) {
      button.disabled = editor.isCommitting;
      if (button.dataset.editorTool !== undefined) {
        const active = Number(button.dataset.editorTool) === editor.tool;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
      }
    }
  }

  private createWarning() {
    const ctx = this._ctx;
    if (!ctx) return;
    const warning = document.createElement('div');
    warning.className = 'pdf__toolbar__warning';
    warning.hidden = true;
    warning.setAttribute('role', 'dialog');
    warning.setAttribute('aria-modal', 'true');
    warning.setAttribute('aria-label', ctx.strings.uncommittedWarning);
    const content = document.createElement('div');
    content.className = 'pdf__toolbar__warning__content';
    const title = document.createElement('p');
    title.textContent = ctx.strings.uncommittedWarning;
    content.appendChild(title);
    for (const [action, label] of [
      ['discard', ctx.strings.discard],
      ['commit', ctx.strings.commit],
      ['cancel', ctx.strings.cancel],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.dataset.editorAction = action;
      button.addEventListener('click', () => {
        if (action === 'commit') void this.commitEditor();
        else if (action === 'discard') {
          ctx.editor.discard();
          this.emitEvent('pdf-toolbar-discard-editor', {});
          this.exitEditor();
        } else this.closeWarning();
      });
      content.appendChild(button);
    }
    warning.appendChild(content);
    warning.addEventListener('click', (event) => {
      if (event.target === warning) this.closeWarning();
    });
    this._warning = warning;
    this._shadow.appendChild(warning);
  }

  private openWarning() {
    if (!this._warning) return;
    this._warning.hidden = false;
    if (this._toolbarEl) this._toolbarEl.inert = true;
    this._warning.querySelector<HTMLButtonElement>('button')?.focus();
  }

  private closeWarning() {
    if (!this._warning || this._ctx?.editor.isCommitting) return;
    this._warning.hidden = true;
    if (this._toolbarEl) this._toolbarEl.inert = false;
    const actions = this._toolbarEl?.querySelector<HTMLButtonElement>(
      '.pdf__toolbar__side--right > button',
    );
    if (actions && getComputedStyle(actions).display !== 'none')
      actions.focus();
    else this._exitButton?.focus();
  }

  private exitEditor() {
    this._ctx?.hidePlugin(PdfApplicatinPluginKey.Editor);
    this.emitEvent('pdf-toolbar-exit-editor', {});
  }

  private async commitEditor() {
    const ctx = this._ctx;
    if (!ctx || ctx.editor.isCommitting) return;
    const doc = ctx.doc;
    this._shadow.querySelector('[role="alert"]')?.remove();
    try {
      await ctx.editor.commit();
    } catch (error) {
      ctx.logger.error('PdfToolbar', 'commit', error);
      if (this._ctx !== ctx || ctx.doc !== doc) return;
      this.emitEvent('pdf-toolbar-editor-error', { error });
      const alert = document.createElement('p');
      alert.setAttribute('role', 'alert');
      alert.textContent =
        error instanceof Error ? error.message : ctx.strings.unknownError;
      const target =
        this._warning && !this._warning.hidden
          ? this._warning.querySelector('.pdf__toolbar__warning__content')
          : this._toolbarEl;
      target?.appendChild(alert);
      return;
    }
    if (
      this._ctx === ctx &&
      ctx.doc === doc &&
      ctx.mode === PdfApplicationMode.Edit
    ) {
      this.emitEvent('pdf-toolbar-commit-editor', {});
      this.exitEditor();
    }
  }

  private addPluginButton(
    container: HTMLElement,
    key: PdfApplicatinPluginKey,
    label: string,
  ) {
    const ctx = this._ctx;
    if (!ctx) return;

    const config = ctx.plugins[key];
    if (!config.isEnabled) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.dataset.pluginKey = String(key);
    if (config.isVisible) btn.classList.add('active');

    btn.addEventListener('click', () => {
      ctx.togglePlugin(key);
      this.emitEvent('pdf-toolbar-plugin-toggle', {
        pluginKey: key,
        isVisible: ctx.plugins[key]?.isVisible ?? false,
      });
    });

    container.appendChild(btn);
  }

  private updateButtons() {
    if (!this._ctx) return;
    if (this._enabledPlugins !== this.enabledPlugins()) {
      this.render();
      return;
    }
    if (!this._toolbarEl) return;
    const buttons = this._toolbarEl.querySelectorAll<HTMLButtonElement>(
      'button[data-plugin-key]',
    );
    for (const btn of buttons) {
      const key = Number(btn.dataset.pluginKey) as PdfApplicatinPluginKey;
      const config = this._ctx.plugins[key];
      btn.classList.toggle('active', config?.isVisible ?? false);
    }
  }

  private updateNavigation() {
    if (!this._toolbarEl || !this._ctx) return;

    const pageInput = this._toolbarEl.querySelector(
      '.pdf__toolbar__page',
    ) as HTMLInputElement;
    if (pageInput) {
      pageInput.value = String(this._ctx.currPageIndex + 1);
      if (this._ctx.doc) pageInput.max = String(this._ctx.doc.pageCount);
      else pageInput.removeAttribute('max');
    }

    const scaleInput = this._toolbarEl.querySelector(
      '.pdf__toolbar__scalefactor',
    ) as HTMLInputElement;
    if (scaleInput) {
      scaleInput.value = String(this._ctx.scaleFactor);
    }

    const rotationSelect = this._toolbarEl.querySelector(
      '.pdf__toolbar__rotation',
    ) as HTMLSelectElement;
    if (rotationSelect) {
      rotationSelect.value = String(this._ctx.rotation);
    }
  }
}

customElements.define('pdf-toolbar', PdfToolbarElement);
