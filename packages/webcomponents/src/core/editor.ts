import {
  FormFieldValue,
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationObject,
  PdfAnnotationTransformation,
  PdfAnnotationSubtype,
  PdfDocumentObject,
  PdfPageObject,
  PdfTask,
  PdfWidgetAnnoObject,
} from '@unionpdf/models';
import type { PdfApplicationContext } from './context';

export enum PdfEditorTool {
  Annotation,
  Stamp,
  Extract,
  FillForm,
}

export enum PdfAnnotationTool {
  Selection,
  Pencil,
}

export function transformAnnotation(
  annotation: PdfAnnotationObject,
  { offset, scale }: PdfAnnotationTransformation,
): PdfAnnotationObject {
  const rect = {
    origin: {
      x: annotation.rect.origin.x + offset.x,
      y: annotation.rect.origin.y + offset.y,
    },
    size: {
      width: annotation.rect.size.width * scale.width,
      height: annotation.rect.size.height * scale.height,
    },
  };
  if (annotation.type === PdfAnnotationSubtype.INK) {
    return {
      ...annotation,
      rect,
      inkList: annotation.inkList.map((stroke) => ({
        points: stroke.points.map((point) => ({
          x: rect.origin.x + (point.x - annotation.rect.origin.x) * scale.width,
          y:
            rect.origin.y + (point.y - annotation.rect.origin.y) * scale.height,
        })),
      })),
    };
  }
  return { ...annotation, rect };
}

export enum StackStatus {
  Empty,
  Pending,
}

export type Operation =
  | {
      id: string;
      action: 'create' | 'remove';
      page: PdfPageObject;
      annotation: PdfAnnotationObject;
    }
  | {
      id: string;
      action: 'transform';
      page: PdfPageObject;
      annotation: PdfAnnotationObject;
      params: PdfAnnotationTransformation;
    }
  | {
      id: string;
      action: 'set-form-field';
      page: PdfPageObject;
      annotation: PdfWidgetAnnoObject;
      params: { values: FormFieldValue[] };
    };

/**
 * Shared editing state for the toolbar, editor panel, and custom editing layers.
 */
export class PdfEditorContext {
  tool = PdfEditorTool.Annotation;
  annotationTool = PdfAnnotationTool.Selection;
  stamp: ImageData | null = null;
  selection: { pageIndex: number; id: number } | null = null;
  error: string | null = null;
  readonly formFieldCounts = new Map<number, number>();
  isCommitting = false;
  private operations: Operation[] = [];
  private redoOperations: Operation[] = [];
  private commitDocument: PdfDocumentObject | null = null;

  constructor(private ctx: PdfApplicationContext) {}

  setTool(tool: PdfEditorTool) {
    this.tool = tool;
    this.ctx.notify('editorTool');
  }

  setAnnotationTool(tool: PdfAnnotationTool) {
    this.annotationTool = tool;
    this.ctx.notify('editorTool');
  }

  setStamp(stamp: ImageData | null) {
    this.stamp = stamp;
    this.clearError();
    this.ctx.notify('editorStamp');
  }

  clearError() {
    this.error = null;
    this.ctx.notify('editorError');
  }

  select(selection: typeof this.selection) {
    this.selection = selection;
    this.ctx.notify('editorSelection');
  }

  get canUndo() {
    return this.operations.length > 0 && !this.isCommitting;
  }

  get canRedo() {
    return this.redoOperations.length > 0 && !this.isCommitting;
  }

  getAnnotations(pageIndex: number, annotations: PdfAnnotationObject[]) {
    return this.queryByPageIndex(pageIndex).reduce((result, operation) => {
      switch (operation.action) {
        case 'create':
          return [...result, operation.annotation];
        case 'remove':
          return result.filter(
            (annotation) => annotation.id !== operation.annotation.id,
          );
        case 'transform':
          return result.map((annotation) =>
            annotation.id === operation.annotation.id
              ? transformAnnotation(annotation, operation.params)
              : annotation,
          );
        default:
          return result;
      }
    }, annotations);
  }

  getFormField(pageIndex: number, id: number) {
    const operation = [...this.queryByPageIndex(pageIndex)]
      .reverse()
      .find(
        (operation) =>
          operation.action === 'set-form-field' &&
          operation.annotation.id === id,
      );
    return operation?.action === 'set-form-field'
      ? operation.params
      : undefined;
  }

  getRadioSelection(name: string) {
    return [...this.operations]
      .reverse()
      .find(
        (
          operation,
        ): operation is Extract<Operation, { action: 'set-form-field' }> =>
          operation.action === 'set-form-field' &&
          operation.annotation.field.type === PDF_FORM_FIELD_TYPE.RADIOBUTTON &&
          operation.annotation.field.name === name,
      );
  }

  reportError(source: string, error: unknown) {
    this.ctx.logger.error('PdfEditor', source, error);
    let message = this.ctx.strings.unknownError;
    if (error instanceof Error) message = error.message;
    else if (typeof error === 'object' && error !== null && 'reason' in error) {
      const reason = error.reason;
      if (
        typeof reason === 'object' &&
        reason !== null &&
        'message' in reason &&
        typeof reason.message === 'string'
      )
        message = reason.message;
    }
    this.error = message;
    this.ctx.notify('editorError');
  }

  toggleTool(tool: PdfEditorTool) {
    this.setTool(this.tool === tool ? PdfEditorTool.Annotation : tool);
  }

  queryStatus() {
    return this.operations.length ? StackStatus.Pending : StackStatus.Empty;
  }

  queryByPageIndex(pageIndex: number) {
    return this.operations.filter(
      (operation) => operation.page.index === pageIndex,
    );
  }

  exec(operation: Operation) {
    this.assertIdle();
    this.operations.push(operation);
    this.redoOperations = [];
    this.ctx.notify('editor');
  }

  undo() {
    this.assertIdle();
    const operation = this.operations.pop();
    if (operation) this.redoOperations.push(operation);
    this.ctx.notify('editor');
  }

  redo() {
    this.assertIdle();
    const operation = this.redoOperations.pop();
    if (operation) this.operations.push(operation);
    this.ctx.notify('editor');
  }

  discard() {
    this.assertIdle();
    this.reset();
  }

  /** @internal */
  reset() {
    this.operations = [];
    this.redoOperations = [];
    this.selection = null;
    this.error = null;
    this.formFieldCounts.clear();
    this.ctx.notify('editor');
  }

  private assertIdle() {
    if (this.isCommitting) {
      throw new Error('Cannot change editing operations while committing');
    }
  }

  private async apply(task: PdfTask<boolean>) {
    const success = await new Promise<boolean>((resolve, reject) => {
      task.wait(resolve, reject);
    });
    if (this.ctx.doc !== this.commitDocument) {
      throw new Error('The PDF document changed while committing');
    }
    if (!success)
      throw new Error('The PDF engine could not apply the editing operation');
  }

  async commit() {
    this.assertIdle();
    if (this.queryStatus() === StackStatus.Empty) return;
    const { engine, doc } = this.ctx;
    if (!engine || !doc)
      throw new Error('An open PDF document is required to commit');

    // Combine changes before calling the engine, whose annotation IDs are indexes.
    const groups = new Map<string, Operation[]>();
    for (const operation of this.operations) {
      const key = `${operation.page.index}.${operation.annotation.id}`;
      const group = groups.get(key) ?? [];
      group.push(operation);
      groups.set(key, group);
    }
    const ordered = [...groups.values()].sort(
      (a, b) =>
        a[0].page.index - b[0].page.index ||
        b[0].annotation.id - a[0].annotation.id,
    );

    this.isCommitting = true;
    this.commitDocument = doc;
    this.redoOperations = [];
    this.ctx.notify('editor');
    const radioSelections = new Map<string, Operation>();
    for (const operation of this.operations) {
      if (
        operation.action === 'set-form-field' &&
        operation.annotation.field.type === PDF_FORM_FIELD_TYPE.RADIOBUTTON
      ) {
        radioSelections.set(operation.annotation.field.name, operation);
      }
    }
    try {
      for (const group of ordered) {
        const first = group[0];
        const created = group.find(
          (operation) => operation.action === 'create',
        );
        const removed = group.find(
          (operation) => operation.action === 'remove',
        );
        const transforms = group.filter(
          (operation) => operation.action === 'transform',
        );
        const transformation = transforms.reduce<PdfAnnotationTransformation>(
          (result, operation) => ({
            offset: {
              x: result.offset.x + operation.params.offset.x,
              y: result.offset.y + operation.params.offset.y,
            },
            scale: {
              width: result.scale.width * operation.params.scale.width,
              height: result.scale.height * operation.params.scale.height,
            },
          }),
          { offset: { x: 0, y: 0 }, scale: { width: 1, height: 1 } },
        );
        if (removed) {
          if (!created) {
            await this.apply(
              engine.removePageAnnotation(doc, first.page, first.annotation),
            );
          }
        } else if (created) {
          const annotation = transformAnnotation(
            created.annotation,
            transformation,
          );
          await this.apply(
            engine.createPageAnnotation(doc, created.page, annotation),
          );
        } else {
          if (transforms.length) {
            await this.apply(
              engine.transformPageAnnotation(
                doc,
                first.page,
                first.annotation,
                transformation,
              ),
            );
            this.operations = this.operations.filter(
              (operation) =>
                !transforms.some((transform) => transform === operation),
            );
          }
          const form = [...group]
            .reverse()
            .find((operation) => operation.action === 'set-form-field');
          if (form?.action === 'set-form-field') {
            const supersededRadio =
              form.annotation.field.type === PDF_FORM_FIELD_TYPE.RADIOBUTTON &&
              radioSelections.get(form.annotation.field.name) !== form;
            while (!supersededRadio && form.params.values.length) {
              await this.apply(
                engine.setFormFieldValue(
                  doc,
                  form.page,
                  form.annotation,
                  form.params.values[0],
                ),
              );
              form.params = { values: form.params.values.slice(1) };
            }
          }
        }
        this.operations = this.operations.filter(
          (operation) => !group.includes(operation),
        );
      }
      this.redoOperations = [];
    } finally {
      this.isCommitting = false;
      if (this.ctx.doc === doc) this.ctx.version += 1;
      this.ctx.notify('editor');
    }
  }
}
