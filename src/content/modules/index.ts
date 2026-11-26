/**
 * Central registry that installs all 13 farbling modules onto a target Window/Global.
 */
import type { FarbleContext } from '../context';
import { initCanvas } from './canvas';
import { initWebGL } from './webgl';
import { initAudio } from './audio';
import { initNavigator } from './navigator';
import { initScreen } from './screen';
import { initFonts } from './fonts';
import { initTiming } from './timing';
import { initSpeech } from './speech';
import { initBattery } from './battery';
import { initMediaDevices } from './media-devices';
import { initConnection } from './connection';
import { initWebRTC } from './webrtc';
import { initTimezone } from './timezone';

const MODULE_INITS: Array<(ctx: FarbleContext, targetWin: any) => void> = [
  initCanvas,
  initWebGL,
  initAudio,
  initNavigator,
  initScreen,
  initFonts,
  initTiming,
  initSpeech,
  initBattery,
  initMediaDevices,
  initConnection,
  initWebRTC,
  initTimezone,
];

export function installAllModules(ctx: FarbleContext, targetWin: any = globalThis): void {
  for (const init of MODULE_INITS) {
    try {
      init(ctx, targetWin);
    } catch {
      // Never break the host page if an API is absent or non-configurable
    }
  }
}
