import React, { useEffect, useState } from 'react';
import { Field, SingleSelect, SingleSelectOption } from '@strapi/design-system';
import { getFetchClient } from '@strapi/strapi/admin';
import { PLUGIN_ID } from '../pluginId';

export const ALL_SERVICES = '__all__';

export interface MdxService {
  id: string;
  label: string;
  storybookUrl: string;
  defaultStorybook?: boolean;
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

export function ServiceSelect({
  services,
  value,
  onChange,
  disabled,
  label,
  inheritOption,
}: {
  services: MdxService[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  label: string;
  inheritOption?: { value: string; label: string };
}) {
  if (services.length < 2) return null;
  return (
    <SingleSelect
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(value: string | number) => onChange(String(value))}
    >
      {inheritOption && (
        <SingleSelectOption value={inheritOption.value}>{inheritOption.label}</SingleSelectOption>
      )}
      <SingleSelectOption value={ALL_SERVICES}>Все сервисы</SingleSelectOption>
      {services.map((service) => (
        <SingleSelectOption key={service.id} value={service.id}>
          {service.label}
        </SingleSelectOption>
      ))}
    </SingleSelect>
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
        value={services.find((service) => service.id === value)?.id ?? ALL_SERVICES}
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
