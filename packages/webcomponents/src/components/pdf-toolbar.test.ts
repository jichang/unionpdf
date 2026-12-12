import { createMockPdfDocument, createMockPdfEngine } from '@unionpdf/engines';
import { PdfAnnotationObject, PdfTaskHelper, Rotation } from '@unionpdf/models';
import { PdfApplicationContext, defaultStrings } from '../core/context';
import {
  PdfApplicatinPluginKey,
  PdfApplicationMode,
} from '../core/application.configuration';
import { PdfEditorTool, StackStatus } from '../core/editor';
import { PdfToolbarElement } from './pdf-toolbar';
import './pdf-editor';

describe('pdf-toolbar parity', () => {
  let ctx: PdfApplicationContext;
  let host: HTMLElement;
  let toolbar: PdfToolbarElement;
  let shadow: ShadowRoot;

  function button(label: string, root: ParentNode = shadow) {
    const result = [...root.querySelectorAll('button')].find(
      (item) => item.textContent === label,
    );
    if (!result) throw new Error(`Missing button: ${label}`);
    return result;
  }

  function queueTransform(id = 'transform') {
    const engine = ctx.engine ?? createMockPdfEngine();
    const doc = ctx.doc ?? createMockPdfDocument();
    ctx.engine = engine;
    ctx.doc = doc;
    let annotations: PdfAnnotationObject[] = [];
    engine.getPageAnnotations(doc, doc.pages[0], 1, Rotation.Degree0).wait(
      (value) => {
        annotations = value;
      },
      (error) => {
        throw error;
      },
    );
    ctx.editor.exec({
      id,
      action: 'transform',
      page: doc.pages[0],
      annotation: annotations[0],
      params: { offset: { x: 10, y: 20 }, scale: { width: 2, height: 3 } },
    });
  }

  beforeEach(() => {
    ctx = new PdfApplicationContext();
    host = document.createElement('div');
    Object.defineProperty(host, '__pdfContext', { value: ctx });
    document.body.appendChild(host);
    toolbar = new PdfToolbarElement();
    host.appendChild(toolbar);
    shadow = toolbar.shadowRoot!;
  });

  afterEach(() => {
    host.remove();
    ctx.destroy();
  });

  it('updates navigation and plugins without replacing focused controls or open menus', () => {
    const tools = button('Tools');
    tools.click();
    tools.focus();
    const input = shadow.querySelector<HTMLInputElement>(
      '.pdf__toolbar__scalefactor',
    )!;
    input.focus();
    ctx.setScaleFactor(2);
    expect(shadow.querySelector('.pdf__toolbar__scalefactor')).toBe(input);
    expect(shadow.activeElement).toBe(input);
    expect(input.value).toBe('2');
    // Moving focus out closes the menu, but configuration changes alone do not.
    tools.click();
    ctx.setRotation(Rotation.Degree90);
    ctx.showPlugin(PdfApplicatinPluginKey.Metadata);
    expect(button('Tools')).toBe(tools);
    expect(tools.getAttribute('aria-expanded')).toBe('true');
    expect(button('Metadata').classList.contains('active')).toBe(true);
    ctx.doc = createMockPdfDocument();
    ctx.currPageIndex = 4;
    const page = shadow.querySelector<HTMLInputElement>('.pdf__toolbar__page')!;
    expect(page.value).toBe('5');
    expect(page.max).toBe('10');
  });

  it('honors dynamic plugin enablement and localization', () => {
    ctx.plugins[PdfApplicatinPluginKey.Search].isEnabled = false;
    ctx.configProvider.setScaleFactor(1);
    expect(
      [...shadow.querySelectorAll('button')].some(
        (item) => item.textContent === 'Search',
      ),
    ).toBe(false);
    ctx.plugins[PdfApplicatinPluginKey.Search].isEnabled = true;
    ctx.configProvider.setScaleFactor(1);
    expect(button('Search')).toBeDefined();
    ctx.plugins[PdfApplicatinPluginKey.Toolbar].isEnabled = false;
    ctx.configProvider.setScaleFactor(1);
    expect(toolbar.hidden).toBe(true);
    expect(shadow.querySelector('.pdf__toolbar')).toBeNull();
    ctx.plugins[PdfApplicatinPluginKey.Toolbar].isEnabled = true;
    ctx.configProvider.setScaleFactor(1);
    ctx.strings = { ...defaultStrings, toolbarTools: 'PDF tools' };
    expect(toolbar.hidden).toBe(false);
    expect(button('PDF tools')).toBeDefined();
  });

  it('applies zoom and page input immediately, matching React onChange', () => {
    const scale = shadow.querySelector<HTMLInputElement>(
      '.pdf__toolbar__scalefactor',
    )!;
    const page = shadow.querySelector<HTMLInputElement>('.pdf__toolbar__page')!;
    const navigate = jest.fn();
    ctx.addNavigatorListener('test', navigate);
    scale.focus();
    scale.value = '1.5';
    scale.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ctx.scaleFactor).toBe(1.5);
    expect(shadow.activeElement).toBe(scale);
    page.value = '3';
    page.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ctx.currPageIndex).toBe(2);
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          destination: expect.objectContaining({ pageIndex: 2 }),
        }),
      }),
      'PdfToolbarPagesItemGroup',
    );
    page.value = '';
    page.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ctx.currPageIndex).toBe(2);
  });

  it('dismisses menus on selection, outside click, and Escape with focus restoration', () => {
    const tools = button('Tools');
    const actions = button('Actions');
    tools.click();
    actions.click();
    expect(tools.getAttribute('aria-expanded')).toBe('false');
    expect(actions.getAttribute('aria-expanded')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(actions.getAttribute('aria-expanded')).toBe('false');
    expect(shadow.activeElement).toBe(actions);
    tools.click();
    button('Metadata').click();
    expect(tools.getAttribute('aria-expanded')).toBe('false');
    tools.click();
    document.body.dispatchEvent(
      new Event('pointerdown', { bubbles: true, composed: true }),
    );
    expect(tools.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps toolbar and editor tools synchronized and puts file actions on the right', () => {
    const editor = document.createElement('pdf-editor');
    host.appendChild(editor);
    button('Edit').click();
    const tools = shadow.querySelector('.pdf__toolbar__side--left')!;
    const actions = shadow.querySelector('.pdf__toolbar__side--right')!;
    expect(button('Annotation', tools)).toBeDefined();
    expect(button('Commit', actions)).toBeDefined();
    expect(button('Exit', actions)).toBeDefined();
    button('Fill Form', tools).click();
    expect(ctx.editor.tool).toBe(PdfEditorTool.FillForm);
    expect(editor.shadowRoot?.querySelector('h3')?.textContent).toBe(
      'Fill Form',
    );
    expect(editor.shadowRoot?.querySelector('button[data-tool]')).toBeNull();
    button('Fill Form', tools).click();
    expect(ctx.editor.tool).toBe(PdfEditorTool.Annotation);
    expect(button('Pencil', editor.shadowRoot!)).toBeDefined();
    ctx.editor.setTool(PdfEditorTool.Stamp);
    expect(button('Add Stamp', tools).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(editor.shadowRoot?.querySelector('canvas')).not.toBeNull();
    button('Exit', actions).click();
    expect(ctx.mode).toBe(PdfApplicationMode.View);
  });

  it('protects pending edits on exit, cancel, Escape, and discard', () => {
    button('Edit').click();
    queueTransform();
    button('Exit').click();
    const warning = shadow.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(warning.hidden).toBe(false);
    expect(ctx.mode).toBe(PdfApplicationMode.Edit);
    button('Cancel', warning).click();
    expect(warning.hidden).toBe(true);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Pending);
    button('Exit').click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(warning.hidden).toBe(true);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Pending);
    button('Exit').click();
    button('Discard', warning).click();
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
    expect(ctx.mode).toBe(PdfApplicationMode.View);
  });

  it('waits for successful commits before exiting and keeps failed edits recoverable', async () => {
    const task = PdfTaskHelper.create<boolean>();
    const transform = jest.fn(() => task);
    ctx.engine = createMockPdfEngine({ transformPageAnnotation: transform });
    button('Edit').click();
    queueTransform();
    button('Exit').click();
    const warning = shadow.querySelector<HTMLElement>('[role="dialog"]')!;
    button('Commit', warning).click();
    expect(ctx.mode).toBe(PdfApplicationMode.Edit);
    expect(button('Discard', warning).disabled).toBe(true);
    task.resolve(false);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(ctx.mode).toBe(PdfApplicationMode.Edit);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Pending);
    expect(warning.querySelector('[role="alert"]')?.textContent).toContain(
      'could not apply',
    );
    transform.mockReturnValue(PdfTaskHelper.resolve(true));
    button('Commit', warning).click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(ctx.mode).toBe(PdfApplicationMode.View);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
  });
});
