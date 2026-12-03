import { useCallback, useEffect, useRef, useState } from "react";

export type HistoryEntry = {
  label: string;
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
};

const MAX_HISTORY = 50;

export type EditHistoryController = {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  busy: boolean;
  record: (entry: HistoryEntry) => void;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  clear: () => void;
};

/**
 * Command-based Undo / Redo stack for Blueprint Edit Mode.
 * Clears automatically when switching plants (`resetKey`).
 */
export function useEditHistory(
  resetKey: string,
  onError?: (err: unknown) => void
): EditHistoryController {
  const [past, setPast] = useState<HistoryEntry[]>([]);
  const [future, setFuture] = useState<HistoryEntry[]>([]);
  const [busy, setBusy] = useState(false);

  const pastRef = useRef<HistoryEntry[]>([]);
  const futureRef = useRef<HistoryEntry[]>([]);
  const busyRef = useRef(false);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const syncState = useCallback(() => {
    setPast([...pastRef.current]);
    setFuture([...futureRef.current]);
  }, []);

  const clear = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    syncState();
  }, [syncState]);

  useEffect(() => {
    clear();
  }, [resetKey, clear]);

  const record = useCallback(
    (entry: HistoryEntry) => {
      const nextPast = [...pastRef.current, entry];
      if (nextPast.length > MAX_HISTORY) {
        nextPast.splice(0, nextPast.length - MAX_HISTORY);
      }
      pastRef.current = nextPast;
      futureRef.current = [];
      syncState();
    },
    [syncState]
  );

  const undo = useCallback(async () => {
    if (busyRef.current || pastRef.current.length === 0) return;
    const entry = pastRef.current[pastRef.current.length - 1]!;
    pastRef.current = pastRef.current.slice(0, -1);
    busyRef.current = true;
    setBusy(true);
    syncState();
    try {
      await entry.undo();
      futureRef.current = [entry, ...futureRef.current];
    } catch (err) {
      pastRef.current = [...pastRef.current, entry];
      onErrorRef.current?.(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
      syncState();
    }
  }, [syncState]);

  const redo = useCallback(async () => {
    if (busyRef.current || futureRef.current.length === 0) return;
    const entry = futureRef.current[0]!;
    futureRef.current = futureRef.current.slice(1);
    busyRef.current = true;
    setBusy(true);
    syncState();
    try {
      await entry.redo();
      pastRef.current = [...pastRef.current, entry];
    } catch (err) {
      futureRef.current = [entry, ...futureRef.current];
      onErrorRef.current?.(err);
    } finally {
      busyRef.current = false;
      setBusy(false);
      syncState();
    }
  }, [syncState]);

  return {
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undoLabel: past.length > 0 ? past[past.length - 1]!.label : null,
    redoLabel: future.length > 0 ? future[0]!.label : null,
    busy,
    record,
    undo,
    redo,
    clear,
  };
}
