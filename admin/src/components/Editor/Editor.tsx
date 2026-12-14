import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as DesignSystem from '@strapi/design-system';
import styled from 'styled-components';
import { ErrorBoundary } from '../ErrorBoundary';
import { Editor as RawEditor, Fragment, MdxComponents } from '@paulislava/mdx-editor';
import type { AutoFixAdapter, FixResult } from '@paulislava/mdx-editor';

import { PLUGIN_ID } from '../../pluginId';
import { useFetchClient, type InputProps } from '@strapi/strapi/admin';

const { Alert, Field } = DesignSystem;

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
  onChange(props: { target: any }): void;
};

const EditorWrapper = styled.div`
  label:empty {
    display: none;
  }
`;

let globalFragments: Fragment[] = [];
let fragmentsPromise: Promise<Fragment[]> | null = null;

const getFragments = async () => {
  if (globalFragments.length > 0) {
    return Promise.resolve(globalFragments);
  }

  if (fragmentsPromise) {
    return fragmentsPromise;
  }

  fragmentsPromise = fetch(`/${PLUGIN_ID}/fragments`).then(async (res) => {
    globalFragments = await res.json();
    return globalFragments;
  });

  return fragmentsPromise;
};

let globalComponents: MdxComponents | null = null;
let componentsPromise: Promise<MdxComponents | null> | null = null;

const getComponents = async () => {
  if (globalComponents) {
    return Promise.resolve(globalComponents);
  }

  if (componentsPromise) {
    return componentsPromise;
  }

  componentsPromise = fetch(`/${PLUGIN_ID}/components`)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error('Failed fetching mdx components!');
      }

      const result = await res.json();
      if (typeof result === 'object') {
        globalComponents = result as MdxComponents;
        return globalComponents as MdxComponents;
      } else {
        throw new Error('Incorrect MDX components result!');
      }
    })
    .catch((e) => {
      console.error(e);
      return null;
    });

  return componentsPromise;
};

const Editor: FC<EditorProps> = React.forwardRef<HTMLInputElement, EditorProps>(
  ({ attribute, disabled, label, name, onChange, required, value }, _ref) => {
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

    const [fragments, setFragments] = useState<Fragment[]>(globalFragments);
    const [components, setComponents] = useState<MdxComponents | null>(globalComponents);

    useEffect(() => {
      getFragments().then(setFragments);
      getComponents().then(setComponents);
    }, []);

    const handleChange = useCallback(
      (e: any) => {
        onChange({
          target: { name, type: attribute.type, value: e.target.value },
        });
      },
      [attribute.type, name, onChange]
    );

    const { post } = useFetchClient();
    const autoFixAdapter = useMemo<AutoFixAdapter | undefined>(() => {
      if (process.env.STRAPI_ADMIN_MDX_AUTOFIX_DISABLED === 'true') return undefined;

      const request = async (body: { source: string; errors?: unknown; singleError?: unknown }) => {
        const { data } = await post<FixResult>(`/${PLUGIN_ID}/autofix`, body);
        return data;
      };

      return {
        fix: (source, errors) => request({ source, errors }),
        fixError: (source, singleError) => request({ source, singleError }),
      };
    }, [post]);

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
              name={name}
              label={undefined}
              value={value}
              disabled={disabled}
              required={required}
              fragments={fragments}
              onChange={handleChange}
              components={components}
              previewUrl={process.env.STRAPI_ADMIN_MDX_PREVIEW_URL}
              visualModeEnabled
              visualLabelId={label ? `${name}-label` : undefined}
              autoFixAdapter={autoFixAdapter}
              onAutoFixError={Alert ? undefined : (error) => window.alert(error.message)}
              renderAutoFixError={(message, dismiss) =>
                Alert ? (
                  <Alert
                    variant="danger"
                    title="Не удалось автоисправить MDX"
                    closeLabel="Закрыть ошибку"
                    onClose={dismiss}
                    marginBottom={2}
                  >
                    {message}
                  </Alert>
                ) : null
              }
            />
          </ErrorBoundary>
        </EditorWrapper>
      </Field.Root>
    );
  }
);

export default Editor;
