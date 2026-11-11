import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireServiceSupabase } from "@/lib/supabase/server";
import {
  PMS_CONFIRMED_AWAITING_WEBSITE,
  PMS_CONFIRM_PENDING,
  PMS_DECLINE_PENDING,
  PMS_DECLINE_RETRY_MESSAGE,
  aggregateVerifiedMarker,
  isAggregateVerified,
} from "@/lib/enquiry-approval";
import {
  confirmEnquiryInPms,
  cancelReservationInPms,
  rescheduleReservationInPms,
  declineEnquiryInPms,
  isPmsConfigured,
  lookupEnquiryInPms,
} from "@/lib/pms";
import { reconcileBookingCancel } from "@/lib/booking-cancel";
import { reconcileBookingDates } from "@/lib/booking-dates";
import { reconcileEnquiryRelease } from "@/lib/enquiry-approval";
import { syncEnquiryRecord } from "@/lib/pms-sync";

const adminEnquirySchema = z.object({
  enquiryId: z.string().uuid(),
  accessToken: z.string().min(20),
});

const adminBookingCancelSchema = z.object({
  bookingId: z.string().uuid(),
  accessToken: z.string().min(20),
});

const adminBookingDatesSchema = z.object({
  bookingId: z.string().uuid(),
  accessToken: z.string().min(20),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

async function requireAdminToken(accessToken: string) {
  const supabase = requireServiceSupabase();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);
  if (error || !user) {
    throw new Response("Unauthorized", { status: 401 });
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.role !== "admin") {
    throw new Response("Forbidden", { status: 403 });
  }
  return { supabase, userId: user.id };
}

/**
 * Admin-only retry. Guests cannot pass an enquiry id into a service-role sync.
 * The guest path syncs only the row created inside submitEnquiryFn.
 */
export const retryEnquiryPmsSyncFn = createServerFn({ method: "POST" })
  .validator(adminEnquirySchema)
  .handler(async ({ data }) => {
    const { userId } = await requireAdminToken(data.accessToken);
    return syncEnquiryRecord(data.enquiryId, userId);
  });

export const confirmWebsiteEnquiryFn = createServerFn({ method: "POST" })
  .validator(adminEnquirySchema)
  .handler(async ({ data }) => {
    const { supabase, userId } = await requireAdminToken(data.accessToken);
    if (!isPmsConfigured()) {
      return { ok: false as const, skipped: true, code: "UNCONFIGURED" };
    }

    const result = await confirmEnquiryInPms(data.enquiryId);
    if (!result.ok) {
      await supabase.from("audit_logs").insert({
        actor_id: userId,
        action: "enquiry.pms_confirm",
        entity_type: "enquiry",
        entity_id: data.enquiryId,
        meta: { ok: false, code: result.code },
      });
      console.error(
        JSON.stringify({
          level: "error",
          event: "pms.enquiry_confirm",
          enquiryId: data.enquiryId,
          operation: "confirm",
          code: result.code,
        }),
      );
      if (result.code === "NOT_FOUND") {
        return { ok: false as const, code: "NOT_FOUND" as const };
      }
      await supabase
        .from("enquiries")
        .update({ pms_sync_error: PMS_CONFIRM_PENDING })
        .eq("id", data.enquiryId);
      return { ok: false as const, code: result.code };
    }

    if (!result.reservationId) {
      return {
        ok: false as const,
        code: "PMS_ERROR",
        error: "PMS confirmation did not return a reservation id.",
      };
    }

    const { error } = await supabase
      .from("enquiries")
      .update({
        pms_reservation_id: result.reservationId,
        pms_sync_error: PMS_CONFIRMED_AWAITING_WEBSITE,
      })
      .eq("id", data.enquiryId);
    if (error) {
      await supabase
        .from("enquiries")
        .update({ pms_sync_error: PMS_CONFIRM_PENDING })
        .eq("id", data.enquiryId);
      console.error(
        JSON.stringify({
          level: "error",
          event: "pms.enquiry_confirm.write",
          enquiryId: data.enquiryId,
          reservationId: result.reservationId,
          error: error.message,
        }),
      );
      return {
        ok: false as const,
        code: "WRITE_FAILED",
        error: "PMS confirmed the stay but the website could not store the reservation id.",
        reservationId: result.reservationId,
      };
    }

    await supabase.from("audit_logs").insert({
      actor_id: userId,
      action: "enquiry.pms_confirm",
      entity_type: "enquiry",
      entity_id: data.enquiryId,
      meta: { ok: true, reservationId: result.reservationId },
    });

    return { ok: true as const, reservationId: result.reservationId };
  });

/**
 * Records that a null aggregate block may stand for this enquiry.
 * The PMS must report the same reservation, exact dates, and the listing's
 * room or category. A failed lookup does not clear occupancy.
 */
export const noteAggregateOccupancyFn = createServerFn({ method: "POST" })
  .validator(adminEnquirySchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireAdminToken(data.accessToken);
    const { data: enquiry, error } = await supabase
      .from("enquiries")
      .select("check_in, check_out, property_id, pms_reservation_id, pms_sync_error")
      .eq("id", data.enquiryId)
      .maybeSingle();
    if (error || !enquiry?.pms_reservation_id) return { explained: false as const };

    let result: Awaited<ReturnType<typeof lookupEnquiryInPms>>;
    try {
      result = await lookupEnquiryInPms(data.enquiryId, {
        propertyId: enquiry.property_id,
        checkIn: enquiry.check_in,
        checkOut: enquiry.check_out,
      });
    } catch {
      return { explained: false as const };
    }

    const explained =
      result.ok &&
      result.explainsListing === true &&
      result.reservationId === enquiry.pms_reservation_id &&
      result.checkIn === enquiry.check_in &&
      result.checkOut === enquiry.check_out;

    if (explained) {
      await supabase
        .from("enquiries")
        .update({ pms_sync_error: aggregateVerifiedMarker(enquiry.pms_reservation_id) })
        .eq("id", data.enquiryId);
      return { explained: true as const };
    }

    if (isAggregateVerified(enquiry.pms_sync_error, enquiry.pms_reservation_id)) {
      await supabase
        .from("enquiries")
        .update({ pms_sync_error: PMS_CONFIRMED_AWAITING_WEBSITE })
        .eq("id", data.enquiryId)
        .eq("pms_sync_error", enquiry.pms_sync_error);
    }
    return { explained: false as const };
  });

export const releaseBookingInPmsFn = createServerFn({ method: "POST" })
  .validator(adminBookingCancelSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireAdminToken(data.accessToken);
    const { data: booking, error } = await supabase
      .from("bookings")
      .select("enquiry_id")
      .eq("id", data.bookingId)
      .maybeSingle();
    if (error || !booking) {
      return { ok: false as const, message: "Booking could not be loaded." };
    }
    if (!booking.enquiry_id) return { ok: true as const };

    const { data: enquiry } = await supabase
      .from("enquiries")
      .select("pms_reservation_id")
      .eq("id", booking.enquiry_id)
      .maybeSingle();
    const linked = Boolean(enquiry?.pms_reservation_id);
    if (!isPmsConfigured()) {
      const decision = reconcileBookingCancel({
        linked,
        transport: "unconfigured",
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message };
    }

    try {
      const result = await cancelReservationInPms(booking.enquiry_id);
      const decision = reconcileBookingCancel({
        linked: true,
        transport: result.ok ? "ok" : "rejected",
        cancelCode: result.ok ? undefined : result.code,
        lookupStatus: result.ok ? result.status : null,
        inventoryClear: result.ok ? result.inventoryClear : false,
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message ?? "Cancellation was not verified." };
    } catch {
      let lookupStatus: string | null = null;
      let lookupFailed = true;
      let inventoryClear = false;
      try {
        const looked = await lookupEnquiryInPms(booking.enquiry_id);
        lookupFailed = !looked.ok;
        lookupStatus = looked.ok ? looked.status : null;
        inventoryClear = looked.ok && looked.inventoryClear;
      } catch {
        lookupFailed = true;
      }
      const decision = reconcileBookingCancel({
        linked: true,
        transport: "timeout",
        lookupStatus,
        lookupFailed,
        inventoryClear,
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message ?? "Cancellation was not verified." };
    }
  });

export const rescheduleBookingInPmsFn = createServerFn({ method: "POST" })
  .validator(adminBookingDatesSchema)
  .handler(async ({ data }) => {
    const { supabase } = await requireAdminToken(data.accessToken);
    const { data: booking, error } = await supabase
      .from("bookings")
      .select("enquiry_id")
      .eq("id", data.bookingId)
      .maybeSingle();
    if (error || !booking) return { ok: false as const, message: "Booking could not be loaded." };
    if (!booking.enquiry_id) {
      const decision = reconcileBookingDates({
        linked: false,
        checkIn: data.checkIn,
        checkOut: data.checkOut,
        transport: "unconfigured",
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message };
    }
    const { data: enquiry } = await supabase
      .from("enquiries")
      .select("pms_reservation_id")
      .eq("id", booking.enquiry_id)
      .maybeSingle();
    const linked = Boolean(enquiry?.pms_reservation_id);
    if (!isPmsConfigured()) {
      const decision = reconcileBookingDates({
        linked,
        checkIn: data.checkIn,
        checkOut: data.checkOut,
        transport: "unconfigured",
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message };
    }
    try {
      const result = await rescheduleReservationInPms(
        booking.enquiry_id,
        data.checkIn,
        data.checkOut,
      );
      const decision = reconcileBookingDates({
        linked: true,
        checkIn: data.checkIn,
        checkOut: data.checkOut,
        transport: result.ok ? "ok" : "rejected",
        cancelCode: result.ok ? undefined : result.code,
        lookupCheckIn: result.ok ? result.checkIn : null,
        lookupCheckOut: result.ok ? result.checkOut : null,
        lookupStatus: result.ok ? result.status : null,
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message };
    } catch {
      let lookupFailed = true;
      let lookupCheckIn: string | null = null;
      let lookupCheckOut: string | null = null;
      let lookupStatus: string | null = null;
      try {
        const looked = await lookupEnquiryInPms(booking.enquiry_id);
        lookupFailed = !looked.ok;
        lookupCheckIn = looked.ok ? looked.checkIn : null;
        lookupCheckOut = looked.ok ? looked.checkOut : null;
        lookupStatus = looked.ok ? looked.status : null;
      } catch {
        lookupFailed = true;
      }
      const decision = reconcileBookingDates({
        linked: true,
        checkIn: data.checkIn,
        checkOut: data.checkOut,
        transport: "timeout",
        lookupFailed,
        lookupCheckIn,
        lookupCheckOut,
        lookupStatus,
      });
      return decision.action === "commit_website"
        ? { ok: true as const }
        : { ok: false as const, message: decision.message };
    }
  });

export const lookupWebsiteEnquiryFn = createServerFn({ method: "POST" })
  .validator(adminEnquirySchema)
  .handler(async ({ data }) => {
    await requireAdminToken(data.accessToken);
    if (!isPmsConfigured()) {
      return { verified: false as const, reason: "unconfigured" as const };
    }
    let result: Awaited<ReturnType<typeof lookupEnquiryInPms>>;
    try {
      result = await lookupEnquiryInPms(data.enquiryId);
    } catch {
      return { verified: false as const, reason: "unavailable" as const };
    }
    if (!result.ok) {
      if (result.code === "NOT_FOUND") {
        return { verified: true as const, found: false as const };
      }
      return { verified: false as const, reason: "unavailable" as const };
    }
    if (result.status === "NOT_FOUND" || !result.reservationId) {
      return { verified: true as const, found: false as const };
    }
    return {
      verified: true as const,
      found: true as const,
      reservationId: result.reservationId,
      status: result.status ?? "",
      inventoryClear: result.inventoryClear,
    };
  });

export const declineWebsiteEnquiryFn = createServerFn({ method: "POST" })
  .validator(adminEnquirySchema)
  .handler(async ({ data }) => {
    const { supabase, userId } = await requireAdminToken(data.accessToken);
    const { data: enquiry } = await supabase
      .from("enquiries")
      .select("pms_reservation_id")
      .eq("id", data.enquiryId)
      .maybeSingle();
    const linked = Boolean(enquiry?.pms_reservation_id);

    let result: Awaited<ReturnType<typeof declineEnquiryInPms>> | null = null;
    let lookupStatus: string | null = null;
    let lookupFailed = false;
    let inventoryClear = false;
    let transport: "ok" | "timeout" | "unconfigured" | "rejected" = "ok";
    if (!isPmsConfigured()) {
      transport = "unconfigured";
    } else {
      try {
        result = await declineEnquiryInPms(data.enquiryId);
        transport = result.ok ? "ok" : "rejected";
        inventoryClear = result.ok && result.inventoryClear;
        lookupStatus = result.ok ? result.status : null;
      } catch {
        transport = "timeout";
        lookupFailed = true;
        try {
          const looked = await lookupEnquiryInPms(data.enquiryId);
          lookupFailed = !looked.ok;
          lookupStatus = looked.ok ? looked.status : null;
          inventoryClear = looked.ok && looked.inventoryClear;
        } catch {
          lookupFailed = true;
        }
      }
    }

    const decision = reconcileEnquiryRelease({
      linked,
      transport,
      cancelCode: result && !result.ok ? result.code : undefined,
      lookupStatus,
      lookupFailed,
      inventoryClear,
    });
    const failed = decision.action !== "verified";
    await supabase.from("audit_logs").insert({
      actor_id: userId,
      action: "enquiry.pms_decline",
      entity_type: "enquiry",
      entity_id: data.enquiryId,
      meta: { ok: !failed, code: result && !result.ok ? result.code : decision.action },
    });
    if (failed) {
      await supabase
        .from("enquiries")
        .update({ pms_sync_error: PMS_DECLINE_PENDING })
        .eq("id", data.enquiryId);
      console.error(
        JSON.stringify({
          level: "error",
          event: "pms.enquiry_decline",
          enquiryId: data.enquiryId,
          operation: "decline",
          code: result && !result.ok ? result.code : transport,
        }),
      );
      return {
        ok: false as const,
        code: result && !result.ok ? result.code : "UNVERIFIED",
        message: decision.action === "stop" ? decision.message : PMS_DECLINE_RETRY_MESSAGE,
      };
    }

    await supabase
      .from("enquiries")
      .update({ pms_sync_error: null })
      .eq("id", data.enquiryId)
      .eq("pms_sync_error", PMS_DECLINE_PENDING);

    return { ok: true as const };
  });
