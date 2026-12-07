export type PNoteCardState = 'mine' | 'other' | 'unbound' | 'unknown';

export type PNoteDevice = {
  name: string;
  address: string;
  productType?: string;
  /** Server-side ownership; 'unknown' means the lookup has not answered yet. */
  cardState?: PNoteCardState;
};

export type PNoteConnection = {
  connected: boolean;
  name?: string;
  address?: string;
};

export type PNoteFile = {
  name: string;
  size: number;
  time: number;
};

export type PNoteEvent = {
  cmd: string;
  state: string;
  finish?: string;
  data?: unknown;
};

export type PNoteGain = 1 | 2 | 3;

export type PNoteAudioCacheEntry = {
  key: string;
  deviceAddress: string;
  fileName: string;
  path: string;
  bytes: number;
  durationSeconds: number;
  updatedAt: number;
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const asString = (value: unknown): string | undefined => {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number') {
    return String(value);
  }

  return undefined;
};

const asMeaningfulString = (value: unknown): string | undefined => {
  const parsed = asString(value)?.trim();

  if (!parsed || parsed === 'null' || parsed === 'undefined') {
    return undefined;
  }

  return parsed;
};

const asNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

/**
 * The vendor SDK sends JSON strings, but some firmware revisions omit fields
 * or send numeric values as strings. Keep the parser defensive so one malformed
 * packet does not take down the import sheet.
 */
export function parsePNoteEvent(raw: string): PNoteEvent {
  try {
    const parsed = JSON.parse(raw) as unknown;

    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as Record<string, unknown>;

      return {
        cmd: asString(record.cmd) ?? '',
        state: asString(record.state) ?? '',
        finish: asString(record.finish),
        data: record.data,
      };
    }
  } catch {
    // Fall through to a diagnostic event.
  }

  return { cmd: '', state: '', data: { raw } };
}

export function parseDevice(event: PNoteEvent): PNoteDevice | null {
  if (event.cmd !== '1') {
    return null;
  }

  const data = asRecord(event.data);
  // The firmware has reported the literal strings "null"/"undefined" as the name
  // on reconnect; a card without a usable name is still a card.
  const name = asMeaningfulString(data?.name);
  const address = asMeaningfulString(data?.address);

  if (!address) {
    return null;
  }

  return {
    name: name ?? '录音卡',
    address,
    productType: asString(data?.productType),
  };
}

export function parseConnection(event: PNoteEvent): PNoteConnection | null {
  if (event.cmd !== '2') {
    return null;
  }

  const data = asRecord(event.data);

  const rawState = data?.connect_state;

  return {
    // Firmware versions have used "1", 1, and "true" for the same state.
    connected: rawState === true || rawState === 1 || rawState === '1' || rawState === 'true',
    name: asMeaningfulString(data?.name),
    address: asMeaningfulString(data?.address),
  };
}

/**
 * The card this install is bound to. `sn` is null for records written before
 * binding existed; those are back-filled on the next connection instead of
 * being rejected, so an upgrade never strands an existing card.
 */
export type PNoteBoundDevice = {
  name: string;
  address: string;
  sn: string | null;
  /** Server-side owner, cached so offline admission checks can still decide. */
  ownerUserId?: string;
  boundAt?: string;
};

export type PNoteBindingVerdict = 'ok' | 'mismatch' | 'unverified';

const normalizeMac = (value: string | undefined): string => (value ?? '').trim().toUpperCase();

/** Tolerant parser: malformed records or the firmware's literal "null" address mean "not bound". */
export function parseBoundDevice(raw: string | undefined): PNoteBoundDevice | null {
  if (!raw) {
    return null;
  }

  try {
    const record = asRecord(JSON.parse(raw));
    const address = asMeaningfulString(record?.address);

    if (!address) {
      return null;
    }

    const ownerUserId = asMeaningfulString(record?.ownerUserId);
    const boundAt = asMeaningfulString(record?.boundAt);

    return {
      name: asMeaningfulString(record?.name) ?? '录音卡',
      address,
      sn: asMeaningfulString(record?.sn) ?? null,
      ownerUserId,
      boundAt,
    };
  } catch {
    return null;
  }
}

export function isBoundCard(bound: PNoteBoundDevice | null, device: Pick<PNoteDevice, 'address'>): boolean {
  if (!bound) {
    return false;
  }

  const boundAddress = normalizeMac(bound.address);

  return boundAddress.length > 0 && boundAddress === normalizeMac(device.address);
}

/** "unverified" means we have nothing to compare against and must not block the card. */
export function verifyCardSn(bound: PNoteBoundDevice, sn: string | null): PNoteBindingVerdict {
  const expected = bound.sn?.trim();
  const actual = sn?.trim();

  if (!expected || !actual) {
    return 'unverified';
  }

  return expected === actual ? 'ok' : 'mismatch';
}

export function parseFileList(event: PNoteEvent): Array<PNoteFile> | null {
  if (event.cmd !== '4' || !Array.isArray(event.data)) {
    return null;
  }

  return event.data
    .map((item) => {
      const record = asRecord(item);
      const name = asString(record?.name);

      if (!name) {
        return null;
      }

      return {
        name,
        size: asNumber(record?.size) ?? 0,
        time: asNumber(record?.time) ?? 0,
      };
    })
    .filter((item): item is PNoteFile => item !== null)
    .sort((left, right) => right.name.localeCompare(left.name));
}

export function parseRecordState(event: PNoteEvent): { state: number; fileName?: string } | null {
  if (event.cmd !== '3') {
    return null;
  }

  const data = asRecord(event.data);
  const state = asNumber(data?.record_state);

  if (state === undefined) {
    return null;
  }

  return { state, fileName: asMeaningfulString(data?.fileName) };
}

export function parseBattery(event: PNoteEvent): number | null {
  if (event.cmd !== '6') {
    return null;
  }

  const data = asRecord(event.data);

  return asNumber(data?.cbc) ?? null;
}

export function parseCapacity(event: PNoteEvent): { residueSpace: number; totalSpace: number } | null {
  if (event.cmd !== '13') {
    return null;
  }

  const data = asRecord(event.data);
  const residueSpace = asNumber(data?.residueSpace);
  const totalSpace = asNumber(data?.totalSpace);

  if (residueSpace === undefined || totalSpace === undefined) {
    return null;
  }

  return { residueSpace, totalSpace };
}

export function parseTransferState(event: PNoteEvent): { state: number; name?: string } | null {
  if (event.cmd !== '5') {
    return null;
  }

  const data = asRecord(event.data);
  const state = asNumber(data?.record_file_state);

  if (state === undefined) {
    return null;
  }

  return { state, name: asMeaningfulString(data?.name) };
}

/** cmd:9 is a different enum from cmd:3: 1 = recording, 2 = not recording. */
export function transferErrorMessage(state: number): string {
  switch (state) {
    case 1:
      return '录音卡上找不到这个文件，请刷新文件列表。';
    case 2:
      return '传输起点无效，请重新试听或导入。';
    case 3:
      return '录音卡停止了传输，请重试。';
    case 4:
      return '录音正在传输中。';
    default:
      return '录音传输失败，请重试。';
  }
}

export function parseDeviceRecordingStatus(event: PNoteEvent): { recording: boolean } | null {
  if (event.cmd !== '9') {
    return null;
  }

  const state = asNumber(asRecord(event.data)?.recordState);

  if (state !== 1 && state !== 2) {
    return null;
  }

  return { recording: state === 1 };
}

export function parseRecordTime(event: PNoteEvent): number | null {
  if (event.cmd !== '10') {
    return null;
  }

  const data = asRecord(event.data);
  const seconds = asNumber(data?.recordTime) ?? asNumber(data?.fileLength);

  return seconds !== undefined && seconds >= 0 ? seconds : null;
}

export function parseRecordingFileName(event: PNoteEvent): string | null {
  if (event.cmd !== '11') {
    return null;
  }

  return asMeaningfulString(asRecord(event.data)?.recordName) ?? null;
}

export function parseSn(event: PNoteEvent): string | null {
  if (event.cmd !== '7') {
    return null;
  }

  return asMeaningfulString(asRecord(event.data)?.sn) ?? null;
}

export function parseDeviceVersion(event: PNoteEvent): string | null {
  if (event.cmd !== '17') {
    return null;
  }

  return asMeaningfulString(asRecord(event.data)?.version) ?? null;
}

export function parseDeleteResult(event: PNoteEvent): { success: boolean } | null {
  if (event.cmd !== '14') {
    return null;
  }

  const state = asNumber(asRecord(event.data)?.delete_state);

  if (state !== 0 && state !== 1) {
    return null;
  }

  return { success: state === 0 };
}

export function parseGain(event: PNoteEvent): PNoteGain | null {
  if (event.cmd !== '15') {
    return null;
  }

  const gain = asNumber(asRecord(event.data)?.gain);

  return gain === 1 || gain === 2 || gain === 3 ? gain : null;
}

export function parseGainResult(event: PNoteEvent): { success: boolean } | null {
  if (event.cmd !== '16') {
    return null;
  }

  const state = asNumber(asRecord(event.data)?.gain_state);

  if (state !== 0 && state !== 1) {
    return null;
  }

  return { success: state === 0 };
}

export function formatGain(gain: PNoteGain | null): string {
  if (gain === 1) {
    return '低';
  }

  if (gain === 2) {
    return '中';
  }

  if (gain === 3) {
    return '高';
  }

  return '—';
}

export function audioCacheKey(deviceAddress: string, fileName: string): string {
  return `${deviceAddress.trim().toLowerCase()}|${fileName}`;
}

/** Native uses the same normalization for its per-device directory. */
export function audioCacheNamespace(deviceAddress: string): string {
  const normalized = deviceAddress
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return normalized || 'default';
}

export function parseAudioCache(raw: string | undefined): Array<PNoteAudioCacheEntry> {
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .map((item) => {
        const record = asRecord(item);
        const key = asMeaningfulString(record?.key);
        const deviceAddress = asMeaningfulString(record?.deviceAddress);
        const fileName = asMeaningfulString(record?.fileName);
        const path = asMeaningfulString(record?.path);

        if (!key || !deviceAddress || !fileName || !path) {
          return null;
        }

        return {
          key,
          deviceAddress,
          fileName,
          path,
          bytes: asNumber(record?.bytes) ?? 0,
          durationSeconds: asNumber(record?.durationSeconds) ?? 0,
          updatedAt: asNumber(record?.updatedAt) ?? 0,
        } satisfies PNoteAudioCacheEntry;
      })
      .filter((item): item is PNoteAudioCacheEntry => item !== null);
  } catch {
    return [];
  }
}

export function upsertAudioCache(
  entries: Array<PNoteAudioCacheEntry>,
  entry: PNoteAudioCacheEntry,
): Array<PNoteAudioCacheEntry> {
  return [entry, ...entries.filter((item) => item.key !== entry.key)];
}

export function pruneAudioCache(
  entries: Array<PNoteAudioCacheEntry>,
  exists: (path: string) => boolean,
): Array<PNoteAudioCacheEntry> {
  return entries.filter((entry) => exists(entry.path));
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }

  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remaining = total % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');

  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(remaining)}` : `${pad(minutes)}:${pad(remaining)}`;
}

/**
 * The card uses filenames like note20260408-063435.opus. Keep that timestamp
 * in the KB document title so several imports never overwrite each other.
 */
export function documentNameForCard(fileName: string): string {
  const cardTimestamp = /note(\d{8})-(\d{6})/i.exec(fileName);

  if (cardTimestamp) {
    return `录音卡-${cardTimestamp[1]}-${cardTimestamp[2]}.ogg`;
  }

  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, '0');

  return `录音卡-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.ogg`;
}

// eslint-disable-next-line @typescript-eslint/naming-convention
export function isAsrConfigured(asrConfig?: { enabled?: boolean; model_id?: string }): boolean {
  return Boolean(asrConfig?.enabled && asrConfig.model_id);
}
