// The orthographic scale bar: a bar of round length in the lower left corner of the viewport, drawn
// under the overlay in the camera's plane and recomputed before every frame from mmPerPixel.

import * as THREE from 'three';
import type { StoreApi } from 'zustand';
import { formatMm } from '@shared/format';
import type { FeatureInitContext } from '../../contract/feature';
import { disposeTree, tokenColor } from '../measure/scene';
import { scaleBarLength } from './scaleBar';
import { viewsStore } from './store';
import type { ViewsState } from './store';

/** Longest the bar may be, in px. */
export const SCALE_BAR_MAX_PX = 140;
const MARGIN_LEFT_PX = 24;
const MARGIN_BOTTOM_PX = 24;
const BAR_THICKNESS_PX = 3;
const END_TICK_PX = 10;
const LABEL_LIFT_PX = 16;

/** The text of the bar's label (one decimal, more only when the bar is shorter than 0.1 mm). */
export function scaleBarText(mm: number): string {
  return formatMm(mm, mm >= 0.1 ? 1 : 3);
}

export function attachViews({ viewport }: FeatureInitContext, views: StoreApi<ViewsState> = viewsStore): () => void {
  const material = new THREE.MeshBasicMaterial({ color: tokenColor('--pv-color-text', '#1d2128'), depthTest: false, transparent: true });
  const unit = new THREE.PlaneGeometry(1, 1);
  const group = new THREE.Group();
  group.name = 'pv-scale-bar';
  group.visible = false;
  const bar = new THREE.Mesh(unit, material);
  const startTick = new THREE.Mesh(unit, material);
  const endTick = new THREE.Mesh(unit, material);
  for (const m of [bar, startTick, endTick]) {
    m.renderOrder = 20;
    group.add(m);
  }
  viewport.overlay.add(group);
  const label = viewport.createLabel('');
  label.setVisible(false);
  let shownText = '';
  let shownVisible = false;

  const setShown = (visible: boolean, text: string) => {
    // Labels request a frame when they change: change them only when needed, so idle stays idle.
    if (text !== shownText) {
      shownText = text;
      label.setText(text);
    }
    if (visible !== shownVisible) {
      shownVisible = visible;
      label.setVisible(visible);
    }
  };

  const update = () => {
    views.getState().setProjectionShown(viewport.getProjection());
    // Only while the camera that draws is itself orthographic: during a projection change the
    // viewport may already report orthographic while a perspective camera is still drawing, and a
    // bar built for one camera would cover the view of the other.
    const camera = viewport.camera;
    const ortho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const mmpp = ortho ? viewport.mmPerPixel() : null;
    const rect = viewport.domElement.getBoundingClientRect();
    const len = mmpp === null ? null : scaleBarLength(mmpp, Math.min(SCALE_BAR_MAX_PX, rect.width / 3));
    if (mmpp === null || len === null || rect.width <= 0 || rect.height <= 0) {
      group.visible = false;
      group.userData = {};
      setShown(false, shownText);
      return;
    }
    camera.updateMatrixWorld();
    // At the depth of the middle of the visible parts, never relative to the clip planes: the core
    // fits its clip planes to the scene, overlay objects near the parts included.
    const box = viewport.getVisibleBox();
    const depth = (box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3())).project(camera).z;
    const z = Number.isFinite(depth) ? Math.min(0.99, Math.max(-0.99, depth)) : 0;
    const ndc = (px: number, py: number) => new THREE.Vector3((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1, z);
    const start = ndc(MARGIN_LEFT_PX, rect.height - MARGIN_BOTTOM_PX).unproject(camera);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    group.position.copy(start);
    group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, new THREE.Vector3().crossVectors(right, up)));
    bar.scale.set(len, BAR_THICKNESS_PX * mmpp, 1);
    bar.position.set(len / 2, 0, 0);
    startTick.scale.set(BAR_THICKNESS_PX * mmpp * 0.7, END_TICK_PX * mmpp, 1);
    startTick.position.set(0, 0, 0);
    endTick.scale.copy(startTick.scale);
    endTick.position.set(len, 0, 0);
    group.visible = true;
    const end = start.clone().addScaledVector(right, len);
    label.position.copy(start).addScaledVector(right, len / 2).addScaledVector(up, LABEL_LIFT_PX * mmpp);
    group.userData = { lengthMm: len, start: start.toArray(), end: end.toArray(), labelAnchor: label.position.toArray() };
    setShown(true, scaleBarText(len));
  };

  const removeBeforeRender = viewport.onBeforeRender(update);
  viewport.requestRender();

  return () => {
    removeBeforeRender();
    label.dispose();
    disposeTree(group);
    unit.dispose();
    material.dispose();
    viewport.requestRender();
  };
}
