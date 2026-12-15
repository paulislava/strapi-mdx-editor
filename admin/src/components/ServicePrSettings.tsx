import React, { useState } from 'react';
import { Button, Field, Flex, IconButton, Modal, TextInput } from '@strapi/design-system';
import { Cog } from '@strapi/icons';
import { isFrontendPrNumber } from '../../../shared/frontendPr';

export function ServicePrSettings({
  serviceLabel,
  value,
  onChange,
}: {
  serviceLabel?: string;
  value?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const input = draft.trim();
  const valid = !input || isFrontendPrNumber(input);
  const apply = () => {
    if (!valid) return;
    onChange(input);
    setOpen(false);
  };

  const show = () => {
    setDraft(value ?? '');
    setOpen(true);
  };

  return (
    <Modal.Root open={open} onOpenChange={(next: boolean) => (next ? show() : setOpen(false))}>
      {value && (
        <Button
          type="button"
          variant="tertiary"
          aria-label={`Настроить PR #${value}`}
          aria-haspopup="dialog"
          onClick={show}
        >
          #{value}
        </Button>
      )}
      <Modal.Trigger>
        <IconButton
          type="button"
          data-mdx-native-control
          label="Настройки PR"
          variant="tertiary"
          disabled={!serviceLabel}
          withTooltip
        >
          <Cog />
        </IconButton>
      </Modal.Trigger>
      <Modal.Content aria-describedby={undefined}>
        <Modal.Header closeLabel="Закрыть настройки PR">
          <Modal.Title>PR фронтенда · {serviceLabel}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Field.Root
            name="mdx-frontend-pr"
            error={valid ? undefined : 'Введите номер PR целым положительным числом'}
            hint="Для тестирования новых компонентов MDX"
          >
            <Field.Label># PR</Field.Label>
            <TextInput
              autoFocus
              inputMode="numeric"
              placeholder="13534"
              value={draft}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                setDraft(event.target.value)
              }
              onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  apply();
                }
              }}
            />
            <Field.Hint />
            <Field.Error />
          </Field.Root>
        </Modal.Body>
        <Modal.Footer>
          <Modal.Close>
            <Button type="button" variant="tertiary">
              Отмена
            </Button>
          </Modal.Close>
          <Flex gap={2}>
            {value && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
              >
                Очистить
              </Button>
            )}
            <Button type="button" onClick={apply} disabled={!valid}>
              Применить
            </Button>
          </Flex>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}
