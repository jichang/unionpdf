import {
  FormFieldValue,
  PDF_FORM_FIELD_FLAG,
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationObject,
  PdfAnnotationObjectStatus,
  PdfAnnotationSubtype,
  PdfErrorCode,
  PdfPageObject,
  PdfPageObjectType,
  PdfTask,
  PdfWidgetAnnoObject,
  Position,
  Rect,
  Rotation,
  restoreOffset,
  restorePosition,
  restoreRect,
  transformPosition,
  transformRect,
  transformSize,
} from '@unionpdf/models';
import { PdfApplicationContext } from '../core/context';
import { PdfAnnotationTool, PdfEditorTool } from '../core/editor';

export const EDITOR_LAYER_STYLES = `
.pdf__page__layer--editor { pointer-events: none; }
.pdf__editor__annotation { position: absolute; box-sizing: border-box; }
.pdf__editor__annotation.selected { outline: 2px solid #0078d4; }
.pdf__editor__annotation svg, .pdf__editor__annotation canvas { pointer-events: none; }
.pdf__editor__annotation svg { width: 100%; height: 100%; overflow: visible; }
.pdf__editor__annotation > canvas { width: 100%; height: 100%; }
.pdf__editor__resize { position: absolute; right: -5px; bottom: -5px; width: 10px; height: 10px; padding: 0; background: #fff; border: 1px solid #0078d4; cursor: nwse-resize; }
.pdf__editor__field { width: 100%; height: 100%; box-sizing: border-box; background: #ffffdd; border: 1px solid #0078d4; font: inherit; }
.pdf__editor__stroke { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
`;

const SVG_NS = 'http://www.w3.org/2000/svg';
type Drag = {
  pointerId: number;
  start: Position;
  annotation: PdfAnnotationObject;
  resize: boolean;
};

/** A live editing layer for one rendered PDF page. */
export class PdfPageEditor {
  readonly element = document.createElement('div');
  private base: PdfAnnotationObject[] = [];
  private items = new Map<number, HTMLDivElement>();
  private disposed = false;
  private task: PdfTask<PdfAnnotationObject[]> | null = null;
  private drag: Drag | null = null;
  private drawing: { pointerId: number; points: Position[] } | null = null;
  private stroke: SVGSVGElement | null = null;

  constructor(
    private ctx: PdfApplicationContext,
    private page: PdfPageObject,
  ) {
    this.element.className = 'pdf__page__layer pdf__page__layer--editor';
    this.element.dataset.pageIndex = String(page.index);
    this.element.addEventListener('pointerdown', this.pointerDown);
    this.element.addEventListener('pointermove', this.pointerMove);
    this.element.addEventListener('pointerup', this.pointerUp);
    this.element.addEventListener('pointercancel', this.pointerCancel);
    this.element.addEventListener('keydown', this.handleKey);
    ctx.subscribe('editor', this.render);
    ctx.subscribe('editorTool', this.render);
    ctx.subscribe('editorSelection', this.render);
    ctx.subscribe('editorRemoveSelection', this.removeSelection);
  }

  load() {
    const { engine, doc } = this.ctx;
    if (!engine || !doc) return;
    this.task = engine.getPageAnnotations(doc, this.page, 1, Rotation.Degree0);
    this.task.wait(
      (annotations) => {
        if (this.disposed || this.ctx.doc !== doc) return;
        this.base = annotations;
        this.ctx.editor.formFieldCounts.set(
          this.page.index,
          annotations.filter(
            (annotation) =>
              annotation.type === PdfAnnotationSubtype.WIDGET &&
              !(annotation.field.flag & PDF_FORM_FIELD_FLAG.READONLY) &&
              [
                PDF_FORM_FIELD_TYPE.TEXTFIELD,
                PDF_FORM_FIELD_TYPE.CHECKBOX,
                PDF_FORM_FIELD_TYPE.RADIOBUTTON,
                PDF_FORM_FIELD_TYPE.COMBOBOX,
                PDF_FORM_FIELD_TYPE.LISTBOX,
              ].includes(annotation.field.type),
          ).length,
        );
        this.ctx.notify('editorFormFields');
        this.render();
      },
      (error) => {
        if (!this.disposed) this.ctx.editor.reportError('annotations', error);
      },
    );
    this.render();
  }

  dispose() {
    this.disposed = true;
    this.task?.abort({ code: PdfErrorCode.Cancelled, message: '' });
    this.ctx.unsubscribe('editor', this.render);
    this.ctx.unsubscribe('editorTool', this.render);
    this.ctx.unsubscribe('editorSelection', this.render);
    this.ctx.unsubscribe('editorRemoveSelection', this.removeSelection);
    this.element.remove();
  }

  private annotations() {
    return this.ctx.editor.getAnnotations(this.page.index, this.base);
  }

  private visualRect(annotation: PdfAnnotationObject) {
    return transformRect(
      this.page.size,
      annotation.rect,
      this.ctx.rotation,
      this.ctx.scaleFactor,
    );
  }

  private position(event: PointerEvent): Position {
    const bounds = this.element.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    };
  }

  private restore(point: Position) {
    return restorePosition(
      transformSize(this.page.size, this.ctx.rotation, this.ctx.scaleFactor),
      point,
      this.ctx.rotation,
      this.ctx.scaleFactor,
    );
  }

  private render = () => {
    if (this.disposed) return;
    const { editor } = this.ctx;
    const drawing =
      editor.tool === PdfEditorTool.Annotation &&
      editor.annotationTool === PdfAnnotationTool.Pencil;
    const stamping = editor.tool === PdfEditorTool.Stamp;
    this.element.style.pointerEvents =
      !editor.isCommitting && (drawing || stamping) ? 'auto' : 'none';
    this.element.style.touchAction = drawing || stamping ? 'none' : '';
    this.element.style.cursor = drawing || stamping ? 'crosshair' : '';
    const annotations = this.annotations();
    const ids = new Set(annotations.map((annotation) => annotation.id));
    for (const [id, item] of this.items) {
      if (!ids.has(id)) {
        item.remove();
        this.items.delete(id);
      }
    }
    for (const annotation of annotations) {
      let item = this.items.get(annotation.id);
      if (!item) {
        item = document.createElement('div');
        item.className = 'pdf__editor__annotation';
        item.dataset.annotationId = String(annotation.id);
        item.tabIndex = 0;
        item.setAttribute(
          'aria-label',
          `${this.ctx.strings.annotation} ${annotation.id}`,
        );
        item.addEventListener('focus', () => {
          if (this.ctx.editor.tool === PdfEditorTool.Annotation) {
            this.ctx.editor.select({
              pageIndex: this.page.index,
              id: annotation.id,
            });
          }
        });
        this.items.set(annotation.id, item);
        this.element.appendChild(item);
      }
      const rect = this.visualRect(annotation);
      this.place(item, rect);
      const selected =
        editor.selection?.pageIndex === this.page.index &&
        editor.selection.id === annotation.id;
      item.classList.toggle('selected', selected);
      const movable =
        editor.tool === PdfEditorTool.Annotation &&
        !drawing &&
        !editor.isCommitting;
      item.style.pointerEvents =
        movable ||
        (editor.tool === PdfEditorTool.FillForm &&
          annotation.type === PdfAnnotationSubtype.WIDGET)
          ? 'auto'
          : 'none';
      item.style.touchAction = movable ? 'none' : '';
      item.style.cursor = movable ? 'move' : '';
      item.querySelector('.pdf__editor__resize')?.remove();
      if (
        annotation.type === PdfAnnotationSubtype.WIDGET &&
        editor.tool === PdfEditorTool.FillForm
      ) {
        this.renderField(item, annotation);
      } else {
        item.querySelector('.pdf__editor__field')?.remove();
        this.renderPreview(item, annotation, rect);
      }
      if (
        selected &&
        movable &&
        annotation.rect.size.width > 0 &&
        annotation.rect.size.height > 0
      ) {
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'pdf__editor__resize';
        handle.setAttribute('aria-label', this.ctx.strings.resize ?? 'Resize');
        item.appendChild(handle);
      }
    }
  };

  private place(element: HTMLElement, rect: Rect) {
    element.style.left = `${rect.origin.x}px`;
    element.style.top = `${rect.origin.y}px`;
    element.style.width = `${Math.max(1, rect.size.width)}px`;
    element.style.height = `${Math.max(1, rect.size.height)}px`;
  }

  private renderPreview(
    item: HTMLElement,
    annotation: PdfAnnotationObject,
    rect: Rect,
  ) {
    if (annotation.type === PdfAnnotationSubtype.INK) {
      item.querySelector('svg')?.remove();
      const svg = document.createElementNS(SVG_NS, 'svg');
      for (const stroke of annotation.inkList) {
        const points = stroke.points.map((point) => {
          const transformed = transformPosition(
            this.page.size,
            point,
            this.ctx.rotation,
            this.ctx.scaleFactor,
          );
          return {
            x: transformed.x - rect.origin.x,
            y: transformed.y - rect.origin.y,
          };
        });
        svg.appendChild(this.polyline(points));
      }
      item.prepend(svg);
    } else if (!item.querySelector('canvas')) {
      const canvas = document.createElement('canvas');
      item.prepend(canvas);
      const image =
        annotation.type === PdfAnnotationSubtype.STAMP
          ? annotation.contents.find(
              (content) => content.type === PdfPageObjectType.IMAGE,
            )
          : undefined;
      if (image?.type === PdfPageObjectType.IMAGE) {
        canvas.width = image.imageData.width;
        canvas.height = image.imageData.height;
        const context = canvas.getContext('2d');
        if (!context) {
          this.ctx.editor.reportError(
            'preview',
            new Error('A 2D canvas is required to preview stamps'),
          );
          return;
        }
        context.putImageData(image.imageData, 0, 0);
        canvas.style.position = 'absolute';
        canvas.style.left = '50%';
        canvas.style.top = '50%';
        canvas.style.transform = `translate(-50%, -50%) rotate(${this.ctx.rotation * 90}deg)`;
      } else if (this.ctx.engine && this.ctx.doc) {
        const original =
          this.base.find((base) => base.id === annotation.id) ?? annotation;
        this.ctx.engine
          .renderPageRect(
            this.ctx.doc,
            this.page,
            this.ctx.scaleFactor,
            this.ctx.rotation,
            window.devicePixelRatio,
            original.rect,
            { withAnnotations: true },
          )
          .wait(
            (data) => {
              if (this.disposed || !canvas.isConnected) return;
              canvas.width = data.width;
              canvas.height = data.height;
              const context = canvas.getContext('2d');
              if (!context) {
                this.ctx.editor.reportError(
                  'preview',
                  new Error('A 2D canvas is required to preview annotations'),
                );
                return;
              }
              context.putImageData(data, 0, 0);
            },
            (error) => {
              if (!this.disposed) this.ctx.editor.reportError('preview', error);
            },
          );
      }
    }
    const canvas = item.querySelector('canvas');
    if (
      canvas &&
      annotation.type === PdfAnnotationSubtype.STAMP &&
      canvas.style.position
    ) {
      canvas.style.width = `${annotation.rect.size.width * this.ctx.scaleFactor}px`;
      canvas.style.height = `${annotation.rect.size.height * this.ctx.scaleFactor}px`;
    }
  }

  private renderField(item: HTMLElement, annotation: PdfWidgetAnnoObject) {
    const { field } = annotation;
    const editor = this.ctx.editor;
    let control = item.querySelector<HTMLInputElement | HTMLSelectElement>(
      '.pdf__editor__field',
    );
    if (!control) {
      const choice =
        field.type === PDF_FORM_FIELD_TYPE.COMBOBOX ||
        field.type === PDF_FORM_FIELD_TYPE.LISTBOX;
      control = document.createElement(choice ? 'select' : 'input');
      control.className = 'pdf__editor__field';
      control.setAttribute('aria-label', field.alternateName || field.name);
      if (control instanceof HTMLSelectElement) {
        control.multiple = !!(
          field.flag & PDF_FORM_FIELD_FLAG.CHOICE_MULTL_SELECT
        );
        for (const option of field.options) {
          const element = document.createElement('option');
          element.textContent = option.label;
          control.appendChild(element);
        }
      } else {
        control.type =
          field.type === PDF_FORM_FIELD_TYPE.RADIOBUTTON
            ? 'radio'
            : field.type === PDF_FORM_FIELD_TYPE.CHECKBOX
              ? 'checkbox'
              : 'text';
        if (control.type === 'radio') control.name = field.name;
      }
      const input = control;
      control.addEventListener(
        control instanceof HTMLSelectElement ||
          control.type === 'checkbox' ||
          control.type === 'radio'
          ? 'change'
          : 'input',
        () => {
          if (editor.isCommitting || editor.tool !== PdfEditorTool.FillForm)
            return;
          let values: FormFieldValue[];
          if (input instanceof HTMLSelectElement) {
            values = [...input.options].map((option, index) => ({
              kind: 'selection',
              index,
              isSelected: option.selected,
            }));
          } else if (input.type === 'checkbox' || input.type === 'radio')
            values = [{ kind: 'checked', isChecked: input.checked }];
          else values = [{ kind: 'text', text: input.value }];
          editor.exec({
            id: this.operationId(),
            action: 'set-form-field',
            page: this.page,
            annotation,
            params: { values },
          });
        },
      );
      item.appendChild(control);
    }
    control.disabled =
      editor.isCommitting ||
      !!(field.flag & PDF_FORM_FIELD_FLAG.READONLY) ||
      ![
        PDF_FORM_FIELD_TYPE.TEXTFIELD,
        PDF_FORM_FIELD_TYPE.CHECKBOX,
        PDF_FORM_FIELD_TYPE.RADIOBUTTON,
        PDF_FORM_FIELD_TYPE.COMBOBOX,
        PDF_FORM_FIELD_TYPE.LISTBOX,
      ].includes(field.type);
    const values =
      editor.getFormField(this.page.index, annotation.id)?.values ?? [];
    if (control instanceof HTMLSelectElement) {
      for (let index = 0; index < control.options.length; index++) {
        const value = values.find(
          (value) => value.kind === 'selection' && value.index === index,
        );
        control.options[index].selected =
          value?.kind === 'selection'
            ? value.isSelected
            : field.options[index].isSelected;
      }
    } else if (
      control.type === 'radio' &&
      editor.getRadioSelection(field.name)
    ) {
      const selection = editor.getRadioSelection(field.name)!;
      control.checked =
        selection.annotation.id === annotation.id &&
        selection.page.index === this.page.index &&
        selection.params.values.some(
          (value) => value.kind === 'checked' && value.isChecked,
        );
    } else if (control.type === 'checkbox' || control.type === 'radio') {
      const value = values.find((value) => value.kind === 'checked');
      control.checked =
        value?.kind === 'checked' ? value.isChecked : field.isChecked;
    } else {
      const value = values.find((value) => value.kind === 'text');
      const text = value?.kind === 'text' ? value.text : field.value;
      if (control.value !== text) control.value = text;
    }
  }

  private polyline(points: Position[]) {
    const line = document.createElementNS(SVG_NS, 'polyline');
    line.setAttribute(
      'points',
      points.map((point) => `${point.x},${point.y}`).join(' '),
    );
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#000');
    line.setAttribute('stroke-width', '2');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    return line;
  }

  private pointerDown = (event: PointerEvent) => {
    const editor = this.ctx.editor;
    if (event.button !== 0 || editor.isCommitting || this.drag || this.drawing)
      return;
    const point = this.position(event);
    if (editor.tool === PdfEditorTool.Stamp) {
      this.placeStamp(point);
      return;
    }
    if (editor.tool !== PdfEditorTool.Annotation) return;
    if (editor.annotationTool === PdfAnnotationTool.Pencil) {
      event.preventDefault();
      this.drawing = { pointerId: event.pointerId, points: [point] };
      this.element.setPointerCapture(event.pointerId);
      this.stroke = document.createElementNS(SVG_NS, 'svg');
      this.stroke.classList.add('pdf__editor__stroke');
      this.element.appendChild(this.stroke);
    } else if (event.target instanceof Element) {
      const item = event.target.closest<HTMLElement>(
        '.pdf__editor__annotation',
      );
      const annotation = this.annotations().find(
        (annotation) => annotation.id === Number(item?.dataset.annotationId),
      );
      if (!item || !annotation) return;
      event.preventDefault();
      editor.select({ pageIndex: this.page.index, id: annotation.id });
      item.focus();
      this.drag = {
        pointerId: event.pointerId,
        start: point,
        annotation,
        resize: !!event.target.closest('.pdf__editor__resize'),
      };
      this.element.setPointerCapture(event.pointerId);
    }
  };

  private pointerMove = (event: PointerEvent) => {
    const point = this.position(event);
    if (this.drawing?.pointerId === event.pointerId) {
      this.drawing.points.push(point);
      this.stroke?.replaceChildren(this.polyline(this.drawing.points));
    } else if (this.drag?.pointerId === event.pointerId) {
      const item = this.items.get(this.drag.annotation.id)!;
      this.place(item, this.dragRect(this.drag, point));
    }
  };

  private dragRect(drag: Drag, point: Position): Rect {
    const rect = this.visualRect(drag.annotation);
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    return drag.resize
      ? {
          origin: rect.origin,
          size: {
            width: Math.max(1, rect.size.width + dx),
            height: Math.max(1, rect.size.height + dy),
          },
        }
      : {
          origin: { x: rect.origin.x + dx, y: rect.origin.y + dy },
          size: rect.size,
        };
  }

  private pointerUp = (event: PointerEvent) => {
    const point = this.position(event);
    if (this.drawing?.pointerId === event.pointerId) {
      const points = [...this.drawing.points, point].map((point) =>
        this.restore(point),
      );
      this.release(event.pointerId);
      this.drawing = null;
      this.stroke?.remove();
      this.stroke = null;
      const xs = points.map((point) => point.x);
      const ys = points.map((point) => point.y);
      const width = Math.max(...xs) - Math.min(...xs);
      const height = Math.max(...ys) - Math.min(...ys);
      if (width === 0 && height === 0) return;
      this.ctx.editor.exec({
        id: this.operationId(),
        action: 'create',
        page: this.page,
        annotation: {
          id: this.nextAnnotationId(),
          pageIndex: this.page.index,
          status: PdfAnnotationObjectStatus.Created,
          type: PdfAnnotationSubtype.INK,
          rect: {
            origin: { x: Math.min(...xs), y: Math.min(...ys) },
            size: { width: Math.max(1, width), height: Math.max(1, height) },
          },
          inkList: [{ points }],
          appearances: { normal: '', rollover: '', down: '' },
        },
      });
    } else if (this.drag?.pointerId === event.pointerId) {
      const drag = this.drag;
      this.drag = null;
      this.release(event.pointerId);
      if (point.x === drag.start.x && point.y === drag.start.y) return;
      const rect = restoreRect(
        transformSize(this.page.size, this.ctx.rotation, this.ctx.scaleFactor),
        this.dragRect(drag, point),
        this.ctx.rotation,
        this.ctx.scaleFactor,
      );
      this.ctx.editor.exec({
        id: this.operationId(),
        action: 'transform',
        page: this.page,
        annotation: drag.annotation,
        params: drag.resize
          ? {
              offset: {
                x: rect.origin.x - drag.annotation.rect.origin.x,
                y: rect.origin.y - drag.annotation.rect.origin.y,
              },
              scale: {
                width: rect.size.width / drag.annotation.rect.size.width,
                height: rect.size.height / drag.annotation.rect.size.height,
              },
            }
          : {
              offset: restoreOffset(
                { x: point.x - drag.start.x, y: point.y - drag.start.y },
                this.ctx.rotation,
                this.ctx.scaleFactor,
              ),
              scale: { width: 1, height: 1 },
            },
      });
    }
  };

  private pointerCancel = (event: PointerEvent) => {
    this.release(event.pointerId);
    this.drawing = null;
    this.drag = null;
    this.stroke?.remove();
    this.stroke = null;
    this.render();
  };

  private release(pointerId: number) {
    if (this.element.hasPointerCapture(pointerId))
      this.element.releasePointerCapture(pointerId);
  }

  private nextAnnotationId() {
    return (
      Math.max(
        Date.now(),
        ...this.annotations().map((annotation) => annotation.id),
      ) + 1
    );
  }

  private operationId() {
    return `${Date.now()}.${Math.random()}`;
  }

  private placeStamp(point: Position) {
    const stamp = this.ctx.editor.stamp;
    if (!stamp) {
      this.ctx.editor.reportError(
        'stamp',
        new Error(
          this.ctx.strings.editorStampHint ??
            'Create a stamp before placing it on a page.',
        ),
      );
      return;
    }
    const origin = this.restore(point);
    const scale = Math.min(
      1,
      this.page.size.width / stamp.width,
      this.page.size.height / stamp.height,
    );
    const size = { width: stamp.width * scale, height: stamp.height * scale };
    this.ctx.editor.exec({
      id: this.operationId(),
      action: 'create',
      page: this.page,
      annotation: {
        id: this.nextAnnotationId(),
        pageIndex: this.page.index,
        status: PdfAnnotationObjectStatus.Created,
        type: PdfAnnotationSubtype.STAMP,
        rect: {
          origin: {
            x: Math.min(origin.x, this.page.size.width - size.width),
            y: Math.min(origin.y, this.page.size.height - size.height),
          },
          size,
        },
        contents: [
          {
            type: PdfPageObjectType.IMAGE,
            imageData: stamp,
            matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
          },
        ],
        appearances: { normal: '', rollover: '', down: '' },
      },
    });
  }

  private removeSelection = () => {
    const editor = this.ctx.editor;
    if (editor.isCommitting || editor.selection?.pageIndex !== this.page.index)
      return;
    const annotation = this.annotations().find(
      (annotation) => annotation.id === editor.selection?.id,
    );
    if (!annotation) return;
    editor.exec({
      id: this.operationId(),
      action: 'remove',
      page: this.page,
      annotation,
    });
    editor.select(null);
  };

  private handleKey = (event: KeyboardEvent) => {
    if (
      this.ctx.editor.tool !== PdfEditorTool.Annotation ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement
    )
      return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      this.removeSelection();
    }
  };
}
