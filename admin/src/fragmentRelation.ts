import type { ComponentType, ReactNode } from 'react';

export type FragmentRelationProvider = ComponentType<{
  children: (openFragment: (documentId: string) => void) => ReactNode;
  onFragmentSaved: (documentId: string) => void;
}>;

let fragmentRelationProvider: FragmentRelationProvider | undefined;

export function setFragmentRelationProvider(provider?: FragmentRelationProvider) {
  fragmentRelationProvider = provider;
}

export function getFragmentRelationProvider() {
  return fragmentRelationProvider;
}
