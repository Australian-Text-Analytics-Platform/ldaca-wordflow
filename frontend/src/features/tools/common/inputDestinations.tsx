import { objectRef, type DataTarget, type ObjectRef } from '@/features/project/objects';
import { createContext, use, useEffect, useId, useRef, type DragEvent } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import type { ToolId } from '../toolIds';
import type { NodeAddRejection } from './nodeInputs/nodeInputsCore';

export const ToolInputScope = createContext<{ base: string; tool: ToolId; active: boolean } | null>(
  null,
);
export const DATA_BLOCK_TRANSFER = 'application/x-wordflow-data-block';
export function dataBlockDragProps(base: string | undefined, target: DataTarget) {
  return {
    draggable: base !== undefined,
    onDragStart: (event: DragEvent) => {
      if (base === undefined) {
        event.preventDefault();
        return;
      }
      event.dataTransfer.effectAllowed = 'copy';
      const transfer = { base, target: objectRef(target) };
      useInputDestinations.setState({ dragged: transfer, hovered: null, dropHandled: false });
      event.dataTransfer.setData(DATA_BLOCK_TRANSFER, JSON.stringify(transfer));
    },
    onDragEnd: () => useInputDestinations.setState({ dragged: null, hovered: null }),
  };
}

interface Destination {
  id: string;
  base: string;
  tool: ToolId;
  label: string;
  add: (targets: ObjectRef[]) => NodeAddRejection[];
  accepts?: (target: ObjectRef) => boolean;
}
interface Selection {
  base: string;
  tool: ToolId;
  targets: ObjectRef[];
}
const report = (rejections: NodeAddRejection[]) => {
  if (rejections.length) toast.warning(rejections.map((item) => item.reason).join('; '));
};
export const useInputDestinations = create<{
  destinations: Destination[];
  selection: Selection | null;
  dragged: { base: string; target: ObjectRef } | null;
  hovered: string | null;
  dropHandled: boolean;
  canDrop: (id: string) => boolean;
  choose: (id: string) => boolean;
  add: (base: string, tool: ToolId, targets: DataTarget[]) => void;
  drop: (id: string, transfer: string) => boolean;
}>((set, get) => ({
  destinations: [],
  selection: null,
  dragged: null,
  hovered: null,
  dropHandled: false,
  canDrop: (id) => {
    const { dragged, destinations } = get();
    return Boolean(dragged && destinations.some((item) =>
      item.id === id && item.base === dragged.base && (item.accepts?.(dragged.target) ?? true),
    ));
  },
  add: (base, tool, targets) => {
    const choices = get().destinations.filter((item) => item.base === base && item.tool === tool);
    const references = targets.map(objectRef);
    if (choices.length === 1) report(choices[0]!.add(references));
    else if (choices.some((item) => references.every((target) => item.accepts?.(target) ?? true)))
      set({ selection: { base, tool, targets: references } });
    else if (choices.length) toast.warning('No available input accepts these Data Blocks.');
  },
  choose: (id) => {
    const { selection, destinations } = get();
    if (!selection) return false;
    const destination = destinations.find((item) => item.id === id &&
      item.base === selection.base && item.tool === selection.tool);
    if (!destination || !selection.targets.every((target) => destination.accepts?.(target) ?? true))
      return false;
    set({ selection: null });
    report(destination.add(selection.targets));
    return true;
  },
  drop: (id, transfer) => {
    if (get().dropHandled) return false;
    let value: unknown;
    try {
      value = JSON.parse(transfer);
    } catch {
      return false;
    }
    if (!value || typeof value !== 'object' || !('base' in value) || !('target' in value)) return false;
    const target = value.target;
    if (
      !target ||
      typeof target !== 'object' ||
      !('schema' in target) ||
      !('name' in target) ||
      typeof target.schema !== 'string' ||
      typeof target.name !== 'string'
    )
      return false;
    const destination = get().destinations.find(
      (item) => item.id === id && item.base === value.base,
    );
    const reference = { schema: target.schema, name: target.name };
    if (destination && (destination.accepts?.(reference) ?? true)) {
      set({ dropHandled: true });
      report(destination.add([reference]));
      return true;
    }
    return false;
  },
}));
export function useInputDestination(
  label: string,
  add: Destination['add'],
  disabled: boolean,
  accepts?: Destination['accepts'],
) {
  const scope = use(ToolInputScope);
  const id = useId();
  const latest = useRef(add);
  const latestAccepts = useRef(accepts);
  useEffect(() => {
    latest.current = add;
    latestAccepts.current = accepts;
  }, [add, accepts]);
  const base = scope?.base,
    tool = scope?.tool,
    active = scope?.active;
  useEffect(() => {
    if (base === undefined || !tool || !active || disabled) return;
    const destination = {
      id,
      base,
      tool,
      label,
      add: (targets: ObjectRef[]) => latest.current(targets),
      accepts: (target: ObjectRef) => latestAccepts.current?.(target) ?? true,
    };
    useInputDestinations.setState((state) => ({
      destinations: [...state.destinations, destination],
    }));
    return () => {
      useInputDestinations.setState((state) => ({
        destinations: state.destinations.filter((item) => item.id !== id),
      }));
    };
  }, [id, base, tool, active, disabled, label]);
  return id;
}
/** Own cancellation and keyboard focus while the input panels display their choice masks. */
export function InputDestinationSelection({ base, tool }: { base: string; tool: ToolId }) {
  const { selection, destinations, dragged } = useInputDestinations();
  const current = selection?.base === base && selection.tool === tool;
  const choices = destinations.filter((item) => current && item.base === base && item.tool === tool &&
    selection.targets.every((target) => item.accepts?.(target) ?? true));
  useEffect(() => {
    if (selection && (!current || !choices.length || dragged))
      useInputDestinations.setState({ selection: null });
  }, [selection, current, choices.length, dragged]);
  useEffect(() => {
    if (!current) return;
    const trigger = document.activeElement;
    const first = document.querySelector<HTMLButtonElement>('[data-input-choice]');
    first?.focus();
    const cancel = () => useInputDestinations.setState({ selection: null });
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-input-choice]')) cancel();
    };
    document.addEventListener('keydown', keydown, true);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      document.removeEventListener('pointerdown', outside, true);
      if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || document.activeElement?.hasAttribute('data-input-choice')))
        trigger.focus();
    };
  }, [current, selection]);
  return null;
}
