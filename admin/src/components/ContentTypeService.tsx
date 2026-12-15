import React from 'react';
import { Field } from '@strapi/design-system';
import { ALL_SERVICES, ServiceSelect, useMdxServices } from './ServiceSelect';

type ContentTypeServiceProps = {
  name: string;
  value?: string | null;
  disabled?: boolean;
  onChange: (event: { target: { name: string; value: string | null; type: 'select' } }) => void;
};

export function ContentTypeService({ name, value, disabled, onChange }: ContentTypeServiceProps) {
  const services = useMdxServices();
  if (!services || services.length < 2) return null;

  return (
    <Field.Root name={name}>
      <Field.Label>Сервис MDX</Field.Label>
      <ServiceSelect
        services={services.map((service) => ({
          ...service,
          label: `${service.id} (${service.label})`,
        }))}
        value={services.find((service) => service.id === value)?.id ?? ALL_SERVICES}
        onChange={(service) => {
          // The builder merges schema options and keeps the old value when given undefined.
          onChange({
            target: { name, value: service === ALL_SERVICES ? null : service, type: 'select' },
          });
        }}
        disabled={disabled}
        label="Сервис MDX"
      />
    </Field.Root>
  );
}
