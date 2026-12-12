import { expect, Locator, Page, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PdfAnnotationSubtype } from '@unionpdf/models';
import type { PdfApplicationElement } from '../src/components/pdf-application';

async function clickTool(toolbar: Locator, name: string, side = 'left') {
  const button = toolbar.getByRole('button', { name, exact: true });
  if (!(await button.isVisible())) {
    await toolbar.locator(`.pdf__toolbar__side--${side} > button`).click();
  }
  await button.click();
}

async function load(page: Page, buffer?: Buffer) {
  await page.goto('/');
  await page
    .locator('#fileInput')
    .setInputFiles(
      buffer
        ? { name: 'form.pdf', mimeType: 'application/pdf', buffer }
        : __dirname + '/../../react/tests/prolog.pdf',
    );
  await expect(page.locator('#status')).toContainText('Loaded:');
  const toolbar = page.locator('pdf-toolbar');
  await clickTool(toolbar, 'Edit', 'right');
  await expect(page.locator('pdf-editor .pdf__editor__panel')).toBeVisible();
  return toolbar;
}

async function annotations(page: Page) {
  return page.locator('pdf-application').evaluate(async (element) => {
    const ctx = (element as PdfApplicationElement).__pdfContext;
    if (!ctx.doc || !ctx.engine) throw new Error('Missing PDF context');
    const doc = ctx.doc;
    const engine = ctx.engine;
    return new Promise<
      {
        type: number;
        rect: {
          origin: { x: number; y: number };
          size: { width: number; height: number };
        };
        value?: string;
        points?: { x: number; y: number }[];
      }[]
    >((resolve, reject) => {
      engine.getPageAnnotations(doc, doc.pages[0], 1, 0).wait(
        (items) =>
          resolve(
            items.map((item) => ({
              type: item.type,
              rect: item.rect,
              value: 'field' in item ? item.field.value : undefined,
              points: 'inkList' in item ? item.inkList[0]?.points : undefined,
            })),
          ),
        reject,
      );
    });
  });
}

async function draw(page: Page, element: Locator, x = 40, y = 40) {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error('Missing drawing surface');
  await page.mouse.move(bounds.x + x, bounds.y + y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + x + 40, bounds.y + y + 20, { steps: 5 });
  await page.mouse.up();
}

function formPdf() {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /Helv 5 0 R >> >> /Annots [4 0 R] /Contents 7 0 R >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (Initial) /Rect [20 100 280 130] /P 3 0 R /F 4 /DA (/Helv 12 Tf 0 g) >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Fields [4 0 R] /NeedAppearances true /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >>',
    '<< /Length 0 >>\nstream\n\nendstream',
  ];
  let pdf = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test('has one tool selector and commits drawn, moved, and resized ink', async ({
  page,
}) => {
  const toolbar = await load(page);
  const editor = page.locator('pdf-editor');
  await expect(
    editor.getByRole('button', { name: 'Annotation', exact: true }),
  ).toHaveCount(0);
  await clickTool(toolbar, 'Fill Form');
  await expect(editor).toContainText('This page has no editable form fields.');
  await clickTool(toolbar, 'Annotation');
  await editor.getByRole('button', { name: 'Pencil', exact: true }).click();
  const layer = page.locator('.pdf__page__layer--editor').first();
  await expect(layer).toBeVisible();
  await expect(
    page
      .locator('.pdf__page__content')
      .first()
      .locator('.pdf__page__layer--editor'),
  ).toHaveCount(1);
  const initial = await annotations(page);
  await draw(page, layer);
  const ink = layer
    .locator('.pdf__editor__annotation')
    .filter({ has: page.locator('polyline') })
    .last();
  await expect(ink).toBeVisible();
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(ink).toHaveCount(0);
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(ink).toBeVisible();
  await editor.getByRole('button', { name: 'Selection', exact: true }).click();
  await draw(page, ink, 10, 10);
  const resize = ink.getByRole('button', { name: 'Resize', exact: true });
  await expect(resize).toBeVisible();
  const bounds = await resize.boundingBox();
  if (!bounds) throw new Error('Missing resize handle');
  await page.mouse.move(bounds.x + 5, bounds.y + 5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 25, bounds.y + 15);
  await page.mouse.up();
  const preview = await page.locator('pdf-application').evaluate((element) => {
    const ctx = (element as PdfApplicationElement).__pdfContext;
    return ctx.editor.getAnnotations(0, []).map((item) => ({
      rect: item.rect,
      points: 'inkList' in item ? item.inkList[0]?.points : undefined,
    }));
  });
  expect(preview).toHaveLength(1);
  await clickTool(toolbar, 'Commit', 'right');
  await expect(
    toolbar.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  const saved = await annotations(page);
  expect(saved).toHaveLength(initial.length + 1);
  const rect = saved[saved.length - 1].rect;
  expect(
    Math.abs(rect.origin.x - preview[0].rect.origin.x),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(rect.origin.y - preview[0].rect.origin.y),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(rect.size.width - preview[0].rect.size.width),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(rect.size.height - preview[0].rect.size.height),
  ).toBeLessThanOrEqual(1);
  const points = saved[saved.length - 1].points!;
  expect(points).toHaveLength(preview[0].points!.length);
  for (let index = 0; index < points.length; index++) {
    expect(
      Math.abs(points[index].x - preview[0].points![index].x),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(points[index].y - preview[0].points![index].y),
    ).toBeLessThanOrEqual(1);
  }
});

test('creates a drawable stamp, places it on a page, and commits it', async ({
  page,
}) => {
  const toolbar = await load(page);
  const initial = await annotations(page);
  await clickTool(toolbar, 'Add Stamp');
  const canvas = page.locator('.pdf__editor__stamp__drawing');
  await expect(canvas).toBeVisible();
  const createStamp = page
    .locator('pdf-editor')
    .getByRole('button', { name: 'Create Stamp', exact: true });
  await createStamp.click();
  await expect(page.locator('pdf-editor').getByRole('alert')).toContainText(
    'Draw a stamp before creating it.',
  );
  await draw(page, canvas, 20, 20);
  await createStamp.click();
  await expect(page.locator('pdf-editor').getByRole('alert')).toBeHidden();
  const layer = page.locator('.pdf__page__layer--editor').first();
  await layer.click({ position: { x: 100, y: 100 } });
  await expect(
    layer.locator('.pdf__editor__annotation canvas').last(),
  ).toBeVisible();
  await clickTool(toolbar, 'Commit', 'right');
  await expect(
    toolbar.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  const saved = await annotations(page);
  expect(saved).toHaveLength(initial.length + 1);
  expect(saved[saved.length - 1].type).toBe(PdfAnnotationSubtype.STAMP);
});

test('extracts selected pages into real PDF and text downloads', async ({
  page,
}) => {
  const toolbar = await load(page);
  await clickTool(toolbar, 'Extract');
  const editor = page.locator('pdf-editor');
  await expect(
    editor.getByRole('button', { name: 'Extract Pages', exact: true }),
  ).toBeDisabled();
  await editor.getByRole('checkbox', { name: 'Page 1', exact: true }).check();
  const textDownload = page.waitForEvent('download');
  await editor
    .getByRole('button', { name: 'Extract Text', exact: true })
    .click();
  const text = await textDownload;
  expect(text.suggestedFilename()).toMatch(/-extracted\.txt$/);
  const textPath = await text.path();
  if (!textPath) throw new Error('Missing text download');
  expect((await readFile(textPath, 'utf8')).trim().length).toBeGreaterThan(0);
  const pdfDownload = page.waitForEvent('download');
  await editor
    .getByRole('button', { name: 'Extract Pages', exact: true })
    .click();
  const pdf = await pdfDownload;
  const pdfPath = await pdf.path();
  if (!pdfPath) throw new Error('Missing PDF download');
  expect((await readFile(pdfPath)).subarray(0, 5).toString()).toBe('%PDF-');
  await page.locator('#fileInput').setInputFiles(pdfPath);
  await expect(page.locator('#status')).toContainText('(1 pages)');
});

test('edits actual form fields with undo, discard, and commit', async ({
  page,
}) => {
  const toolbar = await load(page, formPdf());
  await clickTool(toolbar, 'Fill Form');
  const field = page
    .locator('pdf-pages')
    .getByRole('textbox', { name: 'Name', exact: true });
  await expect(field).toHaveValue('Initial');
  await field.fill('Updated');
  await expect(field).toBeFocused();
  const editor = page.locator('pdf-editor');
  await editor.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(field).toHaveValue('Initial');
  await editor.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(field).toHaveValue('Updated');
  await clickTool(toolbar, 'Exit', 'right');
  const warning = toolbar.getByRole('dialog');
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Discard', exact: true }).click();
  expect((await annotations(page))[0].value).toBe('Initial');
  await clickTool(toolbar, 'Edit', 'right');
  await field.fill('Committed');
  await clickTool(toolbar, 'Commit', 'right');
  await expect(
    toolbar.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeVisible();
  expect((await annotations(page))[0].value).toBe('Committed');
});
