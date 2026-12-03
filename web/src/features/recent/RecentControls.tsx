// The `recent` toolbar slot: the "Open recent" menu (titled "Models" in a static bundle) and Close model.

import { useState } from 'react';
import { History, Library, Trash2, X } from 'lucide-react';
import { useStore } from 'zustand';
import { api } from '../../contract/api';
import type { ModelListEntry } from '../../contract/api';
import { useCore, useCoreStore } from '../../contract/hooks';
import { ConfirmDialog, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Notice, Row, Stack, Tag, Text, TextField } from '../../ui';
import { FILTER_THRESHOLD, kindLabel, originLabel, relativeTime, visibleEntries } from './list';
import { closeOpenModel, isOpenModel as isOpenIn, openEntry, removeEntry } from './actions';
import { recentStore } from './state';

export const EMPTY_TEXT = 'Nothing opened yet. Drop files to open a model.';
export const STATIC_EMPTY_TEXT = 'This bundle holds no models.';
export const REMOVE_LABEL = 'Remove from the viewer';

function EntryDescription({ entry, writable }: { entry: ModelListEntry; writable: boolean }) {
  const when = writable ? relativeTime(entry.opened_at) : null;
  return (
    <Row gap={1}>
      <Tag>{kindLabel(entry.kind)}</Tag>
      {writable && <Tag>{originLabel(entry.origin)}</Tag>}
      {when && <span>Opened {when}</span>}
    </Row>
  );
}

function RemoveMessage({ entry, isOpen }: { entry: ModelListEntry; isOpen: boolean }) {
  return (
    <Stack gap={2}>
      <Text as="p">This deletes the viewer's copy of the model and its saved assembly.</Text>
      {entry.origin === 'link' ? (
        <Text as="p">The CAD file itself is never touched. You can open the model again from its file at any time.</Text>
      ) : (
        <Text as="p">The model was dropped or saved into the viewer, so it is gone from the viewer afterwards. To see it again, drop its files again.</Text>
      )}
      {isOpen && <Text as="p">The model is open now and will be closed.</Text>}
    </Stack>
  );
}

export function RecentMenu() {
  const store = useCoreStore();
  const writable = api.canWrite;
  const entries = useStore(recentStore, (s) => s.entries);
  const loading = useStore(recentStore, (s) => s.loading);
  const error = useStore(recentStore, (s) => s.error);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [pending, setPending] = useState<ModelListEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const isOpenModel = (id: string) => isOpenIn(store, id);

  const onOpenChange = (open: boolean) => {
    if (open) void recentStore.getState().refresh();
    else {
      setQuery('');
      setShowAll(false);
    }
  };

  const confirmRemove = async () => {
    if (!pending) return;
    setBusy(true);
    setRemoveError(null);
    try {
      // 'stayed': a leave guard kept the open model; nothing was removed.
      await removeEntry(store, recentStore, pending.id);
      setPending(null);
    } catch (e) {
      const message = e instanceof Error && e.message ? e.message : 'The model could not be removed.';
      setRemoveError(`${message} Try again, or close this dialog.`);
    } finally {
      setBusy(false);
    }
  };

  const { shown, hidden } = visibleEntries(entries, { query, showAll });
  const label = writable ? 'Open recent' : 'Models';

  return (
    <>
      <Menu label={label} icon={writable ? History : Library} onOpenChange={onOpenChange} minWidth={320}>
        {() => {
          if (error && entries.length === 0) return <MenuLabel>{error}</MenuLabel>;
          if (loading && entries.length === 0) return <MenuLabel>Loading models…</MenuLabel>;
          if (entries.length === 0) return <MenuLabel>{writable ? EMPTY_TEXT : STATIC_EMPTY_TEXT}</MenuLabel>;
          return (
            <>
              {entries.length > FILTER_THRESHOLD && (
                <TextField label="Filter models" hideLabel placeholder="Filter by name" type="search" value={query} onChange={setQuery} />
              )}
              {shown.map((entry) => (
                <MenuItem
                  key={entry.id}
                  onSelect={() => void openEntry(store, entry.id)}
                  description={<EntryDescription entry={entry} writable={writable} />}
                  action={
                    writable
                      ? {
                          icon: Trash2,
                          label: REMOVE_LABEL,
                          onAction: () => {
                            setRemoveError(null);
                            setPending(entry);
                          },
                        }
                      : undefined
                  }
                >
                  {entry.title}
                </MenuItem>
              ))}
              {shown.length === 0 && <MenuLabel>No model matches the filter.</MenuLabel>}
              {hidden > 0 && (
                <>
                  <MenuSeparator />
                  <MenuItem keepOpen onSelect={() => setShowAll(true)}>
                    Show all ({hidden} more)
                  </MenuItem>
                </>
              )}
            </>
          );
        }}
      </Menu>
      <ConfirmDialog
        open={pending !== null}
        title={pending ? `Remove "${pending.title}"?` : 'Remove model?'}
        confirmLabel="Remove"
        danger
        busy={busy}
        onConfirm={() => void confirmRemove()}
        onCancel={() => {
          setPending(null);
          setRemoveError(null);
        }}
      >
        {pending && (
          <Stack gap={2}>
            <RemoveMessage entry={pending} isOpen={isOpenModel(pending.id)} />
            {removeError && <Notice kind="error">{removeError}</Notice>}
          </Stack>
        )}
      </ConfirmDialog>
    </>
  );
}

export function CloseModelButton() {
  const store = useCoreStore();
  const open = useCore((s) => s.status !== 'empty');
  return (
    <IconButton
      icon={X}
      label="Close model"
      disabled={!open}
      onClick={() => void closeOpenModel(store)}
    />
  );
}
