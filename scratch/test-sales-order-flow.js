const assert = require("assert");
const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const axios = require("axios");

dotenv.config({ path: path.join(__dirname, "..", ".env") });

const { generateToken } = require("../build/src/common/utils");
const {
  userModel,
  contactModel,
  stockModel,
  SalesOrderModel,
  InvoiceModel,
  PosPaymentModel,
  notificationModel,
} = require("../build/src/database");
const { checkOrdersDueTomorrow } = require("../build/src/helper/cronHelper");

const BASE_URL = "http://localhost:4001";

async function run() {
  const createdIds = {
    salesOrders: [],
    invoices: [],
    payments: [],
    notifications: [],
  };
  let stockBackup = null;

  try {
    await mongoose.connect(process.env.DB_URL);
    console.log("Connected to MongoDB for E2E API test.");

    // Find an active non-super-admin user with companyId and branchId
    const user = await userModel
      .findOne({ isDeleted: false, isActive: true, companyId: { $ne: null }, branchId: { $ne: null } })
      .lean();
    assert(user, "No active user with companyId & branchId found");

    const customer = await contactModel
      .findOne({ isDeleted: false, companyId: user.companyId, contactType: "customer" })
      .lean();
    assert(customer, "No customer found for test company");

    // Find a stock item in the user's branch with qty >= 5
    const stock = await stockModel
      .findOne({ isDeleted: false, branchId: user.branchId, qty: { $gte: 5 } })
      .lean();
    assert(stock, "No stock item with qty >= 5 found in test branch");
    stockBackup = { _id: stock._id, qty: stock.qty };

    const token = await generateToken({ _id: user._id, userType: user.userType });
    const api = axios.create({
      baseURL: BASE_URL,
      headers: { Authorization: `Bearer ${token}` },
    });

    const today = new Date().toISOString();
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    // ------------------------------------------------------------------
    // TEST 1: Create Sales Order WITHOUT Advance (advanceAmount = 0)
    // ------------------------------------------------------------------
    console.log("\n[TEST 1] POST /sales-order/add WITHOUT Advance...");
    const soNoAdvRes = await api.post("/sales-order/add", {
      date: today,
      dueDate: tomorrow,
      customerId: String(customer._id),
      items: [
        {
          productId: String(stock.productId),
          ...(stock.variantId ? { variantId: String(stock.variantId) } : {}),
          qty: 1,
          price: 500,
          taxableAmount: 500,
          totalAmount: 500,
        },
      ],
      transactionSummary: {
        grossAmount: 500,
        discountAmount: 0,
        taxableAmount: 500,
        taxAmount: 0,
        roundOff: 0,
        netAmount: 500,
      },
      advanceAmount: 0,
    });
    assert.strictEqual(soNoAdvRes.status, 200);
    const soNoAdv = soNoAdvRes.data.data;
    createdIds.salesOrders.push(soNoAdv._id);
    assert.strictEqual(soNoAdv.advanceAmount, 0);
    assert.strictEqual(soNoAdv.paidAmount, 0);
    assert.strictEqual(soNoAdv.balanceAmount, 500);
    assert.strictEqual(soNoAdv.paymentStatus, "unpaid");

    const noAdvPayments = await PosPaymentModel.find({ salesOrderId: soNoAdv._id, isDeleted: false }).lean();
    assert.strictEqual(noAdvPayments.length, 0, "Expected 0 PosPayment records for 0 advance");
    console.log(`✓ PASS: SalesOrder ${soNoAdv.salesOrderNo} created without advance (status=unpaid, balance=500).`);

    // ------------------------------------------------------------------
    // TEST 2: Create Sales Order WITH Advance (advanceAmount = 200 out of 1000)
    // ------------------------------------------------------------------
    console.log("\n[TEST 2] POST /sales-order/add WITH Advance (200 / 1000)...");
    const soAdvRes = await api.post("/sales-order/add", {
      date: today,
      dueDate: tomorrow,
      customerId: String(customer._id),
      items: [
        {
          productId: String(stock.productId),
          ...(stock.variantId ? { variantId: String(stock.variantId) } : {}),
          qty: 2,
          price: 500,
          taxableAmount: 1000,
          totalAmount: 1000,
        },
      ],
      transactionSummary: {
        grossAmount: 1000,
        discountAmount: 0,
        taxableAmount: 1000,
        taxAmount: 0,
        roundOff: 0,
        netAmount: 1000,
      },
      advanceAmount: 200,
      paymentMode: "cash",
    });
    assert.strictEqual(soAdvRes.status, 200);
    const soAdv = soAdvRes.data.data;
    createdIds.salesOrders.push(soAdv._id);
    assert.strictEqual(soAdv.advanceAmount, 200);
    assert.strictEqual(soAdv.paidAmount, 200);
    assert.strictEqual(soAdv.balanceAmount, 800);
    assert.strictEqual(soAdv.paymentStatus, "partial");

    const advPayments = await PosPaymentModel.find({ salesOrderId: soAdv._id, isDeleted: false }).lean();
    assert.strictEqual(advPayments.length, 1, "Expected 1 advance PosPayment record");
    createdIds.payments.push(advPayments[0]._id);
    assert.strictEqual(advPayments[0].amount, 200);
    assert.strictEqual(advPayments[0].paymentType, "advance");
    console.log(`✓ PASS: SalesOrder ${soAdv.salesOrderNo} created with advance=200 (status=partial, balance=800) & auto Receipt ${advPayments[0].paymentNo}.`);

    // ------------------------------------------------------------------
    // TEST 3: Sales Order Due Tomorrow Notification
    // ------------------------------------------------------------------
    console.log("\n[TEST 3] Testing Sales Order Due Tomorrow Notification...");
    await checkOrdersDueTomorrow();
    const notifRes = await api.get("/notification/all?page=1&limit=10");
    assert.strictEqual(notifRes.status, 200);
    const notifs = notifRes.data?.data?.notification_data || [];
    const soNotif = notifs.find((n) => n?.meta?.salesOrderId === String(soAdv._id));
    assert(soNotif, "Expected 'Sales Order Due Tomorrow' notification in GET /notification/all");
    createdIds.notifications.push(soNotif._id);
    assert.strictEqual(soNotif.meta.type, "salesOrder");
    assert.strictEqual(soNotif.meta.dueAmount, 800);
    console.log(`✓ PASS: Notification received: "${soNotif.title}" -> "${soNotif.message}" (type=${soNotif.meta.type}).`);

    // ------------------------------------------------------------------
    // TEST 4: Create Invoice from Sales Order (Advance Auto-Adjust)
    // ------------------------------------------------------------------
    console.log("\n[TEST 4] POST /invoice/add from Sales Order (verifying advance auto-adjust)...");
    const invRes = await api.post("/invoice/add", {
      date: today,
      dueDate: tomorrow,
      customerId: String(customer._id),
      createdFrom: "sales-order",
      salesOrderIds: [String(soAdv._id)],
      items: [
        {
          productId: String(stock.productId),
          ...(stock.variantId ? { variantId: String(stock.variantId) } : {}),
          qty: 2,
          price: 500,
          taxableAmount: 1000,
          totalAmount: 1000,
        },
      ],
      transactionSummary: {
        grossAmount: 1000,
        discountAmount: 0,
        taxableAmount: 1000,
        taxAmount: 0,
        roundOff: 0,
        netAmount: 1000,
      },
    });
    assert.strictEqual(invRes.status, 200);
    const inv = invRes.data.data;
    createdIds.invoices.push(inv._id);
    assert.strictEqual(inv.paidAmount, 200, "Expected Invoice paidAmount=200 carried from Sales Order advance");
    assert.strictEqual(inv.balanceAmount, 800, "Expected Invoice balanceAmount=800");
    assert.strictEqual(inv.paymentStatus, "partial", "Expected Invoice paymentStatus=partial");

    const updatedSo = await SalesOrderModel.findById(soAdv._id).lean();
    assert.strictEqual(updatedSo.status, "invoice_created", "Expected SalesOrder status=invoice_created");
    console.log(`✓ PASS: Invoice ${inv.invoiceNo} auto-adjusted advance=200 (paid=200, balance=800, status=partial).`);

    // ------------------------------------------------------------------
    // TEST 5: Pending Payment Dropdown & Receipt + Kasar -> Full Paid
    // ------------------------------------------------------------------
    console.log("\n[TEST 5] GET /pos-payment/pending-payment/dropdown & POST /pos-payment/add (790 + 10 kasar)...");
    const dropRes = await api.get(`/pos-payment/pending-payment/dropdown?customerId=${customer._id}`);
    assert.strictEqual(dropRes.status, 200);
    const pendingInv = (dropRes.data?.data || []).find((d) => String(d._id) === String(inv._id));
    assert(pendingInv, "Expected partial Invoice in pending-payment dropdown");
    assert.strictEqual(pendingInv.balanceAmount, 800);

    const recRes = await api.post("/pos-payment/add", {
      voucherType: "sales",
      paymentType: "against_bill",
      partyId: String(customer._id),
      invoiceId: String(inv._id),
      paymentMode: "cash",
      date: today,
      amount: 790,
      kasar: 10,
      totalAmount: 1000,
      paidAmount: 200,
      pendingAmount: 800,
    });
    assert.strictEqual(recRes.status, 200);
    createdIds.payments.push(recRes.data.data._id);

    const invAfterRes = await api.get(`/invoice/${inv._id}`);
    assert.strictEqual(invAfterRes.status, 200);
    const invAfter = invAfterRes.data.data;
    assert.strictEqual(invAfter.paidAmount, 1000, "Expected Invoice paidAmount=1000 after 790 + 10 kasar");
    assert.strictEqual(invAfter.balanceAmount, 0, "Expected Invoice balanceAmount=0");
    assert.strictEqual(invAfter.paymentStatus, "paid", "Expected Invoice paymentStatus=paid");
    console.log(`✓ PASS: Receipt + Kasar applied -> Invoice ${invAfter.invoiceNo} is now PAID (paid=1000, due=0).`);

    console.log("\n=======================================================");
    console.log("ALL 5 END-TO-END API FLOW TESTS PASSED WITH ZERO ERRORS!");
    console.log("=======================================================");
  } finally {
    // Clean up test records & restore stock
    if (createdIds.invoices.length) {
      await InvoiceModel.deleteMany({ _id: { $in: createdIds.invoices } });
    }
    if (createdIds.salesOrders.length) {
      await SalesOrderModel.deleteMany({ _id: { $in: createdIds.salesOrders } });
    }
    if (createdIds.payments.length) {
      await PosPaymentModel.deleteMany({ _id: { $in: createdIds.payments } });
    }
    if (createdIds.notifications.length) {
      await notificationModel.deleteMany({ _id: { $in: createdIds.notifications } });
    }
    if (stockBackup) {
      await stockModel.updateOne({ _id: stockBackup._id }, { $set: { qty: stockBackup.qty } });
    }
    await mongoose.disconnect();
    console.log("Cleaned up test records and restored stock.");
  }
}

run().catch((err) => {
  console.error("TEST FAILED:", err.response?.data || err);
  process.exit(1);
});
