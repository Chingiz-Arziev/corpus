import { type DatasetDetail, LICENSES, LIMITS, MODALITIES, splitSale } from '@corpus/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FullScreenLoader } from '@/app/AppShell';
import { useSession } from '@/features/auth/session';
import { STATUS_TONE } from '@/features/dataset/DatasetPage';
import { isApiError } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { cx } from '@/shared/lib/cx';
import { errorMessage } from '@/shared/lib/error-message';
import { formatBytes, formatNumber, formatStarsAsUsd } from '@/shared/lib/format';
import { confirmAction } from '@/shared/telegram/telegram';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Checkbox, Field, Select, TextArea, TextInput } from '@/shared/ui/Form';
import { Icon } from '@/shared/ui/Icon';
import { BottomBar, Page, Section } from '@/shared/ui/Page';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import { useToast } from '@/shared/ui/Toast';
import { FileSlot } from './FileSlot';
import { checklist, formFrom, invalidFields, type ListingForm, toPayload } from './listing-form';
import styles from './ListingEditorPage.module.scss';

export default function ListingEditorPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const dataset = useQuery({ queryKey: keys.dataset(id), queryFn: () => endpoints.dataset(id) });

  if (dataset.isPending) return <FullScreenLoader />;
  if (dataset.isError || !dataset.data.access.isSeller) {
    const missing = !dataset.isError || isApiError(dataset.error, 'not_found') || isApiError(dataset.error, 'validation_failed');
    return (
      <Page title={t('editor.editTitle')} backTo="/sell">
        {missing ? (
          <StateView icon="search" title={t('editor.notFoundTitle')} text={t('editor.notFoundText')} />
        ) : (
          <ErrorState error={dataset.error} onRetry={() => void dataset.refetch()} />
        )}
      </Page>
    );
  }

  const editable = dataset.data.status === 'draft' || dataset.data.status === 'rejected';
  return editable ? <DraftEditor dataset={dataset.data} /> : <LiveListing dataset={dataset.data} />;
}

/** Keeps every cached view of a listing in step after it changes. */
function useListingCache() {
  const queryClient = useQueryClient();
  return (dataset: DatasetDetail) => {
    queryClient.setQueryData(keys.dataset(dataset.id), dataset);
    void queryClient.invalidateQueries({ queryKey: keys.myDatasets });
    void queryClient.invalidateQueries({ queryKey: keys.catalogAll });
  };
}

function StatusBanner({ dataset }: { dataset: DatasetDetail }) {
  const { t } = useTranslation();
  const tone = STATUS_TONE[dataset.status];
  return (
    <div className={cx(styles['banner'], styles[`banner-${tone}`])}>
      <Badge tone={tone}>{t(`status.${dataset.status}`)}</Badge>
      <p>{t(`editor.banner.${dataset.status}`)}</p>
      {dataset.rejectionReason && <p className={styles['reason']}>{t('editor.reason', { reason: dataset.rejectionReason })}</p>}
    </div>
  );
}

function PayoutNote({ priceStars }: { priceStars: number }) {
  const { t, i18n } = useTranslation();
  const { config } = useSession();
  if (!Number.isInteger(priceStars) || priceStars <= 0 || priceStars > config.maxPriceStars) return null;
  const { netStars } = splitSale(priceStars, config.platformFeeBps);
  return (
    <p className={styles['payout']}>
      {t('editor.payout', {
        net: formatNumber(netStars, i18n.language),
        fee: config.platformFeeBps / 100,
        usd: t('common.approx', { amount: formatStarsAsUsd(netStars, i18n.language) }),
      })}
    </p>
  );
}

function ListingFiles({ dataset, editable }: { dataset: DatasetDetail; editable: boolean }) {
  const { t, i18n } = useTranslation();
  const { config } = useSession();
  return (
    <Section title={t('editor.sections.files')}>
      <Card className={styles['fields']}>
        <FileSlot
          datasetId={dataset.id}
          kind="data"
          file={dataset.dataFile}
          maxBytes={config.maxDataFileBytes}
          label={t('editor.files.data')}
          hint={t('editor.files.dataHint', { size: formatBytes(config.maxDataFileBytes, i18n.language) })}
          editable={editable}
        />
        <hr className={styles['divider']} />
        <FileSlot
          datasetId={dataset.id}
          kind="sample"
          file={dataset.sampleFile}
          maxBytes={config.maxSampleFileBytes}
          label={t('editor.files.sample')}
          hint={t('editor.files.sampleHint', { size: formatBytes(config.maxSampleFileBytes, i18n.language) })}
          editable={editable}
        />
      </Card>
    </Section>
  );
}

/** A draft or a rejected listing: everything can be changed. */
function DraftEditor({ dataset }: { dataset: DatasetDetail }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const updateCache = useListingCache();
  const { config } = useSession();

  const [form, setForm] = useState<ListingForm>(() => formFrom(dataset));
  const [touched, setTouched] = useState(false);
  const set = <K extends keyof ListingForm>(field: K, value: ListingForm[K]) =>
    setForm((current) => ({ ...current, [field]: value }));

  const invalid = useMemo(() => invalidFields(form, config.maxPriceStars), [form, config.maxPriceStars]);
  const steps = useMemo(() => checklist(form, dataset, config.maxPriceStars), [form, dataset, config.maxPriceStars]);
  const dirty = JSON.stringify(form) !== JSON.stringify(formFrom(dataset));
  const complete = invalid.size === 0 && steps.every((step) => step.done);
  const price = toPayload(form).priceStars ?? 0;

  /** Marks a field only after the first attempt to save, not while it is being filled in. */
  const errorFor = (field: keyof ListingForm, hint: string) => (touched && invalid.has(field) ? hint : null);

  const save = useMutation({
    mutationFn: () => endpoints.updateDataset(dataset.id, toPayload(form)),
    onSuccess: (saved) => {
      updateCache(saved);
      setForm(formFrom(saved));
    },
  });
  const submit = useMutation({
    mutationFn: async () => {
      if (dirty) updateCache(await endpoints.updateDataset(dataset.id, toPayload(form)));
      return endpoints.submitDataset(dataset.id);
    },
    onSuccess: (submitted) => {
      updateCache(submitted);
      toast.success(t('editor.submitted'));
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });
  const remove = useMutation({
    mutationFn: () => endpoints.deleteDataset(dataset.id),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: keys.dataset(dataset.id) });
      await queryClient.invalidateQueries({ queryKey: keys.myDatasets });
      toast.success(t('editor.deleted'));
      void navigate('/sell', { replace: true });
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });

  const onSave = () => {
    setTouched(true);
    if (invalid.size > 0) return;
    save.mutate(undefined, {
      onSuccess: () => toast.success(t('editor.saved')),
      onError: (error) => toast.error(errorMessage(error, t)),
    });
  };
  const onDelete = async () => {
    if (await confirmAction(t('editor.deleteConfirm'))) remove.mutate();
  };

  const busy = save.isPending || submit.isPending || remove.isPending;

  return (
    <Page title={form.title.trim() || t('editor.editTitle')} backTo="/sell" withBottomBar>
      <StatusBanner dataset={dataset} />

      <Section title={t('editor.sections.basics')}>
        <Card className={styles['fields']}>
          <Field
            label={t('editor.fields.title')}
            hint={t('editor.fields.titleHint')}
            error={errorFor('title', t('editor.fields.titleHint'))}
            aside={`${form.title.trim().length}/${LIMITS.titleMax}`}
          >
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} value={form.title} maxLength={LIMITS.titleMax} invalid={touched && invalid.has('title')} onChange={(value) => set('title', value)} />
            )}
          </Field>
          <Field
            label={t('editor.fields.summary')}
            hint={t('editor.fields.summaryHint')}
            aside={`${form.summary.trim().length}/${LIMITS.summaryMax}`}
          >
            {({ id, describedBy }) => (
              <TextArea id={id} aria-describedby={describedBy} rows={2} value={form.summary} maxLength={LIMITS.summaryMax} onChange={(value) => set('summary', value)} />
            )}
          </Field>
          <Field
            label={t('editor.fields.description')}
            hint={t('editor.fields.descriptionHint')}
            aside={`${form.description.trim().length}/${LIMITS.descriptionMax}`}
          >
            {({ id, describedBy }) => (
              <TextArea id={id} aria-describedby={describedBy} rows={6} value={form.description} maxLength={LIMITS.descriptionMax} onChange={(value) => set('description', value)} />
            )}
          </Field>
        </Card>
      </Section>

      <Section title={t('editor.sections.details')}>
        <Card className={styles['fields']}>
          <Field label={t('editor.fields.modality')}>
            {({ id }) => (
              <Select id={id} value={form.modality} options={MODALITIES.map((value) => ({ value, label: t(`modality.${value}`) }))} onChange={(value) => set('modality', value)} />
            )}
          </Field>
          <Field
            label={t('editor.fields.languages')}
            hint={t('editor.fields.languagesHint')}
            error={errorFor('languages', t('editor.fields.languagesHint'))}
          >
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} value={form.languages} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="en, ru" invalid={touched && invalid.has('languages')} onChange={(value) => set('languages', value)} />
            )}
          </Field>
          <Field label={t('editor.fields.tags')} hint={t('editor.fields.tagsHint')} error={errorFor('tags', t('editor.fields.tagsHint'))}>
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} value={form.tags} autoCapitalize="none" invalid={touched && invalid.has('tags')} onChange={(value) => set('tags', value)} />
            )}
          </Field>
          <Field label={t('editor.fields.format')} hint={t('editor.fields.formatHint')}>
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} value={form.format} maxLength={LIMITS.formatMax} autoCapitalize="none" onChange={(value) => set('format', value)} />
            )}
          </Field>
          <Field
            label={t('editor.fields.rowsCount')}
            hint={t('editor.fields.rowsCountHint')}
            error={errorFor('rowsCount', t('editor.fields.rowsCountHint'))}
          >
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} inputMode="numeric" value={form.rowsCount} invalid={touched && invalid.has('rowsCount')} onChange={(value) => set('rowsCount', value)} />
            )}
          </Field>
        </Card>
      </Section>

      <Section title={t('editor.sections.license')}>
        <Card className={styles['fields']}>
          <Field label={t('editor.fields.license')} hint={t(`licenseHint.${form.license}`)}>
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={form.license} options={LICENSES.map((value) => ({ value, label: t(`license.${value}`) }))} onChange={(value) => set('license', value)} />
            )}
          </Field>
          <Field
            label={t('editor.fields.licenseNotes')}
            hint={t('editor.fields.licenseNotesHint')}
            aside={`${form.licenseNotes.trim().length}/${LIMITS.licenseNotesMax}`}
          >
            {({ id, describedBy }) => (
              <TextArea id={id} aria-describedby={describedBy} rows={3} value={form.licenseNotes} maxLength={LIMITS.licenseNotesMax} onChange={(value) => set('licenseNotes', value)} />
            )}
          </Field>
        </Card>
      </Section>

      <Section title={t('editor.sections.price')}>
        <Card className={styles['fields']}>
          <Field
            label={t('editor.fields.price')}
            hint={t('editor.fields.priceHint')}
            error={invalid.has('priceStars') ? t('editor.maxPrice', { max: config.maxPriceStars }) : null}
          >
            {({ id, describedBy }) => (
              <TextInput id={id} aria-describedby={describedBy} inputMode="numeric" value={form.priceStars} invalid={invalid.has('priceStars')} onChange={(value) => set('priceStars', value)} />
            )}
          </Field>
          <PayoutNote priceStars={price} />
        </Card>
      </Section>

      <ListingFiles dataset={dataset} editable />

      <Section title={t('editor.sections.declarations')}>
        <Card className={styles['fields']}>
          <Checkbox
            checked={form.containsPersonalData}
            label={t('editor.fields.personalData')}
            hint={t('editor.fields.personalDataHint')}
            onChange={(value) => set('containsPersonalData', value)}
          />
          <hr className={styles['divider']} />
          <Checkbox checked={form.rightsConfirmed} label={t('editor.fields.rights')} onChange={(value) => set('rightsConfirmed', value)} />
        </Card>
      </Section>

      <Section title={t('editor.checklist.heading')}>
        <Card flush>
          <ul className={styles['checklist']}>
            {steps.map((step) => (
              <li key={step.key} className={cx(styles['step'], step.done && styles['step-done'])}>
                <span className={styles['step-mark']}>{step.done && <Icon name="check" size={14} />}</span>
                {t(`editor.checklist.${step.key}`)}
              </li>
            ))}
          </ul>
        </Card>
      </Section>

      <Button variant="danger" disabled={busy} loading={remove.isPending} icon={<Icon name="trash" size={18} />} onClick={() => void onDelete()}>
        {t('editor.delete')}
      </Button>

      <BottomBar>
        <div className={styles['bar-actions']}>
          <Button variant="secondary" size="lg" block disabled={busy || !dirty} loading={save.isPending} onClick={onSave}>
            {t('editor.save')}
          </Button>
          <Button size="lg" block disabled={busy || !complete} loading={submit.isPending} onClick={() => submit.mutate()}>
            {t('editor.submit')}
          </Button>
        </div>
      </BottomBar>
    </Page>
  );
}

/** A listing that has been reviewed: only its price and visibility can change. */
function LiveListing({ dataset }: { dataset: DatasetDetail }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const updateCache = useListingCache();
  const { config } = useSession();

  const [priceText, setPriceText] = useState(String(dataset.priceStars));
  const price = /^\d+$/.test(priceText.trim()) ? Number(priceText.trim()) : Number.NaN;
  const priceValid = Number.isInteger(price) && price <= config.maxPriceStars;
  const canSell = dataset.status === 'published' || dataset.status === 'unlisted';

  const onError = (error: unknown) => toast.error(errorMessage(error, t));
  const setPrice = useMutation({
    mutationFn: () => endpoints.setPrice(dataset.id, price),
    onSuccess: (updated) => {
      updateCache(updated);
      toast.success(t('editor.priceUpdated'));
    },
    onError,
  });
  const toggle = useMutation({
    mutationFn: () =>
      dataset.status === 'published' ? endpoints.unlistDataset(dataset.id) : endpoints.relistDataset(dataset.id),
    onSuccess: updateCache,
    onError,
  });

  return (
    <Page title={dataset.title} backTo="/sell">
      <StatusBanner dataset={dataset} />

      {canSell && (
        <Section title={t('editor.sections.price')}>
          <Card className={styles['fields']}>
            <Field
              label={t('editor.fields.price')}
              hint={t('editor.fields.priceHint')}
              error={priceValid ? null : t('editor.maxPrice', { max: config.maxPriceStars })}
            >
              {({ id, describedBy }) => (
                <TextInput id={id} aria-describedby={describedBy} inputMode="numeric" value={priceText} invalid={!priceValid} onChange={setPriceText} />
              )}
            </Field>
            <PayoutNote priceStars={price} />
            <Button
              variant="secondary"
              disabled={!priceValid || price === dataset.priceStars}
              loading={setPrice.isPending}
              onClick={() => setPrice.mutate()}
            >
              {t('editor.updatePrice')}
            </Button>
          </Card>
        </Section>
      )}

      <ListingFiles dataset={dataset} editable={false} />

      <div className={styles['stack']}>
        {dataset.status === 'published' && (
          <Button variant="secondary" block onClick={() => void navigate(`/datasets/${dataset.id}`)}>
            {t('editor.viewPage')}
          </Button>
        )}
        {canSell && (
          <Button variant="secondary" block loading={toggle.isPending} onClick={() => toggle.mutate()}>
            {dataset.status === 'published' ? t('editor.unlist') : t('editor.relist')}
          </Button>
        )}
        <p className={styles['locked']}>
          <Icon name="lock" size={16} />
          {t('editor.locked')}
        </p>
      </div>
    </Page>
  );
}
