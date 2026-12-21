
import * as React from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { inputLarge } from '../../utils/formStyles';
import { useUI } from '../../contexts/UIContext';
import { isNativePlatform } from '../../utils/capacitor';
import { EyeIcon, EyeOffIcon, MailIcon, ShieldCheckIcon, WarningIcon, ZapIcon } from '../../constants';
import { AuthHeader, AUTH_THEMES, resolveAuthThemeId } from './authTheme';
import { useMutation, useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { biometricAuth } from '../../utils/biometric';
import { BACKEND_ERROR_CODES } from '../../utils/backendErrors';

interface LoginProps {
 onSwitchToSignup: () => void;
 forClient?: boolean;
}

// #6 — Password strength helper
const getPasswordStrength = (pw: string): { score: number; label: string; color: string; barColor: string } => {
 if (!pw) return { score: 0, label: '', color: '', barColor: '' };
 let score = 0;
 if (pw.length >= 8) score++;
 if (/[A-Z]/.test(pw)) score++;
 if (/[a-z]/.test(pw)) score++;
 if (/[0-9]/.test(pw)) score++;
 if (/[^A-Za-z0-9]/.test(pw)) score++;
 if (score <= 2) return { score, label: 'Weak', color: 'text-red-500', barColor: 'bg-red-500' };
 if (score === 3) return { score, label: 'Fair', color: 'text-orange-400', barColor: 'bg-orange-400' };
 if (score === 4) return { score, label: 'Good', color: 'text-yellow-400', barColor: 'bg-yellow-400' };
 return { score, label: 'Strong', color: 'text-green-500', barColor: 'bg-green-500' };
};

const Login: React.FC<LoginProps> = ({ onSwitchToSignup, forClient }) => {
 const { login, resendConfirmation } = useAuth();
 const { closeModal, addToast, setIsSessionLocked, modalContext } = useUI();

 // R27: the auth modal carries the identity of the page that opened it
 // (owner: "the modals have not been made to match the products"). Hub,
 // native and portal logins resolve to 'hub' and stay pixel-identical.
 const authThemeId = resolveAuthThemeId(modalContext);
 const authTheme = AUTH_THEMES[authThemeId];

 const [email, setEmail] = React.useState('');
 const [password, setPassword] = React.useState('');
 const [showPassword, setShowPassword] = React.useState(false);
 const [showNewPassword, setShowNewPassword] = React.useState(false); // #2
 const [rememberMe, setRememberMe] = React.useState(true); // Default to true — users expect to stay logged in
 const [isLoading, setIsLoading] = React.useState(false);
 // Biometric unlock state
 const [showBiometric, setShowBiometric] = React.useState(false);
 const [biometricChecking, setBiometricChecking] = React.useState(false);

 // Check if biometric unlock is available + registered on mount
 React.useEffect(() => {
  const check = async () => {
   if (isNativePlatform() && biometricAuth.isRegistered()) {
    const available = await biometricAuth.isAvailable();
    if (available) setShowBiometric(true);
   }
  };
  check();
 }, []);

 const handleBiometricUnlock = async () => {
  setBiometricChecking(true);
  try {
   const result = await biometricAuth.authenticate();
   if (result.success && result.email) {
    // Biometric verified — restore session from localStorage
    // The session was already saved during the original login
    // with rememberMe=true. We just need to trigger a page reload
    // so getInitialToken() picks up the stored session.
    window.location.reload();
   }
  } catch {
   // Silently fail — user can fall back to password
  } finally {
   setBiometricChecking(false);
  }
 };
 const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
 const [isLocked, setIsLocked] = React.useState(false);
 const [serviceFailure, setServiceFailure] = React.useState(false);
 const [requiresMfa, setRequiresMfa] = React.useState(false);
 // R16 TOFU close: first-login password claim — the account has no stored
 // password yet, so an emailed code verifies the claim (same UI flow as MFA
 // with friendlier copy; the password field holds the desired password).
 const [requiresInitialPassword, setRequiresInitialPassword] = React.useState(false);
 const [mfaCode, setMCode] = React.useState('');
 // Task 20: first 2 digits of the current code, returned by the backend
 // after the password check — shown under the input so the user can
 // match the prompt to the correct (newest) email.
 const [codeHint, setCodeHint] = React.useState<string | null>(null);
 const [debugCode, setDebugCode] = React.useState<string | null>(null);
 const [showResend, setShowResend] = React.useState(false);

 // Password Recovery State
 const [isRecovering, setIsRecovering] = React.useState(false);
 const [recoveryCode, setRecoveryCode] = React.useState('');
 const [newPassword, setNewPassword] = React.useState('');
 const [sendingReset, setSendingReset] = React.useState(false);
 const resetPasswordFn = useAction(api.myFunctions.resetPassword);
 const requestPasswordResetFn = useMutation(api.myFunctions.requestPasswordReset);
 const diagnoseConnectivity = useMutation(api.myFunctions.diagnoseConnectivity);

 const pwStrength = getPasswordStrength(newPassword); // #6

 const handleMigrationSignup = () => {
  if (email.trim() && email.includes('@')) {
   localStorage.setItem('pp_migration_email', email.toLowerCase().trim());
  }
  onSwitchToSignup();
 };

 // Timeout guard
 React.useEffect(() => {
  let timer: number;
  if (isLoading) {
   timer = window.setTimeout(() => {
    setIsLoading(false);
    setErrorMsg("Login request timed out. Please check your connection.");
   }, 12000);
  }
  return () => clearTimeout(timer);
 }, [isLoading]);

 // #3 — Parse URL magic-link params and activate recovery mode
 React.useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('recoveryCode');
  const encodedEmail = params.get('email');
  if (code && encodedEmail) {
   setEmail(decodeURIComponent(encodedEmail));
   setRecoveryCode(code);
   setIsRecovering(true);
   window.history.replaceState({}, document.title, window.location.pathname);
   addToast("Recovery link verified. Please enter your new password.", { type: 'success' });
  }
 }, [addToast]);

 const handleEmailChange = (e: React.ChangeEvent<HTMLInputElement>) => {
  setEmail(e.target.value);
  if (errorMsg?.includes('Network')) setErrorMsg(null);
 };

 const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  setIsLoading(true);
  setErrorMsg(null);
  setShowResend(false);
  try {
   const result = await login(email, password, (requiresMfa || requiresInitialPassword) ? mfaCode : undefined, rememberMe);
   if (result.success) {
    // ── PORTAL ROUTING (2026-12-13 portal-isolation round) ─────────────
    // A Resident/Client who logs in directly through the MAIN entry flow
    // (this modal — web or APK "Log In") is routed straight into their
    // dedicated portal. verifyLogin resolved and authenticated their
    // PORTAL record, login() already stored the session as a portal
    // session, and this hard navigation boots the clean portal shell
    // (TenantPortal / ClientDashboard) — zero internal chrome, zero staff
    // controls. Biometric unlock registration is skipped: it restores the
    // APP shell, not the portal.
    if ((result as any).portalRedirect) {
     addToast('Welcome — taking you to your portal.', { type: 'success' });
     setIsSessionLocked(false);
     window.location.href = String((result as any).portalRedirect);
     return;
    }
    addToast("Welcome back", { type: 'success' });
    setIsSessionLocked(false);
    closeModal();
    // After successful login with rememberMe, offer biometric
    // registration on native platforms (if not already registered)
    if (rememberMe && isNativePlatform() && !biometricAuth.isRegistered()) {
     setTimeout(async () => {
      try {
       const available = await biometricAuth.isAvailable();
       if (available) {
        const registered = await biometricAuth.register(email.toLowerCase().trim());
        if (registered) {
         addToast('Biometric unlock enabled. Next time, tap "Unlock with Biometrics".', { type: 'success' });
        }
       }
      } catch {}
     }, 1500);
    }
   } else if (result.requiresMfa) {
    setRequiresMfa(true);
    setCodeHint((result as any).codeHint ?? null);
    setIsLoading(false);
    addToast("Verification required. Check your email.", { type: 'info' });
   } else if ((result as any).requiresInitialPassword) {
    setRequiresInitialPassword(true);
    setCodeHint((result as any).codeHint ?? null);
    setIsLoading(false);
    addToast("Let's secure your account. We emailed you a verification code — enter it to set your password.", { type: 'info', duration: 7000 });
   } else {
    setIsLoading(false);
    const msg = result.message || "Invalid email or password.";
    setErrorMsg(msg);
    setIsLocked(!!result.isLocked);
    // 2026-12-21 sanitisation round: remember whether this failure is a
    // SERVICE condition (backend unreachable / disabled deployment / device
    // offline). Those must NOT render as a red invalid-credentials error —
    // they are not a credential problem; the incident screenshot showed
    // exactly that mislabelling. Rendered calm/amber below.
    setServiceFailure(
      (result as any).errorCode === BACKEND_ERROR_CODES.SERVICE
      || (result as any).errorCode === BACKEND_ERROR_CODES.NETWORK
    );
    if (msg.toLowerCase().includes('email not confirmed')) setShowResend(true);
   }
  } catch (err: any) {
   setIsLoading(false);
   setErrorMsg("An unexpected error occurred. Please try again.");
  }
 };

 // Task 20: explicit resend. Re-submits the password WITHOUT a code, so
 // the backend mints a fresh code, emails it, and invalidates every
 // earlier code — replacing the old failure mode where users silently
 // re-triggered generations and then typed codes from stale emails.
 const handleResendCode = async () => {
  if (!email.trim() || !password) {
   setErrorMsg("Please re-enter your email and password first.");
   return;
  }
  setIsLoading(true);
  setErrorMsg(null);
  try {
   const result = await login(email, password, undefined, rememberMe);
   if (result.requiresMfa || (result as any).requiresInitialPassword) {
    setCodeHint((result as any).codeHint ?? null);
    setMCode('');
    addToast("New code sent — earlier codes no longer work. Use the newest email.", { type: 'info', duration: 7000 });
   } else {
    // Password no longer accepted (or account state changed) — surface it.
    setErrorMsg(result.message || "Could not resend the code. Please sign in again.");
   }
  } catch {
   setErrorMsg("Could not resend the code. Please try again.");
  } finally {
   setIsLoading(false);
  }
 };

 const handleResendConfirmation = async () => {
  setIsLoading(true);
  const result = await resendConfirmation(email);
  setIsLoading(false);
  if (result.success) {
   addToast("Confirmation email resent! Please check your inbox.", { type: 'success' });
   setShowResend(false);
   setErrorMsg(null);
  } else {
   setErrorMsg(`Failed to resend: ${result.message}`);
  }
 };

 const handleResetPassword = async (e: React.FormEvent) => {
  e.preventDefault();
  if (!email.trim() || !newPassword.trim() || !recoveryCode.trim()) {
   setErrorMsg("Please fill in all recovery fields.");
   return;
  }
  if (newPassword.length < 8) { setErrorMsg("Password must be at least 8 characters."); return; }
  if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
   setErrorMsg("Password must contain uppercase, lowercase, number, and special character.");
   return;
  }
  setIsLoading(true);
  setErrorMsg(null);
  try {
   // Send raw password over TLS — server hashes with PBKDF2.
   // Normalize the recovery code (trim + strip internal whitespace) so a
   // pasted code that line-wrapped in the email client can't fail on stray
   // spaces — the server normalizes too, this is belt-and-braces.
   const result = await resetPasswordFn({ email: email.toLowerCase().trim(), newPassword: newPassword, overrideCode: recoveryCode.trim().replace(/\s+/g, '') });
   setIsLoading(false);
   if (result.success) {
    addToast("Password reset successfully. You can now log in.", { type: "success" });
    setIsRecovering(false);
    setPassword(newPassword);
   } else {
    setErrorMsg(result.message || "Failed to reset password.");
   }
  } catch {
   setIsLoading(false);
   setErrorMsg("Error connecting to server. Please try again.");
  }
 };

 const handleForgotPassword = async () => {
  if (!email.trim() || !email.includes('@')) {
   setErrorMsg("Please enter your email address above first.");
   return;
  }
  setSendingReset(true);
  setErrorMsg(null);
  try {
   await requestPasswordResetFn({ email: email.toLowerCase().trim() });
   addToast("Recovery link sent! Check your email inbox.", { type: 'info' });
   setIsRecovering(true);
  } catch {
   setErrorMsg("Failed to send reset email. Please try again.");
  } finally {
   setSendingReset(false);
  }
 };

 // inputLarge is now imported at top level
 // R27: themed focus ring — the shared inputLarge's emerald ring belongs
 // to the hub register; vega/atrium modals get their product's ring.
 const commonInputClass = inputLarge
  + ` ${authTheme.inputFocus}`
  + " transition-all disabled:opacity-50 disabled:cursor-not-allowed";

 return (
  <div className="flex flex-col h-full">
   <div className="flex-grow space-y-6">
    <div className="text-center -mt-2 mb-6">
     {authThemeId !== 'hub' && <AuthHeader theme={authTheme} mode="login" />}
     {authThemeId === 'hub' && (
      <h3 className="text-lg font-medium text-slate-900 ">
       {(requiresMfa || requiresInitialPassword) ? "Two-Factor Authentication" : isRecovering ? "Reset Security Key" : "Welcome Back"}
      </h3>
     )}
     <p className="text-sm text-slate-500 mt-1">
      {(requiresMfa || requiresInitialPassword) ? (requiresInitialPassword ? "Enter the code we emailed you to finish setting your password." : "Enhancing your account security.") : isRecovering ? "Enter your new password below." : forClient ? "Access your secure client portal." : "Please enter your details to sign in."}
     </p>
    </div>

    {errorMsg && (
     <div className={`p-4 text-sm rounded-sm border ${isLocked ? 'bg-red-600 border-red-700 text-white font-bold shadow-md animate-pulse' : serviceFailure ? 'bg-amber-50 text-amber-700 border-amber-200 rounded-sm' : 'bg-red-50 text-red-600 border-red-100 rounded-sm'} flex items-start gap-3`}>
      {isLocked || serviceFailure ? <WarningIcon className="w-5 h-5 shrink-0" /> : null}
      <div>{errorMsg}</div>
     </div>
    )}

    <form onSubmit={handleSubmit} className="space-y-4">
     <div>
      <label htmlFor="email" className="block text-sm font-medium text-dim-700 mb-1">Email Address</label>
      <input
       type="email"
       id="email"
       value={email}
       onChange={handleEmailChange}
       className={commonInputClass}
       required
       autoFocus={forClient}
       disabled={isLoading}
       autoComplete="email"
      />
     </div>

     {(requiresMfa || requiresInitialPassword) ? (
      <div className="space-y-4 animate-fade-in">
       <div className="p-4 bg-primary-50 border border-primary-200 rounded-sm text-sm">
        <p className="font-bold text-primary-900 flex items-center gap-2">
         <ShieldCheckIcon className="w-5 h-5 text-primary-500" /> Security Check
        </p>
        <p className="text-primary-700 mt-2">We've sent a 6-digit code to <strong>{email}</strong>.</p>
       </div>
       <div>
        <label htmlFor="mfaCode" className="block text-sm font-medium text-dim-700 mb-1">Verification Code</label>
        <input
         type="text"
         id="mfaCode"
         inputMode="numeric"
         autoComplete="one-time-code"
         value={mfaCode}
         onChange={e => setMCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
         className={`${commonInputClass} text-center tracking-[0.5em] font-mono text-2xl uppercase`}
         placeholder="000000"
         maxLength={6}
         required
         autoFocus
         disabled={isLoading}
        />
        {codeHint && (
         <p className="text-xs text-slate-500 mt-1.5">
          Your new code starts with <strong>{codeHint}</strong> — use the code from the <strong>newest</strong> email; earlier codes no longer work.
         </p>
        )}
       </div>
      </div>
     ) : isRecovering ? (
      <>
       <div>
        <label htmlFor="recoveryCode" className="block text-sm font-medium text-dim-700 mb-1">Recovery Code</label>
        <input
         type="text"
         id="recoveryCode"
         value={recoveryCode}
         onChange={e => setRecoveryCode(e.target.value)}
         className={commonInputClass}
         placeholder="Enter your recovery code"
         required
         disabled={isLoading}
        />
       </div>

       {/* #2 — Show/hide toggle on new password + #6 — Strength meter */}
       <div>
        <label htmlFor="new_password" className="block text-sm font-medium text-dim-700 mb-1">New Password</label>
        <div className="relative">
         <input
          type={showNewPassword ? 'text' : 'password'}
          id="new_password"
          value={newPassword}
          onChange={e => setNewPassword(e.target.value)}
          className={`${commonInputClass} pr-10`}
          required
          disabled={isLoading}
          autoComplete="new-password"
         />
         <button
          type="button"
          onClick={() => setShowNewPassword(p => !p)}
          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-dim-400 hover:text-dim-600 focus:outline-none"
          aria-label={showNewPassword ? "Hide password" : "Show password"}
          disabled={isLoading}
         >
          {showNewPassword ? <EyeOffIcon className="w-5 h-5" /> : <EyeIcon className="w-5 h-5" />}
         </button>
        </div>

        {/* #6 — Strength meter */}
        {newPassword.length > 0 && (
         <div className="mt-2 space-y-1 animate-fade-in">
          <div className="flex gap-1 h-1.5">
           {[1, 2, 3, 4, 5].map(i => (
            <div
             key={i}
             className={`flex-1 rounded-full transition-all duration-300 ${i <= pwStrength.score ? pwStrength.barColor : 'bg-slate-200 '}`}
            />
           ))}
          </div>
          <p className={`text-xs font-semibold ${pwStrength.color}`}>
           {pwStrength.label}
           {pwStrength.score < 5 && <span className="text-slate-400 font-normal"> — add {pwStrength.score < 2 ? 'uppercase, number & special char' : pwStrength.score < 4 ? 'a special character' : 'more length'}</span>}
          </p>
         </div>
        )}
       </div>

       <div className="flex gap-2 pt-2">
        <button
         type="button"
         onClick={() => setIsRecovering(false)}
         disabled={isLoading}
         className="flex-1 px-4 py-2 bg-slate-100 text-slate-700 rounded-sm font-bold hover:bg-slate-200 transition-all"
        >Cancel</button>
        <button
         type="button"
         onClick={handleResetPassword}
         disabled={isLoading || pwStrength.score < 4}
         className={`flex-1 px-4 py-2 ${authTheme.primaryBtn} text-white rounded-sm font-bold transition-all shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed`}
        >
         {isLoading ? 'Resetting...' : 'Save Password'}
        </button>
       </div>
      </>
     ) : (
      <>
       <div>
        <label htmlFor="password_login" className="block text-sm font-medium text-dim-700 mb-1">Password</label>
        <div className="relative">
         <input
          type={showPassword ? 'text' : 'password'}
          id="password_login"
          value={password}
          onChange={e => setPassword(e.target.value)}
          className={`${commonInputClass} pr-10`}
          required
          disabled={isLoading}
          autoComplete="current-password"
         />
         <button
          type="button"
          onClick={() => setShowPassword(!showPassword)}
          className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-dim-400 hover:text-dim-600 focus:outline-none"
          aria-label={showPassword ? "Hide password" : "Show password"}
          disabled={isLoading}
         >
          {showPassword ? <EyeOffIcon className="w-5 h-5" /> : <EyeIcon className="w-5 h-5" />}
         </button>
        </div>
       </div>

       {/* #4 — Remember Me wired up */}
       <div className="flex items-center justify-between text-sm">
        <label className="flex items-center gap-2 text-slate-600 cursor-pointer select-none">
         <input
          type="checkbox"
          className="rounded border-dim-300 text-primary-600 focus:ring-primary-500"
          disabled={isLoading}
          checked={rememberMe}
          onChange={e => setRememberMe(e.target.checked)}
         />
         Remember me
        </label>
        <button
         type="button"
         onClick={handleForgotPassword}
         className={`${authTheme.linkBtn} hover:underline font-medium flex items-center gap-1`}
         disabled={isLoading || sendingReset}
        >
         {sendingReset ? <><div className="w-3 h-3 border-2 border-primary-400 border-t-transparent rounded-full animate-spin"></div> Sending...</> : 'Forgot password?'}
        </button>
       </div>

       {/* Biometric Unlock — shown when the user has
        previously registered for biometric auth on
        this device. Lets them skip typing password. */}
       {showBiometric && !requiresMfa && !requiresInitialPassword && (
        <button
         type="button"
         onClick={handleBiometricUnlock}
         disabled={biometricChecking || isLoading}
         className="w-full px-4 py-2.5 bg-slate-100 text-slate-700 rounded-lg font-bold hover:bg-slate-200 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
        >
         {biometricChecking ? (
          <><div className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" /> Authenticating...</>
         ) : (
          <><svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><path d="M12 11c1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3 1.34 3 3 3z"/><path d="M12 14c-3.31 0-6 2.69-6 6v1h12v-1c0-3.31-2.69-6-6-6z"/><path d="M9 2l1.5 2M15 2l-1.5 2"/></svg> Unlock with Biometrics</>
         )}
        </button>
       )}

       {/* Divider between biometric and password */}
       {showBiometric && !requiresMfa && !requiresInitialPassword && (
        <div className="flex items-center gap-2 text-xs text-slate-400">
         <div className="flex-1 h-px bg-slate-200 " />
         or sign in with password
         <div className="flex-1 h-px bg-slate-200 " />
        </div>
       )}

       <button
        type="submit"
        disabled={isLoading}
        className={`w-full px-4 py-2.5 ${authTheme.primaryBtn} text-white rounded-sm font-bold transition-all shadow-sm disabled:bg-slate-400 disabled:cursor-not-allowed flex items-center justify-center gap-2`}
       >
        {isLoading && <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
        {isLoading ? 'Verifying...' : 'Sign In'}
       </button>
      </>
     )}

     {/* R17 hotfix: the code INPUT renders for requiresInitialPassword (R16
      TOFU first-login password claim) but this submit BUTTON rendered only
      for requiresMfa — a dead end: no button, and Enter does nothing (HTML
      implicit submission is disabled when a form has no submit button and
      more than one submission-blocking field). Render it for BOTH states;
      with a submit button present, Enter submits natively. */}
     {(requiresMfa || requiresInitialPassword) && (
      <button
       type="submit"
       disabled={isLoading}
       className={`w-full mt-4 px-4 py-2.5 ${authTheme.primaryBtn} text-white rounded-sm font-bold transition-all shadow-sm flex items-center justify-center gap-2 disabled:bg-slate-400`}
      >
       {isLoading && <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>}
       {isLoading ? 'Verifying Code...' : (requiresInitialPassword ? 'Verify & Set Password' : 'Verify & Sign In')}
      </button>
     )}

     {/* Task 20: explicit resend — mints a fresh code (previous codes stop
      working) and tells the user to read the newest email. Replaces the
      silent regeneration that left users typing stale codes. */}
     {(requiresMfa || requiresInitialPassword) && (
      <button
       type="button"
       onClick={handleResendCode}
       disabled={isLoading}
       className="w-full px-4 py-2.5 bg-slate-100 text-slate-700 rounded-sm font-bold hover:bg-slate-200 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
       <MailIcon className="w-4 h-4" />
       Resend code
      </button>
     )}

     {showResend && (
      <button
       type="button"
       onClick={handleResendConfirmation}
       disabled={isLoading}
       className="w-full px-4 py-2.5 bg-yellow-50 text-yellow-700 border border-yellow-200 rounded-sm font-bold hover:bg-yellow-100 transition-all flex items-center justify-center gap-2"
      >
       <MailIcon className="w-4 h-4" />
       Resend Confirmation Email
      </button>
     )}
    </form>

    {/* #5 — Sign Up link */}
    {!forClient && !isLoading && !requiresMfa && !requiresInitialPassword && !isRecovering && (
     <p className="text-center text-sm text-dim-600 ">
      Don't have an account?{' '}
      <button onClick={onSwitchToSignup} className={`font-bold ${authTheme.linkBtn} hover:underline`}>
       Sign up for free
      </button>
     </p>
    )}

    {(requiresMfa || requiresInitialPassword) && (
     <p className="text-center text-sm text-dim-500 mt-6">
      Need help?{' '}
      <button type="button" onClick={() => { setRequiresMfa(false); setRequiresInitialPassword(false); setMCode(''); setCodeHint(null); }} className={`font-bold ${authTheme.linkBtn} hover:underline transition-colors`}>
       Use a different account
      </button>
     </p>
    )}
   </div>
  </div>
 );
};

export default Login;
