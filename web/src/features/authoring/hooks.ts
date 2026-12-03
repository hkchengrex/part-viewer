import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { authoringStore } from './store';
import type { AuthoringState } from './store';

/** Subscribes a component to the feature's own store. */
export function useAuthoring<T>(selector: (s: AuthoringState) => T): T {
  return useStore(authoringStore, selector);
}

/**
 * Keeps a text field's value local while typing and commits it once, when the field loses focus or on
 * Enter, so that typing a title makes one undo entry rather than one per key.
 */
export function useCommittedText(value: string, commit: (v: string) => void): [string, (v: string) => void, () => void] {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const done = () => {
    if (text !== value) commit(text);
  };
  return [text, setText, done];
}
