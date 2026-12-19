import { OfflineAudioContext } from "node-web-audio-api";

/** @web-kits/audio renders with the global OfflineAudioContext, which Node lacks. */
globalThis.OfflineAudioContext = OfflineAudioContext;
