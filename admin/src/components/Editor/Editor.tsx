import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as DesignSystem from '@strapi/design-system';
import styled from 'styled-components';
import { useParams } from 'react-router-dom';
import { ErrorBoundary } from '../ErrorBoundary';
import { ALL_SERVICES, ServiceSelect, useMdxServices } from '../ServiceSelect';
import { usePageService, usePageServiceId } from '../CollectionService';
import { Editor as RawEditor, Fragment, MdxComponents } from '@paulislava/mdx-editor';
import type {
  AddAttributeProps,
  AttributeApplyProps,
  AttributeCheckboxProps,
  AttributeDialogProps,
  AttributeDiscardProps,
  AttributeInputProps,
  AttributeSelectProps,
  AttributeTooltipProps,
  LinkActionsProps,
  AutoFixAdapter,
  FixResult,
  HeadingSelectProps,
  MdxErrorsDialogProps,
} from '@paulislava/mdx-editor';

import { PLUGIN_ID } from '../../pluginId';
import { useAuth, useFetchClient, useNotification, type InputProps } from '@strapi/strapi/admin';

const {
  Button,
  Checkbox,
  Combobox,
  ComboboxOption,
  Dialog,
  Field,
  Flex,
  IconButton,
  Modal,
  SingleSelect,
  SingleSelectOption,
  TextInput,
  Textarea,
  Tooltip,
  Typography,
  VisuallyHidden,
} = DesignSystem;
const AUTOFIX_WAIT_MS = 31 * 60_000;
const AUTOFIX_POLL_MS = 1_500;

function HeadingSelect({ value, options, onChange, disabled }: HeadingSelectProps) {
  const id = React.useId();
  const active = options.find((option) => option.value === value)?.label;
  return (
    <Field.Root name={id} id={id}>
      <VisuallyHidden>
        <Field.Label>{active ? `Стиль текста · ${active}` : 'Стиль текста'}</Field.Label>
      </VisuallyHidden>
      <SingleSelect
        aria-label={active ? `Стиль текста · ${active}` : 'Стиль текста'}
        value={value}
        size="S"
        disabled={disabled}
        onChange={(next: string | number) => onChange(Number(next))}
        customizeContent={() => ''}
        startIcon={
          <svg width="22" height="18" viewBox="0 0 22 18" fill="none" aria-hidden="true">
            <path
              d={value ? 'M3 3v12m0-6h9m0-6v12' : 'M15 3H8a4 4 0 0 0 0 8h3m0-8v12m4-12v12'}
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            {value > 0 && (
              <text x="15" y="15" fill="currentColor" fontSize="8">
                {value}
              </text>
            )}
          </svg>
        }
      >
        {options.map((option) => (
          <SingleSelectOption key={option.value} value={option.value}>
            {option.label}
          </SingleSelectOption>
        ))}
      </SingleSelect>
    </Field.Root>
  );
}

function AttributeSelect({
  id,
  label,
  value,
  options,
  disabled,
  errorId,
  onChange,
}: AttributeSelectProps) {
  return (
    <Field.Root name={id} id={id} data-mdx-native-control>
      <VisuallyHidden>
        <Field.Label>{label}</Field.Label>
      </VisuallyHidden>
      <SingleSelect
        aria-label={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={`attribute:${value}`}
        size="S"
        disabled={disabled}
        onChange={(next: string | number) => onChange(String(next).slice('attribute:'.length))}
      >
        {options.map((option) => (
          <SingleSelectOption key={option.value} value={`attribute:${option.value}`}>
            {option.label}
          </SingleSelectOption>
        ))}
      </SingleSelect>
    </Field.Root>
  );
}

function AddAttribute({ id, label, options, disabled, onChange }: AddAttributeProps) {
  const [query, setQuery] = useState('');
  const add = (name?: string) => {
    if (name) onChange(name);
    setQuery('');
  };

  return (
    <Field.Root name={id} id={id} data-mdx-native-control>
      <VisuallyHidden>
        <Field.Label>{label}</Field.Label>
      </VisuallyHidden>
      <Combobox
        aria-label={label}
        placeholder={label}
        size="M"
        disabled={disabled}
        value=""
        textValue={query}
        onTextValueChange={setQuery}
        onChange={add}
        creatable
        createMessage={(name: string) => `Добавить «${name}»`}
        onCreateOption={add}
      >
        {options.map((option) => (
          <ComboboxOption key={option.value} value={option.value} textValue={option.label}>
            {option.label}
          </ComboboxOption>
        ))}
      </Combobox>
    </Field.Root>
  );
}

function ComponentPickerControl({
  options,
  onChange,
}: Pick<AttributeSelectProps, 'options' | 'onChange'>) {
  const id = React.useId();
  return (
    <Field.Root name={id} id={id}>
      <Field.Label>Компонент</Field.Label>
      <Combobox
        placeholder="Найти компонент"
        noOptionsMessage={() => 'Компоненты не найдены'}
        onChange={(value?: string) => {
          if (value) onChange(value);
        }}
      >
        {options.map(({ value, label }) => (
          <ComboboxOption
            key={value}
            value={value}
            textValue={value === label ? value : `${label} ${value}`}
          >
            {label}
          </ComboboxOption>
        ))}
      </Combobox>
    </Field.Root>
  );
}

function AttributeDialog({
  title,
  closeLabel = 'Закрыть атрибуты',
  children,
  onClose,
}: AttributeDialogProps) {
  return (
    <Modal.Root
      open
      onOpenChange={(open: boolean) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content aria-modal="true" aria-describedby={undefined}>
        <Modal.Header closeLabel={closeLabel}>
          <Modal.Title>{title}</Modal.Title>
        </Modal.Header>
        <Modal.Body>{children}</Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
}

function MdxErrorsDialog({
  errors,
  canFix,
  fixIcon,
  onFix,
  onFixAll,
  onClose,
}: MdxErrorsDialogProps) {
  return (
    <Modal.Root
      open
      onOpenChange={(open: boolean) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content aria-describedby={undefined}>
        <Modal.Header closeLabel="Закрыть ошибки MDX">
          <Modal.Title>Ошибки MDX</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {errors.length ? (
            <Flex as="ol" direction="column" alignItems="stretch" gap={3}>
              {errors.map((error, index) => (
                <Flex
                  as="li"
                  alignItems="center"
                  justifyContent="space-between"
                  gap={4}
                  key={JSON.stringify(error)}
                >
                  <Flex direction="column" alignItems="flex-start" gap={1}>
                    {error.line && (
                      <Typography variant="pi" textColor="neutral600">
                        Строка {error.line}
                        {error.column ? `, столбец ${error.column}` : ''}
                      </Typography>
                    )}
                    <Typography textColor="neutral800" style={{ overflowWrap: 'anywhere' }}>
                      {error.message}
                    </Typography>
                  </Flex>
                  {canFix && (
                    <IconButton
                      label={`Исправить ошибку ${index + 1}`}
                      withTooltip
                      type="button"
                      onClick={() => onFix(error)}
                    >
                      {fixIcon}
                    </IconButton>
                  )}
                </Flex>
              ))}
            </Flex>
          ) : (
            <Typography textColor="neutral700">Ошибок нет</Typography>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Modal.Close>
            <Button variant="tertiary">Закрыть</Button>
          </Modal.Close>
          {canFix && (
            <Button startIcon={fixIcon} disabled={!errors.length} onClick={onFixAll}>
              Исправить все
            </Button>
          )}
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
}

function ConfirmAttributeDiscard({ onCancel, onDiscard }: AttributeDiscardProps) {
  return (
    <Dialog.Root
      open
      onOpenChange={(open: boolean) => {
        if (!open) onCancel();
      }}
    >
      <Dialog.Content>
        <Dialog.Header>Закрыть без сохранения?</Dialog.Header>
        <Dialog.Body>
          <Dialog.Description>Изменения атрибутов будут потеряны.</Dialog.Description>
        </Dialog.Body>
        <Dialog.Footer>
          <Dialog.Cancel>
            <Button variant="tertiary">Продолжить редактирование</Button>
          </Dialog.Cancel>
          <Dialog.Action>
            <Button variant="danger" onClick={onDiscard}>
              Закрыть без сохранения
            </Button>
          </Dialog.Action>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  );
}

const WrappingAttributeInput = styled(Textarea)`
  &&& {
    min-height: 4rem;
    max-height: 12rem;
    field-sizing: content;
    overflow-wrap: anywhere;
  }
`;

const attributeControls = {
  fieldError: (message: string) => (
    <Field.Root error={message}>
      <Field.Error />
    </Field.Root>
  ),
  componentPicker: (props: Pick<AttributeSelectProps, 'options' | 'onChange'>) => (
    <ComponentPickerControl {...props} />
  ),
  linkActions: ({ onClose, onRemove }: LinkActionsProps) => (
    <Flex justifyContent="flex-end" gap={2}>
      {onRemove && (
        <Button variant="danger-light" type="button" onClick={onRemove}>
          Удалить ссылку
        </Button>
      )}
      <Button variant="tertiary" type="button" onClick={onClose}>
        Отмена
      </Button>
      <Button type="submit">Применить</Button>
    </Flex>
  ),
  confirmDiscard: ConfirmAttributeDiscard,
  add: AddAttribute,
  apply: ({ disabled, hasFieldErrors, onClick }: AttributeApplyProps) => (
    <div data-mdx-native-control>
      <Button
        type="button"
        aria-label="Применить атрибуты"
        variant={disabled ? 'secondary' : hasFieldErrors ? 'danger' : 'default'}
        disabled={disabled}
        onClick={onClick}
      >
        Применить
      </Button>
    </div>
  ),
  input: ({ id, label, type, value, disabled, errorId, onChange }: AttributeInputProps) => (
    <Field.Root name={id} id={id} data-mdx-native-control>
      {type === 'text' ? (
        <WrappingAttributeInput
          aria-label={label}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          value={value}
          disabled={disabled}
          rows={1}
          wrap="soft"
          onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) =>
            onChange(event.currentTarget.value)
          }
        />
      ) : (
        <TextInput
          aria-label={label}
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          type={type}
          value={value}
          disabled={disabled}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            onChange(event.currentTarget.value)
          }
        />
      )}
    </Field.Root>
  ),
  select: AttributeSelect,
  tooltip: ({ text, children }: AttributeTooltipProps) => (
    <Tooltip label={text} side="top">
      {children}
    </Tooltip>
  ),
  checkbox: ({
    id,
    checked,
    indeterminate,
    label,
    describedBy,
    disabled,
    onChange,
  }: AttributeCheckboxProps) => (
    <Checkbox
      id={id}
      aria-label={label}
      aria-describedby={describedBy}
      checked={indeterminate ? 'indeterminate' : checked}
      disabled={disabled}
      onCheckedChange={
        onChange ? (next: boolean | 'indeterminate') => onChange(next === true) : undefined
      }
    />
  ),
  dialog: AttributeDialog,
};

function renderHeadingSelect(props: HeadingSelectProps) {
  return <HeadingSelect {...props} />;
}

export type Attribute = {
  type: string;
  writable?: boolean;
  visible?: boolean;
  relation?: string;
  private?: boolean;
  [key: string]: any;
};

type EditorProps = InputProps & {
  value?: string;
  label: string;
  placeholder?: string;
  attribute: Attribute;
  defaultEditor?: EditorMode | null;
  defaultService?: string | null;
  onChange(props: { target: any }): void;
};

type EditorMode = 'mdx' | 'visual';

function readPreference(key: string | undefined) {
  if (key) {
    try {
      return window.localStorage.getItem(key) ?? undefined;
    } catch {
      // Storage can be blocked by browser settings.
    }
  }
}

function writePreference(key: string | undefined, value: string) {
  if (key) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // The selector still works when storage is unavailable.
    }
  }
}

const EditorWrapper = styled.div`
  label:empty {
    display: none;
  }
`;

let fragmentsPromise: Promise<Fragment[]> | null = null;

const getFragments = () => {
  if (!fragmentsPromise) {
    fragmentsPromise = fetch(`/${PLUGIN_ID}/fragments`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Не удалось загрузить фрагменты MDX');
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error('Некорректный каталог фрагментов MDX');
        return data as Fragment[];
      })
      .finally(() => {
        fragmentsPromise = null;
      });
  }

  return fragmentsPromise;
};

const componentRequests = new Map<string, Promise<MdxComponents | null>>();

const getComponents = (service: string) => {
  const cached = componentRequests.get(service);
  if (cached) return cached;
  const query = service === ALL_SERVICES ? '' : `?service=${encodeURIComponent(service)}`;
  const request = fetch(`/${PLUGIN_ID}/components${query}`)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error('Failed fetching mdx components!');
      }

      const result = await res.json();
      if (result && typeof result === 'object' && !Array.isArray(result))
        return result as MdxComponents;
      throw new Error('Incorrect MDX components result!');
    })
    .catch((e) => {
      componentRequests.delete(service);
      console.error(e);
      return null;
    });
  componentRequests.set(service, request);
  return request;
};

const Editor: FC<EditorProps> = React.forwardRef<HTMLInputElement, EditorProps>(
  (
    { attribute, defaultEditor, defaultService, disabled, label, name, onChange, required, value },
    _ref
  ) => {
    const { slug, id } = useParams<{ slug: string; id: string }>();
    const userId = useAuth('MdxEditor', ({ user }) => user?.id);
    const { toggleNotification } = useNotification();
    const notifyAttributePreviewError = useCallback(
      (message: string) =>
        toggleNotification({ type: 'danger', message: `Ошибка предпросмотра MDX. ${message}` }),
      [toggleNotification]
    );
    // Repeatable component positions can differ between documents of the same collection.
    const fieldPath = name.split('.').filter((part) => !/^\d+$/.test(part));
    const preferenceKey =
      userId != null && slug
        ? `strapi-mdx:editor:${JSON.stringify([userId, slug, fieldPath])}`
        : undefined;
    const preferredMode = readPreference(preferenceKey);
    const initialMode =
      (preferredMode === 'mdx' || preferredMode === 'visual' ? preferredMode : undefined) ??
      defaultEditor ??
      attribute.options?.defaultEditor;
    const savePreference = useCallback(
      (enabled: boolean) => writePreference(preferenceKey, enabled ? 'visual' : 'mdx'),
      [preferenceKey]
    );

    const services = useMdxServices();
    const serviceKey = preferenceKey && `${preferenceKey}:service`;
    const [selected, setSelected] = useState<{ key?: string; id: string }>();
    const personalService =
      (selected?.key === serviceKey ? selected?.id : undefined) ?? readPreference(serviceKey);
    const pageId = usePageServiceId();
    const pageService = usePageService(
      services && services.length > 1 ? slug : undefined,
      pageId,
      userId
    );
    const service =
      [
        personalService,
        defaultService,
        attribute.options?.defaultService,
        pageService.service,
        pageService.viewService,
        pageService.schemaService,
      ].find(
        (candidate) => candidate === ALL_SERVICES || services?.some((item) => item.id === candidate)
      ) ?? ALL_SERVICES;
    const previewService =
      services?.find((item) => item.id === service) ??
      services?.find((item) => item.defaultStorybook) ??
      services?.[0];
    const selectService = (id: string) => {
      setSelected({ key: serviceKey, id });
      writePreference(serviceKey, id);
    };

    const editorWrapper = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const wrapper = editorWrapper.current;
      if (!wrapper) return;
      const associateLabel = () => {
        const editable = wrapper.querySelector('.cm-content');
        if (!editable) return false;
        if (label) editable.setAttribute('aria-labelledby', `${name}-label`);
        else editable.removeAttribute('aria-labelledby');
        return true;
      };
      if (associateLabel()) return;
      const observer = new MutationObserver(() => {
        if (associateLabel()) observer.disconnect();
      });
      observer.observe(wrapper, { childList: true, subtree: true });
      return () => observer.disconnect();
    }, [name, label]);

    const [fragments, setFragments] = useState<Fragment[]>([]);
    const fieldFragments = useMemo(
      () =>
        slug === `plugin::${PLUGIN_ID}.fragment` && id
          ? fragments.filter((fragment) => fragment.documentId !== id)
          : fragments,
      [slug, id, fragments]
    );
    const [manifest, setManifest] = useState<{
      service: string;
      components: MdxComponents | null;
    }>();

    useEffect(() => {
      let mounted = true;
      const refresh = () => {
        getFragments()
          .then((next) => {
            if (!mounted) return;
            setFragments((previous) =>
              previous.length === next.length &&
              previous.every((item, index) => {
                const fragment = next[index];
                return (
                  item.documentId === fragment.documentId &&
                  item.Title === fragment.Title &&
                  item.Content === fragment.Content &&
                  item.Description === fragment.Description &&
                  item.Preview?.url === fragment.Preview?.url
                );
              })
                ? previous
                : next
            );
          })
          .catch(() => {
            /* Keep the last catalogue after a temporary failure. */
          });
      };
      refresh();
      window.addEventListener('focus', refresh);
      return () => {
        mounted = false;
        window.removeEventListener('focus', refresh);
      };
    }, []);

    useEffect(() => {
      if (!services) return;
      let mounted = true;
      getComponents(service).then((components) => {
        if (mounted) setManifest({ service, components });
      });
      return () => {
        mounted = false;
      };
    }, [services, service]);

    const handleChange = useCallback(
      (e: any) => {
        onChange({
          target: { name, type: attribute.type, value: e.target.value },
        });
      },
      [attribute.type, name, onChange]
    );

    const pendingFix = useRef<AbortController | null>(null);
    useEffect(() => () => pendingFix.current?.abort(), []);

    const { get, post } = useFetchClient();
    const autoFixAdapter = useMemo<AutoFixAdapter | undefined>(() => {
      if (process.env.STRAPI_ADMIN_MDX_AUTOFIX_DISABLED === 'true') return undefined;

      const request = async (body: { source: string; errors?: unknown; singleError?: unknown }) => {
        const controller = new AbortController();
        pendingFix.current = controller;
        const { signal } = controller;
        const timer = setTimeout(() => controller.abort(), AUTOFIX_WAIT_MS);
        try {
          const endpoint = `/${PLUGIN_ID}/autofix`;
          const { data: job } = await post<{ id: string }>(
            endpoint,
            { ...body, background: true },
            { signal }
          );
          if (typeof job?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(job.id)) {
            throw new Error('Стенд не подтвердил запуск автоисправления.');
          }

          const jobUrl = `${endpoint}/${job.id}`;
          while (!signal.aborted) {
            const { data } = await get<FixResult | { status: 'pending' }>(jobUrl, { signal });
            if (data && 'fixedSource' in data) return data;
            if (!data || !('status' in data) || data.status !== 'pending') {
              throw new Error('Стенд вернул неизвестный статус автоисправления.');
            }
            await new Promise<void>((resolve) => setTimeout(resolve, AUTOFIX_POLL_MS));
          }
          throw new Error('Время ожидания автоисправления истекло.');
        } catch (error) {
          if (signal.aborted) throw new Error('Время ожидания автоисправления истекло.');
          if (error instanceof SyntaxError) {
            throw new Error('Стенд не вернул ответ автоисправления. Исходный текст сохранён.');
          }
          throw error;
        } finally {
          clearTimeout(timer);
          if (pendingFix.current === controller) pendingFix.current = null;
        }
      };

      return {
        fix: (source, errors) => request({ source, errors }),
        fixError: (source, singleError) => request({ source, singleError }),
      };
    }, [get, post]);

    const fallback = useCallback(() => {
      return (
        <div>
          <textarea
            id={name}
            name={name}
            value={value || ''}
            disabled={disabled}
            required={required}
            rows={50}
            onChange={handleChange}
            style={{ width: '100%', minHeight: '400px' }}
          />
        </div>
      );
    }, [name, value, disabled, required, handleChange]);

    return (
      <Field.Root name={name} id={name} required={!!required}>
        {label && <Field.Label>{label}</Field.Label>}
        <EditorWrapper ref={editorWrapper}>
          <ErrorBoundary fallback={fallback}>
            <RawEditor
              key={preferenceKey}
              name={name}
              label={undefined}
              value={value}
              disabled={disabled}
              required={required}
              fragments={fieldFragments}
              onChange={handleChange}
              components={manifest && manifest.service === service ? manifest.components : null}
              previewUrl={previewService?.storybookUrl ?? process.env.STRAPI_ADMIN_MDX_PREVIEW_URL}
              attributePreviewKey={JSON.stringify([slug, id, service])}
              onAttributePreviewError={notifyAttributePreviewError}
              renderErrorsDialog={MdxErrorsDialog}
              toolbarActions={
                services && services.length > 1 ? (
                  <Field.Root name={`${name}-preview-service`}>
                    <VisuallyHidden>
                      <Field.Label>Сервис</Field.Label>
                    </VisuallyHidden>
                    <ServiceSelect
                      services={services}
                      value={service}
                      onChange={selectService}
                      label="Сервис"
                    />
                  </Field.Root>
                ) : undefined
              }
              visualModeEnabled
              attributeControls={attributeControls}
              renderHeadingSelect={renderHeadingSelect}
              defaultVisualMode={initialMode !== 'mdx'}
              onVisualModeChange={savePreference}
              visualLabelId={label ? `${name}-label` : undefined}
              autoFixAdapter={autoFixAdapter}
            />
          </ErrorBoundary>
        </EditorWrapper>
      </Field.Root>
    );
  }
);

export default Editor;
