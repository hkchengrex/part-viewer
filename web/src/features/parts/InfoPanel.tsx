import { useEffect, useState } from 'react';
import { formatSize } from '@shared/format';
import { useCore, useCoreStore, useViewport } from '../../contract/hooks';
import { Notice, PanelSection, Stack, Text } from '../../ui';

/** formatSize of the visible parts in their current poses, kept up to date with the store. */
function useVisibleSize(): string | null {
  const store = useCoreStore();
  const viewport = useViewport();
  const [size, setSize] = useState<string | null>(null);
  useEffect(() => {
    const update = () => {
      const s = store.getState();
      // The core applies poses inside its own store subscriber, which was registered first.
      const box = s.model && s.status === 'ready' ? viewport.getVisibleBox() : null;
      setSize(box && !box.isEmpty() ? formatSize(box) : null);
    };
    update();
    return store.subscribe(update);
  }, [store, viewport]);
  return size;
}

export function InfoPanel() {
  const model = useCore((s) => s.model);
  const size = useVisibleSize();
  if (!model) return null;
  // Assembly warnings are shown by the assembly feature.
  const warnings = model.warnings.filter((w) => !w.startsWith('assembly: '));
  return (
    <PanelSection title="Model">
      <Stack gap={1}>
        <Text variant="strong">{model.title}</Text>
        <Text variant="muted">
          <span data-info="size">{size ?? 'Nothing shown'}</span>
          {' · '}
          <span data-info="parts">
            {model.parts.length} {model.parts.length === 1 ? 'part' : 'parts'}
          </span>
        </Text>
        {warnings.length > 0 && (
          <Notice kind="warning" title={warnings.length === 1 ? 'Warning' : `${warnings.length} warnings`}>
            {warnings.map((w, i) => (
              <div key={i}>{w}</div>
            ))}
          </Notice>
        )}
      </Stack>
    </PanelSection>
  );
}
