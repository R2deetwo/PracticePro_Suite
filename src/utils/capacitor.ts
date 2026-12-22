/**
 * Capacitor native platform detection utility.
 *
 * Detects whether the app is running inside a Capacitor native shell
 * (Android APK or iOS app) vs a regular web browser. This is used to:
 *   - Bypass the landing page in the native app (go straight to login)
 *   - Enable native features (haptics, status bar control, etc.)
 *   - Adjust UX patterns (no browser tabs, native back button, etc.)
 */

// Cache the detection result — don't re-run on every render
let cachedIsNative: boolean | null = null;

/**
 * Returns true if the app is running inside a Capacitor native shell.
 * Uses the Capacitor `Capacitor.isNativePlatform()` API if available,
 * with a fallback to user-agent detection.
 */
export function isNativePlatform(): boolean {
    // Return cached result if we've already detected
    if (cachedIsNative !== null) return cachedIsNative;

    try {
        // Try to use the official Capacitor API
        // (available when @capacitor/core is imported)
        if (typeof window !== 'undefined') {
            // Check for Capacitor global object
            const capacitor = (window as any).Capacitor;
            if (capacitor && typeof capacitor.isNativePlatform === 'function') {
                const result = capacitor.isNativePlatform();
                cachedIsNative = result;
                return result;
            }
        }

        // Fallback: check user-agent for Android WebView (not Chrome browser)
        if (typeof navigator !== 'undefined') {
            const ua = navigator.userAgent || '';
            // Android WebView (used by Capacitor) has "wv" in the user agent
            // but NOT "Chrome/" as the primary browser
            const isAndroidWebView = /Android.*; wv\)/.test(ua) || /Android.*Version\/[\d.]+.*Chrome\/[\d.]+.*Mobile Safari\/[\d.]+/.test(ua);
            // Also check for the Capacitor app ID in the user agent (some versions include it)
            const hasCapacitorUA = /Capacitor/.test(ua);
            cachedIsNative = isAndroidWebView || hasCapacitorUA;
            return cachedIsNative as boolean;
        }
    } catch {
        // Silently fail — assume web
    }

    cachedIsNative = false;
    return false;
}

/**
 * Returns the native platform name ('android', 'ios') or 'web'.
 */
export function getPlatform(): 'android' | 'ios' | 'web' {
    try {
        if (typeof window !== 'undefined') {
            const capacitor = (window as any).Capacitor;
            if (capacitor && capacitor.getPlatform) {
                return capacitor.getPlatform();
            }
        }
    } catch {
        // Fall through to UA detection
    }

    if (typeof navigator !== 'undefined') {
        const ua = navigator.userAgent || '';
        if (/Android/i.test(ua)) return 'android';
        if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
    }
    return 'web';
}

/**
 * Reset the cached detection (for testing).
 */
export function resetPlatformDetection(): void {
    cachedIsNative = null;
}

/**
 * Returns true when the Android/iOS native Contacts plugin can be used —
 * i.e. the app runs inside a Capacitor native shell AND the
 * @capacitor-community/contacts plugin is present on this build.
 *
 * CONTACTS PRIVACY RULE (owner brief): this gates ONLY the user-driven
 * "Pick from phone contacts" path (pickContact — the user explicitly
 * selects each contact). Bulk address-book reads are never allowed, so
 * `getContacts` must never be wired to this flag. On web this always
 * returns false and callers hide the native picker entirely.
 */
export function canUseNativeContacts(): boolean {
    if (!isNativePlatform()) return false;
    try {
        if (typeof window === 'undefined') return false;
        // The plugin registers itself on the Capacitor bridge at startup;
        // absence means this APK predates the contacts plugin — fall back
        // to CSV/VCF import.
        const plugins = (window as any).Capacitor?.Plugins;
        return !!(plugins && plugins.Contacts);
    } catch {
        return false;
    }
}
