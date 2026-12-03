// The shared UI kit (contracts section 10). Every control in the app is built from these primitives,
// styled only through the design tokens in tokens.css. Icons come from lucide-react.

import './tokens.css';
import './ui.css';

export { Button, IconButton, ToggleButton, ICON_SIZE, ICON_STROKE } from './Button';
export type { ButtonProps, ButtonSize, ButtonVariant, IconButtonProps, ToggleButtonProps } from './Button';
export { Menu, MenuItem, MenuLabel, MenuSeparator, useMenuClose } from './Menu';
export type { MenuItemAction, MenuItemProps, MenuProps } from './Menu';
export { Checkbox, NumberField, Select, Slider, TextField, parseNumber } from './fields';
export type { CheckboxProps, NumberFieldProps, SelectOption, SelectProps, SliderProps, TextFieldProps } from './fields';
export { ConfirmDialog, Dialog } from './Dialog';
export type { ConfirmDialogProps, DialogProps } from './Dialog';
export { Tooltip, formatShortcut } from './Tooltip';
export type { TooltipProps } from './Tooltip';
export { EmptyState, List, ListItem, Notice, PanelSection, Progress, Row, Stack, Swatch, Tag, Text, VisuallyHidden } from './display';
export type {
  EmptyStateProps,
  ListItemProps,
  ListProps,
  NoticeKind,
  NoticeProps,
  PanelSectionProps,
  ProgressProps,
  RowProps,
  StackProps,
  SwatchProps,
  TagProps,
  TextProps,
} from './display';
export { ShortcutRegistry, eventKey, isInteractiveControl, isTextEntry, matchesShortcut, parseShortcut, shortcuts, useShortcut } from './useShortcut';
export type { ParsedShortcut, ShortcutOptions } from './useShortcut';
export { isLayerOpen } from './internal';
