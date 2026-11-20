import { useEffect, useState } from 'react';
import { recordingEngine, recordingStore } from './service';
import type { LocalRecording, LocalRecordingIndexItem } from './local-store';

export function useRecordings(): Array<LocalRecordingIndexItem> {
  const [items, setItems] = useState(() => recordingStore.list());

  useEffect(() => recordingEngine.subscribe(() => setItems(recordingStore.list())), []);

  return items;
}

export function useRecording(id: string | undefined): LocalRecording | null {
  const [recording, setRecording] = useState(() => (id ? recordingStore.get(id) : null));

  useEffect(() => {
    if (!id) {
      setRecording(null);

      return undefined;
    }
    setRecording(recordingStore.get(id));

    return recordingEngine.subscribe(() => setRecording(recordingStore.get(id)));
  }, [id]);

  return recording;
}
