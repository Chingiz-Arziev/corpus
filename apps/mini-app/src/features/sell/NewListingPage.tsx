import { LIMITS } from '@corpus/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { errorMessage } from '@/shared/lib/error-message';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Field, TextInput } from '@/shared/ui/Form';
import { Page } from '@/shared/ui/Page';
import { useToast } from '@/shared/ui/Toast';

/** Step one of listing a dataset: a name. Files need a draft to attach to. */
export default function NewListingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const trimmed = title.trim();

  const create = useMutation({
    mutationFn: () => endpoints.createDataset({ title: trimmed }),
    onSuccess: async (dataset) => {
      queryClient.setQueryData(keys.dataset(dataset.id), dataset);
      await queryClient.invalidateQueries({ queryKey: keys.myDatasets });
      // Replace, so "back" from the editor returns to the Sell tab, not to this form.
      void navigate(`/sell/${dataset.id}`, { replace: true });
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (trimmed.length >= LIMITS.titleMin) create.mutate();
  };

  return (
    <Page title={t('editor.newTitle')} subtitle={t('editor.createHint')} backTo="/sell">
      <form onSubmit={submit}>
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Field
            label={t('editor.fields.title')}
            hint={t('editor.fields.titleHint')}
            aside={`${trimmed.length}/${LIMITS.titleMax}`}
          >
            {({ id, describedBy }) => (
              <TextInput
                id={id}
                aria-describedby={describedBy}
                value={title}
                maxLength={LIMITS.titleMax}
                autoFocus
                enterKeyHint="done"
                onChange={setTitle}
              />
            )}
          </Field>
          <Button type="submit" size="lg" block loading={create.isPending} disabled={trimmed.length < LIMITS.titleMin}>
            {t('editor.create')}
          </Button>
        </Card>
      </form>
    </Page>
  );
}
