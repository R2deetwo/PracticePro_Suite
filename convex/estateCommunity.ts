/**
 * estateCommunity.ts — Convex mutations and queries for Estate Community Features.
 *
 * Three modules, each can be toggled on/off per-firm via
 * firmDetails.settings.communityFeatures:
 *   1. Amenity Booking — admin-defined bookable resources + resident bookings
 *   2. Estate Bulletin — community announcements (events, meetings)
 *   3. Service Provider Directory — admin-curated vendor list
 *
 * All mutations require a firm-admin role (Admin or Founding Partner — see
 * requireEstateAdmin below). Resident reads/booking go through the D3 portal
 * surface (requirePortalCaller); staff use the firm-facing endpoints.
 *
 * ─── PRICING / ACCESS GATE (Aug 2026) ───────────────────────────────────
 * Estate Community is included free with Pro/Enterprise/Komplete. Below Pro,
 * it's a ₦5,000/month add-on (with 30-day trial).
 *
 * Every query + mutation checks `hasEstateCommunityAccess(firm)`:
 *   - plan is Pro/Enterprise/Komplete → included
 *   - firm.subscriptionAddons.estateCommunity.status === 'active' → paid add-on
 *   - status === 'trial' && trialEndsAt > now → trial period
 *   - else → throw "Estate Community is not active on your plan"
 *
 * This prevents a resident from accessing community data via direct API call
 * if their firm's add-on expired or was never activated.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { requireFirmUser } from "./authHelpers";
import { requireStaffCaller, requirePortalCaller, assertSameFirm } from "./callerAuth";

// ════════════════════════════════════════════════════════════════════════
// ACCESS GATE — Estate Community is Pro+ included or ₦5,000/mo add-on.
// Called by every query + mutation. Throws if the firm doesn't have access.
// Mirrors the frontend gate in useFeatures.ts → canUseEstateCommunity.
// ════════════════════════════════════════════════════════════════════════
// COMMAND CENTRE PHASE 2 (estate-ops audit §7.3, 2026-12-17): exported so
// estateOperations.getEstateOpsOverview can soft-check the SAME entitlement
// this module enforces (pending booking counts are only meaningful for
// entitled firms). Behavior of the local callers is unchanged.
export async function hasEstateCommunityAccess(ctx: any, firmId: string): Promise<boolean> {
  let firm: any = await ctx.db
    .query("firms")
    .filter((q: any) => q.eq(q.field("id"), firmId))
    .first();
  if (!firm) {
    try { firm = await ctx.db.get(firmId as any); } catch { /* not a valid Convex id */ }
  }
  if (!firm) return false;

  // K-3 (unified-product integrity): product check FIRST. Estate Community
  // is a property-surface feature — the frontend gate requires a
  // property-capable firm (isPropertyFirm: Atrium or unified/Komplete).
  // The old backend gate was plan-only, so a Vega-only firm on Pro could
  // call these functions directly even though the UI never shows them —
  // an entitlement asymmetry between client display and server access.
  const firmProduct = String(firm.product || '').toLowerCase();
  const isPropertyCapable = firmProduct === 'property' || firmProduct === 'atrium'
    || firmProduct === 'unified' || firmProduct === 'komplete';
  if (!isPropertyCapable) return false;

  // Pro+ firms: included free
  const plan = firm.subscriptionPlan;
  if (plan === 'Pro' || plan === 'Enterprise' || plan === 'Komplete') return true;

  // Below Pro: check add-on status
  const ec = firm.subscriptionAddons?.estateCommunity;
  if (!ec) return false;
  if (ec.status === 'active') return true;
  if (ec.status === 'trial' && ec.trialEndsAt && ec.trialEndsAt > Date.now()) return true;
  return false;
}

async function requireEstateCommunityAccess(ctx: any, firmId: string) {
  const ok = await hasEstateCommunityAccess(ctx, firmId);
  if (!ok) {
    throw new Error(
      "Estate Community is not active on your plan. Upgrade to Pro or activate the add-on in Settings → Subscription."
    );
  }
}

// ════════════════════════════════════════════════════════════════════
// ROUND D (Wave 2, D3) — ESTATE ADMIN GATE
// ════════════════════════════════════════════════════════════════════
// The admin functions below used authHelpers.requireAdmin, which accepts
// role === 'Admin' ONLY. A firm's Founding Partner (role 'Founder') — the
// primary admin of single-founder estate-management firms — was locked out
// of the entire Estate Community management surface (amenities, booking
// approvals, bulletins, providers). This local gate mirrors the R77
// isFirmAdminRole convention (Admin OR Founder are firm-admin roles) and
// keeps portal roles out via requireStaffCaller. authHelpers.requireAdmin
// itself is untouched — other modules rely on its exact semantics.
async function requireEstateAdmin(ctx: any, userEmail?: string, sessionToken?: string | null) {
  const user = await requireStaffCaller(ctx, { userEmail: userEmail ?? null, sessionToken: sessionToken ?? null });
  const role = String(user.role || "");
  if (role !== "Admin" && role !== "Founder") {
    throw new Error("Permission denied. Estate Community management requires Administrator or Founding Partner privileges.");
  }
  return { firmId: user.firmId as string, userId: user._id as string, user };
}

// ════════════════════════════════════════════════════════════════════
// PORTAL SURFACE (ROUND D, Wave 2 — D3)
// ════════════════════════════════════════════════════════════════════
// The resident view (EstateCommunityResidentView) originally called the
// STAFF endpoints (requireFirmUser) — with no bearer (dead under R16 Phase B
// strict identity) and, even with one, Tenants are rejected by design
// ("Portal users do not have access to this feature"). The whole resident
// surface was dead. These portal-caller endpoints follow the portals.ts
// convention (maintenance/messages/ledger): Tenants and Clients only,
// session-verified, firm-scoped. Staff keep the original endpoints above.

// ════════════════════════════════════════════════════════════════════════
// AMENITIES (admin CRUD)
// ════════════════════════════════════════════════════════════════════════

export const createAmenity = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    name: v.string(),
    // COMMAND CENTRE PHASE 2 (audit §7.4): optional estate binding. Absent
    // = firm-wide amenity (legacy semantics).
    propertyId: v.optional(v.string()),
    description: v.optional(v.string()),
    location: v.optional(v.string()),
    slotDurationMinutes: v.number(),
    operatingHours: v.optional(v.any()),
    maxConcurrentBookings: v.optional(v.number()),
    bookingWindowDays: v.optional(v.number()),
    requiresApproval: v.optional(v.boolean()),
    imageUrl: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const firmId = auth.firmId || args.firmId;
    // COMMAND CENTRE PHASE 2: when an estate is named, it must be the firm's
    // own — same binding rule every estate-scoped writer enforces.
    if (args.propertyId) {
      const estate: any = await ctx.db.get(args.propertyId as any).catch(() => null);
      if (!estate || String(estate.firmId) !== String(firmId)) {
        throw new Error("Not authorized: that estate belongs to another firm.");
      }
    }
    const now = Date.now();
    return await ctx.db.insert("estate_amenities", {
      firmId,
      propertyId: args.propertyId,
      name: args.name,
      description: args.description,
      location: args.location,
      slotDurationMinutes: args.slotDurationMinutes,
      operatingHours: args.operatingHours,
      maxConcurrentBookings: args.maxConcurrentBookings ?? 1,
      bookingWindowDays: args.bookingWindowDays ?? 14,
      requiresApproval: args.requiresApproval ?? false,
      isActive: true,
      imageUrl: args.imageUrl,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateAmenity = mutation({
  args: {
    amenityId: v.id("estate_amenities"),
    sessionToken: v.optional(v.string()),
    name: v.optional(v.string()),
    // COMMAND CENTRE PHASE 2 (audit §7.4): optional estate binding on edit.
    propertyId: v.optional(v.string()),
    description: v.optional(v.string()),
    location: v.optional(v.string()),
    slotDurationMinutes: v.optional(v.number()),
    operatingHours: v.optional(v.any()),
    maxConcurrentBookings: v.optional(v.number()),
    bookingWindowDays: v.optional(v.number()),
    requiresApproval: v.optional(v.boolean()),
    imageUrl: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const amenity = await ctx.db.get(args.amenityId);
    if (!amenity) throw new Error("Amenity not found");
    if (amenity.firmId !== auth.firmId) throw new Error("Not authorized");
    // COMMAND CENTRE PHASE 2: an estate binding may only name the firm's own
    // estate (absent arg = leave the stored binding untouched).
    if (args.propertyId !== undefined) {
      if (args.propertyId !== null && args.propertyId !== "") {
        const estate: any = await ctx.db.get(args.propertyId as any).catch(() => null);
        if (!estate || String(estate.firmId) !== String(auth.firmId)) {
          throw new Error("Not authorized: that estate belongs to another firm.");
        }
      }
    }
    const { amenityId, userEmail, sessionToken: _st, ...updates } = args;
    const cleanUpdates: Record<string, any> = { updatedAt: Date.now() };
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined) cleanUpdates[k] = v;
    }
    await ctx.db.patch(args.amenityId, cleanUpdates);
  },
});

export const deleteAmenity = mutation({
  args: { sessionToken: v.optional(v.string()), amenityId: v.id("estate_amenities"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const amenity = await ctx.db.get(args.amenityId);
    if (!amenity) throw new Error("Amenity not found");
    if (amenity.firmId !== auth.firmId) throw new Error("Not authorized");
    // Soft-delete (preserve booking history)
    await ctx.db.patch(args.amenityId, { isActive: false, updatedAt: Date.now() });
  },
});

// ════════════════════════════════════════════════════════════════════════
// AMENITY BOOKINGS (resident creates, admin reviews)
// ════════════════════════════════════════════════════════════════════════

export const createBooking = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    amenityId: v.id("estate_amenities"),
    bookingDate: v.string(),
    slotStart: v.number(),
    slotEnd: v.number(),
    residentNotes: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ── ROUND A (C5): the access gate previously ran on the CALLER-SUPPLIED
    //    firmId (bypassable by pointing at a Pro firm); now on the caller's
    //    own firm, and the booking is created under the caller's firm only.
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const firmId = auth.firmId;

    const amenity = await ctx.db.get(args.amenityId);
    if (!amenity || !amenity.isActive) throw new Error("Amenity not available");
    if (amenity.firmId !== firmId) throw new Error("Not authorized");

    // Check for conflicts (unless maxConcurrentBookings > current count)
    const existing = await ctx.db
      .query("estate_amenity_bookings")
      .withIndex("by_amenity", (q) => q.eq("amenityId", args.amenityId))
      .filter((q) =>
        q.and(
          q.eq(q.field("bookingDate"), args.bookingDate),
          q.or(
            q.eq(q.field("status"), "approved"),
            q.eq(q.field("status"), "pending"),
          ),
          q.lt(q.field("slotStart"), args.slotEnd),
          q.gt(q.field("slotEnd"), args.slotStart),
        ),
      )
      .collect();

    const maxConcurrent = amenity.maxConcurrentBookings ?? 1;
    if (existing.length >= maxConcurrent) {
      throw new Error("This slot is fully booked. Please pick another time.");
    }

    const now = Date.now();
    const bookingId = await ctx.db.insert("estate_amenity_bookings", {
      firmId,
      amenityId: args.amenityId,
      residentUserId: auth.userId,
      residentName: auth.user?.name || "Resident",
      // COMMAND CENTRE PHASE 2 (audit §7.2 C): estate slicing starts with the
      // AMENITY's own binding — an estate-scoped amenity stamps its estate on
      // the booking; a firm-wide amenity stays undefined (legacy semantics).
      propertyId: (amenity as any).propertyId ?? undefined,
      unitId: undefined,
      bookingDate: args.bookingDate,
      slotStart: args.slotStart,
      slotEnd: args.slotEnd,
      status: amenity.requiresApproval ? "pending" : "approved",
      residentNotes: args.residentNotes,
      createdAt: now,
      updatedAt: now,
    });

    // Log activity (non-blocking)
    try {
      await ctx.runMutation(internal.myFunctions.logActivity, {
        firmId,
        userId: auth.userId,
        userName: auth.user?.name || undefined,
        action: `Booked ${amenity.name} for ${args.bookingDate}`,
        targetType: "amenity_booking",
        targetId: String(bookingId),
        targetName: amenity.name,
      });
    } catch {}

    return bookingId;
  },
});

export const reviewBooking = mutation({
  args: {
    bookingId: v.id("estate_amenity_bookings"),
    sessionToken: v.optional(v.string()),
    status: v.union(v.literal("approved"), v.literal("rejected")),
    adminNotes: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const booking = await ctx.db.get(args.bookingId);
    if (!booking) throw new Error("Booking not found");
    if (booking.firmId !== auth.firmId) throw new Error("Not authorized");

    await ctx.db.patch(args.bookingId, {
      status: args.status,
      adminNotes: args.adminNotes,
      reviewedBy: auth.userId,
      reviewedAt: Date.now(),
      updatedAt: Date.now(),
    });

    // TODO: Send push notification to resident when push infra is wired.
    // For now, the resident sees status changes on next portal visit.
  },
});

export const cancelBooking = mutation({
  args: {
    bookingId: v.id("estate_amenity_bookings"),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    const booking = await ctx.db.get(args.bookingId);
    if (!booking) throw new Error("Booking not found");
    // ── ROUND A (C5): the firm check previously only gated the ACCESS
    //    TIER, and the fallback `requireAdmin` check verified the caller's
    //    OWN role without ever comparing the booking's firm — so an Admin
    //    of Firm A could cancel Firm B's bookings. Now the booking's firm
    //    is bound to the caller's firm FIRST, unconditionally.
    assertSameFirm(auth.user, booking.firmId);
    await requireEstateCommunityAccess(ctx, booking.firmId);
    // Resident can cancel their own; admin can cancel any in their firm
    if (booking.residentUserId !== auth.userId && auth.user?.role !== "Admin" && auth.user?.role !== "Founder") {
      throw new Error("Not authorized to cancel this booking");
    }
    await ctx.db.patch(args.bookingId, { status: "cancelled", updatedAt: Date.now() });
  },
});

// ════════════════════════════════════════════════════════════════════════
// ESTATE BULLETIN (admin CRUD, resident read)
// ════════════════════════════════════════════════════════════════════════

export const createBulletin = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    title: v.string(),
    body: v.string(),
    category: v.optional(v.string()),
    eventDate: v.optional(v.number()),
    eventLocation: v.optional(v.string()),
    eventEndDate: v.optional(v.number()),
    propertyIds: v.optional(v.array(v.string())),
    isPinned: v.optional(v.boolean()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const firmId = auth.firmId || args.firmId;
    const now = Date.now();
    return await ctx.db.insert("estate_bulletins", {
      firmId,
      authorId: auth.userId,
      authorName: auth.user?.name || undefined,
      title: args.title,
      body: args.body,
      category: args.category || "announcement",
      eventDate: args.eventDate,
      eventLocation: args.eventLocation,
      eventEndDate: args.eventEndDate,
      propertyIds: args.propertyIds,
      isPinned: args.isPinned ?? false,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateBulletin = mutation({
  args: {
    bulletinId: v.id("estate_bulletins"),
    sessionToken: v.optional(v.string()),
    title: v.optional(v.string()),
    body: v.optional(v.string()),
    category: v.optional(v.string()),
    eventDate: v.optional(v.number()),
    eventLocation: v.optional(v.string()),
    eventEndDate: v.optional(v.number()),
    propertyIds: v.optional(v.array(v.string())),
    isPinned: v.optional(v.boolean()),
    status: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const bulletin = await ctx.db.get(args.bulletinId);
    if (!bulletin) throw new Error("Bulletin not found");
    if (bulletin.firmId !== auth.firmId) throw new Error("Not authorized");
    const { bulletinId, userEmail, sessionToken: _st, ...updates } = args;
    const cleanUpdates: Record<string, any> = { updatedAt: Date.now() };
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined) cleanUpdates[k] = v;
    }
    await ctx.db.patch(args.bulletinId, cleanUpdates);
  },
});

export const archiveBulletin = mutation({
  args: { sessionToken: v.optional(v.string()), bulletinId: v.id("estate_bulletins"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const bulletin = await ctx.db.get(args.bulletinId);
    if (!bulletin) throw new Error("Bulletin not found");
    if (bulletin.firmId !== auth.firmId) throw new Error("Not authorized");
    await ctx.db.patch(args.bulletinId, { status: "archived", updatedAt: Date.now() });
  },
});

// ════════════════════════════════════════════════════════════════════════
// SERVICE PROVIDERS (admin CRUD, resident read)
// ════════════════════════════════════════════════════════════════════════

export const createServiceProvider = mutation({
  args: {
    firmId: v.string(),
    sessionToken: v.optional(v.string()),
    name: v.string(),
    category: v.string(),
    specialty: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    address: v.optional(v.string()),
    serviceArea: v.optional(v.string()),
    rating: v.optional(v.number()),
    isVerified: v.boolean(),
    notes: v.optional(v.string()),
    isActive: v.boolean(),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const firmId = auth.firmId || args.firmId;
    const now = Date.now();
    return await ctx.db.insert("estate_service_providers", {
      firmId,
      name: args.name,
      category: args.category,
      specialty: args.specialty,
      phone: args.phone,
      email: args.email,
      whatsapp: args.whatsapp,
      address: args.address,
      serviceArea: args.serviceArea,
      rating: args.rating,
      isVerified: args.isVerified,
      notes: args.notes,
      isActive: args.isActive,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateServiceProvider = mutation({
  args: {
    providerId: v.id("estate_service_providers"),
    sessionToken: v.optional(v.string()),
    name: v.optional(v.string()),
    category: v.optional(v.string()),
    specialty: v.optional(v.string()),
    phone: v.optional(v.string()),
    email: v.optional(v.string()),
    whatsapp: v.optional(v.string()),
    address: v.optional(v.string()),
    serviceArea: v.optional(v.string()),
    rating: v.optional(v.number()),
    isVerified: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    isActive: v.optional(v.boolean()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const provider = await ctx.db.get(args.providerId);
    if (!provider) throw new Error("Service provider not found");
    if (provider.firmId !== auth.firmId) throw new Error("Not authorized");
    const { providerId, userEmail, sessionToken: _st, ...updates } = args;
    const cleanUpdates: Record<string, any> = { updatedAt: Date.now() };
    for (const [k, v] of Object.entries(updates)) {
      if (v !== undefined) cleanUpdates[k] = v;
    }
    await ctx.db.patch(args.providerId, cleanUpdates);
  },
});

export const deleteServiceProvider = mutation({
  args: { sessionToken: v.optional(v.string()), providerId: v.id("estate_service_providers"), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const provider = await ctx.db.get(args.providerId);
    if (!provider) throw new Error("Service provider not found");
    if (provider.firmId !== auth.firmId) throw new Error("Not authorized");
    // Soft-delete (preserve historical references)
    await ctx.db.patch(args.providerId, { isActive: false, updatedAt: Date.now() });
  },
});

// ════════════════════════════════════════════════════════════════════════
// QUERIES (resident-facing + admin-facing)
// ════════════════════════════════════════════════════════════════════════

// Get all amenities for a firm (resident view — only active)
export const getAmenities = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), includeInactive: v.optional(v.boolean()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ── ROUND A (C5): cross-firm IDOR fix — the caller-supplied firmId was
    //    previously passed straight to the query: an authenticated user of
    //    Firm A could read Firm B's amenities/bookings/bulletins/providers.
    //    Now every read is bound to the CALLER's own firm.
    assertSameFirm(auth.user, args.firmId);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    let q = ctx.db
      .query("estate_amenities")
      .withIndex("by_firm", (q) => q.eq("firmId", auth.firmId));
    const all = await q.collect();
    return args.includeInactive ? all : all.filter((a) => a.isActive);
  },
});

// Get bookings for a resident
/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * getBookingsForResident + getServiceProvider removed (this record covers both): dead twins of the R79-wired estate surface — residents list their bookings via getMyBookings, the console lists via getBookingsForFirm, and the provider directory reads via getServiceProviders. Both were properly gated (requireFirmUser/assertSameFirm/requireEstateCommunityAccess) but unreachable.
 */

// Get all bookings for a firm (admin view — for approval queue)
export const getBookingsForFirm = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), status: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireEstateAdmin(ctx, args.userEmail, args.sessionToken);
    // ── ROUND A (C5): firm binding — an Admin of Firm A could previously
    //    list Firm B's entire booking queue by passing their firmId.
    assertSameFirm(auth.user, args.firmId);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    let q = ctx.db
      .query("estate_amenity_bookings")
      .withIndex("by_firm", (q) => q.eq("firmId", auth.firmId));
    const all = await q.collect();
    return args.status ? all.filter((b) => b.status === args.status) : all;
  },
});

// Get active bulletins for a firm (resident view)
export const getBulletins = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), propertyId: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ── ROUND A (C5): firm binding (was cross-firm readable).
    assertSameFirm(auth.user, args.firmId);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    const all = await ctx.db
      .query("estate_bulletins")
      .withIndex("by_firm_status", (q) => q.eq("firmId", auth.firmId).eq("status", "active"))
      .collect();
    // Filter by property scope — show estate-wide + scoped to this property
    if (!args.propertyId) return all;
    return all.filter((b) => {
      if (!b.propertyIds || b.propertyIds.length === 0) return true; // estate-wide
      return b.propertyIds.includes(args.propertyId as any);
    });
  },
});

// Get active service providers for a firm (resident view)
export const getServiceProviders = query({
  args: { sessionToken: v.optional(v.string()), firmId: v.string(), category: v.optional(v.string()), userEmail: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const auth = await requireFirmUser(ctx, args.userEmail, args.sessionToken);
    // ── ROUND A (C5): firm binding — the vendor directory (phone/email/
    //    WhatsApp PII) was previously readable cross-firm.
    assertSameFirm(auth.user, args.firmId);
    await requireEstateCommunityAccess(ctx, auth.firmId);
    let q = ctx.db
      .query("estate_service_providers")
      .withIndex("by_firm_active", (q) => q.eq("firmId", auth.firmId).eq("isActive", true));
    const all = await q.collect();
    if (args.category) {
      return all.filter((p) => p.category === args.category);
    }
    return all;
  },
});

// Get a single service provider (resident view — strips internal notes)

// ════════════════════════════════════════════════════════════════════════
// ROUND D (Wave 2, D3) — RESIDENT PORTAL SURFACE
// Tenant/Client self-service endpoints. Every one: requirePortalCaller
// (session-verified, portal roles only), firm-scoped to the CALLER's own
// firm, access-gated. Mirrors the portals.ts portal-layer conventions.
// ════════════════════════════════════════════════════════════════════════

// Active amenities for the resident's own firm.
export const getAmenitiesForResident = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    await requireEstateCommunityAccess(ctx, firmId);
    const all = await ctx.db
      .query("estate_amenities")
      .withIndex("by_firm", (q) => q.eq("firmId", firmId))
      .collect();
    return (all as any[]).filter((a) => a.isActive);
  },
});

// Active bulletins for the resident's own firm (optionally property-scoped).
export const getBulletinsForResident = query({
  args: { sessionToken: v.optional(v.string()), propertyId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    await requireEstateCommunityAccess(ctx, firmId);
    const all = await ctx.db
      .query("estate_bulletins")
      .withIndex("by_firm_status", (q) => q.eq("firmId", firmId).eq("status", "active"))
      .collect();
    const rows = all as any[];
    if (!args.propertyId) return rows;
    return rows.filter((b) => {
      if (!b.propertyIds || b.propertyIds.length === 0) return true; // estate-wide
      return b.propertyIds.includes(args.propertyId as any);
    });
  },
});

// Active service providers for the resident's own firm (PII is firm-scoped).
export const getServiceProvidersForResident = query({
  args: { sessionToken: v.optional(v.string()), category: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    await requireEstateCommunityAccess(ctx, firmId);
    const all = await ctx.db
      .query("estate_service_providers")
      .withIndex("by_firm_active", (q) => q.eq("firmId", firmId).eq("isActive", true))
      .collect();
    const rows = all as any[];
    if (args.category) return rows.filter((p) => p.category === args.category);
    return rows;
  },
});

// Resident books an amenity. Same slot-conflict and requiresApproval
// semantics as the staff createBooking, but portal-authenticated and bound
// to the caller's own firm + identity (no caller-supplied names).
export const createBookingAsResident = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    amenityId: v.id("estate_amenities"),
    bookingDate: v.string(),
    slotStart: v.number(),
    slotEnd: v.number(),
    residentNotes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    await requireEstateCommunityAccess(ctx, firmId);

    const amenity: any = await ctx.db.get(args.amenityId);
    if (!amenity || !amenity.isActive) throw new Error("Amenity not available");
    if (amenity.firmId !== firmId) throw new Error("Not authorized");

    // Slot conflicts (approved + pending both count, same as staff path).
    const existing = await ctx.db
      .query("estate_amenity_bookings")
      .withIndex("by_amenity", (q) => q.eq("amenityId", args.amenityId))
      .filter((q: any) =>
        q.and(
          q.eq(q.field("bookingDate"), args.bookingDate),
          q.or(
            q.eq(q.field("status"), "approved"),
            q.eq(q.field("status"), "pending"),
          ),
          q.lt(q.field("slotStart"), args.slotEnd),
          q.gt(q.field("slotEnd"), args.slotStart),
        ),
      )
      .collect();
    const maxConcurrent = amenity.maxConcurrentBookings ?? 1;
    if ((existing as any[]).length >= maxConcurrent) {
      throw new Error("This slot is fully booked. Please pick another time.");
    }

    const now = Date.now();
    const bookingId = await ctx.db.insert("estate_amenity_bookings", {
      firmId,
      amenityId: args.amenityId,
      residentUserId: user._id,
      residentName: (user as any).name || "Resident",
      // COMMAND CENTRE PHASE 2 (audit §7.2 C): same estate stamp as the staff
      // path — the amenity's binding, never a caller-supplied value.
      propertyId: (amenity as any).propertyId ?? undefined,
      unitId: undefined,
      bookingDate: args.bookingDate,
      slotStart: args.slotStart,
      slotEnd: args.slotEnd,
      status: amenity.requiresApproval ? "pending" : "approved",
      residentNotes: args.residentNotes,
      createdAt: now,
      updatedAt: now,
    });

    // Activity log (non-blocking, same as the staff path).
    try {
      await ctx.runMutation(internal.myFunctions.logActivity, {
        firmId,
        userId: user._id,
        userName: (user as any).name || undefined,
        action: `Booked ${amenity.name} for ${args.bookingDate}`,
        targetType: "amenity_booking",
        targetId: String(bookingId),
        targetName: amenity.name,
      });
    } catch {}

    return bookingId;
  },
});

// The resident's own bookings, enriched with the amenity name so the portal
// list renders without a second lookup. OWN bookings only — the caller's
// session IS the filter.
export const getMyBookings = query({
  args: { sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    await requireEstateCommunityAccess(ctx, firmId);
    const all = await ctx.db
      .query("estate_amenity_bookings")
      .withIndex("by_resident", (q) => q.eq("residentUserId", user._id))
      .collect();
    // Firm-bound (the by_resident index is firm-agnostic).
    const mine = (all as any[]).filter((b) => b.firmId === firmId);
    // Resolve amenity names once per DISTINCT amenity (bounded by the
    // resident's own booking count — a single resident cannot blow this up).
    const amenityNames = new Map<string, string>();
    for (const b of mine) {
      const key = String(b.amenityId);
      if (!amenityNames.has(key)) {
        try {
          const amenity: any = await ctx.db.get(b.amenityId);
          amenityNames.set(key, amenity?.name || '');
        } catch {
          amenityNames.set(key, '');
        }
      }
    }
    return mine
      .map((b) => ({ ...b, amenityName: amenityNames.get(String(b.amenityId)) || null }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  },
});

// Resident cancels their OWN booking (pending or approved). Ownership is
// enforced against the session identity — not a caller-supplied id.
export const cancelMyBooking = mutation({
  args: {
    sessionToken: v.optional(v.string()),
    bookingId: v.id("estate_amenity_bookings"),
  },
  handler: async (ctx, args) => {
    const user = await requirePortalCaller(ctx, { sessionToken: args.sessionToken });
    const firmId = (user as any).firmId as string;
    const booking: any = await ctx.db.get(args.bookingId);
    if (!booking) throw new Error("Booking not found");
    if (booking.firmId !== firmId) throw new Error("Not authorized");
    if (booking.residentUserId !== user._id) {
      throw new Error("You can only cancel your own bookings.");
    }
    if (booking.status === "cancelled" || booking.status === "rejected") {
      return { success: true, noOp: true };
    }
    await ctx.db.patch(args.bookingId, { status: "cancelled", updatedAt: Date.now() });
    return { success: true };
  },
});
