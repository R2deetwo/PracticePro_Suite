
import React, { useState } from 'react';
import { useAction } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { User } from '../../types';
import { useProduct } from '../../contexts/ProductContext';
import { useAuth } from '../../contexts/AuthContext';
import { useCoreState } from '../../contexts/CoreContext';
import { ALL_PROFESSIONAL_TITLES } from '../../utils/professionalIdentity';
import { normalizeNigerianPhone } from '../../../convex/reminderUtils';
import FeedbackButton from '../FeedbackButton';
// ui/ primitives (ADR-0004) — Task 61 reference migration. Every adopted
// element is a zero-visual-change refactor; equivalence is proven by
// tests/unit/uiPrimitives.test.ts (superset checks) — see
// docs/worklog/worklog-2026-09.md "Task 61" for the migration recipe.
import { Button, Input, Select, useToastFeedback } from '../ui';
// SETTINGS REDESIGN KIT (Unified Builder Pass, 2026-12-15): slim section
// card, the SettingRow + ToggleSwitch workhorse pair and the honest
// Simple/Advanced disclosure replace the old p-6 / text-xl cards and the
// mode-gated card soup (settings redesign brief §4.1/§4.2, Prompt C).
import { SettingsSectionCard, SettingRow, ToggleSwitch } from '../ui';
import { AdvancedDisclosure } from './AdvancedDisclosure';

interface ProfileSettingsProps {
    currentUser: User;
    onUpdateUser: (data: Partial<User>) => void;
}

// PROFILE SETTINGS DEDUP (owner direction 2026-11-22): the Profile tab used
// to carry its own "General | Appearance" sub-tabs, and the Appearance
// sub-tab duplicated what the standalone Display settings tab already does
// (theme picker, font size, live flashes) — worse, the Display tab's theme
// picker is the richer one (swatches + accent colour). Per the owner's call
// we keep exactly ONE appearance home: the standalone Display tab. The
// sub-tab bar and the duplicate Appearance content are deleted; Profile is
// now a single, focused panel (identity + professional standards + in-app
// guidance). Theme/typography live ONLY in Settings → Display.
//
// FORM FACTOR (settings redesign brief §4.1/Prompt C, Chunk 5): identity
// fields pair into a two-column grid on desktop (name+email, phone+title),
// long fields stay full-width, the primary action right-aligns on desktop,
// reminder channels render as SettingRow + ToggleSwitch rows, and the two
// advanced-only cards group behind ONE "Advanced options" disclosure in
// Simple mode (honest mode behavior — panelManifest declares both ids).
const ProfileSettings: React.FC<ProfileSettingsProps> = ({ currentUser, onUpdateUser }) => {
    const { isLegal } = useProduct();
    const { bearerToken } = useAuth();
    const { coreState } = useCoreState();
    const toast = useToastFeedback();
    const sendTestReminder = useAction(api.proactive.sendTestReminder);
    const [userName, setUserName] = useState(currentUser.name);
    // WhatsApp / Phone number (normalized to E.164 +234...)
    const [whatsappInput, setWhatsappInput] = useState(
        currentUser.whatsappNumber || currentUser.phone || ''
    );
    const [phoneError, setPhoneError] = useState<string | null>(null);
    const [channelPrefs, setChannelPrefs] = useState({
        inApp: currentUser.notificationPreferences?.inApp !== false,
        email: currentUser.notificationPreferences?.email !== false,
        whatsapp: currentUser.notificationPreferences?.whatsapp !== false,
    });
    const [isSendingTest, setIsSendingTest] = useState(false);
    // PROFESSIONAL TITLE (user feedback 2026-09-12): "the person may
    // describe themselves in a limited number of ways and then other such
    // as Property Manager, Facilities Manager, Property Administrator" —
    // used in correspondence signatures and receipts.
    const [titleInput, setTitleInput] = useState(currentUser.professionalTitle || '');
    const [titleCustomInput, setTitleCustomInput] = useState(currentUser.titleCustom || '');

    // OWNER BRIEF 2026-11-25: the Professional Standards card is gated on the
    // firm-level "Compliance & Professional Standards Tracking" toggle
    // (Settings → Firm Details — OFF by default). When the firm turns it on,
    // members self-fill and maintain their own record; off, the card hides.
    const complianceTrackingEnabled = !!(coreState.firmDetails as any)?.complianceTrackingEnabled;

    // API Key State
    const [standards, setStandards] = useState(currentUser.professionalStandards || {
        lastPracticingFeePaidYear: new Date().getFullYear() - 1,
        nbaStampStatus: 'Pending' as 'Approved' | 'Pending',
        completedCpdHours: 0
    });

    const handlePhoneBlur = () => {
        const trimmed = whatsappInput.trim();
        if (!trimmed) {
            setPhoneError(null);
            return;
        }
        const res = normalizeNigerianPhone(trimmed);
        if (res.valid && res.normalized) {
            setWhatsappInput(res.normalized);
            setPhoneError(null);
        } else {
            setPhoneError(res.error || 'Invalid phone number.');
        }
    };

    // OWNER BRIEF 2026-11-25 (negative-number guard): CPD hours and the
    // practicing-fee year can NEVER go below their sensible floors — the
    // clamps catch manual typing AND arrow/scroll-wheel decrements.
    const MIN_CPD_HOURS = 0;
    const MIN_FEE_YEAR = 1990;
    const clampCpdHours = (raw: number): number =>
        Number.isFinite(raw) ? Math.max(MIN_CPD_HOURS, Math.min(raw, 1000)) : MIN_CPD_HOURS;
    const clampFeeYear = (raw: number): number =>
        Number.isFinite(raw) ? Math.max(MIN_FEE_YEAR, Math.min(raw, new Date().getFullYear() + 1)) : MIN_FEE_YEAR;

    const handleProfileUpdate = () => {
        const trimmedPhone = whatsappInput.trim();
        let normalizedPhone: string | undefined = undefined;
        if (trimmedPhone) {
            const res = normalizeNigerianPhone(trimmedPhone);
            if (!res.valid || !res.normalized) {
                setPhoneError(res.error || 'Enter a valid Nigerian (+234 / 080...) or E.164 number.');
                toast.error(res.error || 'Invalid WhatsApp phone number.');
                return;
            }
            normalizedPhone = res.normalized;
            setWhatsappInput(normalizedPhone);
            setPhoneError(null);
        }

        const currentSavedPhone = currentUser.whatsappNumber || currentUser.phone || '';
        const phoneChanged = (normalizedPhone || '') !== currentSavedPhone;
        const titleChanged =
            titleInput !== (currentUser.professionalTitle || '') ||
            titleCustomInput !== (currentUser.titleCustom || '');
        if (userName.trim() === currentUser.name && !titleChanged && !phoneChanged) {
            toast.info('No changes to save.');
            return;
        }
        onUpdateUser({
            ...(userName.trim() !== currentUser.name ? { name: userName.trim() } : {}),
            ...(phoneChanged ? { whatsappNumber: normalizedPhone || '', phone: normalizedPhone || '' } : {}),
            professionalTitle: titleInput || undefined,
            ...(titleInput === 'Other' ? { titleCustom: titleCustomInput } : { titleCustom: undefined }),
        });
        toast.success('Profile updated successfully!');
    };

    const handleChannelToggle = (channel: 'inApp' | 'email' | 'whatsapp') => {
        const updated = { ...channelPrefs, [channel]: !channelPrefs[channel] };
        setChannelPrefs(updated);
        onUpdateUser({ notificationPreferences: updated });
        toast.success('Reminder channel preferences saved.');
    };

    const handleSendTestReminder = async () => {
        setIsSendingTest(true);
        try {
            const res = await sendTestReminder({
                sessionToken: bearerToken ?? undefined,
                userEmail: currentUser.email,
            });
            const parts: string[] = [];
            if (res.inApp.enabled) parts.push(`In-App: ${res.inApp.sent ? 'Sent' : res.inApp.error || 'Failed'}`);
            if (res.email.enabled) parts.push(`Email: ${res.email.sent ? 'Sent' : res.email.error || 'Failed'}`);
            if (res.whatsapp.enabled) parts.push(`WhatsApp: ${res.whatsapp.sent ? 'Sent' : res.whatsapp.error || 'Failed'}`);
            const anySent = res.inApp.sent || res.email.sent || res.whatsapp.sent;
            if (anySent) {
                toast.success(`Test reminder dispatched (${parts.join(' · ')})`);
            } else {
                toast.error(parts.length ? parts.join(' · ') : 'All reminder channels are turned off.');
            }
        } catch (err: any) {
            toast.error(err?.message || 'Failed to send test reminder.');
        } finally {
            setIsSendingTest(false);
        }
    };

    const handleStandardsUpdate = () => {
        onUpdateUser({ professionalStandards: standards });
        toast.success('Professional standards updated successfully!');
    };

    return (
        <div className="space-y-4">
            <SettingsSectionCard title="My Profile" id="my-profile" description="Your identity across the workspace">
                {/* Two-column pairing on desktop (Prompt C): name+email,
                    phone+title. Long/conditional fields stay full-width. */}
                <div className="grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
                    <Input
                        styleVariant="settings"
                        autoComplete="off"
                        data-lpignore="true"
                        type="text"
                        id="userName"
                        label="Name"
                        value={userName}
                        onChange={(e) => setUserName(e.target.value)}
                    />

                    <Input
                        styleVariant="settings"
                        autoComplete="off"
                        data-lpignore="true"
                        type="email"
                        id="userEmail"
                        label="Email (Login ID)"
                        value={currentUser.email}
                        readOnly
                        disabled
                        inputClassName="cursor-not-allowed bg-slate-100 dark:bg-zinc-800"
                        hint="Your email is used for logging in and cannot be changed."
                    />

                    <div>
                        <Input
                            styleVariant="settings"
                            autoComplete="tel"
                            data-lpignore="true"
                            type="tel"
                            id="userWhatsappNumber"
                            label="Phone / WhatsApp Number"
                            placeholder="08012345678 or +2348012345678"
                            value={whatsappInput}
                            onChange={(e) => {
                                setWhatsappInput(e.target.value);
                                if (phoneError) setPhoneError(null);
                            }}
                            onBlur={handlePhoneBlur}
                            hint={!phoneError ? "Used for 7-day, 3-day, and 1-day court hearing and calendar WhatsApp reminders. Automatically normalized to +234..." : undefined}
                        />
                        {phoneError && (
                            <p className="text-xs text-rose-600 dark:text-rose-400 mt-1 font-medium">{phoneError}</p>
                        )}
                    </div>

                    {/* Professional title — how you appear in correspondence.
                        NOTE: the hint stays a sibling AFTER the conditional
                        custom-title input (original order — putting it on the
                        Select would move it above that input when "Other"
                        is chosen, a visual change). */}
                    <Select
                        styleVariant="settings"
                        id="professionalTitle"
                        label="Professional Title"
                        value={titleInput}
                        onChange={(e) => setTitleInput(e.target.value)}
                    >
                        <option value="">Not specified</option>
                        {ALL_PROFESSIONAL_TITLES.map(t => (
                            <option key={t} value={t}>{t === 'Other' ? 'Other (describe it)' : t}</option>
                        ))}
                    </Select>
                </div>
                {titleInput === 'Other' && (
                    <Input
                        styleVariant="settings"
                        autoComplete="off"
                        data-lpignore="true"
                        type="text"
                        containerClassName="mt-4"
                        value={titleCustomInput}
                        onChange={(e) => setTitleCustomInput(e.target.value)}
                        placeholder="e.g. Head of Estate Operations"
                    />
                )}
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-2">Appears in your email signatures and on receipts you issue.</p>
                {/* Slim action footer — one primary action, right-aligned on
                    desktop (full-width only on mobile). Keeps the emerald
                    success CTA (always green, always white text — visible in
                    both light and dark mode). */}
                <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end dark:border-zinc-800">
                    <Button variant="success" size="md" className="w-full py-2.5 sm:w-auto" onClick={handleProfileUpdate}>
                        Update Profile
                    </Button>
                </div>
            </SettingsSectionCard>

            <SettingsSectionCard
                title="Reminder Delivery Channels"
                id="reminder-delivery-channels"
                description="7-day, 3-day and 1-day reminders (Africa/Lagos WAT)"
            >
                <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                    <SettingRow
                        label="In-App Notifications"
                        description="Show court date and calendar reminders inside PracticePro."
                    >
                        <ToggleSwitch
                            label="In-App Notifications"
                            checked={channelPrefs.inApp}
                            onChange={() => handleChannelToggle('inApp')}
                        />
                    </SettingRow>
                    <SettingRow
                        label="Email Reminders (Brevo)"
                        description={`Send structured hearing & event summaries to ${currentUser.email}.`}
                    >
                        <ToggleSwitch
                            label="Email Reminders"
                            checked={channelPrefs.email}
                            onChange={() => handleChannelToggle('email')}
                        />
                    </SettingRow>
                    <SettingRow
                        label="WhatsApp Reminders (Chakra Chat)"
                        description={
                            whatsappInput
                                ? `Deliver WhatsApp alerts to ${whatsappInput}.`
                                : 'Add your WhatsApp phone number above and save your profile to enable WhatsApp delivery.'
                        }
                    >
                        <ToggleSwitch
                            label="WhatsApp Reminders"
                            checked={channelPrefs.whatsapp}
                            onChange={() => handleChannelToggle('whatsapp')}
                        />
                    </SettingRow>
                    <div className="flex items-center justify-between gap-3 pt-3">
                        <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-800 dark:text-white">Test Reminder Delivery</p>
                            <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                                Verify your enabled In-App, Brevo Email, and WhatsApp channels right now.
                            </p>
                        </div>
                        <Button
                            variant="primary"
                            size="md"
                            disabled={isSendingTest}
                            onClick={handleSendTestReminder}
                            className="flex-shrink-0"
                        >
                            {isSendingTest ? 'Sending…' : 'Send Test Reminder'}
                        </Button>
                    </div>
                </div>
            </SettingsSectionCard>

            {/* HONEST SIMPLE/ADVANCED (Chunk 4, brief §4.2): the two
                advanced-only cards group behind ONE "Advanced options"
                disclosure row in Simple mode instead of silently vanishing;
                in Advanced mode they render inline. panelManifest declares
                both block ids, so the footer hint is truthful. */}
            <AdvancedDisclosure>
                {isLegal && (currentUser.role === 'Lawyer' || currentUser.role === 'Admin') && complianceTrackingEnabled && (
                    <SettingsSectionCard title="Professional Standards" id="professional-standards">
                        {/* The firm's Compliance & Professional Standards toggle
                            gates this card (owner brief 2026-11-25). Members
                            self-fill; admins and teammates see the record via
                            Settings → Firm Details → View team standards. */}
                        <div className="space-y-4">
                            <Input
                                styleVariant="settings"
                                autoComplete="off"
                                data-lpignore="true"
                                type="number"
                                id="practicingFee"
                                label="Last Practicing Fee Paid (Year)"
                                min={MIN_FEE_YEAR}
                                max={new Date().getFullYear() + 1}
                                value={standards.lastPracticingFeePaidYear}
                                onChange={(e) => setStandards(s => ({ ...s, lastPracticingFeePaidYear: clampFeeYear(parseInt(e.target.value, 10)) }))}
                            />
                            <Select
                                styleVariant="settings"
                                id="nbaStampStatus"
                                label="NBA Status"
                                value={standards.nbaStampStatus}
                                onChange={(e) => setStandards(s => ({ ...s, nbaStampStatus: e.target.value as 'Approved' | 'Pending' }))}
                            >
                                <option>Pending</option>
                                <option>Approved</option>
                            </Select>
                            <Input
                                styleVariant="settings"
                                autoComplete="off"
                                data-lpignore="true"
                                type="number"
                                id="cpdHours"
                                label="Completed CPD Hours (Current Year)"
                                min={MIN_CPD_HOURS}
                                value={standards.completedCpdHours}
                                onChange={(e) => setStandards(s => ({ ...s, completedCpdHours: clampCpdHours(parseInt(e.target.value, 10)) }))}
                                hint="Hours cannot be negative — the floor is 0."
                            />
                            {/* Stamp & Seal slot (owner brief 2026-11-25): a
                                reserved status record for the physical NBA
                                stamp/seal — the artifact itself is never
                                stored here. */}
                            <Select
                                styleVariant="settings"
                                id="stampAndSeal"
                                label="Stamp & Seal"
                                value={standards.stampAndSealStatus || 'not_submitted'}
                                onChange={(e) => setStandards(s => ({ ...s, stampAndSealStatus: e.target.value as 'not_submitted' | 'submitted' | 'verified' }))}
                                hint="Reserved slot for your NBA Stamp & Seal record — status only, the seal artifact is held by you."
                            >
                                <option value="not_submitted">Not submitted</option>
                                <option value="submitted">Submitted</option>
                                <option value="verified">Verified</option>
                            </Select>
                            <div className="flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end dark:border-zinc-800">
                                <Button
                                    variant="primary"
                                    size="md"
                                    className="w-full sm:w-auto"
                                    onClick={handleStandardsUpdate}
                                >
                                    Update Standards
                                </Button>
                            </div>
                        </div>
                    </SettingsSectionCard>
                )}

                <SettingsSectionCard title="In-App Guidance" id="in-app-guidance">
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                        <SettingRow
                            label="Show Pro-Tips & Guidance"
                            description="Enable or disable contextual tips and RPC guidance throughout the app."
                        >
                            <ToggleSwitch
                                label="Show Pro-Tips & Guidance"
                                checked={currentUser.showProTips}
                                onChange={() => onUpdateUser({ showProTips: !currentUser.showProTips })}
                            />
                        </SettingRow>
                        <SettingRow
                            label="AI Matter Suggestions"
                            description="Show proactive AI suggestions on your dashboard, matters, and ALOA panel (stalled matters, overdue tasks, deadline alerts)."
                        >
                            <ToggleSwitch
                                label="AI Matter Suggestions"
                                checked={(currentUser as any).showAiSuggestions !== false}
                                onChange={() => onUpdateUser({ showAiSuggestions: !(currentUser as any).showAiSuggestions } as any)}
                            />
                        </SettingRow>
                        {/* Pointer to the single appearance home (owner
                            direction 2026-11-22): theme, font size and live
                            flashes now live ONLY in the Display tab — this
                            card no longer duplicates them. */}
                        <div className="flex items-center justify-between gap-3 pt-3">
                            <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-800 dark:text-white">Theme, Font & Display</p>
                                <p className="text-xs text-slate-600 dark:text-zinc-400 mt-0.5">Themes, font size, accent colour, startup view, haptics and sounds live in the Display tab.</p>
                            </div>
                            <span className="text-2xs font-bold text-primary-600 dark:text-primary-400 uppercase tracking-widest flex-shrink-0">Display tab →</span>
                        </div>
                    </div>
                </SettingsSectionCard>
            </AdvancedDisclosure>
            <FeedbackButton />
        </div>
    );
};

export default ProfileSettings;
