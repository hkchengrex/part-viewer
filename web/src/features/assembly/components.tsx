// The bottom bar (state, explode, step player) and the `steps` panel section.

import { Layers, ListOrdered, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { ASSEMBLED_STATE, EXPLODE_MAX } from '@shared/types';
import { useCore, useCoreStore, useViewport } from '../../contract/hooks';
import { Button, EmptyState, IconButton, List, ListItem, Notice, PanelSection, Select, Slider, Text, useShortcut } from '../../ui';
import type { SelectOption } from '../../ui';
import { controllerFor } from './controller';
import type { AssemblyController } from './controller';
import { assemblyWarnings, formatPartCount, formatPercent, formatStepCount, formatStepLabel, hasPlaybackData, playbackData, scrubPosition, stateExists } from './logic';
import './assembly.css';

function useController(): AssemblyController {
  return controllerFor(useCoreStore(), useViewport());
}

export function AssemblyBar() {
  const store = useCoreStore();
  const controller = useController();
  const assembly = useCore((s) => s.effectiveAssembly());
  const view = useCore((s) => s.view);
  const playing = useStore(controller.player, (s) => s.playing);

  const ready = () => store.getState().status === 'ready';
  useShortcut('ArrowLeft', () => controller.previous(), { when: () => ready() && controller.inStepMode });
  useShortcut('ArrowRight', () => controller.next(), { when: () => ready() && controller.inStepMode });
  useShortcut('Space', () => controller.togglePlay(), { when: () => ready() && controller.stepCount > 0 });

  if (!hasPlaybackData(assembly)) return null;
  const data = playbackData(assembly);
  const steps = assembly?.steps ?? [];
  const count = steps.length;
  const current = view.step && count > 0 ? Math.min(view.step.index, count - 1) : null;
  const atEnd = view.step !== null && current === count - 1 && (view.step.index >= count || view.step.progress >= 1);
  const step = current === null ? null : steps[current];

  const stateOptions: SelectOption[] = [
    { value: ASSEMBLED_STATE, label: 'Assembled' },
    ...(assembly?.states ?? []).filter((s) => s.id !== ASSEMBLED_STATE).map((s) => ({ value: s.id, label: s.label ?? s.id })),
  ];
  const stateValue = stateExists(assembly, view.stateId) ? view.stateId : ASSEMBLED_STATE;

  return (
    <div className="pv-assembly-bar" data-assembly-bar>
      {data.states && (
        <div className="pv-assembly-bar-state">
          <Select label="State" inline value={stateValue} options={stateOptions} onChange={(id) => controller.setState(id)} />
        </div>
      )}
      {data.explode && (
        <div className="pv-assembly-bar-explode">
          <Slider
            label="Explode"
            min={0}
            max={EXPLODE_MAX * 100}
            step={1}
            value={Math.round(view.explode * 100)}
            formatValue={(v) => formatPercent(v / 100)}
            onChange={(v) => controller.setExplode(v / 100)}
          />
        </div>
      )}
      {data.steps && (
        <div className="pv-assembly-bar-steps" role="group" aria-label="Steps">
          <div className="pv-assembly-bar-buttons">
            <IconButton icon={SkipBack} label="Previous step" shortcut="ArrowLeft" tooltipPlacement="top" disabled={current === null || current === 0} onClick={() => controller.previous()} />
            <IconButton
              icon={playing ? Pause : Play}
              label={playing ? 'Pause steps' : 'Play steps'}
              shortcut="Space"
              tooltipPlacement="top"
              variant="primary"
              onClick={() => controller.togglePlay()}
            />
            <IconButton icon={SkipForward} label="Next step" shortcut="ArrowRight" tooltipPlacement="top" disabled={atEnd} onClick={() => controller.next()} />
          </div>
          <div className="pv-assembly-bar-scrubber">
            <Slider
              label="Steps"
              min={0}
              max={count}
              step="any"
              value={scrubPosition(view.step, count)}
              formatValue={() => (current === null ? formatStepCount(count) : formatStepLabel(current, count))}
              onChange={(v) => controller.scrub(v)}
            />
          </div>
          <div className="pv-assembly-bar-info" data-step-info>
            {step ? (
              <>
                <span className="pv-assembly-bar-title" title={step.title}>
                  <Text variant="strong">{step.title}</Text>
                </span>
                {step.note && (
                  <span className="pv-assembly-bar-note" title={step.note}>
                    <Text variant="small">{step.note}</Text>
                  </span>
                )}
              </>
            ) : (
              <Text variant="muted">All parts shown</Text>
            )}
          </div>
          {current !== null && (
            <Button size="sm" icon={Layers} onClick={() => controller.leaveSteps()} tooltip="Leave step mode and show every part">
              Show all
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function StepsPanel() {
  const controller = useController();
  const assembly = useCore((s) => s.effectiveAssembly());
  const current = useCore((s) => {
    const count = s.effectiveAssembly()?.steps?.length ?? 0;
    return s.view.step && count > 0 ? Math.min(s.view.step.index, count - 1) : null;
  });
  const warnings = useCore(useShallow((s) => assemblyWarnings(s.model)));

  const notice =
    warnings.length > 0 ? (
      <Notice kind="warning" title={warnings.length === 1 ? 'The assembly file has a problem' : `The assembly file has ${warnings.length} problems`}>
        <ul className="pv-assembly-warnings">
          {warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      </Notice>
    ) : null;

  if (!hasPlaybackData(assembly)) {
    return (
      <PanelSection title="Assembly steps">
        {notice}
        <EmptyState compact icon={ListOrdered} title="No assembly data">
          Add an assembly file or use Edit assembly.
        </EmptyState>
      </PanelSection>
    );
  }
  const steps = assembly?.steps ?? [];
  return (
    <PanelSection title="Assembly steps">
      {notice}
      {steps.length === 0 ? (
        <Text variant="muted">This assembly declares no steps.</Text>
      ) : (
        <List label="Assembly steps">
          {steps.map((step, i) => (
            <ListItem
              key={i}
              leading={<Text variant="mono">{String(i + 1)}</Text>}
              detail={formatPartCount(step.parts.length)}
              selected={current === i}
              buttonLabel={`${formatStepLabel(i, steps.length)}: ${step.title}`}
              onClick={() => controller.goToStep(i)}
            >
              {step.title}
            </ListItem>
          ))}
        </List>
      )}
    </PanelSection>
  );
}
