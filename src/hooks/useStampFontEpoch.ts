import { useSyncExternalStore } from 'react';
import { getStampFontEpoch, subscribeStampFont } from '../lib/animations/stamp';

/** Changes when a lazily loaded stamp typeface becomes available, so text can be drawn again. */
export function useStampFontEpoch() {
  return useSyncExternalStore(subscribeStampFont, getStampFontEpoch);
}
