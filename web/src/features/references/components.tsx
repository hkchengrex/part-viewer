import { Battery, Coins, CreditCard, Ruler, Shapes, Scan } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useStore } from 'zustand';
import { useViewport } from '../../contract/hooks';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../../ui';
import { fitModelAndReferences } from './attach';
import { REFERENCE_KINDS, REFERENCE_SPECS } from './objects';
import type { ReferenceKind } from './objects';
import { referencesStore } from './store';

const ICONS: Record<ReferenceKind, LucideIcon> = { card: CreditCard, battery: Battery, coin: Coins, ruler: Ruler };

export function ReferencesMenu() {
  const viewport = useViewport();
  const items = useStore(referencesStore, (s) => s.items);
  const fitAll = () => fitModelAndReferences(viewport);
  return (
    <Menu label="Reference objects" icon={Shapes} minWidth={280}>
      <MenuLabel>Real-size objects beside the model</MenuLabel>
      {REFERENCE_KINDS.map((kind) => (
        <MenuItem
          key={kind}
          icon={ICONS[kind]}
          checked={items.includes(kind)}
          description={REFERENCE_SPECS[kind].description}
          keepOpen
          onSelect={() => referencesStore.getState().toggle(kind)}
        >
          {REFERENCE_SPECS[kind].name}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={Scan} onSelect={fitAll}>
        Fit all
      </MenuItem>
    </Menu>
  );
}
