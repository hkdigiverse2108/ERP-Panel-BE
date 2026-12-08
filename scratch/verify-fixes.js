const assert = require("assert");

console.log("=== RUNNING AUTOMATED VERIFICATION TESTS FOR AUDIO TRANSCRIPT BUG FIXES ===");

// 1. Test Expense Validation without partyId
console.log("\n[TEST 1] Testing Expense Validation without partyId (e.g. Light Bill, Packing Material)...");
const { addExpenseSchema } = require("../build/src/validation/expense");
const validExpenseWithoutParty = {
  amount: 500,
  description: "Electricity Light Bill",
  type: "expense",
  fromDate: new Date().toISOString(),
};
const res1 = addExpenseSchema.validate(validExpenseWithoutParty);
assert.strictEqual(res1.error, undefined, `Expected no error, got: ${res1.error?.message}`);
console.log("✓ PASS: addExpenseSchema accepted expense without partyId.");

const validExpenseWithNullParty = {
  amount: 250,
  partyId: null,
  description: "Packaging boxes / bags (ઝબલા)",
  type: "expense",
  fromDate: new Date().toISOString(),
};
const res2 = addExpenseSchema.validate(validExpenseWithNullParty);
assert.strictEqual(res2.error, undefined, `Expected no error with null partyId, got: ${res2.error?.message}`);
console.log("✓ PASS: addExpenseSchema accepted expense with null partyId.");

// 2. Test Socket Events for Order Due Alert
console.log("\n[TEST 2] Testing Socket Events & Types for Order Delivery Due Alert...");
const { SOCKET_EVENTS, SOCKET_TYPE } = require("../build/src/common/socketEvent");
assert.strictEqual(SOCKET_EVENTS.ORDER_DUE_ALERT, "order:due_alert");
assert.strictEqual(SOCKET_TYPE.ORDER, "order");
console.log("✓ PASS: SOCKET_EVENTS.ORDER_DUE_ALERT and SOCKET_TYPE.ORDER are properly defined.");

// 3. Test CronHelper checkOrdersDueTomorrow export
console.log("\n[TEST 3] Testing Cron helper checkOrdersDueTomorrow...");
const cronHelper = require("../build/src/helper/cronHelper");
assert.strictEqual(typeof cronHelper.checkOrdersDueTomorrow, "function");
console.log("✓ PASS: checkOrdersDueTomorrow function exists and is exported.");

// 4. Test Public static path
console.log("\n[TEST 4] Testing Public directory path resolution...");
const path = require("path");
const publicDirectory = path.join(process.cwd(), "public");
const fs = require("fs");
assert.strictEqual(fs.existsSync(publicDirectory), true, `Expected ${publicDirectory} to exist`);
console.log(`✓ PASS: Public directory exists at: ${publicDirectory}`);

console.log("\n=======================================================");
console.log("ALL TESTS COMPLETED SUCCESSFULLY! ZERO ERRORS DETECTED.");
console.log("=======================================================");
