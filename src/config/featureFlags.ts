/**
 * Feature switches for functionality that ships in the codebase but is not released everywhere.
 *
 * NFC (tap-to-pay / payroll, payment tags and links, Life "NFC Sync") is NOT released on
 * Android yet. iOS and web behave exactly as before.
 *
 * The Android switch is enforced in three places so the web layer alone cannot turn it back on:
 *   1. here                      - UI entry points show "Coming Soon" and payment URIs are ignored
 *   2. MainActivity.kt           - NFC_ENABLED = false: the NFC plugin is not registered and
 *                                  payment URIs are not forwarded to the web layer
 *   3. AndroidManifest.xml       - the app holds no NFC permission and does not register for
 *                                  ethereum: links or NFC tags
 *
 * To release NFC on Android: return true below, set NFC_ENABLED = true in MainActivity.kt,
 * and restore the NFC entries in AndroidManifest.xml.
 */
import { isAndroid } from "@/services/platform";

export const nfcEnabled = (): boolean => !isAndroid();

/** Amazon Alexa as a data source (routine adherence + voice check-ins). */
export const alexaEnabled = (): boolean => true;
