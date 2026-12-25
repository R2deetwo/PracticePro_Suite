/**
 * SUITE B — Account provisioning and onboarding (brief §4.B).
 * Confirmed provisioning paths, all executed end to end:
 *   • RESIDENT: portals.createPortalInvite (staff bearer) → token →
 *     /setup-password?token → portals.setupPortalPassword → real portal login.
 *   • STAFF (B3b, resolved 2026-12-24): admin invite code (regenerateInviteCode)
 *     → colleague startSignup → emailed code → verifyCode → verifyLogin →
 *     joinFirm (role "Pending" pending admin approval).
 */
import { test, expect } from "./lib/test-fixtures";
import { api as convexApi } from "../../../convex/_generated/api";
import { activatePortalInvite, portalLogin, primeStagingConsent } from "./lib/login";

test.describe("B: account provisioning and staff onboarding", () => {
  test("B1: admin creates a resident portal invitation through the product flow", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const inviteeEmail = `qa.b1.invitee.${Date.now().toString(36)}@atrium-e2e.test`;
    const invite: any = await client.action(convexApi.portals.createPortalInvite, {
      firmId: fx.firmAId,
      inviterId: fx.staff.adminA.userId,
      portalType: "resident",
      inviteeEmail,
      inviteeName: `QA B1 Invitee ${fx.runId}`,
      relatedId: `${fx.estates.a1.propertyId}_${fx.residents.r1.unitKey}`,
      sessionToken: tokens.adminA,
    });
    expect(invite.token).toBeTruthy();
    expect(invite.inviteId).toBeTruthy();
    test.info().annotations.push({ type: "evidence", description: `inviteUrl origin: ${new URL(invite.inviteUrl).origin}` });
  });

  test("B2: the invitation link must point at the staging origin (never production)", async ({ atrium }) => {
    const { fx, client, tokens, api } = atrium;
    const invite: any = await client.action(convexApi.portals.createPortalInvite, {
      firmId: fx.firmAId,
      inviterId: fx.staff.adminA.userId,
      portalType: "resident",
      inviteeEmail: `qa.b2.invitee.${Date.now().toString(36)}@atrium-e2e.test`,
      relatedId: `${fx.estates.a1.propertyId}_${fx.residents.r1.unitKey}`,
      sessionToken: tokens.adminA,
      origin: api.env.baseUrl,
    });
    expect(new URL(invite.inviteUrl).origin).toBe(api.env.baseUrl);
  });

  test("B3: resident invitation → password setup → real portal login (end to end)", async ({ page, atrium }) => {
    const { fx, client, tokens, api } = atrium;
    const inviteeEmail = `qa.b3.resident.${Date.now().toString(36)}@atrium-e2e.test`;
    const invite: any = await client.action(convexApi.portals.createPortalInvite, {
      firmId: fx.firmAId,
      inviterId: fx.staff.adminA.userId,
      portalType: "resident",
      inviteeEmail,
      relatedId: `${fx.estates.a1.propertyId}_${fx.residents.r1.unitKey}`,
      sessionToken: tokens.adminA,
      origin: api.env.baseUrl,
    });
    // The invite token must verify BEFORE use…
    const verified: any = await client.query(convexApi.portals.verifyInviteToken, { token: invite.token } as any);
    expect(verified).toBeTruthy();
    // …and the password must be set through the product's own page.
    await activatePortalInvite(page, api.env.baseUrl, invite.token, api.password);
    await portalLogin(page, api.env.baseUrl, inviteeEmail, api.password);
  });

  test("B4: an revoked invitation token must stop verifying", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    const invite: any = await client.action(convexApi.portals.createPortalInvite, {
      firmId: fx.firmAId,
      inviterId: fx.staff.adminA.userId,
      portalType: "resident",
      inviteeEmail: `qa.b4.invitee.${Date.now().toString(36)}@atrium-e2e.test`,
      relatedId: `${fx.estates.a1.propertyId}_${fx.residents.r1.unitKey}`,
      sessionToken: tokens.adminA,
    });
    await client.mutation(convexApi.portals.revokePortalInvite, {
      inviteId: invite.inviteId,
      sessionToken: tokens.adminA,
    });
    const verified: any = await client.query(convexApi.portals.verifyInviteToken, { token: invite.token } as any);
    const usable = Boolean(verified && (verified.valid ?? verified.pending ?? verified));
    test.info().annotations.push({ type: "assertion", description: `verifyInviteToken after revoke → ${JSON.stringify(verified).slice(0, 160)}` });
    expect(usable).toBeFalsy();
  });

  test("B5: a malformed invitation token is rejected by verifyInviteToken", async ({ atrium }) => {
    const verified: any = await atrium.client.query(convexApi.portals.verifyInviteToken, { token: "not-a-real-qa-token" } as any);
    expect(Boolean(verified?.valid ?? verified?.pending ?? verified)).toBeFalsy();
  });

  test("B7: a portal invite with an unsupported portal type is rejected by the backend validator", async ({ atrium }) => {
    const { fx, client, tokens } = atrium;
    await expect(
      client.action(convexApi.portals.createPortalInvite, {
        firmId: fx.firmAId,
        inviterId: fx.staff.adminA.userId,
        portalType: "vendor" as never,
        sessionToken: tokens.adminA,
      }),
    ).rejects.toThrow();
  });

  test("B8: an unauthenticated caller cannot create invitations", async ({ atrium }) => {
    const { fx, client } = atrium;
    await expect(
      client.action(convexApi.portals.createPortalInvite, {
        firmId: fx.firmAId,
        inviterId: fx.staff.adminA.userId,
        portalType: "resident",
        inviteeEmail: "qa.unauth@atrium-e2e.test",
      }),
    ).rejects.toThrow(/session|auth|unauthenticated|invalid/i);
  });

  // B3b — RESOLVED 2026-12-24 (was B-NEEDS-DECISION): the admin-initiated
  // staff invitation flow EXISTS and is documented product behaviour:
  //   1. the workspace admin holds/mints the firm invite code
  //      (regenerateInviteCode — authority-checked, server-derived firm
  //      ownership per V1-B/SEC-11),
  //   2. the colleague self-serves an account through the REAL signup
  //      (startSignup — emails a 6-digit verification code),
  //   3. verifyCode completes email verification,
  //   4. verifyLogin issues the session through the real gateway,
  //   5. joinFirm binds the verified colleague to the workspace
  //      (R16b: session-verified identity, never a caller-supplied email),
  //      landing as role "Pending" awaiting admin approval when the firm
  //      already has an Admin — plus the admin join-request notification.
  // The emailed code is read from the QA synthetic identity's OWN row via the
  // harness (staging-only, harness-key gated, *.atrium-e2e.test scoped — the
  // E2E cannot receive email). Nothing is faked; the wrong-code negative leg
  // is asserted before the real code is used.
  test("B3b: admin-initiated staff join — invite code → signup → email verification → firm binding", async ({ atrium }) => {
    const { fx, client, tokens, api, qa } = atrium;
    const joinerEmail = `qa.b3b.joiner.${fx.runId}@atrium-e2e.test`;

    // 1. Admin mints the workspace invite code.
    const inviteCode: string = await client.mutation(convexApi.myFunctions.regenerateInviteCode, {
      firmId: fx.firmAId,
      sessionToken: tokens.adminA,
    });
    expect(String(inviteCode)).toMatch(/^INV-[A-Z2-9]{6}$/);
    test.info().annotations.push({ type: "assertion", description: `invite code minted (${String(inviteCode).slice(0, 4)}…) by the Firm A admin` });

    // 2. The colleague signs up through the REAL signup flow.
    const signup: any = await client.action(convexApi.myFunctions.startSignup, {
      fullName: `QA B3b Joiner (${fx.runId})`,
      email: joinerEmail,
      password: api.password,
      product: "atrium",
    });
    const row0 = await qa.signupCode(joinerEmail);
    if (signup?.success === false && signup?.code === "EMAIL_EXISTS" && row0.isVerified && row0.firmId === String(fx.firmAId)) {
      // Idempotent rerun: the whole chain already completed for this runId.
      expect(row0.joinedFirmIds).toContain(String(fx.firmAId));
      test.info().annotations.push({ type: "assertion", description: "rerun: B3b chain already complete for this runId (idempotent seed)" });
      return;
    }
    expect(signup?.success).toBe(true);
    expect(row0.hasPendingCode).toBe(true);
    expect(row0.isVerified).toBe(false);

    // 3. A WRONG code must NOT verify the account (negative leg — 1 of the 5
    // allowed consecutive failures; the real code still works afterwards).
    const bad: any = await client.mutation(convexApi.myFunctions.verifyCode, { email: joinerEmail, code: "000000" });
    expect(bad?.success).toBe(false);

    // 4. The REAL emailed code verifies the account.
    const codeRow = await qa.signupCode(joinerEmail);
    const verified: any = await client.mutation(convexApi.myFunctions.verifyCode, {
      email: joinerEmail,
      code: codeRow.verificationCode,
    });
    expect(verified?.success).toBe(true);

    // 5. The colleague signs in through the REAL gateway.
    const login: any = await client.action(convexApi.myFunctions.verifyLogin, {
      email: joinerEmail,
      passwordHash: "",
      rawPassword: api.password,
    });
    expect(login?.success).toBe(true);
    expect(String(login.sessionToken || "")).toBeTruthy();

    // 6. Firm binding via the invite code — session-verified identity.
    await client.mutation(convexApi.myFunctions.joinFirm, {
      inviteCode: String(inviteCode),
      tokenIdentifier: joinerEmail,
      userName: `QA B3b Joiner (${fx.runId})`,
      userEmail: joinerEmail,
      sessionToken: String(login.sessionToken),
    });
    const row = await qa.signupCode(joinerEmail);
    expect(row.isVerified).toBe(true);
    expect(row.firmId).toBe(String(fx.firmAId));
    expect(row.joinedFirmIds).toContain(String(fx.firmAId));
    // Firm A already has an Admin — the documented join outcome is "Pending"
    // awaiting admin approval (joinFirm SAFETY CHECK contract).
    expect(row.role).toBe("Pending");
  });
});
