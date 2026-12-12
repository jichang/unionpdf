import { createMockPdfDocument, createMockPdfEngine } from '@unionpdf/engines';
import {
  PDF_FORM_FIELD_FLAG,
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationObject,
  PdfAnnotationObjectStatus,
  PdfAnnotationSubtype,
  PdfTaskHelper,
  PdfWidgetAnnoObject,
  Rotation,
} from '@unionpdf/models';
import { PdfApplicationContext } from '../core/context';
import { PdfAnnotationTool, PdfEditorTool } from '../core/editor';
import { PdfPageEditor } from './pdf-page-editor';

describe('interactive page editor', () => {
  let ctx: PdfApplicationContext;
  let layer: PdfPageEditor;

  function mount() {
    layer = new PdfPageEditor(ctx, ctx.doc!.pages[0]);
    document.body.appendChild(layer.element);
    Object.defineProperties(layer.element, {
      setPointerCapture: { value: jest.fn() },
      hasPointerCapture: { value: () => false },
      releasePointerCapture: { value: jest.fn() },
    });
    layer.element.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 400,
      bottom: 200,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });
    layer.load();
  }

  function pointer(target: Element, type: string, x: number, y: number) {
    const event = new MouseEvent(type, {
      bubbles: true,
      button: 0,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: 1 });
    target.dispatchEvent(event);
  }

  beforeEach(() => {
    ctx = new PdfApplicationContext();
    ctx.engine = createMockPdfEngine({
      getPageAnnotations: () =>
        PdfTaskHelper.resolve<PdfAnnotationObject[]>([]),
    });
    ctx.doc = createMockPdfDocument();
    ctx.setScaleFactor(2);
    ctx.setRotation(Rotation.Degree90);
  });

  afterEach(() => {
    layer?.dispose();
    ctx.destroy();
  });

  it('draws ink in document coordinates and updates the preview on undo/redo', async () => {
    mount();
    ctx.editor.setAnnotationTool(PdfAnnotationTool.Pencil);
    pointer(layer.element, 'pointerdown', 100, 20);
    pointer(layer.element, 'pointermove', 140, 40);
    pointer(layer.element, 'pointerup', 180, 60);
    const operation = ctx.editor.queryByPageIndex(0)[0];
    expect(operation.action).toBe('create');
    expect(operation.annotation).toMatchObject({
      type: PdfAnnotationSubtype.INK,
      rect: { origin: { x: 10, y: 110 }, size: { width: 20, height: 40 } },
      inkList: [
        {
          points: [
            { x: 10, y: 150 },
            { x: 20, y: 130 },
            { x: 30, y: 110 },
          ],
        },
      ],
    });
    expect(layer.element.querySelector('polyline')).not.toBeNull();
    ctx.editor.undo();
    expect(layer.element.querySelector('.pdf__editor__annotation')).toBeNull();
    ctx.editor.redo();
    expect(layer.element.querySelector('polyline')).not.toBeNull();
    await ctx.editor.commit();
    expect(ctx.engine?.createPageAnnotation).toHaveBeenCalledWith(
      ctx.doc,
      ctx.doc?.pages[0],
      operation.annotation,
    );
  });

  it('moves and deletes selected annotations through real operations', () => {
    mount();
    ctx.editor.setAnnotationTool(PdfAnnotationTool.Pencil);
    pointer(layer.element, 'pointerdown', 100, 20);
    pointer(layer.element, 'pointerup', 180, 60);
    ctx.editor.setAnnotationTool(PdfAnnotationTool.Selection);
    const item = layer.element.querySelector<HTMLElement>(
      '.pdf__editor__annotation',
    )!;
    pointer(item, 'pointerdown', 140, 40);
    pointer(layer.element, 'pointerup', 180, 60);
    expect(ctx.editor.queryByPageIndex(0)[1]).toMatchObject({
      action: 'transform',
      params: { offset: { x: 10, y: -20 }, scale: { width: 1, height: 1 } },
    });
    item.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
    );
    expect(layer.element.querySelector('.pdf__editor__annotation')).toBeNull();
    expect(ctx.editor.queryByPageIndex(0)[2].action).toBe('remove');
  });

  it('cancels an incomplete stroke without creating an operation', () => {
    mount();
    ctx.editor.setAnnotationTool(PdfAnnotationTool.Pencil);
    pointer(layer.element, 'pointerdown', 100, 20);
    pointer(layer.element, 'pointermove', 140, 40);
    pointer(layer.element, 'pointercancel', 180, 60);
    expect(ctx.editor.queryByPageIndex(0)).toEqual([]);
    expect(layer.element.querySelector('.pdf__editor__stroke')).toBeNull();
  });

  it('edits form values without replacing the focused control and persists through commit', async () => {
    const widget: PdfWidgetAnnoObject = {
      id: 0,
      pageIndex: 0,
      type: PdfAnnotationSubtype.WIDGET,
      status: PdfAnnotationObjectStatus.Committed,
      rect: { origin: { x: 10, y: 20 }, size: { width: 60, height: 20 } },
      appearances: { normal: '', rollover: '', down: '' },
      field: {
        type: PDF_FORM_FIELD_TYPE.TEXTFIELD,
        flag: PDF_FORM_FIELD_FLAG.NONE,
        name: 'Name',
        alternateName: '',
        value: 'Initial',
        isChecked: false,
        options: [],
      },
    };
    const setValue = jest.fn(() => PdfTaskHelper.resolve(true));
    ctx.engine = createMockPdfEngine({
      getPageAnnotations: () =>
        PdfTaskHelper.resolve<PdfAnnotationObject[]>([widget]),
      setFormFieldValue: setValue,
    });
    ctx.editor.setTool(PdfEditorTool.FillForm);
    mount();
    const input = layer.element.querySelector<HTMLInputElement>('input')!;
    input.focus();
    input.value = 'Updated';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(layer.element.querySelector('input')).toBe(input);
    expect(document.activeElement).toBe(input);
    ctx.editor.undo();
    expect(input.value).toBe('Initial');
    ctx.editor.redo();
    expect(input.value).toBe('Updated');
    await ctx.editor.commit();
    expect(setValue).toHaveBeenCalledWith(ctx.doc, ctx.doc?.pages[0], widget, {
      kind: 'text',
      text: 'Updated',
    });
  });

  it('keeps radio groups exclusive and commits the latest selection regardless of annotation ID order', async () => {
    const radios: PdfWidgetAnnoObject[] = [0, 1].map((id) => ({
      id,
      pageIndex: 0,
      type: PdfAnnotationSubtype.WIDGET,
      status: PdfAnnotationObjectStatus.Committed,
      rect: {
        origin: { x: 10 + id * 30, y: 20 },
        size: { width: 20, height: 20 },
      },
      appearances: { normal: '', rollover: '', down: '' },
      field: {
        type: PDF_FORM_FIELD_TYPE.RADIOBUTTON,
        flag: PDF_FORM_FIELD_FLAG.NONE,
        name: 'Choice',
        alternateName: '',
        value: '',
        isChecked: id === 0,
        options: [],
      },
    }));
    const setValue = jest.fn(() => PdfTaskHelper.resolve(true));
    ctx.engine = createMockPdfEngine({
      getPageAnnotations: () =>
        PdfTaskHelper.resolve<PdfAnnotationObject[]>(radios),
      setFormFieldValue: setValue,
    });
    ctx.editor.setTool(PdfEditorTool.FillForm);
    mount();
    const inputs = layer.element.querySelectorAll<HTMLInputElement>('input');
    inputs[1].checked = true;
    inputs[1].dispatchEvent(new Event('change', { bubbles: true }));
    expect(inputs[0].checked).toBe(false);
    expect(inputs[1].checked).toBe(true);
    inputs[0].checked = true;
    inputs[0].dispatchEvent(new Event('change', { bubbles: true }));
    expect(inputs[0].checked).toBe(true);
    expect(inputs[1].checked).toBe(false);
    await ctx.editor.commit();
    expect(setValue).toHaveBeenCalledTimes(1);
    expect(setValue).toHaveBeenCalledWith(
      ctx.doc,
      ctx.doc?.pages[0],
      radios[0],
      { kind: 'checked', isChecked: true },
    );
  });
});
