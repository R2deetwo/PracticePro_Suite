/**
 * Capacitor config for the ATRIUM SHORTLET product APK variant.
 *
 * Same applicationId as the universal build (com.practicepro.app) — only the
 * wrapper branding differs (label "Shortlet" + the Shortlet mark), following
 * the Vega/Atrium/Komplete variant pattern (sync-product-config.cjs).
 *
 * Built via: npm run apk:shortlet:release (script entry added in package.json
 * is NOT added in Stage 1 — the APK pipeline activates with the launch gates;
 * this config exists so the variant plumbing is verified per brief §28).
 */

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.practicepro.app',
  appName: 'Shortlet',
  webDir: 'dist',
  backgroundColor: '#0e0f13',
  android: {
    allowMixedContent: false,
  },
};

export default config;
