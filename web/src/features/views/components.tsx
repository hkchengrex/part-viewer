import { Box, Maximize, Proportions } from 'lucide-react';
import { useStore } from 'zustand';
import { useCoreStore, useViewport } from '../../contract/hooks';
import type { StandardView, Viewport } from '../../contract/viewport';
import { IconButton, Menu, MenuItem, ToggleButton, useShortcut } from '../../ui';
import { viewsStore } from './store';

const VIEWS: { view: StandardView; label: string; shortcut?: string }[] = [
  { view: 'iso', label: 'Iso', shortcut: '0' },
  { view: 'front', label: 'Front', shortcut: '1' },
  { view: 'back', label: 'Back' },
  { view: 'left', label: 'Left' },
  { view: 'right', label: 'Right', shortcut: '3' },
  { view: 'top', label: 'Top', shortcut: '7' },
  { view: 'bottom', label: 'Bottom' },
];

function useModelReady(): () => boolean {
  const store = useCoreStore();
  return () => store.getState().status === 'ready';
}

export function FitButton() {
  const viewport = useViewport();
  const ready = useModelReady();
  const fit = () => viewport.fit();
  useShortcut('f', fit, { when: ready });
  return <IconButton icon={Maximize} label="Fit" shortcut="f" onClick={fit} />;
}

export function ViewsMenu() {
  const viewport = useViewport();
  const ready = useModelReady();
  useShortcut('0', () => viewport.setView('iso'), { when: ready });
  useShortcut('1', () => viewport.setView('front'), { when: ready });
  useShortcut('3', () => viewport.setView('right'), { when: ready });
  useShortcut('7', () => viewport.setView('top'), { when: ready });
  return (
    <Menu label="Views" icon={Box}>
      {VIEWS.map((v) => (
        <MenuItem key={v.view} shortcut={v.shortcut} onSelect={() => viewport.setView(v.view)}>
          {v.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

function setProjection(viewport: Viewport, ortho: boolean) {
  const p = ortho ? 'orthographic' : 'perspective';
  viewport.setProjection(p);
  viewsStore.getState().setProjectionShown(p);
}

export function ProjectionToggle() {
  const viewport = useViewport();
  const ready = useModelReady();
  const ortho = useStore(viewsStore, (s) => s.projection === 'orthographic');
  useShortcut('5', () => setProjection(viewport, viewport.getProjection() !== 'orthographic'), { when: ready });
  return <ToggleButton icon={Proportions} label="Orthographic projection" shortcut="5" pressed={ortho} onPressedChange={(on) => setProjection(viewport, on)} />;
}
