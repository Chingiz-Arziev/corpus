import {
  type DatasetDetail,
  datasetSubmissionSchema,
  type DatasetUpdateInput,
  datasetUpdateSchema,
  type License,
  type Modality,
} from '@corpus/shared';

/** The editor's fields as the user types them: lists and numbers are still text. */
export interface ListingForm {
  title: string;
  summary: string;
  description: string;
  modality: Modality;
  languages: string;
  tags: string;
  format: string;
  rowsCount: string;
  license: License;
  licenseNotes: string;
  priceStars: string;
  containsPersonalData: boolean;
  rightsConfirmed: boolean;
}

export type ListingField = keyof ListingForm;

export function formFrom(dataset: DatasetDetail): ListingForm {
  return {
    title: dataset.title,
    summary: dataset.summary,
    description: dataset.description,
    modality: dataset.modality,
    languages: dataset.languages.join(', '),
    tags: dataset.tags.join(', '),
    format: dataset.format,
    rowsCount: dataset.rowsCount === null ? '' : String(dataset.rowsCount),
    license: dataset.license,
    licenseNotes: dataset.licenseNotes,
    priceStars: String(dataset.priceStars),
    containsPersonalData: dataset.containsPersonalData,
    rightsConfirmed: dataset.rightsConfirmed,
  };
}

const toNumber = (text: string): number => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN);

/** The form as the API expects it. Unparseable numbers become NaN and fail validation. */
export function toPayload(form: ListingForm): DatasetUpdateInput {
  return {
    title: form.title.trim(),
    summary: form.summary.trim(),
    description: form.description.trim(),
    modality: form.modality,
    languages: form.languages
      .split(/[\s,;]+/)
      .map((code) => code.trim().toLowerCase())
      .filter(Boolean),
    tags: form.tags
      .split(',')
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean),
    format: form.format.trim(),
    rowsCount: form.rowsCount.trim() === '' ? null : toNumber(form.rowsCount),
    license: form.license,
    licenseNotes: form.licenseNotes.trim(),
    priceStars: form.priceStars.trim() === '' ? 0 : toNumber(form.priceStars),
    containsPersonalData: form.containsPersonalData,
    rightsConfirmed: form.rightsConfirmed,
  };
}

const fieldsOf = (issues: ReadonlyArray<{ path: PropertyKey[] }>): Set<ListingField> =>
  new Set(issues.map((issue) => String(issue.path[0]) as ListingField));

/** Fields the API would refuse to save, checked with the same schema the API uses. */
export function invalidFields(form: ListingForm, maxPriceStars: number): Set<ListingField> {
  const payload = toPayload(form);
  const result = datasetUpdateSchema.safeParse(payload);
  const invalid = result.success ? new Set<ListingField>() : fieldsOf(result.error.issues);
  if (typeof payload.priceStars === 'number' && payload.priceStars > maxPriceStars) invalid.add('priceStars');
  return invalid;
}

export type ChecklistKey =
  | 'title'
  | 'summary'
  | 'description'
  | 'languages'
  | 'format'
  | 'rightsConfirmed'
  | 'dataFile'
  | 'sampleFile'
  | 'priceStars';

/**
 * What a listing still needs before it can be sent for review — the rules the
 * API enforces on submission, shown ahead of time.
 */
export function checklist(
  form: ListingForm,
  dataset: DatasetDetail,
  maxPriceStars: number,
): Array<{ key: ChecklistKey; done: boolean }> {
  const payload = toPayload(form);
  const result = datasetSubmissionSchema.safeParse(payload);
  const failed = result.success ? new Set<string>() : new Set<string>(fieldsOf(result.error.issues));
  const price = payload.priceStars ?? 0;
  const priceOk = Number.isInteger(price) && price >= 0 && price <= maxPriceStars;

  const items: Array<{ key: ChecklistKey; done: boolean; show?: boolean }> = [
    { key: 'title', done: !failed.has('title') },
    { key: 'summary', done: !failed.has('summary') },
    { key: 'description', done: !failed.has('description') },
    { key: 'format', done: !failed.has('format') },
    // These are fine by default, so they are listed only when something is wrong.
    { key: 'languages', done: !failed.has('languages'), show: failed.has('languages') },
    { key: 'priceStars', done: priceOk, show: !priceOk },
    { key: 'dataFile', done: dataset.dataFile?.status === 'ready' },
    { key: 'sampleFile', done: dataset.sampleFile?.status === 'ready', show: priceOk && price > 0 },
    { key: 'rightsConfirmed', done: form.rightsConfirmed },
  ];
  return items.filter((item) => item.show !== false).map(({ key, done }) => ({ key, done }));
}
