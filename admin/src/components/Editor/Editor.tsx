import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as DesignSystem from '@strapi/design-system';
import { Check, ExternalLink } from '@strapi/icons';
import styled from 'styled-components';
import { useParams } from 'react-router-dom';
import { ErrorBoundary } from '../ErrorBoundary';
import { DEFAULT_SERVICE, ServiceSelect, useMdxServices } from '../ServiceSelect';
import {
  usePageService,
  usePageServiceId,
  usePageServicePr,
  writePageServicePr,
} from '../CollectionService';
import { ServicePrSettings } from '../ServicePrSettings';
import { PR_NUMBER_PLACEHOLDER } from '../../../../shared/frontendPr';
import { Editor as RawEditor, Fragment, MdxComponents } from '@paulislava/mdx-editor';
import type {
  AddAttributeProps,
  AttributeApplyProps,
  AttributeCheckboxProps,
  AttributeDialogProps,
  AttributeDiscardProps,
  AttributeValidationProps,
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
import { getFragmentRelationProvider } from '../../fragmentRelation';
import {
  getFetchClient,
  useAuth,
  useFetchClient,
  useNotification,
  type InputProps,
} from '@strapi/strapi/admin';

const {
  Alert,
  Box,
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
  allowCustomValue,
  disabled,
  errorId,
  onChange,
}: AttributeSelectProps) {
  const [query, setQuery] = useState<string>();
  const [open, setOpen] = useState(false);
  const selectedLabel = options.find((option) => option.value === value)?.label ?? '';
  const commit = (next: string) => {
    setOpen(false);
    setQuery(undefined);
    if (next !== value) onChange(next);
  };

  return (
    <Field.Root name={id} id={id} data-mdx-native-control>
      <VisuallyHidden>
        <Field.Label>{label}</Field.Label>
      </VisuallyHidden>
      <Combobox
        aria-label={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={`attribute:${value}`}
        textValue={open ? query ?? '' : selectedLabel}
        placeholder={open ? 'Поиск значения' : 'Не выбрано'}
        filterValue={query ?? ''}
        open={open}
        onOpenChange={(next: boolean) => {
          setOpen(next);
          if (!next) setQuery(undefined);
        }}
        onClick={() => setOpen(true)}
        onFocus={(event: React.FocusEvent<HTMLInputElement>) => {
          if (!open) event.currentTarget.select();
        }}
        onInputChange={(event: React.ChangeEvent<HTMLInputElement>) => {
          setQuery(event.currentTarget.value);
          setOpen(true);
        }}
        onChange={(next?: string) => {
          const option = options.find((item) => `attribute:${item.value}` === next);
          if (option) commit(option.value);
          else if (allowCustomValue && next) commit(JSON.stringify(next));
        }}
        onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
          if (
            allowCustomValue &&
            query &&
            event.key === 'Enter' &&
            !event.nativeEvent.isComposing &&
            !event.currentTarget.getAttribute('aria-activedescendant') &&
            !options.some((option) => option.label === query)
          ) {
            event.preventDefault();
            commit(JSON.stringify(query));
          }
        }}
        size="M"
        disabled={disabled}
        autocomplete="list"
        creatable={allowCustomValue}
        createMessage={(text: string) => `Использовать «${text}»`}
        noOptionsMessage={() => 'Нет совпадений'}
      >
        {options.map((option) => (
          <ComboboxOption
            key={option.value}
            value={`attribute:${option.value}`}
            textValue={option.label}
            aria-selected={option.value === value}
          >
            <Flex tag="span" justifyContent="space-between" gap={2}>
              {option.label}
              {option.value === value && <Check aria-hidden="true" />}
            </Flex>
          </ComboboxOption>
        ))}
      </Combobox>
    </Field.Root>
  );
}

function AddAttribute({ id, label, options, disabled, onChange }: AddAttributeProps) {
  const [query, setQuery] = useState('');
  const selectionPending = useRef(false);
  const customName = query.trim();
  const canAddCustom = customName !== '__typename';
  const add = (name: string) => {
    onChange(name);
    setQuery('');
  };

  return (
    <Field.Root name={id} id={id} data-mdx-native-control>
      <VisuallyHidden>
        <Field.Label>{label}</Field.Label>
      </VisuallyHidden>
      {options.length ? (
        <Combobox
          aria-label={label}
          placeholder={label}
          size="M"
          disabled={disabled}
          value=""
          textValue={query}
          onTextValueChange={setQuery}
          onChange={(name?: string) => {
            if (!name || name.trim() === '__typename' || selectionPending.current) return;
            selectionPending.current = true;
            onChange(name);
            // The combobox also writes the selected option label to its input during this event.
            queueMicrotask(() => {
              selectionPending.current = false;
              setQuery('');
            });
          }}
          creatable={canAddCustom}
          noOptionsMessage={() => 'Нет совпадений'}
          createMessage={(name: string) => `Добавить «${name}»`}
        >
          {options.map((option) => (
            <ComboboxOption
              key={option.value}
              value={option.value}
              textValue={option.value}
              title={option.label === option.value ? undefined : option.label}
            >
              {option.value}
            </ComboboxOption>
          ))}
        </Combobox>
      ) : (
        <Flex gap={2} alignItems="center">
          <Box flex={1} minWidth={0}>
            <TextInput
              aria-label={label}
              placeholder={label}
              disabled={disabled}
              value={query}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                setQuery(event.currentTarget.value)
              }
              onKeyDown={(event: React.KeyboardEvent<HTMLInputElement>) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (customName && canAddCustom) add(customName);
              }}
            />
          </Box>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || !customName || !canAddCustom}
            onClick={() => add(customName)}
          >
            Добавить
          </Button>
        </Flex>
      )}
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

const ScrollableAttributeDialog = styled(Modal.Content)`
  && {
    display: block;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .mdx-attribute-row:has(> .mdx-attribute-label + div:empty) {
    grid-template-columns: minmax(0, max-content) auto;
    justify-content: start;

    > .mdx-attribute-label {
      grid-column: 1;
    }

    > .mdx-attribute-label + div:empty {
      display: none;
    }
  }

  && .mdx-attribute-actions button {
    box-sizing: border-box;
    flex: 0 0 32px;
    width: 32px;
    height: 32px;
    padding: 0;
  }
`;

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
      <ScrollableAttributeDialog aria-modal="true" aria-describedby={undefined}>
        <Modal.Header closeLabel={closeLabel}>
          <Modal.Title>{title}</Modal.Title>
        </Modal.Header>
        <Box padding={6}>{children}</Box>
      </ScrollableAttributeDialog>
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
            <Button variant="tertiary">Продолжить</Button>
          </Dialog.Cancel>
          <Dialog.Action>
            <Button variant="danger" onClick={onDiscard}>
              Закрыть
            </Button>
          </Dialog.Action>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function ConfirmAttributeValidation({
  errors,
  sourceMode,
  onCancel,
  onContinue,
}: AttributeValidationProps) {
  return (
    <Dialog.Root open onOpenChange={(open: boolean) => !open && onCancel()}>
      <Dialog.Content>
        <Dialog.Header>Ошибки MDX</Dialog.Header>
        <Dialog.Body>
          <Dialog.Description>
            {sourceMode ? 'MDX откроется в режиме кода.' : 'После изменения появятся новые ошибки.'}
          </Dialog.Description>
          <Flex as="ol" direction="column" alignItems="stretch" gap={2}>
            {errors.map(({ message, line }, index) => (
              <Typography key={`${index}-${message}`} as="li">
                {line ? `Строка ${line}. ` : ''}
                {message}
              </Typography>
            ))}
          </Flex>
        </Dialog.Body>
        <Dialog.Footer>
          <Dialog.Cancel>
            <Button variant="default">Вернуться к правкам</Button>
          </Dialog.Cancel>
          <Dialog.Action>
            <Button variant="danger" onClick={onContinue}>
              Всё равно применить
            </Button>
          </Dialog.Action>
        </Dialog.Footer>
      </Dialog.Content>
    </Dialog.Root>
  );
}

const WrappingAttributeInput = styled(Textarea)`
  &&& {
    min-height: 5.4rem;
    max-height: 12rem;
    resize: vertical;
    field-sizing: content;
    overflow-wrap: anywhere;
  }
`;

const attributeControls = {
  closeButton: (onClose: () => void) => (
    <Flex justifyContent="flex-end">
      <Button size="M" variant="secondary" type="button" onClick={onClose}>
        Закрыть
      </Button>
    </Flex>
  ),
  alert: (message: string, onClose: () => void) => (
    <Alert data-mdx-native-control variant="danger" closeLabel="Закрыть ошибку" onClose={onClose}>
      {message}
    </Alert>
  ),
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
  confirmValidation: ConfirmAttributeValidation,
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
  input: ({
    id,
    label,
    type,
    multiline,
    value,
    disabled,
    errorId,
    onChange,
  }: AttributeInputProps) => (
    <Field.Root name={id} id={id} data-mdx-native-control>
      {type === 'text' && multiline !== false ? (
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

const getFragments = (afterSave = false) => {
  if (!fragmentsPromise || afterSave) {
    const request = fetch(`/${PLUGIN_ID}/fragments`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Не удалось загрузить фрагменты MDX');
        const data: unknown = await response.json();
        if (!Array.isArray(data)) throw new Error('Некорректный каталог фрагментов MDX');
        return data as Fragment[];
      })
      .finally(() => {
        if (fragmentsPromise === request) fragmentsPromise = null;
      });
    fragmentsPromise = request;
  }

  return fragmentsPromise;
};

const componentRequests = new Map<string, Promise<MdxComponents | null>>();

const prComponentRequests = new Map<string, Promise<MdxComponents | null>>();

const getPrComponents = (service: string, pr: string) => {
  const query = new URLSearchParams({ service, pr }).toString();
  const cached = prComponentRequests.get(query);
  if (cached) return cached;
  const request = getFetchClient()
    .get<MdxComponents | null>(`/${PLUGIN_ID}/pr-components?${query}`)
    .then(({ data }) => (data && typeof data === 'object' && !Array.isArray(data) ? data : null))
    .catch(() => null)
    .finally(() => prComponentRequests.delete(query));
  prComponentRequests.set(query, request);
  return request;
};

const getComponents = (service: string) => {
  const cached = componentRequests.get(service);
  if (cached) return cached;
  const query = service === DEFAULT_SERVICE ? '' : `?service=${encodeURIComponent(service)}`;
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
      ].find((candidate) => services?.some((item) => item.id === candidate)) ?? DEFAULT_SERVICE;
    const previewService =
      services?.find((item) => item.id === service) ??
      services?.find((item) => item.defaultStorybook) ??
      services?.[0];
    const prService =
      services?.length === 1 ? services[0] : services?.find((item) => item.id === service);
    const pr = usePageServicePr(slug, pageId, userId, prService?.id);
    const prPreviewUrl =
      pr && prService?.prStorybookUrl
        ? prService.prStorybookUrl.replace(PR_NUMBER_PLACEHOLDER, pr)
        : undefined;
    const manifestService = prPreviewUrl && prService ? prService.id : service;
    const manifestKey = JSON.stringify([manifestService, prPreviewUrl]);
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
    const [fragmentRevision, setFragmentRevision] = useState(0);
    const onFragmentSaved = useCallback(() => {
      setFragmentRevision((revision) => revision + 1);
    }, []);
    const fieldFragments = useMemo(
      () =>
        slug === `plugin::${PLUGIN_ID}.fragment` && id
          ? fragments.filter((fragment) => fragment.documentId !== id)
          : fragments,
      [slug, id, fragments]
    );
    const [manifest, setManifest] = useState<{
      key: string;
      components: MdxComponents | null;
    }>();

    useEffect(() => {
      let mounted = true;
      const load = (afterSave: boolean) => {
        getFragments(afterSave)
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
      const refresh = () => load(false);
      load(fragmentRevision > 0);
      window.addEventListener('focus', refresh);
      return () => {
        mounted = false;
        window.removeEventListener('focus', refresh);
      };
    }, [fragmentRevision]);

    useEffect(() => {
      if (!services) return;
      let mounted = true;
      const request =
        pr && prPreviewUrl ? getPrComponents(manifestService, pr) : getComponents(manifestService);
      request.then((components) => {
        if (!mounted) return;
        setManifest({ key: manifestKey, components });
        if (prPreviewUrl && !components) {
          toggleNotification({
            type: 'warning',
            message: `Не удалось загрузить компоненты MDX для PR !${pr}`,
          });
        }
      });
      return () => {
        mounted = false;
      };
    }, [services, manifestKey, manifestService, pr, prPreviewUrl, toggleNotification]);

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

    const RelationProvider = getFragmentRelationProvider();
    const renderEditor = (openFragment?: (documentId: string) => void) => (
      <RawEditor
        key={preferenceKey}
        name={name}
        label={undefined}
        value={value}
        disabled={disabled}
        required={required}
        fragments={fieldFragments}
        renderFragmentAction={
          openFragment
            ? ({ title, documentId }) => (
                <IconButton
                  data-mdx-native-control
                  type="button"
                  label={`Открыть фрагмент ${title}`}
                  variant="ghost"
                  withTooltip
                  onClick={() => openFragment(documentId)}
                >
                  <ExternalLink />
                </IconButton>
              )
            : undefined
        }
        onChange={handleChange}
        components={manifest?.key === manifestKey ? manifest.components : null}
        componentsLoading={manifest?.key !== manifestKey}
        previewUrl={
          prPreviewUrl ?? previewService?.storybookUrl ?? process.env.STRAPI_ADMIN_MDX_PREVIEW_URL
        }
        renderErrorsDialog={MdxErrorsDialog}
        toolbarActions={
          services && (services.length > 1 || services[0]?.prStorybookUrl) ? (
            <Field.Root name={`${name}-preview-service`}>
              <VisuallyHidden>
                <Field.Label>Сервис</Field.Label>
              </VisuallyHidden>
              <ServiceSelect
                services={services}
                value={
                  services.some((item) => item.id === personalService) && personalService
                    ? personalService
                    : DEFAULT_SERVICE
                }
                inheritedService={service}
                onChange={selectService}
                label="Сервис"
                settings={
                  services.some((item) => item.prStorybookUrl) ? (
                    <ServicePrSettings
                      key={prService?.id}
                      serviceLabel={
                        slug && userId != null && prService?.prStorybookUrl
                          ? prService.label
                          : undefined
                      }
                      value={prPreviewUrl ? pr : undefined}
                      onChange={(value) => {
                        if (slug && prService)
                          writePageServicePr(userId, slug, pageId, prService.id, value);
                      }}
                    />
                  ) : undefined
                }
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
    );

    return (
      <Field.Root name={name} id={name} required={!!required}>
        {label && <Field.Label>{label}</Field.Label>}
        <EditorWrapper ref={editorWrapper}>
          <ErrorBoundary fallback={fallback}>
            {RelationProvider ? (
              <RelationProvider onFragmentSaved={onFragmentSaved}>{renderEditor}</RelationProvider>
            ) : (
              renderEditor()
            )}
          </ErrorBoundary>
        </EditorWrapper>
      </Field.Root>
    );
  }
);

export default Editor;
