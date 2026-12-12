import { createMockPdfDocument, createMockPdfEngine } from '@unionpdf/engines';
import {
  PDF_FORM_FIELD_FLAG,
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationObject,
  PdfAnnotationSubtype,
  PdfTaskHelper,
  Rotation,
} from '@unionpdf/models';
import { PdfApplicationContext } from './context';
import { Operation, StackStatus } from './editor';

describe('editor transactions', () => {
  let ctx: PdfApplicationContext;
  let operation: Extract<Operation, { action: 'transform' }>;

  beforeEach(() => {
    ctx = new PdfApplicationContext();
    ctx.engine = createMockPdfEngine();
    ctx.doc = createMockPdfDocument();
    let annotations: PdfAnnotationObject[] = [];
    ctx.engine
      .getPageAnnotations(ctx.doc, ctx.doc.pages[0], 1, Rotation.Degree0)
      .wait(
        (value) => {
          annotations = value;
        },
        (error) => {
          throw error;
        },
      );
    operation = {
      id: 'first',
      action: 'transform',
      page: ctx.doc.pages[0],
      annotation: annotations[0],
      params: { offset: { x: 2, y: 3 }, scale: { width: 2, height: 3 } },
    };
  });

  afterEach(() => ctx.destroy());

  it('combines transforms on created annotations without mutating the original', async () => {
    const create = jest.fn(() => PdfTaskHelper.resolve(true));
    ctx.engine = createMockPdfEngine({ createPageAnnotation: create });
    ctx.editor.exec({ ...operation, action: 'create' });
    ctx.editor.exec(operation);
    ctx.editor.exec({ ...operation, id: 'second' });
    await ctx.editor.commit();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      ctx.doc,
      operation.page,
      expect.objectContaining({
        rect: { origin: { x: 4, y: 6 }, size: { width: 400, height: 900 } },
      }),
    );
    expect(operation.annotation.rect.size.width).toBe(100);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
  });

  it('does not create annotations removed before committing', async () => {
    const engine = createMockPdfEngine();
    ctx.engine = engine;
    ctx.editor.exec({ ...operation, action: 'create' });
    ctx.editor.exec({ ...operation, action: 'remove', id: 'remove' });
    await ctx.editor.commit();
    expect(engine.createPageAnnotation).not.toHaveBeenCalled();
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
  });

  it('retains only unapplied operations after a partial failure', async () => {
    const transform = jest
      .fn()
      .mockReturnValueOnce(PdfTaskHelper.resolve(true))
      .mockReturnValueOnce(PdfTaskHelper.resolve(false))
      .mockReturnValue(PdfTaskHelper.resolve(true));
    ctx.engine = createMockPdfEngine({ transformPageAnnotation: transform });
    ctx.editor.exec(operation);
    ctx.editor.exec({
      ...operation,
      id: 'higher',
      annotation: { ...operation.annotation, id: 10 },
    });
    await expect(ctx.editor.commit()).rejects.toThrow('could not apply');
    expect(ctx.editor.queryByPageIndex(0)).toEqual([operation]);
    await ctx.editor.commit();
    expect(transform).toHaveBeenCalledTimes(3);
    expect(transform.mock.calls.map((call) => call[2].id)).toEqual([10, 1, 1]);
  });

  it('tracks undo/redo and clears pending edits when replacing the document', () => {
    ctx.editor.exec(operation);
    ctx.editor.undo();
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
    ctx.editor.redo();
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Pending);
    ctx.doc = createMockPdfDocument({ id: 'next' });
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
    ctx.editor.redo();
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
  });

  it('rejects committing pending edits without an engine', async () => {
    ctx.editor.exec(operation);
    ctx.engine = null;
    await expect(ctx.editor.commit()).rejects.toThrow('open PDF document');
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Pending);
  });

  it('commits the latest form values and retries only values that failed', async () => {
    const setValue = jest
      .fn()
      .mockReturnValueOnce(PdfTaskHelper.resolve(true))
      .mockReturnValueOnce(PdfTaskHelper.resolve(false))
      .mockReturnValue(PdfTaskHelper.resolve(true));
    ctx.engine = createMockPdfEngine({ setFormFieldValue: setValue });
    const form: Extract<Operation, { action: 'set-form-field' }> = {
      id: 'form',
      action: 'set-form-field',
      page: operation.page,
      annotation: {
        ...operation.annotation,
        type: PdfAnnotationSubtype.WIDGET,
        field: {
          flag: PDF_FORM_FIELD_FLAG.NONE,
          name: 'choices',
          alternateName: '',
          type: PDF_FORM_FIELD_TYPE.LISTBOX,
          value: '',
          isChecked: false,
          options: [],
        },
      },
      params: { values: [{ kind: 'selection', index: 0, isSelected: true }] },
    };
    ctx.editor.exec(form);
    ctx.editor.exec({
      ...form,
      id: 'latest',
      params: {
        values: [
          { kind: 'selection', index: 0, isSelected: false },
          { kind: 'selection', index: 1, isSelected: true },
        ],
      },
    });
    await expect(ctx.editor.commit()).rejects.toThrow('could not apply');
    await ctx.editor.commit();
    expect(setValue.mock.calls.map((call) => call[3])).toEqual([
      { kind: 'selection', index: 0, isSelected: false },
      { kind: 'selection', index: 1, isSelected: true },
      { kind: 'selection', index: 1, isSelected: true },
    ]);
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
  });

  it('does not replay edits into a replacement document during a commit', async () => {
    const task = PdfTaskHelper.create<boolean>();
    ctx.engine = createMockPdfEngine({ transformPageAnnotation: () => task });
    ctx.editor.exec(operation);
    const commit = ctx.editor.commit();
    ctx.doc = createMockPdfDocument({ id: 'replacement' });
    const version = ctx.version;
    task.resolve(true);
    await expect(commit).rejects.toThrow('document changed');
    expect(ctx.editor.queryStatus()).toBe(StackStatus.Empty);
    expect(ctx.version).toBe(version);
  });
});
