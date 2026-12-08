const { PrismaClient } = require('c:/Users/ADMIN/Downloads/BroomBoom-Cabs-Vendor/Broomboomvendor page/node_modules/@prisma/client');
const p = new PrismaClient();

(async () => {
  await p.$queryRawUnsafe(`
    ALTER TABLE booking_orders
      ADD COLUMN IF NOT EXISTS pickup_date VARCHAR(100),
      ADD COLUMN IF NOT EXISTS pickup_time VARCHAR(100),
      ADD COLUMN IF NOT EXISTS return_date VARCHAR(100),
      ADD COLUMN IF NOT EXISTS return_time VARCHAR(100),
      ADD COLUMN IF NOT EXISTS driver_share DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS waiting_charge VARCHAR(150),
      ADD COLUMN IF NOT EXISTS extra_km_charge VARCHAR(150),
      ADD COLUMN IF NOT EXISTS extra_charges TEXT,
      ADD COLUMN IF NOT EXISTS toll_charge VARCHAR(100),
      ADD COLUMN IF NOT EXISTS parking_charge VARCHAR(100),
      ADD COLUMN IF NOT EXISTS night_allowance VARCHAR(100),
      ADD COLUMN IF NOT EXISTS state_tax VARCHAR(100),
      ADD COLUMN IF NOT EXISTS special_instructions TEXT,
      ADD COLUMN IF NOT EXISTS extra_hour VARCHAR(100),
      ADD COLUMN IF NOT EXISTS booking_details_json TEXT;
  `);

  const detailsJson = JSON.stringify({
    serviceType: "Outstation roundtrip",
    wayType: "Round Way",
    seater: 4,
    acType: "AC",
    addons: {
      language: "Hindi / English / Local",
      petCount: 0,
      couponCode: "",
      newVehicle: false,
      refundable: false,
      roofCarrier: false,
      petAllowance: false,
      refundableBooking: false
    },
    petFriendly: false,
    petCount: 0,
    customerEmail: "sakarpartha222@gmail.com",
    advance: 2927,
    rideAdvance: 3161.16,
    dueFare: 8011,
    paidAmount: 3161.16,
    companyShare: 3161.16,
    paymentStatus: "SUCCESS",
    exclusions: [
      "Extra km charges: ₹16/km",
      "Extra hour charges: ₹200/hr",
      "Waiting charges: ₹150/hr (after 60 mins free)",
      "Night driving allowance: ₹250 (11:00 PM to 6:00 AM)",
      "Toll & State Tax: Excluded (payable directly on actuals)",
      "Parking charges: Excluded (payable on actuals)",
      "Airport parking / entry: Excluded (payable on actuals)",
      "GST: 5% extra on base fare if applicable"
    ]
  });

  const updated = await p.$queryRawUnsafe(`
    UPDATE booking_orders
    SET
      pickup_date = '2026-11-26',
      pickup_time = '06:15 PM',
      return_date = '2026-11-26',
      return_time = '09:45 PM',
      driver_share = 8011,
      vendor_payout = 8011,
      waiting_charge = '₹150/hr (after 60 mins free)',
      extra_km_charge = '₹16/km',
      extra_hour = '₹200/hr',
      night_allowance = '₹250 (11:00 PM to 6:00 AM)',
      toll_charge = 'Excluded',
      extra_charges = 'Extra km charges: ₹16/km • Extra hour charges: ₹200/hr • Waiting charges: ₹150/hr (after 60 mins free) • Night driving allowance: ₹250 (11:00 PM to 6:00 AM)',
      booking_details_json = $1,
      updated_at = NOW()
    WHERE booking_id = 'BB-ORD-14032633' OR id = 'ord_1795692711403_o5suu'
    RETURNING booking_id, pickup_date, pickup_time, return_date, return_time, driver_share, waiting_charge, extra_km_charge, extra_hour;
  `, detailsJson);

  console.log('UPDATED:', JSON.stringify(updated, null, 2));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
