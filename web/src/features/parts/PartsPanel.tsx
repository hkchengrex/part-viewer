import { useMemo, useState } from 'react';
import { Eye, EyeOff, Focus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { colorForIndex } from '@shared/palette';
import { formatSize } from '@shared/format';
import { useCore, useCoreStore } from '../../contract/hooks';
import { IconButton, List, ListItem, PanelSection, Swatch, Tag, TextField, ToggleButton, useShortcut } from '../../ui';
import { FILTER_THRESHOLD, matchesFilter } from './filter';
import './parts.css';

export function PartsPanel() {
  const store = useCoreStore();
  const { model, hidden, isolated, hovered, selected, assembly } = useCore(
    useShallow((s) => ({ model: s.model, hidden: s.hidden, isolated: s.isolated, hovered: s.hovered, selected: s.selected, assembly: s.effectiveAssembly() })),
  );
  const [filter, setFilter] = useState('');
  const references = useMemo(() => new Set(assembly?.reference_parts ?? []), [assembly]);

  const hasSelection = () => store.getState().status === 'ready' && store.getState().selected !== null;
  useShortcut(
    'h',
    () => {
      const s = store.getState();
      if (s.selected) s.setHidden(s.selected, !s.hidden.has(s.selected));
    },
    { when: hasSelection },
  );
  useShortcut(
    'i',
    () => {
      const s = store.getState();
      if (s.selected) s.setIsolated(s.isolated === s.selected ? null : s.selected);
    },
    { when: hasSelection },
  );

  if (!model) return null;
  const many = model.parts.length > FILTER_THRESHOLD;
  const rows = model.parts.map((p, index) => ({ p, index })).filter(({ p }) => !many || matchesFilter(p.label, p.id, filter));
  const showAll = () => {
    const s = store.getState();
    for (const id of [...s.hidden]) s.setHidden(id, false);
    s.setIsolated(null);
  };
  const anyHidden = hidden.size > 0 || isolated !== null;

  return (
    <PanelSection title={`Parts (${model.parts.length})`} actions={<IconButton icon={Eye} label="Show all" size="sm" onClick={showAll} disabled={!anyHidden} />}>
      {many && <TextField label="Filter parts" hideLabel type="search" placeholder="Filter parts" value={filter} onChange={setFilter} />}
      <div className={many ? 'pv-parts-scroll' : undefined} data-parts-list>
        <List label="Parts">
          {rows.map(({ p, index }) => {
            const isHidden = hidden.has(p.id);
            const isRef = references.has(p.id);
            const isSelected = selected === p.id;
            const isIsolated = isolated === p.id;
            return (
              <ListItem
                key={p.id}
                className="pv-parts-row"
                leading={<Swatch color={colorForIndex(index)} translucent={isRef} />}
                selected={isSelected}
                highlighted={hovered === p.id}
                muted={isolated !== null ? !isIsolated : isHidden}
                onClick={() => store.getState().setSelected(isSelected ? null : p.id)}
                onMouseEnter={() => store.getState().setHovered(p.id)}
                onMouseLeave={() => {
                  if (store.getState().hovered === p.id) store.getState().setHovered(null);
                }}
                detail={isSelected ? `${formatSize(p.bbox)} · ${p.triangles.toLocaleString('en-US')} triangles` : undefined}
                trailing={
                  <>
                    {isRef && <Tag title="Not printed: bought hardware or electronics">reference</Tag>}
                    {isHidden && <Tag tone="warning">hidden</Tag>}
                    <IconButton
                      icon={isHidden ? EyeOff : Eye}
                      label={isHidden ? `Show ${p.label}` : `Hide ${p.label}`}
                      size="sm"
                      tooltipPlacement="left"
                      onClick={() => store.getState().setHidden(p.id, !isHidden)}
                    />
                    <ToggleButton
                      icon={Focus}
                      label={isIsolated ? `Stop isolating ${p.label}` : `Isolate ${p.label}`}
                      size="sm"
                      tooltipPlacement="left"
                      pressed={isIsolated}
                      onPressedChange={(on) => store.getState().setIsolated(on ? p.id : null)}
                    />
                  </>
                }
              >
                <span data-part-row={p.id} title={p.label}>
                  {p.label}
                </span>
              </ListItem>
            );
          })}
        </List>
      </div>
    </PanelSection>
  );
}
