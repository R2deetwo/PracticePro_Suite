/**
 * guards.ts — Shortlet authorisation helpers.
 *
 * Every public Shortlet function goes through one of these. Nothing accepts a
 * client-supplied firmId as authority (ADR-0008; brief §34).
 *
 * Role model (brief §24): Founder/Admin keep their existing authority. A
 * per-user `shortletRole` refines operational permissions; absent values map
 * to the staff default. Roles: 'reservation_manager' | 'finance' |
 * 'housekeeping' | 'maintenance' | 'property_manager'.
 */

import { requireFirmUser } from "../authHelpers";

export type ShortletCapability =
  | "manage_listings"
  | "manage_bookings"
  | "finance"
  | "housekeeping"
  | "maintenance"
  | "view_owner_statements";

const CAPABILITY_BY_ROLE: Record<string, ShortletCapability[]> = {
  property_manager: [
    "manage_listings",
    "manage_bookings",
    "finance",
    "housekeeping",
    "maintenance",
    "view_owner_statements",
  ],
  reservation_manager: ["manage_bookings"],
  finance: ["finance", "view_owner_statements"],
  housekeeping: ["housekeeping"],
  maintenance: ["maintenance"],
  owner: ["view_owner_statements"],
};

export interface ShortletStaff {
  firmId: string;
  userId: string;
  role: string;
  capabilities: ShortletCapability[];
  user: Record<string, any>;
}

function capabilitiesFor(user: Record<string, any>): ShortletCapability[] {
  const role = user?.role;
  // Platform authority keeps full access (existing convention).
  if (role === "Founder" || role === "Admin") {
    return [
      "manage_listings",
      "manage_bookings",
      "finance",
      "housekeeping",
      "maintenance",
      "view_owner_statements",
    ];
  }
  const shortletRole = String(user?.shortletRole ?? "property_manager");
  return CAPABILITY_BY_ROLE[shortletRole] ?? CAPABILITY_BY_ROLE["property_manager"];
}

export function hasCapability(staff: ShortletStaff, capability: ShortletCapability): boolean {
  return staff.capabilities.includes(capability);
}

/**
 * Authenticate a Shortlet staff caller. The caller's own firm is the ONLY firm
 * they may act on; callers whose firm is not a Shortlet workspace are rejected
 * (Shortlet features must never leak into ordinary Atrium workspaces).
 */
export async function requireShortletStaff(
  ctx: any,
  opts: { userEmail?: string | null; sessionToken?: string | null; capability?: ShortletCapability } = {}
): Promise<ShortletStaff> {
  const auth = await requireFirmUser(ctx, opts.userEmail ?? undefined, opts.sessionToken ?? undefined);
  const user: Record<string, any> = auth.user as any;
  const firm: any = await ctx.db.get(auth.firmId as any);
  if (!firm || String(firm.product ?? "") !== "shortlet") {
    throw new Error("SHORTLET_WORKSPACE_REQUIRED: this action requires an Atrium Shortlet workspace.");
  }
  const staff: ShortletStaff = {
    firmId: String(auth.firmId),
    userId: String(auth.userId),
    role: String(user?.shortletRole ?? user?.role ?? "property_manager"),
    capabilities: capabilitiesFor(user),
    user,
  };
  if (opts.capability && !hasCapability(staff, opts.capability)) {
    throw new Error("SHORTLET_FORBIDDEN: your role does not permit this action.");
  }
  return staff;
}
