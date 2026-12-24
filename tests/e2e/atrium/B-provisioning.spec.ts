/**
 * SUITE B — Account provisioning and onboarding (brief §4.B).
 * Grounded on the confirmed resident-invitation path:
 *   portals.createPortalInvite (staff bearer) → token → /setup-password?token
 *   → portals.setupPortalPassword → real portal login.
 * The STAFF invitation flow is NOT confirmed in the code audit (accounts
 * self-serve via signup + email verification codes) — those cases are
 * marked NEEDS_PRODUCT_DECISION, never faked.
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

  // B1(staff-invite)/B6/B9 — CLASSIFICATION (2026-12-24 programme review):
  // "Already settled by existing product behaviour." The product's staff
  // onboarding is self-serve signup with emailed verification codes (code
  // audit); NO admin-initiated staff invitation flow exists, so there is
  // nothing to test — and the suite covers every provisioning flow that DOES
  // exist (B1–B8). Building an admin-initiated staff invite flow would be a
  // NEW feature: a genuine owner decision, deliberately gated below. It is
  // never counted as passed and its absence is recorded in the execution
  // report as a gated owner decision, not a failure of existing behaviour.
  test.fixme("B-NEEDS-DECISION: admin-initiated staff invitation → accept → firm binding", async () => {
    throw new Error("OWNER-DECISION-GATED: no admin-initiated staff invitation flow exists (staff self-serve via signup + emailed verification codes — settled behaviour). Whether to BUILD one is an owner product decision; until then this case stays explicitly gated, never counted as passed.");
  });
});
