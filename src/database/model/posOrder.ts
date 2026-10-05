import mongoose, { Schema } from "mongoose";
import { baseSchemaFields, baseSchemaOptions } from "./base";
import { KOT_STATUS, PAY_LATER_STATUS, PAYMENT_MODE, POS_ORDER_STATUS, POS_ORDER_TYPE, POS_PAYMENT_METHOD, POS_PAYMENT_STATUS, REDEEM_CREDIT_MODEL, REDEEM_CREDIT_TYPE } from "../../common";

export const posMultiplePaymentSchema = new Schema(
  {
    amount: { type: Number },
    method: { type: String, enum: Object.values(PAYMENT_MODE) },
    paymentAccountId: { type: Schema.Types.ObjectId, ref: "bank", default: null },
    cardHolderName: { type: String },
    cardTransactionNo: { type: String },
    upiId: { type: String },
    bankAccountNo: { type: String },
    chequeNo: { type: String },
  },
  { _id: false },
);

export const posAdditionalChargeSchema = new Schema(
  {
    chargeId: { type: Schema.Types.ObjectId, ref: "additional-charge" },
    value: { type: Number },
    taxId: { type: Schema.Types.ObjectId, ref: "tax" },
    totalAmount: { type: Number },
  },
  { _id: false },
);

export const posItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: "product", required: true },
    variantId: { type: Schema.Types.ObjectId, ref: "product", default: null },
    qty: { type: Number },
    mrp: { type: Number },
    discountAmount: { type: Number, default: 0 },
    additionalDiscountAmount: { type: Number, default: 0 },
    unitCost: { type: Number },
    netAmount: { type: Number },
    returnedQty: { type: Number, default: 0 },
    isPrepared: { type: Boolean, default: false },
    notes: { type: String, default: "" },
  },
  { _id: false },
);

const posOrderSchema = new Schema(
  {
    ...baseSchemaFields,
    orderNo: { type: String, required: true, index: true },
    posCashRegisterId: { type: Schema.Types.ObjectId, ref: "pos-cash-register", default: null },

    customerId: { type: Schema.Types.ObjectId, ref: "contact" },
    orderType: { type: String, enum: Object.values(POS_ORDER_TYPE), default: POS_ORDER_TYPE.WALK_IN },
    salesManId: { type: Schema.Types.ObjectId, ref: "user", default: null },

    tokenNumber: { type: Number, default: 0, index: true },
    kotStatus: { type: String, enum: Object.values(KOT_STATUS), default: KOT_STATUS.PENDING, index: true },
    tableNumber: { type: String, default: null },
    cookingNotes: { type: String, default: "" },
    kotPreparedAt: { type: Date, default: null },
    kotDeliveredAt: { type: Date, default: null },

    items: [posItemSchema],

    remark: { type: String },
    totalQty: { type: Number, default: 0 },
    totalMrp: { type: Number, default: 0 },
    totalTaxAmount: { type: Number, default: 0 },
    totalAdditionalCharge: { type: Number, default: 0 },
    totalDiscount: { type: Number, default: 0 },
    flatDiscountAmount: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    totalAmount: { type: Number, default: 0 },
    totalReturnedQty: { type: Number, default: 0 },
    returnedAmount: { type: Number, default: 0 },

    additionalCharges: [posAdditionalChargeSchema],

    multiplePayments: [posMultiplePaymentSchema],

    paymentMethod: { type: String, enum: Object.values(POS_PAYMENT_METHOD) },
    paymentStatus: { type: String, enum: Object.values(POS_PAYMENT_STATUS), default: POS_PAYMENT_STATUS.UNPAID },
    status: { type: String, enum: Object.values(POS_ORDER_STATUS), default: POS_ORDER_STATUS.PENDING },
    holdDate: { type: Date },
    invoiceId: { type: Schema.Types.ObjectId, ref: "invoice" },
    paidAmount: { type: Number, default: 0 },
    dueAmount: { type: Number, default: 0 },

    payLater: {
      dueDate: { type: Date },
      paymentTermsId: { type: mongoose.Schema.Types.ObjectId, ref: "paymentTerms" },
      status: { type: String, enum: Object.values(PAY_LATER_STATUS) },
      sendReminder: { type: Boolean, default: false },
      settledDate: { type: Date },
    },
    couponId: { type: Schema.Types.ObjectId, ref: "coupon", default: null },
    couponDiscount: { type: Number, default: 0 },

    discountId: { type: Schema.Types.ObjectId, ref: "discount", default: null },
    discountAmount: { type: Number, default: 0 },
    discountMode: { type: String, default: null },
    freeProducts: [{
      productId: { type: Schema.Types.ObjectId, ref: "product" },
      qty: { type: Number, default: 1 },
      mrp: { type: Number, default: 0 },
    }],

    loyaltyId: { type: Schema.Types.ObjectId, ref: "loyalty", default: null },
    loyaltyDiscount: { type: Number, default: 0 },

    redeemCreditId: { type: Schema.Types.ObjectId, refPath: "redeemCreditType", default: null },
    redeemCreditAmount: { type: Number, default: 0 },
    redeemCreditType: { type: String, enum: Object.values(REDEEM_CREDIT_MODEL), default: null },
  },
  baseSchemaOptions,
);

export const PosOrderModel = mongoose.model("pos-order", posOrderSchema);
