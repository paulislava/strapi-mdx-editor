import React, { useEffect, useState } from 'react';
import {
  Box,
  Field,
  Flex,
  SingleSelect,
  SingleSelectOption,
  VisuallyHidden,
} from '@strapi/design-system';
import { CheckCircle } from '@strapi/icons';
import styled from 'styled-components';
import { getFetchClient } from '@strapi/strapi/admin';
import { PLUGIN_ID } from '../pluginId';

// Keep the persisted value used by earlier versions of the plugin.
export const DEFAULT_SERVICE = '__all__';

export interface MdxService {
  id: string;
  label: string;
  storybookUrl: string;
  defaultStorybook?: boolean;
  prStorybookUrl?: string;
}

let pendingServices: Promise<MdxService[]> | undefined;

function getServices() {
  pendingServices ??= getFetchClient()
    .get<MdxService[]>(`/${PLUGIN_ID}/services`)
    .then(({ data }) => (Array.isArray(data) ? data : []))
    .catch(() => [])
    .finally(() => {
      pendingServices = undefined;
    });
  return pendingServices;
}

export function useMdxServices() {
  const [services, setServices] = useState<MdxService[]>();
  useEffect(() => {
    let mounted = true;
    getServices().then((result) => {
      if (mounted) setServices(result);
    });
    return () => {
      mounted = false;
    };
  }, []);
  return services;
}

const JoinedServiceSelect = styled(Flex)`
  overflow: hidden;
  border: 1px solid ${({ theme }) => theme.colors.neutral200};
  border-radius: ${({ theme }) => theme.borderRadius};

  &&& [role='combobox'],
  && > button {
    height: 100%;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }

  && > button {
    height: auto;
    border-inline-start: 1px solid ${({ theme }) => theme.colors.neutral200};
  }

  && :is([role='combobox'], button):focus-visible {
    outline: 2px solid ${({ theme }) => theme.colors.primary600};
    outline-offset: -2px;
  }
`;

export function ServiceSelect({
  services,
  value,
  onChange,
  disabled,
  label,
  inheritOption,
  inheritedService,
  settings,
}: {
  services: MdxService[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label: string;
  inheritOption?: { value: string; label: string };
  inheritedService?: string;
  settings?: React.ReactNode;
}) {
  if (services.length < 2 && !services[0]?.prStorybookUrl) return null;
  const select = (
    <SingleSelect
      aria-label={label}
      value={services.length === 1 ? services[0].id : value}
      disabled={disabled}
      onChange={(value: string | number) => onChange(String(value))}
    >
      {inheritOption && (
        <SingleSelectOption value={inheritOption.value}>{inheritOption.label}</SingleSelectOption>
      )}
      {services.length > 1 && !inheritOption && (
        <SingleSelectOption value={DEFAULT_SERVICE}>По умолчанию</SingleSelectOption>
      )}
      {services.map((service) => {
        const inherited = value === DEFAULT_SERVICE && service.id === inheritedService;
        return (
          <SingleSelectOption
            key={service.id}
            value={service.id}
            textValue={service.label}
            startIcon={inherited ? <CheckCircle aria-hidden="true" /> : undefined}
          >
            {service.label}
            {inherited && <VisuallyHidden> (используется по умолчанию)</VisuallyHidden>}
          </SingleSelectOption>
        );
      })}
    </SingleSelect>
  );
  return settings ? (
    <JoinedServiceSelect alignItems="stretch">
      <Box flex={1} minWidth={0}>
        {select}
      </Box>
      {settings}
    </JoinedServiceSelect>
  ) : (
    select
  );
}

type BuilderSelectProps = {
  name: string;
  value?: string;
  disabled?: boolean;
  onChange: (event: { target: { name: string; value: string; type: 'select' } }) => void;
};

export function ContentTypeServiceSelect({ name, value, disabled, onChange }: BuilderSelectProps) {
  const services = useMdxServices();
  if (!services || services.length < 2) return null;
  return (
    <Field.Root name={name}>
      <Field.Label>Сервис по умолчанию</Field.Label>
      <ServiceSelect
        services={services}
        value={services.find((service) => service.id === value)?.id ?? DEFAULT_SERVICE}
        onChange={(value) => onChange({ target: { name, value, type: 'select' } })}
        disabled={disabled}
        label="Сервис по умолчанию"
      />
    </Field.Root>
  );
}

export function ContentTypeEditorSelect({ name, value, disabled, onChange }: BuilderSelectProps) {
  return (
    <Field.Root name={name} hint="Личный выбор и настройка представления поля имеют приоритет.">
      <Field.Label>Редактор по умолчанию</Field.Label>
      <SingleSelect
        value={value === 'mdx' ? 'mdx' : 'visual'}
        disabled={disabled}
        onChange={(value: string | number) =>
          onChange({ target: { name, value: String(value), type: 'select' } })
        }
      >
        <SingleSelectOption value="mdx">MDX</SingleSelectOption>
        <SingleSelectOption value="visual">Визуальный</SingleSelectOption>
      </SingleSelect>
      <Field.Hint />
    </Field.Root>
  );
}
