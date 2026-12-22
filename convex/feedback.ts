
import { mutation, query, internalAction, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { logError } from "./observability";
import { api, internal } from "./_generated/api";
import { resolveCaller, requireFounderCaller } from "./callerAuth";

/**
 * mutation: submitFeedback
 * Called from the app or triggered reactively.
 *
 * AUTO-REPLY: after storing the feedback, creates a context-aware
 * auto-reply notification for the user based on the feedback type.
 * Also creates a notification for the founder (bell badge in admin app).
 */
export const submitFeedback = mutation({
  args: {
    firmId: v.string(),
    userId: v.string(),
    userName: v.string(),
    userEmail: v.string(),
    type: v.optional(v.string()),
    title: v.optional(v.string()),
    message: v.string(),
    rating: v.optional(v.number()),
    // ─── IDEMPOTENCY KEY ───────────────────────────────────────────────
    // Prevents duplicate feedback threads when the client double-clicks the
    // Submit button or retries after a network blip. If a feedback with the
    // same idempotencyKey already exists for this user, return its id without
    // inserting a new doc. Generate on the client with uuidv4() per submit
    // attempt (not per typing session).
    idempotencyKey: v.optional(v.string()),
    // ─── V1-B: authenticated attribution ───────────────────────────
    // When a session is presented, the identity fields above are
    // caller-supplied HINTS that the server OVERRIDES with the
    // session-derived identity — no one can file feedback as someone
    // else. Unauthenticated submissions are rejected from THIS endpoint
    // (every product caller is signed in); the separate public support
    // path is submitDataRestoreRequest (contact email only, claims no
    // userId).
    sessionToken: v.optional(v.string()),
    userEmail_session: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // ─── V1-B: derive attribution from the verified session ──────
    // resolveCaller (any authenticated role): feedback/support is a
    // user-facing feature — staff AND portal users may file tickets;
    // what is no longer possible is filing one as SOMEONE ELSE.
    const caller = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail_session,
    });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "");
    const submitUserId = String(caller._id);
    const submitUserName = String((caller as any).name || callerEmail || "User");
    const submitUserEmail = callerEmail;
    const submitFirmId = String((caller as any).firmId || args.firmId || "none");

    // ─── DEDUP CHECK ──────────────────────────────────────────────────
    // Scan recent feedback from this user for a matching idempotencyKey.
    // We scan by user (not index) because the schema doesn't have a composite
    // index on (userId, idempotencyKey) and adding one would require a migration.
    // 500 rows is enough to catch double-submit retries within ~minutes.
    if (args.idempotencyKey) {
      const recent = await ctx.db
        .query("user_feedback")
        .order("desc")
        .take(500);
      const existing = recent.find((f: any) =>
        f.userId === submitUserId && f.idempotencyKey === args.idempotencyKey
      );
      if (existing) {
        return existing._id;
      }
    }

    const feedbackId = await ctx.db.insert("user_feedback", {
      firmId: submitFirmId,
      userId: submitUserId,
      userName: submitUserName,
      userEmail: submitUserEmail,
      type: args.type,
      title: args.title,
      message: args.message,
      rating: args.rating,
      idempotencyKey: args.idempotencyKey,
      status: "New",
      source: "feedback",
      timestamp: Date.now(),
    } as any);

    // ─── Context-aware auto-reply ───────────────────────────────────
    // Different feedback types get different acknowledgment messages
    // so the user knows their report went to the right team.
    const feedbackType = (args.type || 'General Feedback').toLowerCase();
    let autoReplyMessage: string;
    if (feedbackType.includes('bug') || feedbackType.includes('maintenance') || feedbackType.includes('technical')) {
      autoReplyMessage = `We have logged your technical report. Our team is investigating the issue and will update you on the progress.`;
    } else if (feedbackType.includes('feature') || feedbackType.includes('suggestion')) {
      autoReplyMessage = `Thanks for sharing your idea! We've passed this directly to our product development team.`;
    } else if (feedbackType.includes('billing') || feedbackType.includes('account')) {
      autoReplyMessage = `Thank you for reaching out about your account. Our billing team will review your request and respond shortly.`;
    } else if (feedbackType.includes('support') || feedbackType.includes('data restoration')) {
      autoReplyMessage = `Your support request has been received. Our team will investigate and get back to you as soon as possible.`;
    } else {
      autoReplyMessage = `Thank you for your feedback! Our team has received your submission and will review it shortly.`;
    }

    // Store the auto-reply as the first reply on the feedback doc
    // so it appears in the conversation thread when the user opens it.
    await ctx.db.patch(feedbackId, {
      status: "Replied",
      adminReply: autoReplyMessage,
      replies: [{
        adminId: "system_auto_reply",
        message: autoReplyMessage,
        timestamp: Date.now(),
      }],
    } as any);

    // Notify the user with a clickable notification that opens the thread
    await ctx.db.insert("notifications", {
      firmId: submitFirmId,
      userId: submitUserId,
      title: "PracticePro Team",
      message: autoReplyMessage,
      type: "feedback_auto_reply",
      link: {
        view: 'messaging',
        id: null,
        context: {
          systemInbox: true,
          feedbackId: feedbackId.toString(),
          initialTab: 'inbox',
          selectedInboxId: 'system-inbox',
        },
      },
      timestamp: Date.now(),
      isRead: false,
    } as any);

    // ─── Notify the FOUNDERS: new support thread / issue submitted ────
    // (2026-09-14, round 2) Founder's explicit requirement: "keep a closer
    // eye on ... any issues that users may have". Previously the thread sat
    // unseen until the founder happened to open the Feedback Inbox. Write
    // the in-app row AND dispatch a real FCM push (categorized: bugs/
    // maintenance/technical issues land on the TASKS channel; everything
    // else on MESSAGES — matching how the founder triages them).
    try {
      const founders = await ctx.db
        .query("users")
        .filter((q: any) => q.eq(q.field("role"), "Founder"))
        .collect();
      const issueLike = /bug|maintenance|technical/.test(feedbackType);
      const notifType = issueLike ? "feedback_issue" : "feedback_new";
      const senderLabel = submitUserName || submitUserEmail || "A user";
      const preview = args.message.length > 90
        ? `${args.message.slice(0, 89).trimEnd()}…`
        : args.message;
      for (const founder of founders) {
        await ctx.db.insert("notifications", {
          firmId: 'system',
          userId: String(founder._id),
          title: issueLike ? "New Issue Reported" : "New Support Message",
          message: `${senderLabel}: "${preview}"`,
          type: notifType,
          link: {
            view: 'feedback',
            id: feedbackId.toString(),
            context: { feedbackId: feedbackId.toString() },
          },
          timestamp: Date.now(),
          isRead: false,
        } as any);
      }
      if (founders.length > 0) {
        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: founders.map((f: any) => String(f._id)),
          title: issueLike ? `${senderLabel} reported an issue` : `${senderLabel} · Support`,
          body: preview,
          data: {
            type: notifType,
            view: "feedback",
            feedbackId: feedbackId.toString(),
            senderName: senderLabel,
          },
          channelId: issueLike ? "practicepro-tasks" : "practicepro-messages",
          tag: `feedback:${feedbackId.toString()}`,
        });
      }
    } catch (e: any) {
      await logError(ctx, {
        scope: "messaging", name: "feedback:submit:founderNotification",
        error: e, severity: "warning",
      });
    }

    return feedbackId;
  },
});

/**
 * query: getFeedbackList
 * Used by the Founder BI/Metrics app to show an inbox of messages.
 * Now supports category filtering via the `category` arg.
 */
export const getFeedbackList = query({
  args: {
    status: v.optional(v.string()),
    category: v.optional(v.string()),
    // ─── V1-B (SEC-9): the founder inbox is founder-only ────────
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // V1-B (SEC-9): every support thread in the platform (senders,
    // emails, message bodies) is Founder-App data. Previously ANY
    // caller — including fully anonymous ones — could read the inbox.
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    try {
      let results;
      if (args.status) {
        results = await ctx.db
          .query("user_feedback")
          .withIndex("by_status", (s) => s.eq("status", args.status as any))
          .order("desc")
          .take(500);
      } else {
        results = await ctx.db.query("user_feedback").order("desc").take(500);
      }
      // ─── STRICT ISOLATION (v2) — Inverted Allowlist ───────────────────
      // The previous blocklist filter was BROKEN against leaked ALOA rows:
      // the old saveAloaMessage echo inserted rows with source=undefined,
      // type=undefined, title=undefined — which passed through the blocklist
      // because none of the excluded strings matched undefined.
      //
      // FIX: Use an allowlist. Only rows that look like legitimate feedback
      // are returned. A row is legitimate if:
      //   1. source === "feedback" (explicitly tagged), OR
      //   2. source === undefined BUT title AND type are set (legacy real
      //      feedback from before the source field existed), OR
      //   3. source is a known-good value ("feedback_form", etc.)
      //
      // A row is REJECTED if:
      //   - source is any non-feedback value (aloa_echo, search_log, etc.)
      //   - source is undefined AND title is undefined AND type is undefined
      //     (this is the fingerprint of a leaked ALOA echo)
      //   - message is empty
      const ALLOWED_SOURCES = ["feedback", "feedback_form", "data_restore"];
      let filtered = results.filter((item: any) => {
        // Empty message → reject
        if (!item.message || item.message.trim().length === 0) return false;
        // ─── SOFT-DELETE FILTER ─────────────────────────────────────────
        // Hide threads the user (or admin) has deleted. Founder can still see
        // these via getFeedbackListIncludingDeleted (audit-only query).
        if (item.deletedAt) return false;
        // Explicitly tagged non-feedback → reject
        if (item.source && !ALLOWED_SOURCES.includes(item.source)) return false;
        // Leaked ALOA echo fingerprint: no source, no title, no type → reject
        if (!item.source && !item.title && !item.type) return false;
        // Rows whose source contains 'aloa' or 'search' → reject (defense)
        if (item.source && (item.source.toLowerCase().includes('aloa') || item.source.toLowerCase().includes('search'))) return false;
        if (item.type && (item.type.toLowerCase().includes('aloa') || item.type.toLowerCase().includes('search log'))) return false;
        return true;
      });

      // Category filtering — maps feedback type to a category bucket
      if (args.category && args.category !== 'all') {
        filtered = filtered.filter((item: any) => {
          const t = (item.type || 'General Feedback').toLowerCase();
          switch (args.category) {
            case 'product_feedback':
              return t.includes('feature') || t.includes('suggestion') || t.includes('general');
            case 'technical':
              return t.includes('bug') || t.includes('maintenance') || t.includes('technical');
            case 'billing':
              return t.includes('billing') || t.includes('account') || t.includes('data restoration');
            case 'general':
              return t.includes('support') || t.includes('general');
            default:
              return true;
          }
        });
      }

      return filtered;
    } catch (error: any) {
      await logError(ctx, {
        scope: "messaging", name: "feedback:getFeedbackList",
        error,
      });
      // Return empty array on any error — never throw to the client
      return [];
    }
  },
});

/**
 * query: getMyFeedbackReplies
 * Used by individual users to see admin replies to their own feedback posts.
 */
export const getMyFeedbackReplies = query({
  args: {
    userId: v.string(),
    // ─── V1-B (SEC-9): session-derived ownership ─────────────
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // V1-B (SEC-9): a caller-supplied userId previously listed ANY
    // user's feedback threads (the SEC-10 notifications pattern).
    const caller: any = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const callerIds = new Set(
      [String(caller._id), String((caller as any).id || "")].filter(Boolean)
    );
    if (!callerIds.has(String(args.userId))) {
      console.error(`[SECURITY] getMyFeedbackReplies: userId does not match the session caller — rejected`);
      return [];
    }
    const all = await ctx.db
      .query("user_feedback")
      .filter((q) => q.eq(q.field("userId"), args.userId))
      .order("desc")
      .take(100);
    // Same inverted allowlist as getFeedbackList — blocks leaked ALOA
    // echoes (which have source=undefined, title=undefined, type=undefined)
    const ALLOWED_SOURCES = ["feedback", "feedback_form", "data_restore"];
    return all.filter((item: any) => {
      if (!item.message || item.message.trim().length === 0) return false;
      // Hide soft-deleted threads from the user's own inbox
      if (item.deletedAt) return false;
      if (item.source && !ALLOWED_SOURCES.includes(item.source)) return false;
      if (!item.source && !item.title && !item.type) return false;
      if (item.source && (item.source.toLowerCase().includes('aloa') || item.source.toLowerCase().includes('search'))) return false;
      return true;
    });
  },
});

/**
 * mutation: deleteFeedbackThread
 * Soft-deletes a user_feedback thread. Called by:
 *   - The user (deletes their own support thread from their inbox)
 *   - The founder/admin (deletes any user's thread from the admin inbox)
 *
 * Soft-delete preserves the audit trail — the row remains in the database
 * with deletedAt + deletedBy set, but is filtered out of all inbox queries.
 * The founder can query getFeedbackListIncludingDeleted for compliance review.
 *
 * AUTH:
 *   - User can only delete their OWN threads (verified by userEmail match).
 *   - Platform founder (the owner's real operational inbox) can delete any
 *     thread.
 */
export const deleteFeedbackThread = mutation({
  args: {
    feedbackId: v.id("user_feedback"),
    deletedBy: v.string(),  // user email OR 'admin'
    userEmail: v.optional(v.string()),  // for user-side auth
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const feedback = await ctx.db.get(args.feedbackId);
    if (!feedback) throw new Error("Feedback thread not found");

    // AUTH CHECK (R16 strict) — resolve the caller from the verified bearer
    // session. The previous check trusted caller-supplied emails (spoofable
    // — anyone could delete any thread by passing its owner's email).
    // 2026-12-23: the two founder@/admin@practicepro.ng entries were REMOVED
    // — that domain is REJECTED (non-existent, NXDOMAIN) and an allowlist
    // entry keyed to an unregistered domain is a latent identity-takeover
    // vector (a third party could register it and mint a founder identity).
    // The owner's real operational inbox is the founder identity.
    const FOUNDER_EMAILS = ['practiceprosystems@gmail.com'];
    let callerEmailLower: string | undefined;
    let isFounder = false;
    if (args.sessionToken) {
      const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken });
      callerEmailLower = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
      isFounder = FOUNDER_EMAILS.includes(callerEmailLower);
    } else {
      // R16b Phase B: the legacy email-only branch was deleted — no session
      // token means no identity, full stop.
      throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
    }
    if (!isFounder) {
      // Regular user — must own the thread (case-insensitive comparison)
      const feedbackEmailLower = feedback.userEmail?.toLowerCase().trim();
      if (callerEmailLower && feedbackEmailLower && feedbackEmailLower !== callerEmailLower) {
        throw new Error("Not authorized to delete this thread");
      }
      if (!callerEmailLower && args.deletedBy !== 'admin') {
        throw new Error("Authentication required to delete thread");
      }
    }

    // Already deleted? Return idempotent success
    if (feedback.deletedAt) {
      return { success: true, alreadyDeleted: true };
    }

    await ctx.db.patch(args.feedbackId, {
      deletedAt: Date.now(),
      deletedBy: args.deletedBy,
      status: 'Deleted',
    } as any);

    return { success: true };
  },
});

/**
 * ROUND D (D8) — DELETION RECORD (Wave 3b, R81, 2026-11-10).
 *
 * restoreFeedbackThread removed: founder-gated orphan (R16b-fixed) with zero product callers.
 */

/**
 * mutation: deleteFeedbackMessage — ROUND 37 (owner spec 2026-11-30)
 * Lets a user delete ONE of their own messages inside their PracticePro Team /
 * Support Channel thread: the ROOT feedback message (no replyTimestamp) or a
 * specific user reply (identified by its epoch-ms timestamp — stable across
 * the client's auto-reply filtering, unlike array indices).
 *
 * Soft-delete only, mirroring deleteFeedbackThread's compliance posture: the
 * row keeps an audit trail (isDeleted/deletedAt/deletedBy on replies;
 * userMessageDeletedAt/userMessageDeletedBy on the root) and the client hides
 * the reply / renders "You deleted this message." for the root.
 *
 * AUTH (same shape as deleteFeedbackThread): the session caller must own the
 * thread (userEmail match); founders may moderate any thread. Regular users
 * can only delete their OWN messages — founder replies are not theirs to
 * delete, and the root of a thread is the user's own first post, so it is
 * deletable by its owner.
 */
export const deleteFeedbackMessage = mutation({
  args: {
    feedbackId: v.id("user_feedback"),
    /** The reply's epoch-ms timestamp. Omitted → the root user message. */
    replyTimestamp: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const feedback = await ctx.db.get(args.feedbackId);
    if (!feedback) throw new Error("Feedback thread not found");

    // AUTH CHECK (R16 strict) — resolve the caller from the verified bearer
    // session; owner-only (founders may moderate). Same list as
    // deleteFeedbackThread (practicepro.ng entries removed 2026-12-23 —
    // rejected non-existent domain).
    const FOUNDER_EMAILS = ['practiceprosystems@gmail.com'];
    let callerEmailLower: string | undefined;
    let isFounder = false;
    if (args.sessionToken) {
      const caller = await resolveCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
      callerEmailLower = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase().trim();
      isFounder = FOUNDER_EMAILS.includes(callerEmailLower);
    } else {
      throw new Error("Unauthenticated: a verified session is required. Please sign in again.");
    }
    if (!isFounder) {
      const feedbackEmailLower = feedback.userEmail?.toLowerCase().trim();
      if (callerEmailLower && feedbackEmailLower && feedbackEmailLower !== callerEmailLower) {
        throw new Error("Not authorized to delete messages in this thread");
      }
    }

    // ROOT message — the user's original post.
    if (args.replyTimestamp === undefined) {
      if ((feedback as any).userMessageDeletedAt) {
        return { success: true, alreadyDeleted: true };
      }
      await ctx.db.patch(args.feedbackId, {
        userMessageDeletedAt: Date.now(),
        userMessageDeletedBy: callerEmailLower || "user",
      } as any);
      return { success: true };
    }

    // REPLY — match by timestamp; the user may only delete their own replies
    // (founders may moderate any). Idempotent on already-deleted targets.
    const replies = (feedback as any).replies || [];
    const index = replies.findIndex(
      (r: any) => Number(r?.timestamp) === Number(args.replyTimestamp),
    );
    if (index < 0) throw new Error("Message not found in this thread");
    const reply = replies[index];
    if (!isFounder && !reply?.isUserReply) {
      throw new Error("You can only delete your own messages");
    }
    if (reply?.isDeleted) return { success: true, alreadyDeleted: true };
    replies[index] = {
      ...reply,
      isDeleted: true,
      deletedAt: Date.now(),
      deletedBy: callerEmailLower || "user",
    };
    await ctx.db.patch(args.feedbackId, { replies } as any);
    return { success: true };
  },
});

/**
 * mutation: submitDataRestoreRequest
 * Called when an existing beta user cannot find their workspace after the migration.
 */
export const submitDataRestoreRequest = mutation({
  args: {
    email: v.string(),
    previousFirmName: v.optional(v.string()),
    newAccountEmail: v.optional(v.string()),
    notes: v.optional(v.string()),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    const lines = [
      `User Email (Old Account): ${args.email}`,
      args.previousFirmName ? `Previous Firm Name: ${args.previousFirmName}` : null,
      args.newAccountEmail && args.newAccountEmail !== args.email
        ? `Restore To (New Account): ${args.newAccountEmail}`
        : null,
      args.notes ? `Additional Notes: ${args.notes}` : null,
      `Request Source: ${args.source}`,
      `Submitted At: ${new Date().toISOString()}`,
    ].filter(Boolean).join("\n");

    return await ctx.db.insert("user_feedback", {
      firmId: "migration",
      userId: args.email,
      userName: args.email,
      userEmail: args.email,
      type: "Data Restoration Request",
      title: `[BETA MIGRATION] Restore data for: ${args.email}`,
      message: lines,
      status: "New",
      timestamp: Date.now(),
    } as any);
  },
});

/**
 * mutation: adminReplyToFeedback
 * Allows the founder/admin to send a reply back to the user.
 *
 * FIXES:
 * 1. Notification payload now includes feedbackId + selectedInboxId so
 *    clicking the notification opens the specific conversation thread.
 * 2. Sends a Brevo email to the user (via internalAction) so offline
 *    users are notified of the reply.
 */
export const adminReplyToFeedback = mutation({
  args: {
    feedbackId: v.id("user_feedback"),
    adminId: v.string(),
    message: v.string(),
    // ─── V1-B (SEC-9): founder-only reply gate ───────────────
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
    // CHANNEL TYPE — extensible field for future team channels.
    // Defaults to 'SUPPORT'. Supports: SUPPORT, FOUNDER, OPERATIONS,
    // BILLING, CUSTOMER_RELATIONS. Rendered as a badge on the message.
    channelType: v.optional(v.string()),
    // IDEMPOTENCY KEY — prevents duplicate message inserts when the
    // client retries due to network issues. If a reply with the same
    // idempotencyKey already exists on this feedback, the mutation
    // returns early without inserting a duplicate.
    idempotencyKey: v.optional(v.string()),
    // ─── REPLY CHANNEL TOGGLE ───────────────────────────────────────
    // When false (DEFAULT), the reply is delivered IN-APP ONLY — the
    // user sees it in their System Inbox the next time they open the app.
    // No email is sent.
    // When true, the reply is delivered in-app AND via email (Brevo).
    // This matches top-tier SaaS support desk conventions (Intercom,
    // Zendesk) where in-app is the default and email is an explicit
    // "also send via email" toggle.
    sendEmail: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // V1-B (SEC-9): the founder/admin reply path — including the
    // Brevo email dispatch and the FCM push below — was reachable by
    // ANY caller. Founder-only, session-derived; the reply author is
    // the session caller (adminId is a display hint, overridden).
    const caller = await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const replyAuthor = String((caller as any).tokenIdentifier || (caller as any).email || args.adminId || "founder");

    const feedback = await ctx.db.get(args.feedbackId);
    if (!feedback) throw new Error("Feedback not found");

    const replies = (feedback as any).replies || [];

    // DEDUPLICATION — if idempotencyKey is provided, check if a reply
    // with the same key already exists. If so, return early without
    // inserting a duplicate. This prevents double-messages when the
    // client double-clicks or retries.
    if (args.idempotencyKey) {
      const existing = replies.find((r: any) => r.idempotencyKey === args.idempotencyKey);
      if (existing) {
        return { success: true, deduplicated: true };
      }
    }

    replies.push({
      adminId: replyAuthor,
      message: args.message,
      timestamp: Date.now(),
      channelType: args.channelType || 'SUPPORT',
      idempotencyKey: args.idempotencyKey,
    });

    await ctx.db.patch(args.feedbackId, {
      status: "Replied",
      adminReply: args.message,
      replies
    } as any);

    // ─── Notification message logic ───────────────────────────────────
    // FIRST reply (no prior replies): "We've reviewed your feedback and responded!"
    // SUBSEQUENT replies: "New update in your support thread"
    // This prevents the "reviewed your feedback" toast from firing on
    // every single reply, which was annoying users.
    const isFirstReply = replies.length <= 1; // The push above added 1, so <=1 means first
    const notifMessage = isFirstReply
      ? `PracticePro Team: We've reviewed your feedback and responded! Tap to view the conversation.`
      : `New update in your support thread. Tap to view.`;

    // ─── FIX: notification payload now carries the feedbackId ───────
    await ctx.db.insert("notifications", {
      firmId: feedback.firmId,
      userId: feedback.userId,
      title: "PracticePro Team",
      message: notifMessage,
      type: "feedback_reply",
      link: {
        view: 'messaging',
        id: null,
        context: {
          systemInbox: true,
          feedbackId: args.feedbackId.toString(),
          initialTab: 'inbox',
          selectedInboxId: 'system-inbox',
          selectedFeedbackId: args.feedbackId.toString(),
        },
      },
      timestamp: Date.now(),
      isRead: false,
    } as any);

    // ─── REAL FCM PUSH to the user (2026-09-14, round 2) ─────────────
    // Same root cause as userReplyToFeedback above: the user's device was
    // never pushed — the reply only "fell into" their notification shade
    // when they next opened the app (the Header watcher firing a LOCAL
    // notification for the in-app row just created above). Push the REAL
    // reply so it arrives instantly, lock-screen readable, one tray row per
    // thread. Fire-and-forget: a push failure must never fail the reply.
    try {
      const replyCount = replies.filter((r: any) => !(r as any).isUserReply).length;
      const replyPreview = args.message.length > 90
        ? `${args.message.slice(0, 89).trimEnd()}…`
        : args.message;
      await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
        userIds: [String(feedback.userId)],
        title: "PracticePro Support",
        body: replyPreview,
        data: {
          type: "feedback_reply",
          view: "messaging",
          feedbackId: args.feedbackId.toString(),
          initialTab: "inbox",
          selectedInboxId: "system-inbox",
          selectedFeedbackId: args.feedbackId.toString(),
          systemInbox: true,
        },
        channelId: "practicepro-messages",
        tag: `feedback:${args.feedbackId.toString()}`,
        notificationCount: Math.max(1, replyCount),
      });
    } catch (e: any) {
      await logError(ctx, {
        scope: "messaging", name: "feedback:adminReply:pushDispatch",
        error: e, severity: "warning",
        context: { feedbackId: args.feedbackId },
      });
    }

    // ─── Send Brevo email to the user (OPTIONAL) ────────────────────
    // Only sends if sendEmail is explicitly true AND the user has an
    // email on file. Default is in-app only (sendEmail = false/undefined).
    // This matches Intercom/Zendesk conventions: in-app is the default
    // delivery channel; email is an explicit "+ Email" toggle.
    if (args.sendEmail === true && feedback.userEmail) {
      ctx.scheduler.runAfter(0, internal.feedback.sendReplyEmail, {
        userEmail: feedback.userEmail,
        userName: feedback.userName,
        feedbackTitle: feedback.title || 'Your feedback',
        replyMessage: args.message,
      });
    }

    return { success: true };
  },
});

/**
 * internalAction: sendReplyEmail
 * Sends a Brevo transactional email to the user when the founder replies.
 * Fires asynchronously so the admin mutation returns immediately.
 */
export const sendReplyEmail = internalAction({
  args: {
    userEmail: v.string(),
    userName: v.string(),
    feedbackTitle: v.string(),
    replyMessage: v.string(),
  },
  handler: async (ctx, args) => {
    try {
      await ctx.runAction(internal.communications.sendEmailCore, {
        to: args.userEmail,
        subject: `PracticePro Team replied to your feedback`,
        htmlContent: `
          <div style="font-family: Inter, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
            <div style="background: #16A34A; color: white; padding: 16px 24px; border-radius: 8px 8px 0 0;">
              <h2 style="margin: 0; font-size: 18px;">PracticePro Team</h2>
              <p style="margin: 4px 0 0; font-size: 13px; opacity: 0.9;">Re: ${args.feedbackTitle}</p>
            </div>
            <div style="background: #f8fafc; padding: 24px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
              <p style="margin: 0 0 16px; font-size: 14px; color: #334155;">Hi ${args.userName},</p>
              <p style="margin: 0 0 16px; font-size: 14px; color: #334155; line-height: 1.6;">
                The PracticePro team has reviewed your feedback and responded:
              </p>
              <div style="background: white; border-left: 4px solid #16A34A; padding: 16px; margin: 16px 0; border-radius: 4px;">
                <p style="margin: 0; font-size: 14px; color: #1e293b; line-height: 1.6;">${args.replyMessage}</p>
              </div>
              <p style="margin: 16px 0 0; font-size: 13px; color: #64748b;">
                Open the PracticePro app - Messages - System Inbox to view the full conversation and reply.
              </p>
            </div>
          </div>
        ` as any,
      } as any);
      console.log(`[feedback] Reply email sent to ${args.userEmail}`);
    } catch (e: any) {
      await logError(ctx, {
        scope: "messaging", name: "feedback:adminReply:replyEmail",
        error: e,
        context: { userEmail: args.userEmail },
      });
    }
  },
});

/**
 * mutation: updateFeedbackStatus
 * Allows the founder to mark feedback as Resolved or Archived.
 * Previously the filter tabs existed in the UI but no mutation ever
 * set these statuses — so those tabs were always empty.
 */
export const updateFeedbackStatus = mutation({
  args: {
    feedbackId: v.id("user_feedback"),
    status: v.string(), // "New" | "Replied" | "Resolved" | "Archived"
    // ─── V1-B (SEC-9): founder-only status gate ────────────
    sessionToken: v.optional(v.string()),
    userEmail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // V1-B (SEC-9): status changes on ANY user's thread — founder-only,
    // session-derived. Previously a bare public patch on any thread id.
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken, userEmail: args.userEmail });
    const feedback = await ctx.db.get(args.feedbackId);
    if (!feedback) throw new Error("Feedback not found");
    await ctx.db.patch(args.feedbackId, { status: args.status } as any);
    return { success: true };
  },
});

/**
 * mutation: userReplyToFeedback
 * Allows a USER to reply to their own support thread (adding a follow-up
 * message after the founder has responded). This appends the user's reply
 * to the replies array and reopens the thread status if it was 'Resolved'.
 *
 * NOTIFICATION: Notifies the founder that the user has replied.
 */
export const userReplyToFeedback = mutation({
  args: {
    feedbackId: v.id("user_feedback"),
    message: v.string(),
    userEmail: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const feedback = await ctx.db.get(args.feedbackId);
    if (!feedback) throw new Error("Feedback thread not found");

    // AUTH (R16 strict): resolve the caller from the verified bearer session
    // and verify they own the thread. The previous check trusted the
    // caller-supplied email (spoofable — anyone could reply to any thread).
    const caller = await resolveCaller(ctx, {
      sessionToken: args.sessionToken,
      userEmail: args.userEmail,
    });
    const callerEmail = String((caller as any).tokenIdentifier || (caller as any).email || "").toLowerCase();
    if (feedback.userEmail && String(feedback.userEmail).toLowerCase() !== callerEmail) {
      throw new Error("Not authorized to reply to this thread");
    }

    const replies = (feedback as any).replies || [];
    replies.push({
      adminId: args.userEmail || feedback.userId || 'user',
      message: args.message,
      timestamp: Date.now(),
      isUserReply: true,
    });

    // Reopen the thread if it was Resolved/Archived
    const newStatus = (feedback as any).status === 'Resolved' || (feedback as any).status === 'Archived'
      ? 'New'
      : (feedback as any).status || 'New';

    await ctx.db.patch(args.feedbackId, {
      status: newStatus,
      replies,
    } as any);

    // Notify the founder that the user has replied
    const founders = await ctx.db
      .query("users")
      .filter((q: any) => q.eq(q.field("role"), "Founder"))
      .collect();
    const preview = `${args.message.slice(0, 90)}${args.message.length > 90 ? "…" : ""}`;
    for (const founder of founders) {
      await ctx.db.insert("notifications", {
        firmId: 'system',
        userId: String(founder._id),
        title: "User Reply",
        message: `${feedback.userName || feedback.userEmail || 'A user'} replied to their support thread: "${args.message.slice(0, 80)}${args.message.length > 80 ? '...' : ''}"`,
        type: "feedback_user_reply",
        link: {
          view: 'feedback',
          id: null,
          context: {
            feedbackId: args.feedbackId.toString(),
          },
        },
        timestamp: Date.now(),
        isRead: false,
      } as any);
    }

    // ─── REAL FCM PUSH to founders (2026-09-14, round 2) ───────────────
    // THE "SLOW SUPPORT MESSAGE" ROOT CAUSE: this mutation used to stop at
    // the in-app notification row above. The founder only learned about the
    // reply the next time they opened the Founder APK — the message "took
    // quite a while to arrive". Dispatch a real FCM push to every founder
    // with a registered device (fire-and-forget; a push failure must never
    // fail the reply). One tray row per thread (tag), reply count as the
    // badge, the actual reply text as the lock-screen preview.
    if (founders.length > 0) {
      try {
        const replyCount = ((feedback as any).replies || []).length + 1; // includes this one
        const senderLabel = feedback.userName || feedback.userEmail || 'A user';
        await ctx.runMutation(internal.pushNotifications.dispatchPushToUsers, {
          userIds: founders.map((f: any) => String(f._id)),
          title: `${senderLabel} · Support`,
          body: preview,
          data: {
            type: "feedback_user_reply",
            view: "feedback",
            feedbackId: args.feedbackId.toString(),
            senderName: senderLabel,
          },
          channelId: "practicepro-messages",
          tag: `feedback:${args.feedbackId.toString()}`,
          notificationCount: replyCount,
        });
      } catch (e: any) {
        await logError(ctx, {
          scope: "messaging", name: "feedback:userReply:pushDispatch",
          error: e, severity: "warning",
          context: { feedbackId: args.feedbackId },
        });
      }
    }

    return { success: true };
  },
});

/**
 * mutation: purgeLeakedAloaEchoes
 *
 * PRIVACY REMEDIATION — One-time cleanup of orphaned ALOA chat messages
 * that were leaked into the user_feedback table by the old saveAloaMessage
 * echo code. Those rows have:
 *   - source === undefined (not tagged)
 *   - title === undefined
 *   - type === undefined
 *   - status === "New"
 *
 * This mutation either DELETES them or re-tags them as "aloa_echo_purged"
 * (which the getFeedbackList filter hides). Default action: re-tag (safe,
 * preserves the data for audit without showing it to admins/users).
 *
 * Should be called ONCE from an authenticated admin context. After running,
 * the leaked rows will no longer appear in the Feedback Inbox or in users'
 * feedback reply lists.
 *
 * Args:
 *   - tokenIdentifier: founder auth token (verified against users table)
 *   - action: "retag" (default) or "delete"
 */
export const purgeLeakedAloaEchoes = mutation({
  args: {
    tokenIdentifier: v.string(),
    action: v.optional(v.string()), // "retag" | "delete", default "retag"
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // R16b: session-verified founder gate (was caller-supplied email match).
    await requireFounderCaller(ctx, { sessionToken: args.sessionToken });

    const action = args.action === "delete" ? "delete" : "retag";

    // Fetch all user_feedback rows — we need to scan for the leaked fingerprint
    const allFeedback = await ctx.db.query("user_feedback").take(2000);

    // Identify leaked ALOA echoes: no source, no title, no type
    const leakedRows = allFeedback.filter((item: any) =>
      !item.source && !item.title && !item.type
    );

    let processed = 0;
    for (const row of leakedRows) {
      if (action === "delete") {
        await ctx.db.delete(row._id);
      } else {
        // Re-tag as aloa_echo_purged — the filter will hide these
        await ctx.db.patch(row._id, {
          source: "aloa_echo_purged",
          status: "Archived",
        } as any);
      }
      processed++;
    }

    // Log the purge action to securityEvents for audit trail
    try {
      await ctx.db.insert("securityEvents", {
        eventType: "data_purge",
        userId: args.tokenIdentifier,
        email: args.tokenIdentifier,
        details: `purgeLeakedAloaEchoes: ${action} ${processed} rows`,
        timestamp: Date.now(),
      });
    } catch {}

    return {
      success: true,
      action,
      purgedCount: processed,
      message: `Successfully ${action === "delete" ? "deleted" : "re-tagged"} ${processed} leaked ALOA echo rows.`,
    };
  },
});
