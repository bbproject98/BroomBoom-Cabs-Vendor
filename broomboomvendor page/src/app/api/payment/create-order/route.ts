import { NextResponse } from "next/server";
import { createCashfreeOrder, getCashfreeMode } from "@/lib/cashfree";
import prisma from "@/lib/prisma";
import { handleOptions } from "@/lib/cors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function OPTIONS() {
  return handleOptions();
}

const PACKAGE_PRICES: Record<string, { amount: number; name: string; originalPrice: string; discountedPrice: string }> = {
  silver: {
    amount: 5000,
    name: "Silver Partner (Booking Kiosk)",
    originalPrice: "₹20,000",
    discountedPrice: "₹5,000",
  },
  gold: {
    amount: 10000,
    name: "Gold Partner (District Exclusive Hub)",
    originalPrice: "₹40,000",
    discountedPrice: "₹10,000",
  },
  platinum: {
    amount: 20000,
    name: "Platinum Partner (Regional Master Hub)",
    originalPrice: "₹1,00,000",
    discountedPrice: "₹20,000",
  },
};

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      applicationId,
      packageId = "gold",
      fullName = "Valued Partner",
      mobile = "9999999999",
      email = "support@broomboomcabs.com",
      city = "India",
      orderType,
      currentPlan = "silver",
      reason = "Franchise plan upgrade request",
    } = body;

    const isBookingAdvance = orderType === "booking_advance" && Number(body.customAmount) > 0;
    const isWalletPenalty = orderType === "wallet_penalty" && Number(body.customAmount) > 0;
    const isUpgrade = orderType === "upgrade" || body.isUpgrade === true;
    const pkgKey = (packageId || "gold").toLowerCase();
    const pkg = PACKAGE_PRICES[pkgKey] || PACKAGE_PRICES.gold;

    if (isBookingAdvance || isWalletPenalty) {
      const baseAmt = Math.round(Number(body.customAmount));
      // Add 5% GST + 3% gateway charges in Cashfree only (UI shows base amount)
      const gstCharges = Math.round(baseAmt * 0.05);
      const gatewayCharges = Math.round(baseAmt * 0.03);
      const cashfreeTotal = baseAmt + gstCharges + gatewayCharges;

      const cfOrderId = isWalletPenalty
        ? `BB_PEN_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`
        : `BB_ADV_${Date.now()}_${Math.floor(100 + Math.random() * 900)}`;

      const fwdHost = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
      const fwdProto =
        request.headers.get("x-forwarded-proto") ||
        (fwdHost.includes("localhost") || fwdHost.includes("127.0.0.1") ? "http" : "https");
      const originUrl =
        fwdHost && !fwdHost.includes("0.0.0.0")
          ? `${fwdProto}://${fwdHost}`
          : process.env.NEXT_PUBLIC_APP_URL || "https://vendor.broomboomcabs.com";

      const cfReturnUrl = isWalletPenalty
        ? `${originUrl}/vendor/dashboard?tab=wallet&wallet_payment=verify&order_id=${encodeURIComponent(
            cfOrderId
          )}&baseAmount=${encodeURIComponent(baseAmt)}`
        : `${originUrl}/vendor/dashboard?tab=orders&booking_payment=verify&bookingId=${encodeURIComponent(
            body.bookingId || ""
          )}&order_id=${encodeURIComponent(cfOrderId)}&proposedPrice=${encodeURIComponent(
            body.proposedPrice || ""
          )}`;

      const cfResult = await createCashfreeOrder({
        orderId: cfOrderId,
        orderAmount: cashfreeTotal,
        customerId: applicationId || mobile || `VND_${Date.now()}`,
        customerName: fullName || "BroomBoom Partner",
        customerPhone: mobile || "9999999999",
        customerEmail: email || "support@broomboomcabs.com",
        returnUrl: cfReturnUrl,
        orderNote: isWalletPenalty
          ? `Penalty / Wallet Clearance ₹${baseAmt} (+GST & Gateway)`
          : `Advance Commission for Booking #${body.bookingId || ""}`,
      });
      return NextResponse.json(
        {
          success: cfResult.success,
          orderId: cfOrderId,
          paymentSessionId: cfResult.data?.paymentSessionId,
          mode: getCashfreeMode(),
          amount: cashfreeTotal,
          baseAmount: baseAmt,
          error: cfResult.error,
        },
        { status: cfResult.success ? 200 : 400 }
      );
    }

    // Generate unique order ID
    const cleanAppId = (applicationId || "BB-VENDOR").replace(/[^a-zA-Z0-9]/g, "_");
    const uniqueSuffix = Date.now().toString().slice(-6);
    const orderPrefix = isUpgrade ? "UPG" : cleanAppId;
    const orderId = isUpgrade
      ? `UPG_${cleanAppId.slice(0, 20)}_${uniqueSuffix}`.slice(0, 45)
      : `${cleanAppId}_${uniqueSuffix}`.slice(0, 45);

    const ticketId = `TICK-BB-2026-${uniqueSuffix}`;

    // Price & Charges Calculation
    let baseAmount: number;
    if (isUpgrade) {
      const curBase = PACKAGE_PRICES[(currentPlan || "silver").toLowerCase()]?.amount || 5000;
      const targetBase = pkg.amount;
      baseAmount = Math.max(5000, targetBase > curBase ? targetBase - curBase : targetBase);
    } else {
      baseAmount = pkg.amount;
    }

    const gatewayFee = Math.round(baseAmount * 0.03); // 3% Gateway Fee
    const gstFee = Math.round(baseAmount * 0.05);     // 5% GST
    const totalAmount = baseAmount + gatewayFee + gstFee;

    // Resolve base application URL for return redirect
    const origin =
      request.headers.get("origin") ||
      (request.headers.get("referer")
        ? new URL(request.headers.get("referer")!).origin
        : null);
    const fwdHost = request.headers.get("x-forwarded-host");
    const fwdProto = request.headers.get("x-forwarded-proto");
    const host = fwdHost || request.headers.get("host") || "localhost:3000";
    const protocol =
      fwdProto ||
      (host.includes("localhost") || host.includes("127.0.0.1")
        ? "http"
        : "https");
    const appUrl =
      origin ||
      `${protocol}://${host}` ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "http://localhost:3000";

    const returnUrl = isUpgrade
      ? `${appUrl}/api/payment/callback?order_id=${encodeURIComponent(
          orderId
        )}&applicationId=${encodeURIComponent(
          applicationId || ""
        )}&pkg=${encodeURIComponent(pkgKey)}&type=upgrade&ticketId=${encodeURIComponent(
          ticketId
        )}`
      : `${appUrl}/api/payment/callback?order_id=${encodeURIComponent(
          orderId
        )}&applicationId=${encodeURIComponent(
          applicationId || ""
        )}&pkg=${encodeURIComponent(pkgKey)}&name=${encodeURIComponent(
          fullName || ""
        )}&mobile=${encodeURIComponent(mobile || "")}&city=${encodeURIComponent(
          city || ""
        )}`;

    // If upgrade, pre-register the PlanChangeTicket in AWAITING_PAYMENT state
    if (isUpgrade) {
      try {
        await prisma.planChangeTicket.create({
          data: {
            ticketId,
            applicationId: applicationId || "BB-VENDOR",
            vendorName: fullName || "Valued Partner",
            vendorMobile: mobile || "9999999999",
            vendorEmail: email || "support@broomboomcabs.com",
            currentPlan: (currentPlan || "silver").toLowerCase(),
            requestedPlan: pkgKey,
            reason: reason.trim(),
            status: "AWAITING_PAYMENT",
            paymentStatus: "UNPAID",
            upgradeAmount: baseAmount,
            gatewayFee,
            gstAmount: gstFee,
            totalAmount,
            adminNotes: `Cashfree upgrade order ${orderId} initiated. Awaiting payment on Cashfree gateway.`,
          },
        });
      } catch (ticketErr) {
        console.warn("[UPGRADE TICKET PRE-CREATE WARN]", ticketErr);
      }
    }

    // Create Cashfree Order with all charges added directly
    const result = await createCashfreeOrder({
      orderId,
      orderAmount: totalAmount,
      orderCurrency: "INR",
      customerId: (mobile || "cust_vendor").replace(/[^0-9]/g, "") || "cust_vendor",
      customerName: fullName,
      customerEmail: email || "support@broomboomcabs.com",
      customerPhone: mobile,
      returnUrl,
      orderNote: isUpgrade
        ? `BroomBoom Upgrade to ${pkg.name} | Base: ₹${baseAmount.toLocaleString('en-IN')} + 3% GW: ₹${gatewayFee.toLocaleString('en-IN')} + 5% GST: ₹${gstFee.toLocaleString('en-IN')} | Total: ₹${totalAmount.toLocaleString('en-IN')}`
        : `BroomBoom ${pkg.name} | Base: ₹${baseAmount.toLocaleString('en-IN')} + 3% Gateway Fee: ₹${gatewayFee.toLocaleString('en-IN')} + 5% GST: ₹${gstFee.toLocaleString('en-IN')} | Total: ₹${totalAmount.toLocaleString('en-IN')}`,
      orderTags: {
        package: pkgKey,
        is_upgrade: isUpgrade ? "true" : "false",
        base_amount: String(baseAmount),
        gateway_fee_3_percent: String(gatewayFee),
        gst_5_percent: String(gstFee),
        total_amount: String(totalAmount),
        ticket_id: isUpgrade ? ticketId : "",
      },
      cartDetails: {
        cart_items: [
          {
            item_name: pkg.name,
            item_price: baseAmount,
            item_quantity: 1,
          },
          {
            item_name: "Payment Gateway Fee (3%)",
            item_price: gatewayFee,
            item_quantity: 1,
          },
          {
            item_name: "Government GST (5%)",
            item_price: gstFee,
            item_quantity: 1,
          },
        ],
      },
    });

    if (!result.success || !result.data) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || "Failed to initiate Cashfree payment session",
        },
        { status: 500 }
      );
    }

    // Fetch lead record if exists to fill in accurate vendor details
    let leadRecord: any = null;
    if (applicationId) {
      try {
        leadRecord = await prisma.vendorLead.findFirst({
          where: {
            OR: [
              { applicationId },
              { applicationId: { contains: applicationId, mode: "insensitive" } },
            ],
          },
        });
      } catch (err) {
        console.warn("[FIND LEAD WARN]", err);
      }
    }

    const finalVendorName = fullName || leadRecord?.fullName || "Valued Partner";
    const finalMobile = mobile || leadRecord?.mobile || "9999999999";
    const finalEmail = email || leadRecord?.email || "support@broomboomcabs.com";
    const finalCity = city || leadRecord?.city || "India";
    const finalState = leadRecord?.state || null;

    const territoryScope =
      pkgKey === "silver"
        ? "Local Ward / Pin Code Hub"
        : pkgKey === "gold"
        ? "Exclusive District Hub"
        : "State / Regional Master Territory";
    const hasExclusivity = pkgKey !== "silver";

    const subscriptionId = `SUB-BB-2026-${Date.now().toString().slice(-6)}`;
    const oneYearLater = new Date();
    oneYearLater.setFullYear(oneYearLater.getFullYear() + 1);

    // Save/Upsert VendorSubscription in PostgreSQL via Prisma
    let subscriptionRecord: any = null;
    try {
      subscriptionRecord = await prisma.vendorSubscription.upsert({
        where: { orderId: result.data.orderId },
        update: {
          subscriptionId,
          applicationId: applicationId || leadRecord?.applicationId || "BB-VENDOR",
          vendorName: finalVendorName,
          vendorMobile: finalMobile,
          vendorEmail: finalEmail,
          city: finalCity,
          state: finalState,
          planTier: pkgKey,
          planName: pkg.name,
          territoryScope,
          hasExclusivity,
          paymentSessionId: result.data.paymentSessionId,
          cfOrderId: result.data.cfOrderId,
          baseAmount,
          gatewayFee,
          gstAmount: gstFee,
          totalAmount,
          paymentStatus: "ACTIVE",
          status: "pending",
          endDate: oneYearLater,
          adminNotes: `Cashfree order initiated: Base ₹${baseAmount} + 3% GW ₹${gatewayFee} + 5% GST ₹${gstFee} = ₹${totalAmount}`,
        },
        create: {
          subscriptionId,
          applicationId: applicationId || leadRecord?.applicationId || "BB-VENDOR",
          vendorName: finalVendorName,
          vendorMobile: finalMobile,
          vendorEmail: finalEmail,
          city: finalCity,
          state: finalState,
          planTier: pkgKey,
          planName: pkg.name,
          territoryScope,
          hasExclusivity,
          orderId: result.data.orderId,
          cfOrderId: result.data.cfOrderId,
          paymentSessionId: result.data.paymentSessionId,
          baseAmount,
          gatewayFee,
          gstAmount: gstFee,
          totalAmount,
          paymentStatus: "ACTIVE",
          status: "pending",
          endDate: oneYearLater,
          adminNotes: `Cashfree order initiated: Base ₹${baseAmount} + 3% GW ₹${gatewayFee} + 5% GST ₹${gstFee} = ₹${totalAmount}`,
        },
      });
      console.log(`[DB SUCCESS] VendorSubscription recorded: ${subscriptionRecord.subscriptionId} for order ${orderId}`);
    } catch (subErr) {
      console.error("[DB VENDOR SUBSCRIPTION ERROR]", subErr);
    }

    // Attempt to annotate VendorLead in database if exists
    if (applicationId) {
      try {
        await prisma.vendorLead.updateMany({
          where: { applicationId },
          data: {
            adminNotes: `Cashfree order: ${orderId} | Subscription: ${subscriptionId} | Base: ₹${baseAmount} + 3% GW: ₹${gatewayFee} + 5% GST: ₹${gstFee} = Total: ₹${totalAmount} (Status: ACTIVE)`,
          },
        });
      } catch (dbErr) {
        console.warn("[DB NOTE UPDATE SKIP]", dbErr);
      }
    }

    return NextResponse.json({
      success: true,
      orderId: result.data.orderId,
      cfOrderId: result.data.cfOrderId,
      paymentSessionId: result.data.paymentSessionId,
      subscriptionId: subscriptionRecord?.subscriptionId || subscriptionId,
      ticketId: isUpgrade ? ticketId : null,
      isUpgrade,
      amount: totalAmount,
      baseAmount: baseAmount,
      gatewayFee: gatewayFee,
      gstFee: gstFee,
      totalAmount: totalAmount,
      packageName: pkg.name,
      originalPrice: pkg.originalPrice,
      discountedPrice: pkg.discountedPrice,
      mode: getCashfreeMode(),
    });
  } catch (err: any) {
    console.error("[API ERROR /api/payment/create-order]", err);
    return NextResponse.json(
      { success: false, error: err.message || "Internal server error" },
      { status: 500 }
    );
  }
}

