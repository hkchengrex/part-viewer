import { Grid3x3, RulerDimensionLine } from 'lucide-react';
import { useStore } from 'zustand';
import { ToggleButton, useShortcut } from '../../ui';
import { displayStore } from './store';

export function GridButton() {
  const on = useStore(displayStore, (s) => s.grid);
  const toggle = () => displayStore.getState().setGrid(!displayStore.getState().grid);
  useShortcut('g', toggle);
  return <ToggleButton icon={Grid3x3} label="Grid" shortcut="g" pressed={on} onPressedChange={toggle} />;
}

export function DimensionsButton() {
  const on = useStore(displayStore, (s) => s.dimensions);
  const toggle = () => displayStore.getState().setDimensions(!displayStore.getState().dimensions);
  useShortcut('d', toggle);
  return <ToggleButton icon={RulerDimensionLine} label="Dimensions" shortcut="d" pressed={on} onPressedChange={toggle} />;
}
